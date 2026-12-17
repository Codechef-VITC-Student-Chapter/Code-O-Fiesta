import { NextResponse } from 'next/server';

import { requireAdmin } from '@/app/api/_lib/authorization';
import { errorResponse, successResponse } from '@/app/api/_lib/response';
import { testModel } from '@/app/api/_services/assistant.service';
import { testModelSchema } from '@/app/api/_validators/assistant';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    await requireAdmin(request);

    const parsed = testModelSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ message: 'Enter a valid model ID.' }, { status: 400 });
    }

    return successResponse(await testModel(parsed.data.model));
  } catch (error) {
    return errorResponse(error);
  }
}
