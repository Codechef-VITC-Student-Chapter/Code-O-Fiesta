import { NextResponse } from 'next/server';

import { requireAdmin } from '@/app/api/_lib/authorization';
import { errorResponse, successResponse } from '@/app/api/_lib/response';
import { clearLogs, getLogs, toCsv } from '@/app/api/_services/assistant.service';
import {
  adminLogQuerySchema,
  clearLogsSchema,
} from '@/app/api/_validators/assistant';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    await requireAdmin(request);

    const params = Object.fromEntries(new URL(request.url).searchParams);
    const parsed = adminLogQuerySchema.safeParse(params);
    if (!parsed.success) {
      return NextResponse.json({ message: 'Invalid filter' }, { status: 400 });
    }

    const logs = await getLogs(parsed.data);

    if (parsed.data.format === 'csv') {
      const csv = toCsv(
        ['Time', 'Name', 'Team', 'Member', 'Round', 'Problem', 'Message', 'Code attached', 'Error attached', 'Reply shown', 'Blocked', 'Block reason', 'Original blocked reply', 'Input stripped', 'Used a hint', 'Error', 'Model', 'Latency ms', 'Tokens in', 'Tokens out'],
        logs.map((log) => [
          log.createdAt,
          log.userName,
          log.teamName,
          log.teamMember,
          log.roundNumber,
          log.problemTitle,
          log.userMessage,
          log.includedCode,
          log.includedError,
          log.assistantReply,
          log.filtered,
          log.filterReason,
          log.blockedReply,
          log.inputStripped,
          log.consumedHint,
          log.errorCode,
          log.model,
          log.latencyMs,
          log.tokensIn,
          log.tokensOut,
        ]),
      );
      return new NextResponse(csv, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="hint-assistant-transcripts.csv"',
          'Cache-Control': 'no-store',
        },
      });
    }

    return successResponse({ logs });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireAdmin(request);
    const parsed = clearLogsSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ message: 'Confirmation required' }, { status: 400 });
    }

    return successResponse(await clearLogs(session, parsed.data.roundNumber));
  } catch (error) {
    return errorResponse(error);
  }
}
