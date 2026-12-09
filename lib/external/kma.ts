import type { Weather } from '../types.ts';

// 기상청 단기예보 조회서비스 (공공데이터포털 15084084) - getVilageFcst
const ENDPOINT = 'https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst';

type FetchFn = typeof fetch;

// 위경도 → 기상청 격자(nx, ny). 기상청이 배포한 람베르트 정각원추도법 변환식.
export function toGrid(lat: number, lng: number): { nx: number; ny: number } {
  const RE = 6371.00877;
  const GRID = 5.0;
  const SLAT1 = 30.0;
  const SLAT2 = 60.0;
  const OLON = 126.0;
  const OLAT = 38.0;
  const XO = 43;
  const YO = 136;
  const DEGRAD = Math.PI / 180;

  const re = RE / GRID;
  const slat1 = SLAT1 * DEGRAD;
  const slat2 = SLAT2 * DEGRAD;
  const olon = OLON * DEGRAD;
  const olat = OLAT * DEGRAD;

  let sn = Math.tan(Math.PI * 0.25 + slat2 * 0.5) / Math.tan(Math.PI * 0.25 + slat1 * 0.5);
  sn = Math.log(Math.cos(slat1) / Math.cos(slat2)) / Math.log(sn);
  let sf = Math.tan(Math.PI * 0.25 + slat1 * 0.5);
  sf = (Math.pow(sf, sn) * Math.cos(slat1)) / sn;
  let ro = Math.tan(Math.PI * 0.25 + olat * 0.5);
  ro = (re * sf) / Math.pow(ro, sn);

  let ra = Math.tan(Math.PI * 0.25 + lat * DEGRAD * 0.5);
  ra = (re * sf) / Math.pow(ra, sn);
  let theta = lng * DEGRAD - olon;
  if (theta > Math.PI) theta -= 2 * Math.PI;
  if (theta < -Math.PI) theta += 2 * Math.PI;
  theta *= sn;

  return {
    nx: Math.floor(ra * Math.sin(theta) + XO + 0.5),
    ny: Math.floor(ro - ra * Math.cos(theta) + YO + 0.5),
  };
}

const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
const toKst = (d: Date) => new Date(d.getTime() + 9 * 3_600_000);

// 단기예보는 02·05·08·11·14·17·20·23시에 발표하고 10분 뒤부터 조회된다.
// 가장 최근 발표분과, 볼 시각(오늘 12시. 이미 지났으면 다음 정시)을 고른다.
export function forecastTimes(now: Date): { baseDate: string; baseTime: string; fcstDate: string; fcstTime: string } {
  const kst = toKst(now);
  const minutes = kst.getUTCHours() * 60 + kst.getUTCMinutes();
  const bases = [2, 5, 8, 11, 14, 17, 20, 23];
  const available = bases.filter(h => minutes >= h * 60 + 10);
  let base = new Date(kst);
  let baseHour: number;
  if (available.length > 0) {
    baseHour = available[available.length - 1];
  } else {
    base = new Date(kst.getTime() - 86_400_000);
    baseHour = 23;
  }

  let target = new Date(kst);
  let targetHour: number;
  if (kst.getUTCHours() < 12) {
    targetHour = 12;
  } else {
    targetHour = kst.getUTCHours() + 1;
    if (targetHour === 24) {
      target = new Date(kst.getTime() + 86_400_000);
      targetHour = 0;
    }
  }
  return {
    baseDate: ymd(base),
    baseTime: `${pad(baseHour)}00`,
    fcstDate: ymd(target),
    fcstTime: `${pad(targetHour)}00`,
  };
}

interface KmaItem {
  category: string;
  fcstDate: string;
  fcstTime: string;
  fcstValue: string;
}

export function classify(temperature: number | null, pty: number, pop: number | null): Weather['condition'] {
  if (pty > 0 || (pop !== null && pop >= 60)) return 'rainy';
  if (temperature !== null && temperature <= 0) return 'cold';
  if (temperature !== null && temperature >= 30) return 'hot';
  return 'clear';
}

export function parseForecast(items: KmaItem[], fcstDate: string, fcstTime: string): Weather | null {
  const at = items.filter(i => i.fcstDate === fcstDate && i.fcstTime === fcstTime);
  if (at.length === 0) return null;
  const num = (cat: string) => {
    const v = at.find(i => i.category === cat)?.fcstValue;
    const n = v === undefined ? NaN : parseFloat(v);
    return Number.isFinite(n) ? n : null;
  };
  const temperature = num('TMP');
  const precipitationType = num('PTY') ?? 0;
  const precipitationProbability = num('POP');
  return {
    forecastFor: `${fcstDate.slice(0, 4)}-${fcstDate.slice(4, 6)}-${fcstDate.slice(6)}T${fcstTime.slice(0, 2)}:00:00+09:00`,
    temperature,
    precipitationType,
    precipitationProbability,
    condition: classify(temperature, precipitationType, precipitationProbability),
  };
}

// serviceKey는 공공데이터포털의 "Decoding" 키를 넣는다 (여기서 URL 인코딩한다)
export async function fetchLunchWeather(
  lat: number,
  lng: number,
  serviceKey: string,
  opts: { now?: Date; fetchFn?: FetchFn } = {}
): Promise<Weather | null> {
  const fetchFn = opts.fetchFn ?? fetch;
  const { nx, ny } = toGrid(lat, lng);
  const t = forecastTimes(opts.now ?? new Date());
  const params = new URLSearchParams({
    serviceKey,
    pageNo: '1',
    numOfRows: '1000',
    dataType: 'JSON',
    base_date: t.baseDate,
    base_time: t.baseTime,
    nx: String(nx),
    ny: String(ny),
  });
  const res = await fetchFn(`${ENDPOINT}?${params}`);
  if (!res.ok) throw new Error(`KMA forecast failed: ${res.status}`);
  // 키가 틀리면 dataType=JSON이어도 XML 오류가 온다
  const text = await res.text();
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`KMA forecast returned non-JSON: ${text.slice(0, 200)}`);
  }
  const code = data?.response?.header?.resultCode;
  if (code !== '00') throw new Error(`KMA forecast error ${code}: ${data?.response?.header?.resultMsg}`);
  const items: KmaItem[] = data.response.body?.items?.item ?? [];
  return parseForecast(items, t.fcstDate, t.fcstTime);
}
