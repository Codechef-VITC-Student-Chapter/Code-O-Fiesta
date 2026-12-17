import { requireAdmin } from '@/app/api/_lib/authorization';
import { BadRequestError } from '@/app/api/_lib/errors';
import { isMailConfigured } from '@/app/api/_lib/mailer';

// Verification links also need APP_URL in production (see getTrustedAppUrl).
function canSendVerification() {
  return isMailConfigured() && Boolean(process.env.APP_URL || process.env.NODE_ENV !== 'production');
}
import { errorResponse, successResponse } from '@/app/api/_lib/response';
import {
  countTeamlessParticipants,
  getSignupSettings,
  updateSignupSettings,
} from '@/app/api/_services/signup.service';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  try {
    await requireAdmin(request);

    const [settings, teamlessAccounts] = await Promise.all([
      getSignupSettings(),
      countTeamlessParticipants(),
    ]);

    return successResponse({ ...settings, teamlessAccounts, mailConfigured: canSendVerification() });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const session = await requireAdmin(request);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const patch: { signupsOpen?: boolean; requireEmailVerification?: boolean } = {};

    for (const key of ['signupsOpen', 'requireEmailVerification'] as const) {
      if (body?.[key] === undefined) continue;
      if (typeof body[key] !== 'boolean') {
        throw new BadRequestError(`${key} must be true or false`);
      }
      patch[key] = body[key];
    }

    if (Object.keys(patch).length === 0) {
      throw new BadRequestError('Nothing to update');
    }

    const settings = await updateSignupSettings(session, patch);
    return successResponse({ ...settings, mailConfigured: canSendVerification() });
  } catch (error) {
    return errorResponse(error);
  }
}
