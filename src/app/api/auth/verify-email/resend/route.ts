import { getTrustedAppUrl } from '../../../_lib/app-url';
import { requireAuthentication } from '../../../_lib/authorization';
import { enforceVerificationEmailRateLimit } from '../../../_lib/rate-limit';
import { errorResponse, successResponse } from '../../../_lib/response';
import { resendVerificationEmail } from '../../../_services/email-verification.service';

export async function POST(request: Request) {
  try {
    const session = await requireAuthentication(request);
    await enforceVerificationEmailRateLimit(session.userId);

    const result = await resendVerificationEmail(session.userId, getTrustedAppUrl(request));

    return successResponse(result, result.emailSent ? 200 : 502);
  } catch (error) {
    return errorResponse(error);
  }
}
