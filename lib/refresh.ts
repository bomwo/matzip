import type { Candidate, ExternalInfo, Place } from './types.ts';
import { ORIGIN, distanceMeters } from './geo.ts';
import { collectRestaurants, rectAround, toCandidate, type KakaoDocument } from './external/kakao.ts';
import { lookupPlace } from './external/google.ts';
import { blogCount } from './external/naver.ts';

const DAY_MS = 86_400_000;
const GOOGLE_MAX_KEEP_DAYS = 30;

export interface RefreshEnv {
  KAKAO_REST_API_KEY?: string;
  GOOGLE_PLACES_API_KEY?: string;
  NAVER_CLIENT_ID?: string;
  NAVER_CLIENT_SECRET?: string;
  // 블로그 검색에 붙일 동네 이름
  AREA_NAME?: string;
  COLLECT_RADIUS_M?: string;
  GOOGLE_MAX_PER_RUN?: string;
  GOOGLE_REFRESH_DAYS?: string;
  NAVER_MAX_PER_RUN?: string;
  NAVER_REFRESH_DAYS?: string;
}

export interface RefreshReport {
  kakao: string;
  google: string;
  naver: string;
}

const num = (v: string | undefined, fallback: number) => {
  const n = v ? parseInt(v, 10) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

const normalize = (name: string) => name.replace(/\s+/g, '').replace(/점$/, '').toLowerCase();

// 직접 등록한 장소에 해당하는 카카오 장소 찾기 (가까우면서 이름이 같거나 포함)
export function matchKakao(place: Place, docs: KakaoDocument[]): KakaoDocument | null {
  const target = normalize(place.name);
  let best: { doc: KakaoDocument; dist: number } | null = null;
  for (const doc of docs) {
    const dist = distanceMeters(place, { lat: parseFloat(doc.y), lng: parseFloat(doc.x) });
    if (dist > 80) continue;
    const name = normalize(doc.place_name);
    if (!(name === target || name.includes(target) || target.includes(name))) continue;
    if (!best || dist < best.dist) best = { doc, dist };
  }
  return best?.doc ?? null;
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  });
  await Promise.all(workers);
}

const stale = (iso: string | undefined, days: number, now: Date) =>
  !iso || now.getTime() - Date.parse(iso) > days * DAY_MS;

