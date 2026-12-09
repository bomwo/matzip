import type { Candidate, Place, Weather } from './types.ts';
import { ORIGIN, walkMinutes } from './geo.ts';
import { isOpenAt } from './external/google.ts';

export { ORIGIN, walkMinutes };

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

export interface Scored {
  place: Place;
  score: number;
  reasons: string[];
  // 자동 수집 후보에서 뽑혔으면 원본 후보
  candidate?: Candidate;
}

// 비·추위에 끌리는 메뉴, 더위에 끌리는 메뉴
const WARM_FOOD = /국|탕|찌개|전골|칼국수|수제비|라멘|라면|우동|짬뽕|쌀국수|샤브|훠궈|마라|해장|순대|곰탕|설렁탕|국밥/;
const COOL_FOOD = /냉면|콩국수|메밀|모밀|물회|소바|냉모밀|샐러드|포케|빙수/;

// 외부 평점은 이만큼의 표로 쳐서 기본값 대신 쓴다
const GOOGLE_PRIOR_WEIGHT = 3;
const GOOGLE_MIN_COUNT = 10;

export interface RecommendOptions {
  nickname?: string;
  now?: Date;
  count?: number;
  random?: () => number;
  // 낮을수록 점수 높은 곳만, 높을수록 골고루 뽑는다
  temperature?: number;
  weather?: Weather | null;
  // 자동 수집한 후보. 주면 결과 중 exploreSlots 자리까지 후보에서 뽑는다.
  candidates?: Candidate[];
  exploreSlots?: number;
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

export function scorePlace(
  place: Place,
  opts: { nickname?: string; now?: Date; recentCats?: Set<string>; weather?: Weather | null } = {}
): Scored {
  const now = opts.now ?? new Date();
  const reasons: string[] = [];
  const google = place.external?.google;
  const naver = place.external?.naver;

  // 1. 평점: 표가 적으면 기본값 쪽으로 당긴다 (베이지안 평균).
  //    구글 평점이 충분히 쌓였으면 그걸 기본값으로 쓴다.
  const { avg, count } = ratingStats(place);
  const useGoogle = !!google?.rating && google.ratingCount >= GOOGLE_MIN_COUNT;
  const prior = useGoogle ? google!.rating! : PRIOR_RATING;
  const priorWeight = useGoogle ? GOOGLE_PRIOR_WEIGHT : PRIOR_WEIGHT;
  const bayes = (prior * priorWeight + (avg ?? 0) * count) / (priorWeight + count);
  let score = (bayes - 1) / 4;
  if (avg !== null && count >= 2 && avg >= 4) reasons.push(`평점 ${avg.toFixed(1)} (${count}명)`);
  if (useGoogle && google!.rating! >= 4.2 && google!.ratingCount >= 50) {
    reasons.push(`구글 ★${google!.rating!.toFixed(1)} (${google!.ratingCount.toLocaleString('ko-KR')})`);
  }

  // 1-1. 블로그 언급 수: 로그로 눌러서 작은 가산점만 준다 (1만 건이면 +0.1)
  if (naver && naver.blogCount > 0) {
    score += Math.min(0.1, Math.log10(1 + naver.blogCount) / 40);
    if (naver.blogCount >= 300) reasons.push(`블로그 후기 ${naver.blogCount.toLocaleString('ko-KR')}건`);
  }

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

  // 4. 거리: 비 오거나 추우면 먼 곳을 더 싫어한다
  const condition = opts.weather?.condition ?? 'clear';
  const minutes = walkMinutes(place);
  if (condition === 'rainy' || condition === 'cold') {
    score -= Math.max(0, minutes - 3) * 0.05;
  } else if (condition === 'hot') {
    score -= Math.max(0, minutes - 4) * 0.03;
  } else {
    score -= Math.max(0, minutes - 5) * 0.02;
  }
  if (minutes <= 5) reasons.push(`도보 약 ${minutes}분`);

  // 4-1. 날씨에 맞는 메뉴
  const text = `${place.name} ${place.menu} ${place.external?.kakaoCategory ?? ''}`;
  if ((condition === 'rainy' || condition === 'cold') && WARM_FOOD.test(text)) {
    score += 0.15;
    reasons.push(condition === 'rainy' ? '☔ 비 오는 날 따뜻한 국물' : '🥶 추운 날 따뜻한 국물');
  } else if (condition === 'hot' && !WARM_FOOD.test(text) && (COOL_FOOD.test(text) || place.category === 'salad')) {
    score += 0.15;
    reasons.push('🥵 더운 날 시원한 메뉴');
  }

  // 5. 예산 초과
  if (place.price && place.price > 15000) score -= 0.15;

  return { place, score, reasons };
}

// 점수가 높을수록 잘 뽑히되 매번 같은 곳만 나오지 않게 가중 추첨하고, 카테고리는 겹치지 않게 고른다
// 자동 수집 후보를 추천에 넣을 수 있는 모양으로 바꾼다
export function candidateToPlace(c: Candidate): Place {
  return {
    id: `kakao_${c.kakaoId}`,
    name: c.name,
    category: c.category,
    price: null,
    menu: '',
    address: c.address,
    lat: c.lat,
    lng: c.lng,
    rating: null,
    memo: '',
    visited: false,
    createdAt: c.collectedAt,
    external: { ...c.external, kakaoId: c.kakaoId, kakaoUrl: c.kakaoUrl, kakaoCategory: c.kakaoCategory },
  };
}

// 후보 중 근거(구글 리뷰나 블로그 후기)가 있는 곳만 추천에 섞는다
export function hasEvidence(c: Candidate): boolean {
  const g = c.external?.google;
  const blogs = c.external?.naver?.blogCount ?? 0;
  return (!!g?.rating && g.ratingCount >= 20 && g.rating >= 3.8) || blogs >= 30;
}

function weightedPick(candidates: Scored[], temperature: number, random: () => number): Scored {
  const maxScore = Math.max(...candidates.map(c => c.score));
  const weights = candidates.map(c => Math.exp((c.score - maxScore) / temperature));
  const total = weights.reduce((a, b) => a + b, 0);
  let r = random() * total;
  let idx = 0;
  while (idx < candidates.length - 1 && r >= weights[idx]) {
    r -= weights[idx];
    idx++;
  }
  return candidates[idx];
}

// 점수가 높을수록 잘 뽑히되 매번 같은 곳만 나오지 않게 가중 추첨하고, 카테고리는 겹치지 않게 고른다
export function recommend(places: Place[], opts: RecommendOptions = {}): Scored[] {
  const now = opts.now ?? new Date();
  const count = opts.count ?? 3;
  const random = opts.random ?? Math.random;
  const temperature = opts.temperature ?? 0.15;
  const recentCats = opts.nickname ? recentCategories(places, opts.nickname, now) : undefined;
  const scoreOpts = { nickname: opts.nickname, now, recentCats, weather: opts.weather };
  // 영업시간 정보가 있고 지금 닫혀 있으면 뺀다
  const lunchable = (p: Place) =>
    !NON_LUNCH_CATEGORIES.has(p.category) && isOpenAt(p.external?.google?.openingPeriods, now) !== false;

  const pool: Scored[] = places.filter(lunchable).map(p => scorePlace(p, scoreOpts));
  const candidatePool: Scored[] = (opts.candidates ?? [])
    .filter(hasEvidence)
    .map(c => ({ ...scorePlace(candidateToPlace(c), scoreOpts), candidate: c }))
    .filter(s => lunchable(s.place));
  let exploreLeft = Math.min(opts.exploreSlots ?? 1, candidatePool.length);

  const picked: Scored[] = [];
  const usedCats = new Set<string>();
  while (picked.length < count && (pool.length > 0 || candidatePool.length > 0)) {
    // 후보 자리는 마지막 칸부터 채운다 (검증된 곳이 먼저 보이게)
    const useCandidate = exploreLeft > 0 && (count - picked.length <= exploreLeft || pool.length === 0);
    const source = useCandidate ? candidatePool : pool;
    if (source.length === 0) break;
    const fresh = source.filter(s => !usedCats.has(s.place.category));
    const choice = weightedPick(fresh.length > 0 ? fresh : source, temperature, random);
    picked.push(choice);
    usedCats.add(choice.place.category);
    source.splice(source.indexOf(choice), 1);
    if (useCandidate) exploreLeft--;
  }
  return picked;
}
