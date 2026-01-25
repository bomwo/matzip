import { NextRequest, NextResponse } from 'next/server';
import { promises as fs } from 'fs';
import path from 'path';

const PLACES_KEY = 'lunch-places';
const LOCAL_FILE = path.join(process.cwd(), 'data', 'places.json');

interface Comment {
  id: string;
  text: string;
  createdAt: string;
}

interface Place {
  id: string;
  name: string;
  category: string;
  price: number | null;
  menu: string;
  address: string;
  lat: number;
  lng: number;
  rating: number | null;
  memo: string;
  visited: boolean;
  createdAt: string;
  comments?: Comment[];
}

// Vercel KV 사용 가능 여부 체크 (런타임에 확인)
function isVercelKV() {
  return !!(process.env.KV_REST_API_URL && process.env.KV_REST_API_TOKEN);
}

// 통합 저장소 함수
async function getPlaces(): Promise<Place[]> {
  if (isVercelKV()) {
    try {
      const { kv } = await import('@vercel/kv');
      const data = await kv.get<Place[]>(PLACES_KEY);
      console.log('KV GET result:', data);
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

async function setPlaces(places: Place[]) {
  if (isVercelKV()) {
    try {
      const { kv } = await import('@vercel/kv');
      await kv.set(PLACES_KEY, places);
      console.log('KV SET success, count:', places.length);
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

// GET - 전체 목록 조회
export async function GET() {
  try {
    const places = await getPlaces();
    return NextResponse.json(places);
  } catch (error) {
    console.error('GET error:', error);
    return NextResponse.json([]);
  }
}

// POST - 새 장소 추가
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const places = await getPlaces();

    // 중복 체크 (같은 이름 + 같은 주소)
    const duplicate = places.find(p =>
      p.name === body.name && p.address === body.address
    );
    if (duplicate) {
      return NextResponse.json({ error: 'Duplicate place', existing: duplicate }, { status: 409 });
    }

    const newPlace: Place = {
      id: `place_${Date.now()}`,
      name: body.name,
      category: body.category || 'other',
      price: body.price || null,
      menu: body.menu || '',
      address: body.address || '',
      lat: body.lat,
      lng: body.lng,
      rating: body.rating || null,
      memo: body.memo || '',
      visited: false,
      createdAt: new Date().toISOString()
    };

    places.push(newPlace);
    await setPlaces(places);

    return NextResponse.json(newPlace);
  } catch (error) {
    console.error('POST error:', error);
    return NextResponse.json({ error: 'Failed to create' }, { status: 500 });
  }
}

// PUT - 장소 수정
export async function PUT(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    
    if (!id) {
      return NextResponse.json({ error: 'ID required' }, { status: 400 });
    }
    
    const body = await request.json();
    const places = await getPlaces();
    
    const index = places.findIndex(p => p.id === id);
    if (index === -1) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    
    places[index] = {
      ...places[index],
      name: body.name ?? places[index].name,
      category: body.category ?? places[index].category,
      price: body.price !== undefined ? body.price : places[index].price,
      menu: body.menu ?? places[index].menu,
      address: body.address ?? places[index].address,
      lat: body.lat ?? places[index].lat,
      lng: body.lng ?? places[index].lng,
      rating: body.rating !== undefined ? body.rating : places[index].rating,
      memo: body.memo ?? places[index].memo,
      visited: body.visited !== undefined ? body.visited : places[index].visited,
      comments: body.comments !== undefined ? body.comments : places[index].comments
    };
    
    await setPlaces(places);
    
    return NextResponse.json(places[index]);
  } catch (error) {
    console.error('PUT error:', error);
    return NextResponse.json({ error: 'Failed to update' }, { status: 500 });
  }
}

// DELETE - 장소 삭제
export async function DELETE(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    
    if (!id) {
      return NextResponse.json({ error: 'ID required' }, { status: 400 });
    }
    
    const places = await getPlaces();
    const filtered = places.filter(p => p.id !== id);
    
    await setPlaces(filtered);
    
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('DELETE error:', error);
    return NextResponse.json({ error: 'Failed to delete' }, { status: 500 });
  }
}
