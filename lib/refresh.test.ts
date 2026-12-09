import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchKakao, mergeExternal, refreshExternal } from './refresh.ts';
import { ORIGIN } from './geo.ts';
import type { Place } from './types.ts';

const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

const place = (id: string, name: string, dLat = 0): Place => ({
  id, name, category: 'korean', price: 9000, menu: '', address: '',
  lat: ORIGIN.lat + dLat, lng: ORIGIN.lng, rating: null, memo: '', visited: false, createdAt: '2026-01-01T00:00:00Z',
});

const doc = (id: string, name: string, dLat = 0) => ({
  id, place_name: name, category_name: '음식점 > 한식 > 국밥', category_group_code: 'FD6', phone: '',
  address_name: '', road_address_name: '', x: String(ORIGIN.lng), y: String(ORIGIN.lat + dLat),
  place_url: `http://place.map.kakao.com/${id}`,
});

// URL로 어느 API인지 보고 가짜 응답을 준다
function fakeApis(kakaoDocs: ReturnType<typeof doc>[], calls: Record<string, number>) {
  return (async (url: string) => {
    const host = new URL(url).host;
    calls[host] = (calls[host] ?? 0) + 1;
    if (host === 'dapi.kakao.com') {
      return json({ meta: { total_count: kakaoDocs.length, pageable_count: kakaoDocs.length, is_end: true }, documents: kakaoDocs });
    }
    if (host === 'openapi.naver.com') return json({ total: 500 });
    if (host === 'places.googleapis.com') {
      return json({ places: [{ id: 'g', location: { latitude: ORIGIN.lat, longitude: ORIGIN.lng }, rating: 4.4, userRatingCount: 300 }] });
    }
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;
}

test('키가 하나도 없으면 아무 API도 부르지 않는다', async () => {
  const calls: Record<string, number> = {};
  const r = await refreshExternal({ places: [place('p1', '국밥집')], candidates: [], env: {}, fetchFn: fakeApis([], calls) });
  assert.deepEqual(calls, {});
  assert.match(r.report.kakao, /skipped/);
});

test('카카오로 모은 곳 중 이미 등록된 곳은 ID를 붙이고 후보에서 뺀다', async () => {
  const calls: Record<string, number> = {};
  const docs = [doc('k1', '국밥집 삼성점', 0.0001), doc('k2', '새로운집', 0.002)];
  const r = await refreshExternal({
    places: [place('p1', '국밥집')],
    candidates: [],
    env: { KAKAO_REST_API_KEY: 'k' },
    fetchFn: fakeApis(docs, calls),
  });
  assert.equal(r.places[0].external?.kakaoId, 'k1');
  assert.deepEqual(r.candidates.map(c => c.kakaoId), ['k2']);
});

test('이름이 달라도 멀거나, 가까워도 이름이 다르면 같은 곳으로 보지 않는다', () => {
  assert.equal(matchKakao(place('p', '국밥집'), [doc('a', '국밥집', 0.01)]), null);
  assert.equal(matchKakao(place('p', '국밥집'), [doc('a', '파스타집')]), null);
  assert.equal(matchKakao(place('p', '국밥집'), [doc('a', '국밥집 본점')])?.id, 'a');
});

test('구글은 한 번에 정해진 수만, 등록한 장소부터 채운다', async () => {
  const calls: Record<string, number> = {};
  const docs = Array.from({ length: 10 }, (_, i) => doc(`c${i}`, `후보${i}`, 0.001 * (i + 1)));
  const r = await refreshExternal({
    places: [place('p1', '국밥집')],
    candidates: [],
    env: { KAKAO_REST_API_KEY: 'k', GOOGLE_PLACES_API_KEY: 'g', GOOGLE_MAX_PER_RUN: '3', NAVER_CLIENT_ID: 'i', NAVER_CLIENT_SECRET: 's' },
    fetchFn: fakeApis(docs, calls),
  });
  assert.equal(calls['places.googleapis.com'], 3);
  assert.equal(calls['openapi.naver.com'], 11);
  assert.equal(r.places[0].external?.google?.rating, 4.4);
  assert.equal(r.places[0].external?.naver?.blogCount, 500);
});

test('최근에 갱신한 곳은 다시 부르지 않는다', async () => {
  const calls: Record<string, number> = {};
  const now = new Date('2026-03-10T00:00:00Z');
  const p = place('p1', '국밥집');
  p.external = { googleCheckedAt: '2026-03-05T00:00:00Z', naver: { blogCount: 1, fetchedAt: '2026-03-08T00:00:00Z' } };
  await refreshExternal({
    places: [p], candidates: [], now,
    env: { GOOGLE_PLACES_API_KEY: 'g', NAVER_CLIENT_ID: 'i', NAVER_CLIENT_SECRET: 's' },
    fetchFn: fakeApis([], calls),
  });
  assert.deepEqual(calls, {});
});

test('외부 정보만 최신 목록에 합쳐서 그 사이 남긴 피드백을 지우지 않는다', () => {
  const latest = place('p1', '국밥집');
  latest.visits = [{ id: 'v', nickname: 'a', verdict: 'up', createdAt: '2026-03-10T03:00:00Z' }];
  const refreshed = { ...place('p1', '국밥집'), external: { kakaoId: 'k1' } };
  const merged = mergeExternal([latest, place('p2', '새로 등록')], [refreshed]);
  assert.equal(merged[0].visits?.length, 1);
  assert.equal(merged[0].external?.kakaoId, 'k1');
  assert.equal(merged[1].id, 'p2');
});

test('30일 넘은 구글 정보는 키가 없어도 지운다', async () => {
  const now = new Date('2026-03-10T00:00:00Z');
  const p = place('p1', '국밥집');
  p.external = {
    google: { placeId: 'g', rating: 4, ratingCount: 100, priceLevel: null, openingPeriods: null, fetchedAt: '2026-01-01T00:00:00Z' },
    googleCheckedAt: '2026-01-01T00:00:00Z',
  };
  const r = await refreshExternal({ places: [p], candidates: [], env: {}, now, fetchFn: fakeApis([], {}) });
  assert.equal(r.places[0].external?.google, undefined);
});
