import { NextResponse } from 'next/server';

import { requireAdmin } from '@/app/api/_lib/authorization';
import { errorResponse, successResponse } from '@/app/api/_lib/response';
import { getUsage, toCsv } from '@/app/api/_services/assistant.service';
import { adminLogQuerySchema } from '@/app/api/_validators/assistant';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    await requireAdmin(request);

    const params = Object.fromEntries(new URL(request.url).searchParams);
    const parsed = adminLogQuerySchema.safeParse(params);
    if (!parsed.success) {
      return NextResponse.json({ message: 'Invalid filter' }, { status: 400 });
    }

    const usage = await getUsage(parsed.data);

    if (parsed.data.format === 'csv') {
      const csv = toCsv(
        ['Name', 'Email', 'Team', 'Member', 'Round', 'Messages', 'Failed attempts', 'Tokens in', 'Tokens out', 'Blocked replies', 'Rate-limit hits', 'Last message'],
        usage.rows.map((row) => [
          row.name,
          row.email,
          row.teamName,
          row.teamMember,
          row.roundNumber,
          row.messages,
          row.failed,
          row.tokensIn,
          row.tokensOut,
          row.blocked,
          row.rateLimitHits,
          row.lastMessageAt,
        ]),
      );
      return new NextResponse(csv, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="hint-assistant-usage.csv"',
          'Cache-Control': 'no-store',
        },
      });
    }

    return successResponse(usage);
  } catch (error) {
    return errorResponse(error);
  }
}
