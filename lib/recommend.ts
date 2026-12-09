import type { Place } from './types.ts';

// 지도 기본 중심(삼성역)과 같은 기준점
export const ORIGIN = { lat: 37.5089, lng: 127.0634 };

// 점심 한 끼 추천에서 빼는 카테고리
export const NON_LUNCH_CATEGORIES = new Set(['cafe', 'dujjeonku', 'company']);

const DAY_MS = 86_400_000;
const PRIOR_RATING = 3.5; // 평점이 없거나 적을 때 기대하는 기본값
const PRIOR_WEIGHT = 2; // 기본값을 몇 표만큼 믿을지

export interface RatingStats {
  avg: number | null;
  count: number;
}

export function ratingStats(place: Place): RatingStats {
  const scores = (place.ratings ?? []).map(r => r.score);
  if (place.rating) scores.push(place.rating);
  if (scores.length === 0) return { avg: null, count: 0 };
  const sum = scores.reduce((a, b) => a + b, 0);
  return { avg: sum / scores.length, count: scores.length };
}

// 직선거리에 골목 우회 계수 1.3, 분당 75m로 걷는다고 본다
export function walkMinutes(place: Pick<Place, 'lat' | 'lng'>, origin = ORIGIN): number {
  const R = 6_371_000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(place.lat - origin.lat);
  const dLng = toRad(place.lng - origin.lng);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(origin.lat)) * Math.cos(toRad(place.lat)) * Math.sin(dLng / 2) ** 2;
  const meters = 2 * R * Math.asin(Math.sqrt(a));
  return Math.max(1, Math.round((meters * 1.3) / 75));
}

export interface Scored {
  place: Place;
  score: number;
  reasons: string[];
}

export interface RecommendOptions {
  nickname?: string;
  now?: Date;
  count?: number;
  random?: () => number;
  // 낮을수록 점수 높은 곳만, 높을수록 골고루 뽑는다
  temperature?: number;
}

// 최근 days일 안에 이 사람이 먹은 카테고리
export function recentCategories(places: Place[], nickname: string, now: Date, days = 3): Set<string> {
  const since = now.getTime() - days * DAY_MS;
  const cats = new Set<string>();
  for (const p of places) {
    if ((p.visits ?? []).some(v => v.nickname === nickname && Date.parse(v.createdAt) >= since)) {
      cats.add(p.category);
    }
  }
  return cats;
}

export function scorePlace(place: Place, opts: { nickname?: string; now?: Date; recentCats?: Set<string> } = {}): Scored {
  const now = opts.now ?? new Date();
  const reasons: string[] = [];

  // 1. 평점: 표가 적으면 기본값 쪽으로 당긴다 (베이지안 평균)
  const { avg, count } = ratingStats(place);
  const bayes = (PRIOR_RATING * PRIOR_WEIGHT + (avg ?? 0) * count) / (PRIOR_WEIGHT + count);
  let score = (bayes - 1) / 4;
  if (avg !== null && count >= 2 && avg >= 4) reasons.push(`평점 ${avg.toFixed(1)} (${count}명)`);

  // 2. 다녀온 사람들의 👍/👎
  const visits = place.visits ?? [];
  const ups = visits.filter(v => v.verdict === 'up').length;
  const downs = visits.length - ups;
  if (visits.length > 0) {
    const love = (ups + 1) / (visits.length + 2);
    score += (love - 0.5) * 0.6;
    if (ups >= 2 && love >= 0.7) reasons.push(`👍 ${ups} · 👎 ${downs}`);
  } else {
    score += 0.1;
    reasons.push('아직 아무도 안 가본 곳');
  }

  // 3. 내가 최근에 간 곳·먹은 카테고리는 뒤로
  if (opts.nickname) {
    const mine = visits.filter(v => v.nickname === opts.nickname).map(v => Date.parse(v.createdAt));
    if (mine.length > 0) {
      const days = (now.getTime() - Math.max(...mine)) / DAY_MS;
      if (days < 7) score -= 0.6 * (1 - days / 7);
    }
    if (opts.recentCats?.has(place.category)) score -= 0.25;
  }

  // 4. 거리
  const minutes = walkMinutes(place);
  score -= Math.max(0, minutes - 5) * 0.02;
  if (minutes <= 5) reasons.push(`도보 약 ${minutes}분`);

  // 5. 예산 초과
  if (place.price && place.price > 15000) score -= 0.15;

  return { place, score, reasons };
}

// 점수가 높을수록 잘 뽑히되 매번 같은 곳만 나오지 않게 가중 추첨하고, 카테고리는 겹치지 않게 고른다
export function recommend(places: Place[], opts: RecommendOptions = {}): Scored[] {
  const now = opts.now ?? new Date();
  const count = opts.count ?? 3;
  const random = opts.random ?? Math.random;
  const temperature = opts.temperature ?? 0.15;
  const recentCats = opts.nickname ? recentCategories(places, opts.nickname, now) : undefined;

  const pool = places
    .filter(p => !NON_LUNCH_CATEGORIES.has(p.category))
    .map(p => scorePlace(p, { nickname: opts.nickname, now, recentCats }));

  const picked: Scored[] = [];
  const usedCats = new Set<string>();
  while (picked.length < count && pool.length > 0) {
    const fresh = pool.filter(s => !usedCats.has(s.place.category));
    const candidates = fresh.length > 0 ? fresh : pool;
    const maxScore = Math.max(...candidates.map(c => c.score));
    const weights = candidates.map(c => Math.exp((c.score - maxScore) / temperature));
    const total = weights.reduce((a, b) => a + b, 0);
    let r = random() * total;
    let idx = 0;
    while (idx < candidates.length - 1 && r >= weights[idx]) {
      r -= weights[idx];
      idx++;
    }
    const choice = candidates[idx];
    picked.push(choice);
    usedCats.add(choice.place.category);
    pool.splice(pool.indexOf(choice), 1);
  }
  return picked;
}
