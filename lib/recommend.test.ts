import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recommend, scorePlace, ratingStats, walkMinutes, ORIGIN } from './recommend.ts';
import type { Place } from './types.ts';

const NOW = new Date('2026-03-10T12:00:00+09:00');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

let seq = 0;
function place(overrides: Partial<Place> = {}): Place {
  seq++;
  return {
    id: `p${seq}`,
    name: `식당${seq}`,
    category: 'korean',
    price: 10000,
    menu: '',
    address: '',
    lat: ORIGIN.lat,
    lng: ORIGIN.lng,
    rating: null,
    memo: '',
    visited: false,
    createdAt: daysAgo(30),
    ...overrides,
  };
}

test('등록 평점과 개인 평점을 모두 한 표씩 센다', () => {
  const p = place({ rating: 5, ratings: [{ nickname: 'a', score: 3, updatedAt: daysAgo(1) }] });
  assert.deepEqual(ratingStats(p), { avg: 4, count: 2 });
  assert.deepEqual(ratingStats(place()), { avg: null, count: 0 });
});

test('평점 한 표짜리 5점은 여섯 명이 준 평균 4.8점보다 낮게 본다', () => {
  const lonely = place({ rating: 5 });
  const crowd = place({
    ratings: ['a', 'b', 'c', 'd', 'e', 'f'].map(n => ({ nickname: n, score: n === 'f' ? 4 : 5, updatedAt: daysAgo(1) })),
  });
  assert.ok(scorePlace(crowd, { now: NOW }).score > scorePlace(lonely, { now: NOW }).score);
});

test('내가 어제 간 곳은 점수가 내려가고 남이 간 건 영향 없다', () => {
  const visits = [{ id: 'v', nickname: 'me', verdict: 'up' as const, createdAt: daysAgo(1) }];
  const p = place({ visits });
  const forMe = scorePlace(p, { nickname: 'me', now: NOW }).score;
  const forOther = scorePlace(p, { nickname: 'other', now: NOW }).score;
  assert.ok(forMe < forOther - 0.3);
});

test('👎가 많은 곳은 👍가 많은 곳보다 낮다', () => {
  const mk = (verdict: 'up' | 'down') =>
    place({ visits: [1, 2, 3].map(i => ({ id: `v${i}`, nickname: `u${i}`, verdict, createdAt: daysAgo(10) })) });
  assert.ok(scorePlace(mk('up'), { now: NOW }).score > scorePlace(mk('down'), { now: NOW }).score);
});

test('멀수록 점수가 내려간다', () => {
  const near = place();
  const far = place({ lat: ORIGIN.lat + 0.01 }); // 약 1.1km
  assert.ok(walkMinutes(far) > 15);
  assert.ok(scorePlace(near, { now: NOW }).score > scorePlace(far, { now: NOW }).score);
});

test('카페·회식 카테고리는 추천하지 않고 카테고리가 겹치지 않게 3곳을 고른다', () => {
  const places = [
    place({ category: 'cafe', rating: 5 }),
    place({ category: 'company', rating: 5 }),
    place({ category: 'korean' }),
    place({ category: 'korean' }),
    place({ category: 'japanese' }),
    place({ category: 'chinese' }),
  ];
  let i = 0;
  const random = () => [0.1, 0.5, 0.9][i++ % 3];
  const picks = recommend(places, { now: NOW, random });
  assert.equal(picks.length, 3);
  const cats = picks.map(p => p.place.category);
  assert.equal(new Set(cats).size, 3);
  assert.ok(!cats.includes('cafe') && !cats.includes('company'));
});

test('후보가 부족하면 있는 만큼만 돌려준다', () => {
  assert.equal(recommend([place()], { now: NOW }).length, 1);
  assert.equal(recommend([], { now: NOW }).length, 0);
});

test('구글 평점이 충분하면 기본값 대신 쓴다', () => {
  const good = place({ external: { google: { placeId: 'g', rating: 4.6, ratingCount: 500, priceLevel: null, openingPeriods: null, fetchedAt: daysAgo(1) } } });
  const bad = place({ external: { google: { placeId: 'h', rating: 3.0, ratingCount: 500, priceLevel: null, openingPeriods: null, fetchedAt: daysAgo(1) } } });
  const few = place({ external: { google: { placeId: 'i', rating: 1.0, ratingCount: 3, priceLevel: null, openingPeriods: null, fetchedAt: daysAgo(1) } } });
  const none = place();
  const s = (p: Place) => scorePlace(p, { now: NOW }).score;
  assert.ok(s(good) > s(none) && s(none) > s(bad));
  assert.equal(s(few), s(none)); // 리뷰가 적으면 무시
});

test('비 오는 날은 국물 메뉴를 올리고 먼 곳을 더 내린다', () => {
  const rainy = { forecastFor: '', temperature: 10, precipitationType: 1, precipitationProbability: 80, condition: 'rainy' as const };
  const soup = place({ menu: '순대국밥' });
  const pasta = place({ menu: '파스타' });
  assert.ok(scorePlace(soup, { now: NOW, weather: rainy }).score > scorePlace(pasta, { now: NOW, weather: rainy }).score);
  assert.equal(scorePlace(soup, { now: NOW }).score, scorePlace(pasta, { now: NOW }).score);

  const far = place({ lat: ORIGIN.lat + 0.005 });
  const drop = (w?: typeof rainy) => scorePlace(place(), { now: NOW, weather: w }).score - scorePlace(far, { now: NOW, weather: w }).score;
  assert.ok(drop(rainy) > drop());
});

test('영업시간상 지금 닫힌 곳은 추천하지 않는다', () => {
  const closed = place({
    external: {
      google: {
        placeId: 'g', rating: 5, ratingCount: 999, priceLevel: null, fetchedAt: daysAgo(1),
        openingPeriods: [{ open: { day: 1, hour: 17, minute: 0 }, close: { day: 1, hour: 23, minute: 0 } }],
      },
    },
  });
  const picks = recommend([closed, place({ category: 'japanese' })], { now: new Date('2026-03-09T12:00:00+09:00') });
  assert.deepEqual(picks.map(p => p.place.id), [picks[0].place.id]);
  assert.notEqual(picks[0].place.id, closed.id);
});

test('근거 있는 자동 수집 후보는 마지막 한 자리에만 들어간다', () => {
  const mk = (kakaoId: string, blogs: number) => ({
    kakaoId, name: `후보${kakaoId}`, category: 'western', kakaoCategory: '음식점 > 양식', address: '', phone: '',
    lat: ORIGIN.lat, lng: ORIGIN.lng, kakaoUrl: '', collectedAt: daysAgo(1),
    external: { naver: { blogCount: blogs, fetchedAt: daysAgo(1) } },
  });
  const places = [place({ category: 'korean' }), place({ category: 'japanese' }), place({ category: 'chinese' })];
  const picks = recommend(places, { now: NOW, candidates: [mk('a', 5000), mk('b', 2), mk('c', 3000)] });
  assert.equal(picks.length, 3);
  assert.equal(picks.filter(p => p.candidate).length, 1);
  assert.ok(picks[2].candidate);
  assert.notEqual(picks[2].candidate!.kakaoId, 'b'); // 근거 없는 후보는 제외

  // 후보를 안 주면 예전과 같다
  assert.equal(recommend(places, { now: NOW }).filter(p => p.candidate).length, 0);
});
