import { NextResponse } from 'next/server';

import type { AssistantRound } from '@/config/assistant';

import { requireAuthentication } from '../../_lib/authorization';
import { errorResponse, successResponse } from '../../_lib/response';
import { getAssistantStatus } from '../../_services/assistant.service';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const session = await requireAuthentication(request);
    const roundParam = new URL(request.url).searchParams.get('round');

    if (roundParam !== null && !['1', '2', '3'].includes(roundParam)) {
      return NextResponse.json({ message: 'Invalid round' }, { status: 400 });
    }

    const round = roundParam ? (Number(roundParam) as AssistantRound) : undefined;
    return successResponse(await getAssistantStatus(session, round));
  } catch (error) {
    return errorResponse(error);
  }
}
