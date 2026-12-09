import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectRestaurants, mapKakaoCategory, rectAround, type KakaoDocument } from './kakao.ts';
import { isOpenAt, lookupPlace, pickMatch } from './google.ts';
import { blogCount } from './naver.ts';
import { classify, fetchLunchWeather, forecastTimes, parseForecast, toGrid } from './kma.ts';
import { ORIGIN } from '../geo.ts';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

// ---------- 카카오 ----------

test('카카오 카테고리를 앱 카테고리로 바꾼다', () => {
  assert.equal(mapKakaoCategory('음식점 > 한식 > 육류,고기'), 'korean');
  assert.equal(mapKakaoCategory('음식점 > 일식 > 초밥,롤'), 'japanese');
  assert.equal(mapKakaoCategory('음식점 > 아시아음식 > 베트남음식'), 'asian');
  assert.equal(mapKakaoCategory('음식점 > 한식 > 한식뷔페'), 'buffet');
  assert.equal(mapKakaoCategory('음식점 > 패스트푸드 > 맥도날드'), 'fastfood');
  assert.equal(mapKakaoCategory('음식점 > 술집 > 호프,요리주점'), 'company');
  assert.equal(mapKakaoCategory('음식점 > 간식 > 떡볶이'), 'other');
});

test('45개가 넘는 구역은 나눠서 찾아 전부 모은다', async () => {
  // 반경 1km 안에 식당 130곳을 고르게 깐다
  const rect = rectAround(ORIGIN.lat, ORIGIN.lng, 1000);
  const docs: KakaoDocument[] = Array.from({ length: 130 }, (_, i) => ({
    id: String(i),
    place_name: `식당${i}`,
    category_name: '음식점 > 한식',
    category_group_code: 'FD6',
    phone: '',
    address_name: '',
    road_address_name: '',
    x: String(rect[0] + ((rect[2] - rect[0]) * ((i * 37) % 130 + 0.5)) / 130),
    y: String(rect[1] + ((rect[3] - rect[1]) * ((i * 59) % 130 + 0.5)) / 130),
    place_url: `http://place.map.kakao.com/${i}`,
  }));
  let calls = 0;
  const fetchFn = (async (url: string, init?: RequestInit) => {
    calls++;
    assert.equal((init?.headers as Record<string, string>).Authorization, 'KakaoAK test-key');
    const q = new URL(url).searchParams;
    assert.equal(q.get('category_group_code'), 'FD6');
    const [w, s, e, n] = q.get('rect')!.split(',').map(Number);
    const inside = docs.filter(d => +d.x >= w && +d.x < e && +d.y >= s && +d.y < n);
    const page = Number(q.get('page'));
    const size = Number(q.get('size'));
    const pageable = Math.min(inside.length, 45);
    return json({
      meta: { total_count: inside.length, pageable_count: pageable, is_end: page * size >= pageable },
      documents: inside.slice(0, pageable).slice((page - 1) * size, page * size),
    });
  }) as typeof fetch;

  const found = await collectRestaurants(rect, 'test-key', { fetchFn });
  assert.equal(found.length, 130);
  assert.ok(calls < 60, `too many calls: ${calls}`);
});

test('카카오 호출 횟수 상한을 넘지 않는다', async () => {
  let calls = 0;
  const fetchFn = (async () => {
    calls++;
    return json({ meta: { total_count: 1000, pageable_count: 45, is_end: false }, documents: [] });
  }) as unknown as typeof fetch;
  await collectRestaurants(rectAround(ORIGIN.lat, ORIGIN.lng, 1000), 'k', { fetchFn, maxRequests: 20 });
  assert.equal(calls, 20);
});

// ---------- 구글 ----------

test('구글 검색 결과 중 가까운 곳만 같은 가게로 본다', () => {
  const far = { id: 'far', location: { latitude: ORIGIN.lat + 0.01, longitude: ORIGIN.lng }, rating: 4.9, userRatingCount: 10 };
  const near = {
    id: 'near',
    location: { latitude: ORIGIN.lat + 0.0005, longitude: ORIGIN.lng },
    rating: 4.3,
    userRatingCount: 812,
    priceLevel: 'PRICE_LEVEL_MODERATE',
  };
  const info = pickMatch([far, near], ORIGIN.lat, ORIGIN.lng)!;
  assert.equal(info.placeId, 'near');
  assert.equal(info.rating, 4.3);
  assert.equal(info.ratingCount, 812);
  assert.equal(pickMatch([far], ORIGIN.lat, ORIGIN.lng), null);
});

test('구글 요청에 키와 필드 마스크를 보내고 리뷰는 요청하지 않는다', async () => {
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const headers = init!.headers as Record<string, string>;
    assert.equal(url, 'https://places.googleapis.com/v1/places:searchText');
    assert.equal(headers['X-Goog-Api-Key'], 'g-key');
    assert.ok(headers['X-Goog-FieldMask'].includes('places.rating'));
    assert.ok(!headers['X-Goog-FieldMask'].includes('reviews'));
    const body = JSON.parse(init!.body as string);
    assert.equal(body.textQuery, '테스트식당');
    return json({ places: [{ id: 'abc', location: { latitude: ORIGIN.lat, longitude: ORIGIN.lng }, rating: 4.1, userRatingCount: 55 }] });
  }) as typeof fetch;
  const info = await lookupPlace('테스트식당', ORIGIN.lat, ORIGIN.lng, 'g-key', fetchFn);
  assert.equal(info?.placeId, 'abc');
});

