import { getTrustedAppUrl } from '../../_lib/app-url';
import { BadRequestError } from '../../_lib/errors';
import { enforceSignupRateLimit } from '../../_lib/rate-limit';
import { errorResponse, successResponse } from '../../_lib/response';
import { sessionResponse } from '../../_lib/session-response';
import { getSignupSettings, signupUser } from '../../_services/signup.service';
import { validateSignupInput } from '../../_validators/auth';

export const dynamic = 'force-dynamic';

// Public: lets the login and sign-up pages show whether sign-up is open.
export async function GET() {
  try {
    const { signupsOpen } = await getSignupSettings();
    return successResponse({ signupsOpen });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => {
      throw new BadRequestError('Invalid request body');
    });

    const input = validateSignupInput(body);
    await enforceSignupRateLimit(request);

    const { user, verification } = await signupUser(input, getTrustedAppUrl(request));

    return sessionResponse(user, { message: 'Account created', verification }, 201);
  } catch (error) {
    return errorResponse(error);
  }
}
