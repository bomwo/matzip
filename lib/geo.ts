export interface LatLng {
  lat: number;
  lng: number;
}

// 지도 기본 중심(삼성역)과 같은 기준점
export const ORIGIN: LatLng = { lat: 37.5089, lng: 127.0634 };

export function distanceMeters(a: LatLng, b: LatLng): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// 직선거리에 골목 우회 계수 1.3, 분당 75m로 걷는다고 본다
export function walkMinutes(place: LatLng, origin: LatLng = ORIGIN): number {
  return Math.max(1, Math.round((distanceMeters(origin, place) * 1.3) / 75));
}
