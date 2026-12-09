export interface Comment {
  id: string;
  text: string;
  createdAt: string;
}

// 한 사람이 한 번 다녀온 기록
export interface Visit {
  id: string;
  nickname: string;
  verdict: 'up' | 'down';
  createdAt: string;
}

// 한 사람당 하나만 유지되는 평점 (다시 매기면 덮어씀)
export interface Rating {
  nickname: string;
  score: number;
  updatedAt: string;
}

export interface Place {
  id: string;
  name: string;
  category: string;
  price: number | null;
  menu: string;
  address: string;
  lat: number;
  lng: number;
  // 등록할 때 매긴 평점. 집계에서는 한 표로 센다.
  rating: number | null;
  memo: string;
  visited: boolean;
  createdAt: string;
  comments?: Comment[];
  visits?: Visit[];
  ratings?: Rating[];
  external?: ExternalInfo;
}

// 외부 API에서 모은 정보. 크론이 채우고, 없으면 추천에서 무시한다.
export interface GoogleInfo {
  placeId: string;
  rating: number | null;
  ratingCount: number;
  priceLevel: string | null;
  // regularOpeningHours.periods 그대로 (day: 0=일요일)
  openingPeriods: OpeningPeriod[] | null;
  fetchedAt: string;
}

export interface OpeningPeriod {
  open: { day: number; hour: number; minute: number };
  close?: { day: number; hour: number; minute: number };
}

export interface NaverInfo {
  blogCount: number;
  fetchedAt: string;
}

export interface ExternalInfo {
  kakaoId?: string;
  kakaoUrl?: string;
  kakaoCategory?: string;
  google?: GoogleInfo | null; // null = 찾아봤지만 못 찾음
  googleCheckedAt?: string;
  naver?: NaverInfo;
}

// 카카오 로컬로 자동 수집한, 아직 지도에 안 올라간 식당
export interface Candidate {
  kakaoId: string;
  name: string;
  category: string;
  kakaoCategory: string;
  address: string;
  phone: string;
  lat: number;
  lng: number;
  kakaoUrl: string;
  collectedAt: string;
  external?: ExternalInfo;
}

export interface Weather {
  // 기준 시각(점심 12시) 예보
  forecastFor: string;
  temperature: number | null;
  precipitationType: number; // PTY: 0 없음, 1 비, 2 비/눈, 3 눈, 4 소나기
  precipitationProbability: number | null; // POP %
  condition: 'rainy' | 'cold' | 'hot' | 'clear';
}
