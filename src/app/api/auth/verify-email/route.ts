import { errorResponse, successResponse } from '../../_lib/response';
import { verifyEmailToken } from '../../_services/email-verification.service';

// Public: the link may be opened on a device where the user isn't logged in.
// The token itself is the proof, so no session is needed.
export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
    const { email } = await verifyEmailToken(typeof body?.token === 'string' ? body.token : '');

    return successResponse({ message: 'Email verified', email });
  } catch (error) {
    return errorResponse(error);
  }
}
