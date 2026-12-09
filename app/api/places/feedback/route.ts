import { NextRequest, NextResponse } from 'next/server';
import { getPlaces, setPlaces } from '@/lib/store';

// POST - 방문 기록(👍/👎) 또는 개인 평점 남기기
// body: { id, nickname, verdict?: 'up' | 'down', score?: 1~5 }
// 클라이언트가 배열 전체를 보내지 않고 서버가 최신 데이터에 한 건만 더하므로 동시에 남겨도 덮어쓰지 않는다.
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : '';
    if (!body.id || !nickname || nickname.length > 20) {
      return NextResponse.json({ error: 'id and nickname (max 20 chars) required' }, { status: 400 });
    }
    const verdict = body.verdict;
    if (verdict !== undefined && verdict !== 'up' && verdict !== 'down') {
      return NextResponse.json({ error: 'verdict must be up or down' }, { status: 400 });
    }
    const score = body.score;
    if (score !== undefined && !(Number.isInteger(score) && score >= 1 && score <= 5)) {
      return NextResponse.json({ error: 'score must be an integer 1-5' }, { status: 400 });
    }
    if (verdict === undefined && score === undefined) {
      return NextResponse.json({ error: 'verdict or score required' }, { status: 400 });
    }

    const places = await getPlaces();
    const place = places.find(p => p.id === body.id);
    if (!place) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const now = new Date().toISOString();
    if (verdict) {
      place.visits = [
        ...(place.visits ?? []),
        { id: `visit_${Date.now()}`, nickname, verdict, createdAt: now }
      ];
    }
    if (score !== undefined) {
      place.ratings = [
        ...(place.ratings ?? []).filter(r => r.nickname !== nickname),
        { nickname, score, updatedAt: now }
      ];
    }

    await setPlaces(places);
    return NextResponse.json(place);
  } catch (error) {
    console.error('Feedback error:', error);
    return NextResponse.json({ error: 'Failed to save feedback' }, { status: 500 });
  }
}
