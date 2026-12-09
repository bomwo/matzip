import { NextRequest, NextResponse } from 'next/server';
import { getCandidates, getPlaces, setCandidates, setPlaces } from '@/lib/store';
import type { Place } from '@/lib/types';

// GET - 전체 목록 조회
export async function GET() {
  try {
    const places = await getPlaces();
    return NextResponse.json(places);
  } catch (error) {
    console.error('GET error:', error);
    return NextResponse.json([]);
  }
}

// POST - 새 장소 추가
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const places = await getPlaces();

    const kakaoId = typeof body.kakaoId === 'string' && body.kakaoId ? body.kakaoId : undefined;

    // 중복 체크 (같은 카카오 장소, 또는 같은 이름 + 같은 주소)
    const duplicate = places.find(p =>
      (kakaoId && p.external?.kakaoId === kakaoId) ||
      (p.name === body.name && p.address === body.address)
    );
    if (duplicate) {
      return NextResponse.json({ error: 'Duplicate place', existing: duplicate }, { status: 409 });
    }

    const newPlace: Place = {
      id: `place_${Date.now()}`,
      name: body.name,
      category: body.category || 'other',
      price: body.price || null,
      menu: body.menu || '',
      address: body.address || '',
      lat: body.lat,
      lng: body.lng,
      rating: body.rating || null,
      memo: body.memo || '',
      visited: false,
      createdAt: new Date().toISOString()
    };

    // 카카오에서 고른 장소면 ID를 남기고, 자동 수집 후보였다면 모아둔 외부 정보를 옮긴 뒤 후보에서 뺀다
    let candidates: Awaited<ReturnType<typeof getCandidates>> | null = null;
    if (kakaoId) {
      candidates = await getCandidates();
      const candidate = candidates.find(c => c.kakaoId === kakaoId);
      newPlace.external = {
        ...candidate?.external,
        kakaoId,
        kakaoUrl: typeof body.kakaoUrl === 'string' ? body.kakaoUrl : candidate?.kakaoUrl,
        kakaoCategory: typeof body.kakaoCategory === 'string' ? body.kakaoCategory : candidate?.kakaoCategory
      };
    }

    places.push(newPlace);
    await setPlaces(places);
    if (candidates?.some(c => c.kakaoId === kakaoId)) {
      await setCandidates(candidates.filter(c => c.kakaoId !== kakaoId));
    }

    return NextResponse.json(newPlace);
  } catch (error) {
    console.error('POST error:', error);
    return NextResponse.json({ error: 'Failed to create' }, { status: 500 });
  }
}

// PUT - 장소 수정
export async function PUT(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    
    if (!id) {
      return NextResponse.json({ error: 'ID required' }, { status: 400 });
    }
    
    const body = await request.json();
    const places = await getPlaces();
    
    const index = places.findIndex(p => p.id === id);
    if (index === -1) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    
    places[index] = {
      ...places[index],
      name: body.name ?? places[index].name,
      category: body.category ?? places[index].category,
      price: body.price !== undefined ? body.price : places[index].price,
      menu: body.menu ?? places[index].menu,
      address: body.address ?? places[index].address,
      lat: body.lat ?? places[index].lat,
      lng: body.lng ?? places[index].lng,
      rating: body.rating !== undefined ? body.rating : places[index].rating,
      memo: body.memo ?? places[index].memo,
      visited: body.visited !== undefined ? body.visited : places[index].visited,
      comments: body.comments !== undefined ? body.comments : places[index].comments
    };
    
    await setPlaces(places);
    
    return NextResponse.json(places[index]);
  } catch (error) {
    console.error('PUT error:', error);
    return NextResponse.json({ error: 'Failed to update' }, { status: 500 });
  }
}

// DELETE - 장소 삭제
export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    
    if (!id) {
      return NextResponse.json({ error: 'ID required' }, { status: 400 });
    }
    
    const places = await getPlaces();
    const filtered = places.filter(p => p.id !== id);
    
    await setPlaces(filtered);
    
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('DELETE error:', error);
    return NextResponse.json({ error: 'Failed to delete' }, { status: 500 });
  }
}
