'use client';

import { useState, useEffect, useRef } from 'react';
import type { Candidate, Comment, Place, Weather } from '@/lib/types';
import { recommend, ratingStats, walkMinutes, hasEvidence, type Scored } from '@/lib/recommend';
import { mapKakaoCategory } from '@/lib/external/kakao';
import { isOpenAt } from '@/lib/external/google';

// 카테고리 설정
const categories: Record<string, { emoji: string; label: string }> = {
  korean: { emoji: '🍚', label: '한식' },
  japanese: { emoji: '🍱', label: '일식' },
  chinese: { emoji: '🥢', label: '중식' },
  western: { emoji: '🍝', label: '양식' },
  asian: { emoji: '🍜', label: '아시안' },
  salad: { emoji: '🥗', label: '샐러드' },
  buffet: { emoji: '🍛', label: '점심뷔페' },
  dujjeonku: { emoji: '🧆', label: '두쫀쿠' },
  fastfood: { emoji: '🍔', label: '패스트푸드' },
  cafe: { emoji: '☕', label: '카페' },
  company: { emoji: '🍻', label: '회식맛집' },
  other: { emoji: '🍽️', label: '기타' }
};

declare global {
  interface Window {
    kakao: any;
  }
}

const formatPrice = (value: number | null) => {
  if (!value) return '';
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};

const NICKNAME_KEY = 'matzip-nickname';

const WEATHER_TEXT: Record<Weather['condition'], string> = {
  rainy: '☔ 비 예보 · 가까운 곳, 따뜻한 국물 위주',
  cold: '🥶 추운 날 · 가까운 곳, 따뜻한 국물 위주',
  hot: '🥵 더운 날 · 가까운 곳, 시원한 메뉴 위주',
  clear: ''
};

const EMPTY_FORM = {
  name: '', category: 'korean', price: '', menu: '',
  address: '', lat: '', lng: '', rating: '', memo: '',
  kakaoId: '', kakaoUrl: '', kakaoCategory: ''
};

// 후보 정렬용: 구글 리뷰 수와 블로그 후기 수
const candidateRank = (c: Candidate) =>
  (c.external?.google?.rating ?? 0) * Math.log10(1 + (c.external?.google?.ratingCount ?? 0)) +
  Math.log10(1 + (c.external?.naver?.blogCount ?? 0));

const ratingLabel = (place: Place) => {
  const { avg, count } = ratingStats(place);
  if (avg === null) return null;
  return `⭐ ${avg.toFixed(1)}${count > 1 ? ` (${count}명)` : ''}`;
};

