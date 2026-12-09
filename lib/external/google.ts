import type { GoogleInfo, OpeningPeriod } from '../types.ts';
import { distanceMeters } from '../geo.ts';

// Google Places API (New) - Text Search
// https://developers.google.com/maps/documentation/places/web-service/text-search
const ENDPOINT = 'https://places.googleapis.com/v1/places:searchText';

// 요금은 요청한 필드 중 가장 비싼 등급으로 매겨진다. rating·userRatingCount는 Enterprise 등급이라
// reviews(Enterprise + Atmosphere)는 일부러 빼서 그 이상 올라가지 않게 한다.
const FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.location',
  'places.rating',
  'places.userRatingCount',
  'places.priceLevel',
  'places.regularOpeningHours',
].join(',');

// 이름으로 찾은 결과가 이보다 멀면 다른 가게로 본다
const MAX_MATCH_DISTANCE_M = 150;

interface GooglePlace {
  id: string;
  displayName?: { text: string };
  location?: { latitude: number; longitude: number };
  rating?: number;
  userRatingCount?: number;
  priceLevel?: string;
  regularOpeningHours?: { periods?: OpeningPeriod[] };
}

type FetchFn = typeof fetch;

export function pickMatch(places: GooglePlace[], lat: number, lng: number, now = new Date()): GoogleInfo | null {
  for (const p of places) {
    if (!p.location) continue;
    if (distanceMeters({ lat, lng }, { lat: p.location.latitude, lng: p.location.longitude }) > MAX_MATCH_DISTANCE_M) continue;
    return {
      placeId: p.id,
      rating: p.rating ?? null,
      ratingCount: p.userRatingCount ?? 0,
      priceLevel: p.priceLevel ?? null,
      openingPeriods: p.regularOpeningHours?.periods ?? null,
      fetchedAt: now.toISOString(),
    };
  }
  return null;
}

export async function lookupPlace(
  name: string,
  lat: number,
  lng: number,
  apiKey: string,
  fetchFn: FetchFn = fetch
): Promise<GoogleInfo | null> {
  const res = await fetchFn(ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': FIELD_MASK,
    },
    body: JSON.stringify({
      textQuery: name,
      languageCode: 'ko',
      regionCode: 'KR',
      pageSize: 3,
      locationBias: { circle: { center: { latitude: lat, longitude: lng }, radius: 300 } },
    }),
  });
  if (!res.ok) throw new Error(`Google Places search failed: ${res.status}`);
  const data: { places?: GooglePlace[] } = await res.json();
  return pickMatch(data.places ?? [], lat, lng);
}

// 주어진 시각(한국 시간)에 영업 중인지. 영업시간 정보가 없으면 null.
export function isOpenAt(periods: OpeningPeriod[] | null | undefined, at: Date): boolean | null {
  if (!periods || periods.length === 0) return null;
  // 24시간 영업은 close 없이 open(일 0:00) 하나만 온다
  if (periods.length === 1 && !periods[0].close) return true;
  const kst = new Date(at.getTime() + 9 * 3_600_000);
  const WEEK = 7 * 24 * 60;
  const nowMin = kst.getUTCDay() * 24 * 60 + kst.getUTCHours() * 60 + kst.getUTCMinutes();
  for (const p of periods) {
    if (!p.close) continue;
    const open = p.open.day * 24 * 60 + p.open.hour * 60 + p.open.minute;
    let close = p.close.day * 24 * 60 + p.close.hour * 60 + p.close.minute;
    if (close <= open) close += WEEK; // 토요일 밤 → 일요일 새벽처럼 주를 넘는 경우
    if ((nowMin >= open && nowMin < close) || (nowMin + WEEK >= open && nowMin + WEEK < close)) return true;
  }
  return false;
}
