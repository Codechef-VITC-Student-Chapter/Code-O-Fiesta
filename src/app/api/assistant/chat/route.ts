import { after, NextResponse } from 'next/server';

import { requireAuthentication } from '../../_lib/authorization';
import { errorResponse, successResponse } from '../../_lib/response';
import { AssistantError, runChat } from '../../_services/assistant.service';
import { chatRequestSchema } from '../../_validators/assistant';
import { RoundRequestError } from '../../_validators/round';
import { blockMobileDevice } from '@/app/api/_lib/device';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    const blocked = await blockMobileDevice(request);
    if (blocked) return blocked;

    const session = await requireAuthentication(request);
    const parsed = chatRequestSchema.safeParse(await request.json().catch(() => null));

    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return NextResponse.json(
        {
          message:
            issue?.code === 'unrecognized_keys'
              ? 'Unexpected field in request.'
              : (issue?.message ?? 'Invalid request.'),
          code: 'INVALID_REQUEST',
        },
        { status: 400 },
      );
    }

    const result = await runChat(session, parsed.data, (task) => after(task));
    return successResponse(result);
  } catch (error) {
    if (error instanceof AssistantError) {
      const retryAfter = error.extra.retryAfterSeconds;
      return NextResponse.json(
        { message: error.message, code: error.code, ...error.extra },
        {
          status: error.status,
          ...(retryAfter ? { headers: { 'Retry-After': String(retryAfter) } } : {}),
        },
      );
    }

    if (error instanceof RoundRequestError) {
      return NextResponse.json(
        { message: error.message, code: error.code },
        { status: error.status },
      );
    }

    return errorResponse(error);
  }
}