export default function Home() {
  const [places, setPlaces] = useState<Place[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showPanel, setShowPanel] = useState(false);
  const [editingPlace, setEditingPlace] = useState<Place | null>(null);
  const [mapLoaded, setMapLoaded] = useState(false);
  
  const mapRef = useRef<any>(null);
  const markersRef = useRef<any[]>([]);
  const overlaysRef = useRef<any[]>([]);

  const [form, setForm] = useState(EMPTY_FORM);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [weather, setWeather] = useState<Weather | null>(null);
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [searching, setSearching] = useState(false);
  const [newComment, setNewComment] = useState('');
  const [showList, setShowList] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [sortBy, setSortBy] = useState<'name' | 'rating' | 'price'>('name');
  const [nickname, setNickname] = useState('');
  const [picks, setPicks] = useState<Scored[] | null>(null);

  // 닉네임 불러오기 (추천 개인화·방문 기록용, 이 브라우저에만 저장)
  useEffect(() => {
    setNickname(localStorage.getItem(NICKNAME_KEY) || '');
  }, []);

  const changeNickname = (value: string) => {
    const trimmed = value.trim().slice(0, 20);
    setNickname(trimmed);
    if (trimmed) localStorage.setItem(NICKNAME_KEY, trimmed);
    else localStorage.removeItem(NICKNAME_KEY);
  };

  const ensureNickname = () => {
    if (nickname) return nickname;
    const input = prompt('닉네임을 입력하세요 (내가 최근에 먹은 곳을 빼고 추천하는 데 씁니다)');
    if (!input?.trim()) return null;
    changeNickname(input);
    return input.trim().slice(0, 20);
  };

  // 모바일 감지
  useEffect(() => {
    const checkMobile = () => setIsMobile(window.innerWidth < 768);
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // 데이터 불러오기
  useEffect(() => {
    fetchPlaces();
    fetchCandidates();
    fetch('/api/weather').then(res => res.json()).then(setWeather).catch(() => setWeather(null));
  }, []);

  const fetchCandidates = async () => {
    try {
      const res = await fetch('/api/candidates');
      setCandidates(await res.json());
    } catch (err) {
      console.error('Failed to fetch candidates:', err);
    }
  };

  const fetchPlaces = async () => {
    try {
      const res = await fetch('/api/places');
      const data = await res.json();
      setPlaces(data);
    } catch (err) {
      console.error('Failed to fetch places:', err);
    } finally {
      setLoading(false);
    }
  };

  // 카카오맵 로드
  useEffect(() => {
    const script = document.createElement('script');
    script.src = `//dapi.kakao.com/v2/maps/sdk.js?appkey=${process.env.NEXT_PUBLIC_KAKAO_JS_KEY}&libraries=services&autoload=false`;
    script.async = true;
    
    script.onload = () => {
      window.kakao.maps.load(() => {
        setMapLoaded(true);
      });
    };
    
    document.head.appendChild(script);
    
    return () => {
      document.head.removeChild(script);
    };
  }, []);

  // 지도 초기화
  useEffect(() => {
    if (!mapLoaded) return;
    
    const container = document.getElementById('map');
    if (!container) return;
    
    const options = {
      center: new window.kakao.maps.LatLng(37.5089, 127.0634), // 삼성역
      level: 4
    };
    
    mapRef.current = new window.kakao.maps.Map(container, options);
    
    // 줌 컨트롤
    const zoomControl = new window.kakao.maps.ZoomControl();
    mapRef.current.addControl(zoomControl, window.kakao.maps.ControlPosition.RIGHT);
    
  }, [mapLoaded]);

  // 필터링된 장소 (마커용)
  const filteredForMap = places.filter(place => {
    if (filter !== 'all' && place.category !== filter) return false;
    return true;
  });

  // 좌표로 그룹핑 (약 30m 반경)
  const groupByLocation = (places: Place[]) => {
    const gridSize = 0.00015; // 약 15m
    const groups: Record<string, Place[]> = {};
    places.forEach(place => {
      const latGrid = Math.floor(place.lat / gridSize);
      const lngGrid = Math.floor(place.lng / gridSize);
      const key = `${latGrid}_${lngGrid}`;
      if (!groups[key]) groups[key] = [];
      groups[key].push(place);
    });
    return Object.values(groups);
  };

  const [expandedCluster, setExpandedCluster] = useState<string | null>(null);

  // 마커 업데이트
  useEffect(() => {
    if (!mapRef.current || !mapLoaded) return;

    // 기존 마커 제거
    markersRef.current.forEach(marker => marker.setMap(null));
    overlaysRef.current.forEach(({ overlay }) => overlay.setMap(null));
    markersRef.current = [];
    overlaysRef.current = [];

    const groups = groupByLocation(filteredForMap);

    groups.forEach(group => {
      const firstPlace = group[0];
      const position = new window.kakao.maps.LatLng(firstPlace.lat, firstPlace.lng);
      const isCluster = group.length > 1;
      const gridSize = 0.0003;
      const clusterId = `${Math.floor(firstPlace.lat / gridSize)}_${Math.floor(firstPlace.lng / gridSize)}`;

      const content = document.createElement('div');
      content.style.position = 'relative';

      if (isCluster) {
        // 클러스터 마커 (여러 음식점)
        const emojis = group.slice(0, 2).map(p => (categories[p.category] || categories.other).emoji).join('');
        content.innerHTML = `
          <div style="
            display: flex;
            flex-direction: column;
            align-items: center;
            cursor: pointer;
            position: relative;
          ">
            <div class="marker-label" style="
              background: #fff;
              color: #333;
              padding: 4px 10px;
              border-radius: 20px;
              font-size: 12px;
              font-weight: 600;
              white-space: nowrap;
              box-shadow: 0 2px 8px rgba(0,0,0,0.25);
              margin-bottom: 4px;
              font-family: system-ui, -apple-system, sans-serif;
            ">${group.length}개 음식점</div>
            <div style="
              width: 36px;
              height: 36px;
              background: #fff;
              border-radius: 50% 50% 50% 0;
              transform: rotate(-45deg);
              display: flex;
              align-items: center;
              justify-content: center;
              box-shadow: 0 3px 10px rgba(0,0,0,0.3);
              border: 2px solid #fff;
              position: relative;
            ">
              <span style="transform: rotate(45deg); font-size: 14px;">${emojis}</span>
            </div>
          </div>
        `;

        // 드롭다운 리스트
        const dropdown = document.createElement('div');
        dropdown.className = 'cluster-dropdown';
        dropdown.style.cssText = `
          display: none;
          position: absolute;
          top: 100%;
          left: 50%;
          transform: translateX(-50%);
          background: #fff;
          border-radius: 8px;
          box-shadow: 0 4px 16px rgba(0,0,0,0.2);
          min-width: 180px;
          max-height: 200px;
          overflow-y: auto;
          z-index: 1000;
          margin-top: 8px;
        `;

        group.forEach(place => {
          const cat = categories[place.category] || categories.other;
          const item = document.createElement('div');
          item.style.cssText = `
            padding: 10px 12px;
            cursor: pointer;
            border-bottom: 1px solid #f0f0f0;
            font-size: 13px;
            font-family: system-ui, -apple-system, sans-serif;
            display: flex;
            align-items: center;
            gap: 8px;
          `;
          item.innerHTML = `<span>${cat.emoji}</span><span>${place.name}</span>`;
          item.onmouseenter = () => item.style.background = '#f5f5f5';
          item.onmouseleave = () => item.style.background = '#fff';
          item.onclick = (e) => {
            e.stopPropagation();
            setSelectedId(place.id);
            setExpandedCluster(null);
            dropdown.style.display = 'none';
          };
          dropdown.appendChild(item);
        });

        content.appendChild(dropdown);

        content.onclick = (e) => {
          e.stopPropagation();
          const isVisible = dropdown.style.display === 'block';
          // 다른 드롭다운 닫기
          document.querySelectorAll('.cluster-dropdown').forEach(d => {
            (d as HTMLElement).style.display = 'none';
          });
          dropdown.style.display = isVisible ? 'none' : 'block';
          setExpandedCluster(isVisible ? null : clusterId);
          mapRef.current.panTo(position);
        };
      } else {
        // 단일 마커
        const cat = categories[firstPlace.category] || categories.other;
        content.innerHTML = `
          <div style="
            display: flex;
            flex-direction: column;
            align-items: center;
            cursor: pointer;
          ">
            <div class="marker-label" style="
              background: #fff;
              color: #333;
              padding: 4px 10px;
              border-radius: 20px;
              font-size: 12px;
              font-weight: 600;
              white-space: nowrap;
              box-shadow: 0 2px 8px rgba(0,0,0,0.25);
              margin-bottom: 4px;
              font-family: system-ui, -apple-system, sans-serif;
            ">${firstPlace.name}</div>
            <div style="
              width: 36px;
              height: 36px;
              background: #fff;
              border-radius: 50% 50% 50% 0;
              transform: rotate(-45deg);
              display: flex;
              align-items: center;
              justify-content: center;
              box-shadow: 0 3px 10px rgba(0,0,0,0.3);
              border: 2px solid #fff;
            ">
              <span style="transform: rotate(45deg); font-size: 18px;">${cat.emoji}</span>
            </div>
          </div>
        `;

        content.onclick = (e) => {
          e.stopPropagation();
          setSelectedId(prev => prev === firstPlace.id ? null : firstPlace.id);
          mapRef.current.panTo(position);
        };
      }

      const overlay = new window.kakao.maps.CustomOverlay({
        position: position,
        content: content,
        yAnchor: 1.3,
        zIndex: isCluster ? 10 : 1
      });

      overlay.setMap(mapRef.current);
      overlaysRef.current.push({ overlay, placeId: isCluster ? clusterId : firstPlace.id, isCluster });
    });

  }, [places, mapLoaded, filter]);

  // 선택된 마커 z-index 높이기
  useEffect(() => {
    overlaysRef.current.forEach(({ overlay, placeId, isCluster }) => {
      if (isCluster) {
        overlay.setZIndex(10);
      } else {
        overlay.setZIndex(placeId === selectedId ? 100 : 1);
      }
    });
  }, [selectedId]);

  // 지도 클릭시 드롭다운 닫기
  useEffect(() => {
    if (!mapRef.current) return;
    const closeDropdowns = () => {
      document.querySelectorAll('.cluster-dropdown').forEach(d => {
        (d as HTMLElement).style.display = 'none';
      });
      setExpandedCluster(null);
    };
    window.kakao?.maps.event.addListener(mapRef.current, 'click', closeDropdowns);
    return () => {
      window.kakao?.maps.event.removeListener(mapRef.current, 'click', closeDropdowns);
    };
  }, [mapLoaded]);

  // 필터링
  const filteredPlaces = places.filter(place => {
    if (search) {
      const q = search.toLowerCase();
      const nameMatch = place.name?.toLowerCase().includes(q);
      const menuMatch = place.menu?.toLowerCase().includes(q);
      if (!nameMatch && !menuMatch) return false;
    }
    if (filter !== 'all' && place.category !== filter) return false;
    return true;
  }).sort((a, b) => {
    if (sortBy === 'rating') return (ratingStats(b).avg || 0) - (ratingStats(a).avg || 0);
    if (sortBy === 'price') return (a.price || 99999) - (b.price || 99999);
    return (a.name || '').localeCompare(b.name || '', 'ko');
  });

  // 통계
  const stats = {
    total: places.length
  };

  // 장소 선택
  const selectPlace = (place: Place) => {
    setSelectedId(place.id);
    if (isMobile) setShowList(false);
    if (mapRef.current) {
      const position = new window.kakao.maps.LatLng(place.lat, place.lng);
      mapRef.current.panTo(position);
      mapRef.current.setLevel(3);
    }
  };

  // 추가/수정 패널
  const openAddPanel = () => {
    setEditingPlace(null);
    setForm(EMPTY_FORM);
    setSearchResults([]);
    setShowPanel(true);
  };

  const openEditPanel = (place: Place) => {
    setEditingPlace(place);
    setForm({
      name: place.name || '',
      category: place.category || 'korean',
      price: place.price ? String(place.price) : '',
      menu: place.menu || '',
      address: place.address || '',
      lat: String(place.lat),
      lng: String(place.lng),
      rating: place.rating ? String(place.rating) : '',
      memo: place.memo || '',
      kakaoId: '', kakaoUrl: '', kakaoCategory: ''
    });
    setSearchResults([]);
    setShowPanel(true);
  };

  // 카카오 장소 검색
  const searchPlace = () => {
    if (!form.name || !window.kakao) {
      alert('음식점명을 입력해주세요');
      return;
    }
    
    setSearching(true);
    const places = new window.kakao.maps.services.Places();
    
    // 삼성역 주변으로 검색
    const options = {
      location: new window.kakao.maps.LatLng(37.5089, 127.0634),
      radius: 3000, // 3km 반경
      sort: window.kakao.maps.services.SortBy.DISTANCE
    };
    
    places.keywordSearch(form.name, (result: any, status: any) => {
      setSearching(false);
      if (status === window.kakao.maps.services.Status.OK) {
        setSearchResults(result.slice(0, 10)); // 상위 10개
      } else {
        setSearchResults([]);
        alert('검색 결과가 없습니다');
      }
    }, options);
  };

  // 검색 결과 선택
  const selectSearchResult = (place: any) => {
    setForm(prev => ({
      ...prev,
      name: place.place_name,
      category: editingPlace ? prev.category : mapKakaoCategory(place.category_name || ''),
      address: place.road_address_name || place.address_name,
      lat: place.y,
      lng: place.x,
      kakaoId: place.id || '',
      kakaoUrl: place.place_url || '',
      kakaoCategory: place.category_name || ''
    }));
    setSearchResults([]);
    
    // 지도에서 위치 표시
    if (mapRef.current) {
      const position = new window.kakao.maps.LatLng(place.y, place.x);
      mapRef.current.panTo(position);
      mapRef.current.setLevel(3);
    }
  };

  // 저장
  const savePlace = async () => {
    if (!form.name.trim()) {
      alert('음식점명을 입력해주세요.');
      return;
    }
    if (!form.lat || !form.lng) {
      alert('좌표를 입력해주세요.');
      return;
    }

    const data = {
      name: form.name.trim(),
      category: form.category,
      price: form.price ? parseInt(form.price.replace(/[^0-9]/g, '')) : null,
      menu: form.menu.trim(),
      address: form.address.trim(),
      lat: parseFloat(form.lat),
      lng: parseFloat(form.lng),
      rating: form.rating ? parseInt(form.rating) : null,
      memo: form.memo.trim(),
      ...(editingPlace ? {} : { kakaoId: form.kakaoId, kakaoUrl: form.kakaoUrl, kakaoCategory: form.kakaoCategory })
    };

    try {
      if (editingPlace) {
        await fetch(`/api/places?id=${editingPlace.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        });
      } else {
        const res = await fetch('/api/places', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data)
        });
        if (res.status === 409) {
          alert('이미 등록된 음식점입니다.');
          return;
        }
        if (!res.ok) {
          throw new Error('Failed to save');
        }
      }
      await Promise.all([fetchPlaces(), fetchCandidates()]);
      setShowPanel(false);
    } catch (err) {
      alert('저장 실패');
    }
  };

  // 삭제 (비밀번호 필요)
  const deletePlace = async (id: string) => {
    const password = prompt('삭제 비밀번호를 입력하세요:');
    if (!password) return;
    if (password !== 'matzip2025') {
      alert('비밀번호가 틀렸습니다.');
      return;
    }
    if (!confirm('정말 삭제할까요?')) return;
    try {
      await fetch(`/api/places?id=${id}`, { method: 'DELETE' });
      await fetchPlaces();
      setSelectedId(null);
    } catch (err) {
      alert('삭제 실패');
    }
  };

  // 댓글 추가
  const addComment = async (place: Place) => {
    if (!newComment.trim()) return;
    const comment: Comment = {
      id: `comment_${Date.now()}`,
      text: newComment.trim(),
      createdAt: new Date().toISOString()
    };
    const comments = [...(place.comments || []), comment];
    try {
      await fetch(`/api/places?id=${place.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ comments })
      });
      setNewComment('');
      await fetchPlaces();
    } catch (err) {
      alert('댓글 추가 실패');
    }
  };

  // 댓글 삭제
  const deleteComment = async (place: Place, commentId: string) => {
    const comments = (place.comments || []).filter(c => c.id !== commentId);
    try {
      await fetch(`/api/places?id=${place.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ comments })
      });
      await fetchPlaces();
    } catch (err) {
      alert('댓글 삭제 실패');
    }
  };

  // 방문 기록(👍/👎) 또는 내 평점 남기기
  const sendFeedback = async (place: Place, feedback: { verdict?: 'up' | 'down'; score?: number }) => {
    const name = ensureNickname();
    if (!name) return;
    try {
      const res = await fetch('/api/places/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: place.id, nickname: name, ...feedback })
      });
      if (!res.ok) throw new Error('Failed to save feedback');
      await fetchPlaces();
    } catch (err) {
      alert('저장 실패');
    }
  };

  // 오늘의 추천 뽑기
  const drawPicks = () => {
    const result = recommend(places, { nickname: nickname || undefined, weather, candidates });
    if (result.length === 0) {
      alert('추천할 음식점이 없습니다. 먼저 음식점을 추가해주세요.');
      return;
    }
    setPicks(result);
    if (isMobile) setShowList(false);
  };

  // 후보를 추가 패널에 채워 넣기
  const addFromCandidate = (c: Candidate) => {
    setEditingPlace(null);
    setForm({
      ...EMPTY_FORM,
      name: c.name,
      category: c.category,
      address: c.address,
      lat: String(c.lat),
      lng: String(c.lng),
      kakaoId: c.kakaoId,
      kakaoUrl: c.kakaoUrl,
      kakaoCategory: c.kakaoCategory
    });
    setSearchResults([]);
    setShowPanel(true);
  };

  const panTo = (lat: number, lng: number) => {
    if (!mapRef.current) return;
    mapRef.current.panTo(new window.kakao.maps.LatLng(lat, lng));
    mapRef.current.setLevel(3);
  };

  const topCandidates = candidates.filter(hasEvidence).sort((a, b) => candidateRank(b) - candidateRank(a)).slice(0, 10);

  const selectedPlace = places.find(p => p.id === selectedId);
  const selectedOpen = isOpenAt(selectedPlace?.external?.google?.openingPeriods, new Date());
  const myRating = selectedPlace?.ratings?.find(r => r.nickname === nickname)?.score;
  const selectedVisits = selectedPlace?.visits ?? [];
  const selectedUps = selectedVisits.filter(v => v.verdict === 'up').length;

  return (
    <div style={{ display: 'flex', height: '100vh', fontFamily: 'system-ui, -apple-system, sans-serif', flexDirection: isMobile ? 'column' : 'row' }}>
      {/* 모바일 헤더 */}
      {isMobile && (
        <div style={{ padding: '12px 16px', background: '#fff', borderBottom: '1px solid #e0e0e0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h1 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>🍚 15,000원 점심</h1>
          <div style={{ display: 'flex', gap: 8 }}>
            <button onClick={drawPicks} style={{ background: '#333', color: '#fff', border: 'none', padding: '8px 12px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
              🎲 추천
            </button>
            <button onClick={() => setShowList(!showList)} style={{ background: showList ? '#FF6B35' : '#f5f5f5', color: showList ? '#fff' : '#333', border: 'none', padding: '8px 12px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
              {showList ? '지도' : `목록 ${stats.total}`}
            </button>
            <button onClick={openAddPanel} style={{ background: '#FF6B35', color: '#fff', border: 'none', padding: '8px 12px', borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
              + 추가
            </button>
          </div>
        </div>
      )}

      {/* 사이드바 (PC) / 리스트 오버레이 (모바일) */}
      <div style={{
        width: isMobile ? '100%' : 360,
        background: '#fff',
        borderRight: isMobile ? 'none' : '1px solid #e0e0e0',
        display: isMobile ? (showList ? 'flex' : 'none') : 'flex',
        flexDirection: 'column',
        position: isMobile ? 'absolute' : 'relative',
        top: isMobile ? 53 : 0,
        left: 0,
        bottom: 0,
        zIndex: isMobile ? 500 : 1
      }}>
        {/* 헤더 (PC만) */}
        {!isMobile && (
          <div style={{ padding: '20px', borderBottom: '1px solid #e0e0e0' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h1 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>🍚 15,000원 점심</h1>
              <div style={{ display: 'flex', gap: 6 }}>
                <button onClick={drawPicks} style={{ background: '#333', color: '#fff', border: 'none', padding: '8px 12px', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                  🎲 오늘 뭐 먹지?
                </button>
                <button onClick={openAddPanel} style={{ background: '#FF6B35', color: '#fff', border: 'none', padding: '8px 16px', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
                  + 추가
                </button>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 16, marginTop: 12, fontSize: 13, color: '#666', alignItems: 'center' }}>
              <span>전체 <strong style={{ color: '#FF6B35' }}>{stats.total}</strong>개</span>
              <input
                type="text"
                value={nickname}
                onChange={e => changeNickname(e.target.value)}
                placeholder="닉네임 (추천 개인화)"
                maxLength={20}
                style={{ flex: 1, padding: '6px 8px', border: '1px solid #e0e0e0', borderRadius: 6, fontSize: 12, outline: 'none' }}
              />
            </div>
          </div>
        )}

        {/* 필터 */}
        <div style={{ padding: '12px 20px', borderBottom: '1px solid #e0e0e0' }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              onClick={() => setFilter('all')}
              style={{
                padding: '6px 12px', border: '1px solid', borderRadius: 20, fontSize: 12, cursor: 'pointer',
                background: filter === 'all' ? '#FF6B35' : '#fff',
                borderColor: filter === 'all' ? '#FF6B35' : '#e0e0e0',
                color: filter === 'all' ? '#fff' : '#666',
                fontWeight: filter === 'all' ? 600 : 500
              }}
            >
              전체
            </button>
            {Object.entries(categories).map(([key, { emoji, label }]) => (
              <button
                key={key}
                onClick={() => setFilter(key)}
                style={{
                  padding: '6px 12px', border: '1px solid', borderRadius: 20, fontSize: 12, cursor: 'pointer',
                  background: filter === key ? '#FF6B35' : '#fff',
                  borderColor: filter === key ? '#FF6B35' : '#e0e0e0',
                  color: filter === key ? '#fff' : '#666',
                  fontWeight: filter === key ? 600 : 500
                }}
              >
                {emoji} {label}
              </button>
            ))}
          </div>
          <input
            type="text"
            placeholder="음식점, 메뉴 검색..."
            value={search}
            onChange={e => setSearch(e.target.value)}
            style={{ width: '100%', marginTop: 10, padding: '10px 12px', border: '1px solid #e0e0e0', borderRadius: 6, fontSize: 13, outline: 'none', boxSizing: 'border-box' }}
          />
          <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
            <span style={{ fontSize: 12, color: '#999', lineHeight: '28px' }}>정렬:</span>
            {[
              { key: 'name', label: '이름순' },
              { key: 'rating', label: '⭐ 별점순' },
              { key: 'price', label: '💰 가격순' }
            ].map(({ key, label }) => (
              <button
                key={key}
                onClick={() => setSortBy(key as 'name' | 'rating' | 'price')}
                style={{
                  padding: '4px 10px', border: '1px solid', borderRadius: 4, fontSize: 11, cursor: 'pointer',
                  background: sortBy === key ? '#333' : '#fff',
                  borderColor: sortBy === key ? '#333' : '#e0e0e0',
                  color: sortBy === key ? '#fff' : '#666'
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* 목록 */}
        <div style={{ flex: 1, overflowY: 'auto', padding: 8 }}>
          {loading ? (
            <div style={{ textAlign: 'center', padding: 40, color: '#999' }}>로딩 중...</div>
          ) : filteredPlaces.length === 0 ? (
            <div style={{ textAlign: 'center', padding: 40, color: '#999' }}>
              {search ? '검색 결과가 없습니다' : '음식점을 추가해보세요!'}
            </div>
          ) : (
            filteredPlaces.map(place => {
              const cat = categories[place.category] || categories.other;
              return (
                <div
                  key={place.id}
                  onClick={() => selectPlace(place)}
                  style={{
                    padding: 14, marginBottom: 8, border: '1px solid', borderRadius: 10, cursor: 'pointer',
                    borderColor: selectedId === place.id ? '#FF6B35' : '#e0e0e0',
                    background: selectedId === place.id ? '#FFF5F0' : '#fff',
                    position: 'relative'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 15, fontWeight: 600 }}>{place.name}</span>
                    <span style={{ fontSize: 11, background: '#FF6B35', color: '#fff', padding: '2px 8px', borderRadius: 4 }}>
                      {cat.emoji} {cat.label}
                    </span>
                    {place.price && place.price > 15000 && <span style={{ fontSize: 11, background: '#ff4444', color: '#fff', padding: '2px 6px', borderRadius: 4 }}>💸 15,000원 초과</span>}
                  </div>
                  <div style={{ display: 'flex', gap: 12, marginBottom: 4 }}>
                    {place.price && <span style={{ fontSize: 13, color: '#FF6B35', fontWeight: 700 }}>{formatPrice(place.price)}원</span>}
                    {ratingLabel(place) && <span style={{ fontSize: 13, color: '#FFB800' }}>{ratingLabel(place)}</span>}
                    {(place.visits?.length ?? 0) > 0 && <span style={{ fontSize: 12, color: '#999' }}>방문 {place.visits!.length}회</span>}
                  </div>
                  <div style={{ fontSize: 13, color: '#666' }}>{place.address || '-'}</div>
                  {place.menu && <div style={{ fontSize: 13, color: '#444', marginTop: 6, paddingTop: 6, borderTop: '1px dashed #e0e0e0' }}>🍴 {place.menu}</div>}
                  
                  <div style={{ position: 'absolute', top: 10, right: 10, display: 'flex', gap: 4 }}>
                    <button onClick={(e) => { e.stopPropagation(); openEditPanel(place); }} style={{ width: 26, height: 26, border: '1px solid #e0e0e0', background: '#fff', borderRadius: 6, cursor: 'pointer', fontSize: 12 }}>✎</button>
                    <button onClick={(e) => { e.stopPropagation(); deletePlace(place.id); }} style={{ width: 26, height: 26, border: '1px solid #e0e0e0', background: '#fff', borderRadius: 6, cursor: 'pointer', fontSize: 12 }}>×</button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* 지도 */}
      <div style={{ flex: 1, position: 'relative' }}>
        <div id="map" style={{ width: '100%', height: '100%' }} />

        {/* 오늘의 추천 */}
        {picks && (
          <div style={{
            position: 'absolute', top: 16, left: 16, right: 16, maxWidth: 400,
            background: '#fff', borderRadius: 16, padding: 16,
            boxShadow: '0 4px 20px rgba(0,0,0,0.15)', zIndex: 1001
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <span style={{ fontSize: 15, fontWeight: 700 }}>🎲 오늘의 추천{nickname ? ` · ${nickname}` : ''}</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button onClick={drawPicks} style={{ padding: '4px 10px', border: '1px solid #e0e0e0', background: '#fff', borderRadius: 6, fontSize: 12, cursor: 'pointer' }}>다시 뽑기</button>
                <button onClick={() => setPicks(null)} style={{ background: 'none', border: 'none', fontSize: 18, cursor: 'pointer', color: '#999' }}>×</button>
              </div>
            </div>
            {weather && WEATHER_TEXT[weather.condition] && (
              <div style={{ fontSize: 12, color: '#555', background: '#F0F6FF', padding: '6px 10px', borderRadius: 8, marginBottom: 8 }}>
                {WEATHER_TEXT[weather.condition]}
                {weather.temperature !== null && ` (${weather.temperature}°C)`}
              </div>
            )}
            {picks.map(({ place, reasons, candidate }) => {
              const cat = categories[place.category] || categories.other;
              return (
                <div
                  key={place.id}
                  onClick={() => (candidate ? panTo(place.lat, place.lng) : selectPlace(place))}
                  style={{ padding: '10px 12px', marginBottom: 6, border: '1px solid', borderColor: selectedId === place.id ? '#FF6B35' : '#eee', borderRadius: 10, cursor: 'pointer' }}
                >
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <span>{cat.emoji}</span>
                    <span style={{ fontSize: 14, fontWeight: 600 }}>{place.name}</span>
                    {place.price && <span style={{ fontSize: 12, color: '#FF6B35', fontWeight: 700 }}>{formatPrice(place.price)}원</span>}
                    {candidate && <span style={{ fontSize: 11, background: '#E8F5E9', color: '#2E7D32', padding: '2px 6px', borderRadius: 4 }}>🆕 새로 찾은 곳</span>}
                  </div>
                  {reasons.length > 0 && <div style={{ fontSize: 12, color: '#888', marginTop: 4 }}>{reasons.join(' · ')}</div>}
                  {candidate && (
                    <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
                      <a href={candidate.kakaoUrl} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} style={{ fontSize: 12, color: '#666' }}>카카오맵에서 보기</a>
                      <button onClick={e => { e.stopPropagation(); addFromCandidate(candidate); }} style={{ fontSize: 12, border: 'none', background: 'none', color: '#FF6B35', cursor: 'pointer', padding: 0 }}>+ 지도에 추가</button>
                    </div>
                  )}
                </div>
              );
            })}
            {!nickname && <div style={{ fontSize: 11, color: '#aaa', marginTop: 4 }}>닉네임을 정하면 최근에 먹은 곳을 빼고 추천합니다.</div>}
          </div>
        )}
        
        {/* 선택된 장소 팝업 */}
        {selectedPlace && (
          <div style={{
            position: 'absolute', bottom: 20, left: 20, right: 20,
            background: '#fff', borderRadius: 16, padding: 20,
            boxShadow: '0 4px 20px rgba(0,0,0,0.15)', maxWidth: 400,
            zIndex: 1000
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', marginBottom: 12 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 16, fontWeight: 600 }}>{selectedPlace.name}</span>
                  <span style={{ fontSize: 11, background: '#FF6B35', color: '#fff', padding: '2px 8px', borderRadius: 4 }}>
                    {categories[selectedPlace.category]?.emoji} {categories[selectedPlace.category]?.label}
                  </span>
                  {selectedPlace.price && selectedPlace.price > 15000 && <span style={{ fontSize: 11, background: '#ff4444', color: '#fff', padding: '2px 6px', borderRadius: 4 }}>💸 15,000원 초과</span>}
                </div>
                <div style={{ display: 'flex', gap: 12 }}>
                  {selectedPlace.price && <span style={{ fontSize: 14, color: '#FF6B35', fontWeight: 700 }}>{formatPrice(selectedPlace.price)}원</span>}
                  {ratingLabel(selectedPlace) && <span style={{ fontSize: 14, color: '#FFB800' }}>{ratingLabel(selectedPlace)}</span>}
                  <span style={{ fontSize: 13, color: '#999' }}>도보 약 {walkMinutes(selectedPlace)}분</span>
                </div>
              </div>
              <button onClick={() => setSelectedId(null)} style={{ background: 'none', border: 'none', fontSize: 20, cursor: 'pointer', color: '#999' }}>×</button>
            </div>
            
            <div style={{ fontSize: 13, color: '#666', marginBottom: 8 }}>📍 {selectedPlace.address}</div>

            {(selectedPlace.external?.google?.rating || selectedPlace.external?.naver || selectedPlace.external?.kakaoUrl || selectedOpen !== null) && (
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 12, color: '#777', marginBottom: 8 }}>
                {selectedOpen !== null && <span style={{ color: selectedOpen ? '#2E7D32' : '#C62828' }}>{selectedOpen ? '영업 중' : '영업 종료'}</span>}
                {selectedPlace.external?.google?.rating && (
                  <span>Google ★{selectedPlace.external.google.rating.toFixed(1)} ({selectedPlace.external.google.ratingCount.toLocaleString('ko-KR')})</span>
                )}
                {selectedPlace.external?.naver && <span>블로그 {selectedPlace.external.naver.blogCount.toLocaleString('ko-KR')}건</span>}
                {selectedPlace.external?.kakaoUrl && <a href={selectedPlace.external.kakaoUrl} target="_blank" rel="noreferrer" style={{ color: '#777' }}>카카오맵</a>}
              </div>
            )}
            
            {selectedPlace.menu && (
              <div style={{ background: '#f9f9f9', padding: 10, borderRadius: 8, marginBottom: 8 }}>
                <div style={{ fontSize: 12, color: '#999', marginBottom: 2 }}>대표 메뉴</div>
                <div style={{ fontSize: 13, color: '#444' }}>{selectedPlace.menu}</div>
              </div>
            )}
            
            {selectedPlace.memo && (
              <div style={{ fontSize: 13, color: '#666', fontStyle: 'italic', background: '#FFFBF0', padding: 8, borderRadius: 6, marginBottom: 12 }}>
                💬 {selectedPlace.memo}
              </div>
            )}

            {/* 방문 기록 · 내 평점 */}
            <div style={{ marginBottom: 12, padding: 10, background: '#F7F7F7', borderRadius: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                <span style={{ fontSize: 12, color: '#666' }}>오늘 다녀왔어요</span>
                <span style={{ fontSize: 12, color: '#999' }}>
                  {selectedVisits.length > 0 ? `방문 ${selectedVisits.length}회 · 👍 ${selectedUps} · 👎 ${selectedVisits.length - selectedUps}` : '아직 방문 기록 없음'}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button onClick={() => sendFeedback(selectedPlace, { verdict: 'up' })} style={{ flex: 1, padding: 8, border: '1px solid #e0e0e0', background: '#fff', borderRadius: 6, fontSize: 12, cursor: 'pointer' }}>👍 또 갈래요</button>
                <button onClick={() => sendFeedback(selectedPlace, { verdict: 'down' })} style={{ flex: 1, padding: 8, border: '1px solid #e0e0e0', background: '#fff', borderRadius: 6, fontSize: 12, cursor: 'pointer' }}>👎 별로였어요</button>
                <select
                  value={myRating ?? ''}
                  onChange={e => e.target.value && sendFeedback(selectedPlace, { score: parseInt(e.target.value) })}
                  style={{ padding: '0 6px', border: '1px solid #e0e0e0', borderRadius: 6, fontSize: 12 }}
                >
                  <option value="">내 평점</option>
                  {[5, 4, 3, 2, 1].map(n => <option key={n} value={n}>{'⭐'.repeat(n)}</option>)}
                </select>
              </div>
            </div>

            {/* 댓글 섹션 */}
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 12, color: '#999', marginBottom: 8 }}>댓글 {selectedPlace.comments?.length || 0}개</div>

              {/* 댓글 목록 */}
              {selectedPlace.comments && selectedPlace.comments.length > 0 && (
                <div style={{ maxHeight: 120, overflowY: 'auto', marginBottom: 8 }}>
                  {selectedPlace.comments.map(comment => (
                    <div key={comment.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', padding: '8px 0', borderBottom: '1px solid #f0f0f0' }}>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 13, color: '#333' }}>{comment.text}</div>
                        <div style={{ fontSize: 11, color: '#999', marginTop: 2 }}>
                          {new Date(comment.createdAt).toLocaleDateString('ko-KR')}
                        </div>
                      </div>
                      <button
                        onClick={() => deleteComment(selectedPlace, comment.id)}
                        style={{ background: 'none', border: 'none', color: '#999', cursor: 'pointer', fontSize: 12, padding: '0 4px' }}
                      >×</button>
                    </div>
                  ))}
                </div>
              )}

              {/* 댓글 입력 */}
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  type="text"
                  value={newComment}
                  onChange={e => setNewComment(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && addComment(selectedPlace)}
                  placeholder="댓글 입력..."
                  style={{ flex: 1, padding: '8px 10px', border: '1px solid #e0e0e0', borderRadius: 6, fontSize: 12, outline: 'none' }}
                />
                <button
                  onClick={() => addComment(selectedPlace)}
                  style={{ padding: '8px 12px', background: '#FF6B35', color: '#fff', border: 'none', borderRadius: 6, fontSize: 12, cursor: 'pointer' }}
                >등록</button>
              </div>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => openEditPanel(selectedPlace)} style={{ flex: 1, padding: 10, background: '#FF6B35', color: '#fff', border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>수정</button>
            </div>
          </div>
        )}
      </div>

      {/* 추가/수정 패널 */}
      {showPanel && (
        <div style={{
          position: 'fixed', top: 0, right: 0, width: isMobile ? '100%' : 400, height: '100%',
          background: '#fff', boxShadow: '-4px 0 20px rgba(0,0,0,0.1)', zIndex: 1000,
          display: 'flex', flexDirection: 'column'
        }}>
          <div style={{ padding: 20, borderBottom: '1px solid #e0e0e0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h2 style={{ margin: 0, fontSize: 16 }}>{editingPlace ? '✏️ 수정' : '🍚 추가'}</h2>
            <button onClick={() => setShowPanel(false)} style={{ background: 'none', border: 'none', fontSize: 24, cursor: 'pointer' }}>×</button>
          </div>
          <div style={{ flex: 1, padding: 20, overflowY: 'auto' }}>
            {/* 음식점 검색 */}
            <div style={{ marginBottom: 20, padding: 16, background: '#FFF5F0', borderRadius: 12 }}>
              <label style={{ display: 'block', fontSize: 13, marginBottom: 8, color: '#666', fontWeight: 600 }}>🔍 카카오에서 검색</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input 
                  type="text" 
                  value={form.name} 
                  onChange={e => setForm({ ...form, name: e.target.value })}
                  onKeyDown={e => e.key === 'Enter' && searchPlace()}
                  placeholder="음식점 이름 입력 후 검색" 
                  style={{ flex: 1, padding: '10px 12px', border: '1px solid #e0e0e0', borderRadius: 8, fontSize: 13, boxSizing: 'border-box' }} 
                />
                <button 
                  onClick={searchPlace} 
                  disabled={searching}
                  style={{ padding: '10px 16px', background: '#FF6B35', color: '#fff', border: 'none', borderRadius: 8, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap' }}
                >
                  {searching ? '검색중...' : '검색'}
                </button>
              </div>
              
              {/* 검색 결과 */}
              {searchResults.length > 0 && (
                <div style={{ marginTop: 12, background: '#fff', borderRadius: 8, border: '1px solid #e0e0e0', overflow: 'hidden' }}>
                  {searchResults.map((place, idx) => (
                    <div
                      key={idx}
                      onClick={() => selectSearchResult(place)}
                      style={{
                        padding: '12px',
                        borderBottom: idx < searchResults.length - 1 ? '1px solid #f0f0f0' : 'none',
                        cursor: 'pointer',
                        transition: 'background 0.2s'
                      }}
                      onMouseEnter={e => (e.currentTarget.style.background = '#f9f9f9')}
                      onMouseLeave={e => (e.currentTarget.style.background = '#fff')}
                    >
                      <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>{place.place_name}</div>
                      <div style={{ fontSize: 12, color: '#666' }}>{place.road_address_name || place.address_name}</div>
                      {place.phone && <div style={{ fontSize: 12, color: '#999', marginTop: 2 }}>📞 {place.phone}</div>}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* 자동 수집한 주변 후보 */}
            {!editingPlace && !form.lat && topCandidates.length > 0 && (
              <div style={{ marginBottom: 20 }}>
                <div style={{ fontSize: 13, marginBottom: 8, color: '#666', fontWeight: 600 }}>🆕 주변에서 찾은 후보</div>
                <div style={{ background: '#fff', borderRadius: 8, border: '1px solid #e0e0e0', overflow: 'hidden' }}>
                  {topCandidates.map((c, idx) => (
                    <div
                      key={c.kakaoId}
                      onClick={() => addFromCandidate(c)}
                      style={{ padding: 12, borderBottom: idx < topCandidates.length - 1 ? '1px solid #f0f0f0' : 'none', cursor: 'pointer' }}
                    >
                      <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 2 }}>
                        {(categories[c.category] || categories.other).emoji} {c.name}
                      </div>
                      <div style={{ fontSize: 12, color: '#888' }}>
                        {[
                          c.external?.google?.rating ? `Google ★${c.external.google.rating.toFixed(1)} (${c.external.google.ratingCount})` : null,
                          c.external?.naver ? `블로그 ${c.external.naver.blogCount.toLocaleString('ko-KR')}건` : null,
                          `도보 약 ${walkMinutes(c)}분`
                        ].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* 선택된 정보 표시 */}
            {form.lat && form.lng && (
              <div style={{ marginBottom: 16, padding: 12, background: '#E8F5E9', borderRadius: 8 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: '#2E7D32', marginBottom: 4 }}>✓ 선택됨</div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{form.name}</div>
                <div style={{ fontSize: 12, color: '#666' }}>{form.address}</div>
              </div>
            )}

            <div style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
              <div style={{ flex: 1 }}>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 6, color: '#666' }}>카테고리</label>
                <select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })} style={{ width: '100%', padding: '10px 12px', border: '1px solid #e0e0e0', borderRadius: 8, fontSize: 13 }}>
                  {Object.entries(categories).map(([key, val]) => (
                    <option key={key} value={key}>{val.emoji} {val.label}</option>
                  ))}
                </select>
              </div>
              <div style={{ flex: 1 }}>
                <label style={{ display: 'block', fontSize: 13, marginBottom: 6, color: '#666' }}>가격 (원)</label>
                <input type="text" value={form.price} onChange={e => setForm({ ...form, price: e.target.value })} placeholder="9,000" style={{ width: '100%', padding: '10px 12px', border: '1px solid #e0e0e0', borderRadius: 8, fontSize: 13, boxSizing: 'border-box' }} />
              </div>
            </div>
            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', fontSize: 13, marginBottom: 6, color: '#666' }}>대표 메뉴</label>
              <input type="text" value={form.menu} onChange={e => setForm({ ...form, menu: e.target.value })} placeholder="된장찌개, 제육볶음" style={{ width: '100%', padding: '10px 12px', border: '1px solid #e0e0e0', borderRadius: 8, fontSize: 13, boxSizing: 'border-box' }} />
            </div>
            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', fontSize: 13, marginBottom: 6, color: '#666' }}>평점</label>
              <select value={form.rating} onChange={e => setForm({ ...form, rating: e.target.value })} style={{ width: '100%', padding: '10px 12px', border: '1px solid #e0e0e0', borderRadius: 8, fontSize: 13 }}>
                <option value="">선택 안함</option>
                <option value="5">⭐⭐⭐⭐⭐ 최고!</option>
                <option value="4">⭐⭐⭐⭐ 맛있음</option>
                <option value="3">⭐⭐⭐ 평범</option>
                <option value="2">⭐⭐ 별로</option>
                <option value="1">⭐ 다신 안감</option>
              </select>
            </div>
            <div style={{ marginBottom: 16 }}>
              <label style={{ display: 'block', fontSize: 13, marginBottom: 6, color: '#666' }}>메모</label>
              <textarea value={form.memo} onChange={e => setForm({ ...form, memo: e.target.value })} rows={3} placeholder="웨이팅 있음, 주차 가능 등" style={{ width: '100%', padding: '10px 12px', border: '1px solid #e0e0e0', borderRadius: 8, fontSize: 13, resize: 'none', fontFamily: 'inherit', boxSizing: 'border-box' }} />
            </div>
          </div>
          <div style={{ padding: 16, borderTop: '1px solid #e0e0e0', display: 'flex', gap: 8 }}>
            <button onClick={() => setShowPanel(false)} style={{ flex: 1, padding: 12, border: '1px solid #e0e0e0', background: '#fff', borderRadius: 8, fontSize: 13, cursor: 'pointer' }}>취소</button>
            <button onClick={savePlace} style={{ flex: 1, padding: 12, border: 'none', background: '#FF6B35', color: '#fff', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>저장</button>
          </div>
        </div>
      )}
    </div>
  );
}
