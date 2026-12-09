import { NextResponse } from 'next/server';
import { ORIGIN } from '@/lib/geo';
import { getJson, setJson } from '@/lib/store';
import { fetchLunchWeather } from '@/lib/external/kma';
import type { Weather } from '@/lib/types';

export const dynamic = 'force-dynamic';

const CACHE_KEY = 'lunch-weather';
const CACHE_MS = 30 * 60_000;

interface Cached {
  fetchedAt: string;
  weather: Weather | null;
}

// GET - 점심시간 날씨 예보 (30분 캐시). 키가 없거나 실패하면 null.
export async function GET() {
  const key = process.env.KMA_SERVICE_KEY;
  if (!key) return NextResponse.json(null);

  const cached = await getJson<Cached>(CACHE_KEY);
  if (cached && Date.now() - Date.parse(cached.fetchedAt) < CACHE_MS) {
    return NextResponse.json(cached.weather);
  }
  try {
    const weather = await fetchLunchWeather(ORIGIN.lat, ORIGIN.lng, key);
    await setJson<Cached>(CACHE_KEY, { fetchedAt: new Date().toISOString(), weather });
    return NextResponse.json(weather);
  } catch (error) {
    console.error('Weather error:', error);
    return NextResponse.json(cached?.weather ?? null);
  }
}