// 외부 API로 후보를 모으고 장소·후보의 외부 정보를 채운다. 키가 없는 단계는 건너뛴다.
// 저장은 하지 않는다: 바뀐 places(외부 정보만)와 candidates를 돌려준다.
export async function refreshExternal(input: {
  places: Place[];
  candidates: Candidate[];
  env: RefreshEnv;
  now?: Date;
  fetchFn?: typeof fetch;
}): Promise<{ places: Place[]; candidates: Candidate[]; report: RefreshReport }> {
  const { env } = input;
  const now = input.now ?? new Date();
  const fetchFn = input.fetchFn ?? fetch;
  const places = input.places.map(p => ({ ...p, external: { ...p.external } as ExternalInfo }));
  let candidates = input.candidates.map(c => ({ ...c, external: { ...c.external } as ExternalInfo }));
  const report: RefreshReport = { kakao: 'skipped (no key)', google: 'skipped (no key)', naver: 'skipped (no key)' };

  // 1. 카카오: 반경 안 음식점을 모아 후보로. 이미 등록된 장소는 카카오 ID를 붙이고 후보에서 뺀다.
  if (env.KAKAO_REST_API_KEY) {
    try {
      const rect = rectAround(ORIGIN.lat, ORIGIN.lng, num(env.COLLECT_RADIUS_M, 1000));
      const docs = await collectRestaurants(rect, env.KAKAO_REST_API_KEY, { fetchFn });
      let linked = 0;
      for (const p of places) {
        if (p.external.kakaoId) continue;
        const doc = matchKakao(p, docs);
        if (!doc) continue;
        p.external.kakaoId = doc.id;
        p.external.kakaoUrl = doc.place_url;
        p.external.kakaoCategory = doc.category_name;
        linked++;
      }
      const taken = new Set(places.map(p => p.external.kakaoId).filter(Boolean));
      const previous = new Map(candidates.map(c => [c.kakaoId, c]));
      candidates = docs
        .filter(d => !taken.has(d.id))
        .map(d => {
          const fresh = toCandidate(d, now);
          const old = previous.get(d.id);
          // 이전에 모은 외부 정보와 처음 발견한 날은 유지
          return old
            ? { ...fresh, collectedAt: old.collectedAt, external: old.external }
            : { ...fresh, external: {} as ExternalInfo };
        });
      report.kakao = `collected ${docs.length}, linked ${linked} places, ${candidates.length} candidates`;
    } catch (error) {
      report.kakao = `error: ${(error as Error).message}`;
    }
  }

  // 2. 네이버 블로그 언급 수: 싸고 한도가 넉넉해서 후보까지 채운다
  if (env.NAVER_CLIENT_ID && env.NAVER_CLIENT_SECRET) {
    const days = num(env.NAVER_REFRESH_DAYS, 7);
    const area = env.AREA_NAME || '삼성역';
    const targets = [...places, ...candidates]
      .filter(t => stale(t.external!.naver?.fetchedAt, days, now))
      .slice(0, num(env.NAVER_MAX_PER_RUN, 300));
    let done = 0;
    let failed = 0;
    await mapLimit(targets, 5, async t => {
      try {
        const count = await blogCount(t.name, area, env.NAVER_CLIENT_ID!, env.NAVER_CLIENT_SECRET!, fetchFn);
        t.external!.naver = { blogCount: count, fetchedAt: now.toISOString() };
        done++;
      } catch {
        failed++;
      }
    });
    report.naver = `updated ${done}, failed ${failed}`;
  }

  // 3. 구글 평점·영업시간: 유료라 한 번에 조금씩. 직접 등록한 장소 → 블로그 후기 많은 후보 순.
  //    구글 약관상 장소 정보는 30일 넘게 보관하지 않으므로, 갱신 못 한 오래된 정보는 먼저 지운다.
  for (const t of [...places, ...candidates]) {
    if (t.external!.googleCheckedAt && stale(t.external!.googleCheckedAt, GOOGLE_MAX_KEEP_DAYS, now)) {
      delete t.external!.google;
      delete t.external!.googleCheckedAt;
    }
  }
  if (env.GOOGLE_PLACES_API_KEY) {
    const days = Math.min(num(env.GOOGLE_REFRESH_DAYS, 14), GOOGLE_MAX_KEEP_DAYS - 1);
    const max = num(env.GOOGLE_MAX_PER_RUN, 15);
    const byBlogs = [...candidates].sort(
      (a, b) => (b.external?.naver?.blogCount ?? 0) - (a.external?.naver?.blogCount ?? 0)
    );
    const targets = [...places, ...byBlogs]
      .filter(t => stale(t.external!.googleCheckedAt, days, now))
      .slice(0, max);
    let found = 0;
    let missing = 0;
    let failed = 0;
    await mapLimit(targets, 3, async t => {
      try {
        const info = await lookupPlace(t.name, t.lat, t.lng, env.GOOGLE_PLACES_API_KEY!, fetchFn);
        t.external!.google = info;
        t.external!.googleCheckedAt = now.toISOString();
        if (info) found++;
        else missing++;
      } catch {
        failed++;
      }
    });
    report.google = `found ${found}, not found ${missing}, failed ${failed}`;
  }

  return { places, candidates, report };
}

// 크론이 도는 동안 사람들이 남긴 피드백을 덮어쓰지 않게, 최신 목록에 외부 정보만 옮겨 넣는다
export function mergeExternal(latest: Place[], refreshed: Place[]): Place[] {
  const byId = new Map(refreshed.map(p => [p.id, p.external]));
  return latest.map(p => (byId.has(p.id) ? { ...p, external: { ...p.external, ...byId.get(p.id) } } : p));
}
