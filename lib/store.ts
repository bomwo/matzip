import { promises as fs } from 'fs';
import path from 'path';
import type { Candidate, Place } from './types';

const PLACES_KEY = 'lunch-places';
const CANDIDATES_KEY = 'lunch-candidates';
const DATA_DIR = path.join(process.cwd(), 'data');

// Vercel KV 사용 가능 여부 체크 (런타임에 확인)
function isVercelKV() {
  return !!(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN);
}

// KV가 없으면 data/<key>.json 파일에 저장한다 (로컬 개발용)
const localFile = (key: string) => path.join(DATA_DIR, key === PLACES_KEY ? 'places.json' : `${key}.json`);

export async function getJson<T>(key: string): Promise<T | null> {
  if (isVercelKV()) {
    try {
      const { kv } = await import('@vercel/kv');
      return (await kv.get<T>(key)) ?? null;
    } catch (error) {
      console.error(`KV GET error (${key}):`, error);
      return null;
    }
  }
  try {
    return JSON.parse(await fs.readFile(localFile(key), 'utf-8'));
  } catch {
    return null;
  }
}

export async function setJson<T>(key: string, value: T) {
  if (isVercelKV()) {
    try {
      const { kv } = await import('@vercel/kv');
      await kv.set(key, value);
    } catch (error) {
      console.error(`KV SET error (${key}):`, error);
      throw error;
    }
  } else {
    await fs.mkdir(DATA_DIR, { recursive: true });
    await fs.writeFile(localFile(key), JSON.stringify(value, null, 2));
  }
}

export async function getPlaces(): Promise<Place[]> {
  return (await getJson<Place[]>(PLACES_KEY)) ?? [];
}

export async function setPlaces(places: Place[]) {
  await setJson(PLACES_KEY, places);
}

export async function getCandidates(): Promise<Candidate[]> {
  return (await getJson<Candidate[]>(CANDIDATES_KEY)) ?? [];
}

export async function setCandidates(candidates: Candidate[]) {
  await setJson(CANDIDATES_KEY, candidates);
}
