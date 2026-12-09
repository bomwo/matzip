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
