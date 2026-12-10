import { NextResponse } from 'next/server';

import { requireAuthentication } from '../../_lib/authorization';
import { errorResponse, successResponse } from '../../_lib/response';
import {
  getKeyStatus,
  removeKey,
  saveKey,
} from '../../_services/assistant.service';
import { saveAiKeySchema } from '../../_validators/assistant';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    const session = await requireAuthentication(request);
    return successResponse(await getKeyStatus(session.userId));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireAuthentication(request);
    const parsed = saveAiKeySchema.safeParse(await request.json().catch(() => null));

    // Zod issues can echo the input, so only the fixed message is returned.
    if (!parsed.success) {
      return NextResponse.json(
        { message: 'That does not look like a Gemini API key.' },
        { status: 400 },
      );
    }

    return successResponse(await saveKey(session.userId, parsed.data.apiKey));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const session = await requireAuthentication(request);
    return successResponse(await removeKey(session.userId));
  } catch (error) {
    return errorResponse(error);
  }
}