test('영업시간으로 지금 열었는지 판단한다 (한국 시간 기준)', () => {
  const weekdays = [1, 2, 3, 4, 5].map(day => ({ open: { day, hour: 11, minute: 0 }, close: { day, hour: 21, minute: 0 } }));
  const mon = (h: number) => new Date(`2026-03-09T${String(h).padStart(2, '0')}:00:00+09:00`); // 월요일
  assert.equal(isOpenAt(weekdays, mon(12)), true);
  assert.equal(isOpenAt(weekdays, mon(22)), false);
  assert.equal(isOpenAt(weekdays, new Date('2026-03-08T12:00:00+09:00')), false); // 일요일
  assert.equal(isOpenAt(null, mon(12)), null);
  assert.equal(isOpenAt([{ open: { day: 0, hour: 0, minute: 0 } }], mon(3)), true); // 24시간

  const overnight = [{ open: { day: 6, hour: 18, minute: 0 }, close: { day: 0, hour: 2, minute: 0 } }];
  assert.equal(isOpenAt(overnight, new Date('2026-03-08T01:00:00+09:00')), true); // 일요일 새벽 1시
  assert.equal(isOpenAt(overnight, new Date('2026-03-08T03:00:00+09:00')), false);
});

// ---------- 네이버 ----------

test('네이버 블로그 검색 total을 언급 수로 쓴다', async () => {
  const fetchFn = (async (url: string, init?: RequestInit) => {
    const headers = init!.headers as Record<string, string>;
    assert.equal(headers['X-Naver-Client-Id'], 'id');
    assert.equal(headers['X-Naver-Client-Secret'], 'secret');
    assert.equal(new URL(url).searchParams.get('query'), '"테스트식당" 삼성역');
    return json({ lastBuildDate: '', total: 1234, start: 1, display: 1, items: [] });
  }) as typeof fetch;
  assert.equal(await blogCount('테스트식당', '삼성역', 'id', 'secret', fetchFn), 1234);
});

// ---------- 기상청 ----------

test('위경도를 기상청 격자로 바꾼다', () => {
  assert.deepEqual(toGrid(37.5665, 126.978), { nx: 60, ny: 127 }); // 서울시청
  const g = toGrid(ORIGIN.lat, ORIGIN.lng);
  assert.equal(g.nx, 61);
  assert.ok(g.ny === 125 || g.ny === 126);
});

test('발표 시각과 볼 시각을 고른다', () => {
  const at = (s: string) => new Date(`${s}+09:00`);
  assert.deepEqual(forecastTimes(at('2026-03-10T10:30:00')), { baseDate: '20260310', baseTime: '0800', fcstDate: '20260310', fcstTime: '1200' });
  assert.deepEqual(forecastTimes(at('2026-03-10T11:05:00')), { baseDate: '20260310', baseTime: '0800', fcstDate: '20260310', fcstTime: '1200' });
  assert.deepEqual(forecastTimes(at('2026-03-10T01:00:00')), { baseDate: '20260309', baseTime: '2300', fcstDate: '20260310', fcstTime: '1200' });
  assert.deepEqual(forecastTimes(at('2026-03-10T12:30:00')), { baseDate: '20260310', baseTime: '1100', fcstDate: '20260310', fcstTime: '1300' });
  assert.deepEqual(forecastTimes(at('2026-03-31T23:30:00')), { baseDate: '20260331', baseTime: '2300', fcstDate: '20260401', fcstTime: '0000' });
});

test('예보 항목으로 날씨를 분류한다', () => {
  const items = [
    { category: 'TMP', fcstDate: '20260310', fcstTime: '1200', fcstValue: '8' },
    { category: 'PTY', fcstDate: '20260310', fcstTime: '1200', fcstValue: '1' },
    { category: 'POP', fcstDate: '20260310', fcstTime: '1200', fcstValue: '70' },
    { category: 'TMP', fcstDate: '20260310', fcstTime: '1300', fcstValue: '9' },
  ];
  const w = parseForecast(items, '20260310', '1200')!;
  assert.equal(w.condition, 'rainy');
  assert.equal(w.temperature, 8);
  assert.equal(parseForecast(items, '20260311', '1200'), null);
  assert.equal(classify(-3, 0, 10), 'cold');
  assert.equal(classify(32, 0, 10), 'hot');
  assert.equal(classify(20, 0, 30), 'clear');
});

test('기상청 응답을 읽고, 키 오류(XML)는 에러로 알린다', async () => {
  const now = new Date('2026-03-10T10:30:00+09:00');
  const ok = (async (url: string) => {
    const q = new URL(url).searchParams;
    assert.equal(q.get('base_time'), '0800');
    assert.equal(q.get('nx'), '61');
    return json({
      response: {
        header: { resultCode: '00', resultMsg: 'NORMAL_SERVICE' },
        body: { items: { item: [
          { category: 'TMP', fcstDate: '20260310', fcstTime: '1200', fcstValue: '31' },
          { category: 'PTY', fcstDate: '20260310', fcstTime: '1200', fcstValue: '0' },
          { category: 'POP', fcstDate: '20260310', fcstTime: '1200', fcstValue: '20' },
        ] } },
      },
    });
  }) as typeof fetch;
  assert.equal((await fetchLunchWeather(ORIGIN.lat, ORIGIN.lng, 'k', { now, fetchFn: ok }))?.condition, 'hot');

  const xml = (async () =>
    new Response('<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE ERROR</errMsg></cmmMsgHeader></OpenAPI_ServiceResponse>')) as unknown as typeof fetch;
  await assert.rejects(fetchLunchWeather(ORIGIN.lat, ORIGIN.lng, 'k', { now, fetchFn: xml }), /non-JSON/);
});
