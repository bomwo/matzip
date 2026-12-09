import { NextResponse } from 'next/server';
import { getCandidates } from '@/lib/store';

export const dynamic = 'force-dynamic';

// GET - 자동 수집한 주변 식당 후보 (아직 지도에 등록 안 된 곳)
export async function GET() {
  try {
    return NextResponse.json(await getCandidates());
  } catch (error) {
    console.error('Candidates error:', error);
    return NextResponse.json([]);
  }
}
