import { NextRequest, NextResponse } from 'next/server';
import { getCandidates, getPlaces, setCandidates, setPlaces } from '@/lib/store';
import { mergeExternal, refreshExternal, type RefreshEnv } from '@/lib/refresh';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// GET - 외부 API로 후보 수집·평점 갱신 (Vercel Cron이 하루 한 번 호출)
// CRON_SECRET을 설정하면 Vercel이 Authorization: Bearer <CRON_SECRET>을 붙여 호출한다.
// 직접 돌릴 때: curl -H "Authorization: Bearer $CRON_SECRET" https://<도메인>/api/cron/refresh
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const [places, candidates] = await Promise.all([getPlaces(), getCandidates()]);
    const result = await refreshExternal({ places, candidates, env: process.env as RefreshEnv });

    const latest = await getPlaces();
    await setPlaces(mergeExternal(latest, result.places));
    await setCandidates(result.candidates);

    return NextResponse.json({ report: result.report, candidates: result.candidates.length });
  } catch (error) {
    console.error('Refresh error:', error);
    return NextResponse.json({ error: 'Refresh failed' }, { status: 500 });
  }
}
