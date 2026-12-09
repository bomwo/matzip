import type { Candidate } from '../types.ts';

// 카카오 로컬 REST API - 카테고리로 장소 검색
// https://developers.kakao.com/docs/latest/ko/local/dev-guide#search-by-category
const ENDPOINT = 'https://dapi.kakao.com/v2/local/search/category.json';
const PAGE_SIZE = 15;
const MAX_PAGES = 3; // 한 검색에서 최대 45개(15 x 3)까지만 볼 수 있다

export interface KakaoDocument {
  id: string;
  place_name: string;
  category_name: string;
  category_group_code: string;
  phone: string;
  address_name: string;
  road_address_name: string;
  x: string; // 경도
  y: string; // 위도
  place_url: string;
}

interface KakaoResponse {
  meta: { total_count: number; pageable_count: number; is_end: boolean };
  documents: KakaoDocument[];
}

// [서, 남, 동, 북] = [minLng, minLat, maxLng, maxLat]
export type Rect = [number, number, number, number];

type FetchFn = typeof fetch;

// 카카오 category_name("음식점 > 한식 > 육류,고기")을 앱 카테고리로
export function mapKakaoCategory(categoryName: string): string {
  const parts = categoryName.split('>').map(s => s.trim());
  const main = parts[1] ?? '';
  const sub = parts.slice(1).join(' ');
  if (/뷔페/.test(sub)) return 'buffet';
  if (/샐러드/.test(sub)) return 'salad';
  if (/패스트푸드|햄버거/.test(sub)) return 'fastfood';
  if (/카페|디저트|제과|베이커리/.test(sub)) return 'cafe';
  if (/술집|호프|이자카야|포장마차|와인|칵테일/.test(sub)) return 'company';
  switch (main) {
    case '한식':
      return 'korean';
    case '일식':
      return 'japanese';
    case '중식':
      return 'chinese';
    case '양식':
      return 'western';
    case '아시아음식':
      return 'asian';
    default:
      return 'other';
  }
}

export function toCandidate(doc: KakaoDocument, now = new Date()): Candidate {
  return {
    kakaoId: doc.id,
    name: doc.place_name,
    category: mapKakaoCategory(doc.category_name),
    kakaoCategory: doc.category_name,
    address: doc.road_address_name || doc.address_name,
    phone: doc.phone,
    lat: parseFloat(doc.y),
    lng: parseFloat(doc.x),
    kakaoUrl: doc.place_url,
    collectedAt: now.toISOString(),
  };
}

// 중심점과 반경(m)을 감싸는 사각형
export function rectAround(lat: number, lng: number, radiusM: number): Rect {
  const dLat = radiusM / 111_320;
  const dLng = radiusM / (111_320 * Math.cos((lat * Math.PI) / 180));
  return [lng - dLng, lat - dLat, lng + dLng, lat + dLat];
}

function splitRect([w, s, e, n]: Rect): Rect[] {
  const midX = (w + e) / 2;
  const midY = (s + n) / 2;
  return [
    [w, s, midX, midY],
    [midX, s, e, midY],
    [w, midY, midX, n],
    [midX, midY, e, n],
  ];
}

async function searchRect(rect: Rect, page: number, apiKey: string, fetchFn: FetchFn): Promise<KakaoResponse> {
  const params = new URLSearchParams({
    category_group_code: 'FD6',
    rect: rect.join(','),
    page: String(page),
    size: String(PAGE_SIZE),
  });
  const res = await fetchFn(`${ENDPOINT}?${params}`, {
    headers: { Authorization: `KakaoAK ${apiKey}` },
  });
  if (!res.ok) throw new Error(`Kakao local search failed: ${res.status}`);
  return res.json();
}

// 사각형 안 음식점을 모두 모은다. 45개가 넘으면 4등분해서 다시 찾는다.
export async function collectRestaurants(
  rect: Rect,
  apiKey: string,
  opts: { fetchFn?: FetchFn; maxDepth?: number; maxRequests?: number } = {}
): Promise<KakaoDocument[]> {
  const fetchFn = opts.fetchFn ?? fetch;
  const maxDepth = opts.maxDepth ?? 5;
  const budget = { left: opts.maxRequests ?? 300 };
  const found = new Map<string, KakaoDocument>();

  async function visit(r: Rect, depth: number): Promise<void> {
    if (budget.left <= 0) return;
    budget.left--;
    const first = await searchRect(r, 1, apiKey, fetchFn);
    if (first.meta.total_count > first.meta.pageable_count && depth < maxDepth) {
      for (const sub of splitRect(r)) await visit(sub, depth + 1);
      return;
    }
    first.documents.forEach(d => found.set(d.id, d));
    let meta = first.meta;
    for (let page = 2; page <= MAX_PAGES && !meta.is_end && budget.left > 0; page++) {
      budget.left--;
      const next = await searchRect(r, page, apiKey, fetchFn);
      next.documents.forEach(d => found.set(d.id, d));
      meta = next.meta;
    }
  }

  await visit(rect, 0);
  return Array.from(found.values());
}
