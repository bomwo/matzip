import { promises as fs } from 'fs';
import path from 'path';
import type { Place } from './types';

const PLACES_KEY = 'lunch-places';
const LOCAL_FILE = path.join(process.cwd(), 'data', 'places.json');

// Vercel KV 사용 가능 여부 체크 (런타임에 확인)
function isVercelKV() {
  return !!(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN);
}

export async function getPlaces(): Promise<Place[]> {
  if (isVercelKV()) {
    try {
      const { kv } = await import('@vercel/kv');
      const data = await kv.get<Place[]>(PLACES_KEY);
      return data || [];
    } catch (error) {
      console.error('KV GET error:', error);
      return [];
    }
  }
  // 로컬 파일 폴백
  try {
    const data = await fs.readFile(LOCAL_FILE, 'utf-8');
    return JSON.parse(data);
  } catch {
    return [];
  }
}

export async function setPlaces(places: Place[]) {
  if (isVercelKV()) {
    try {
      const { kv } = await import('@vercel/kv');
      await kv.set(PLACES_KEY, places);
    } catch (error) {
      console.error('KV SET error:', error);
      throw error;
    }
  } else {
    // 로컬 파일 폴백
    const dir = path.dirname(LOCAL_FILE);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(LOCAL_FILE, JSON.stringify(places, null, 2));
  }
}
