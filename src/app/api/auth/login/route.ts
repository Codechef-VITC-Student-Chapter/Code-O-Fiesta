import { NextResponse } from 'next/server';

import { createSession, setSessionCookie } from '../../_lib/auth';
import { getAuthenticatedUser } from '../../_lib/authorization';
import { ApiError, TooManyRequestsError } from '../../_lib/errors';
import { clearLoginRateLimit, enforceLoginRateLimit } from '../../_lib/rate-limit';
import { errorResponse } from '../../_lib/response';
import { recordLogin } from '../../_lib/telemetry';
import { loginUser } from '../../_services/auth.service';
import { getDeviceInfo, setDeviceCookie } from '../../_services/device.service';
import { validateLoginInput } from '../../_validators/auth';

export async function POST(request: Request) {
  try {
    const body = await request.json();

    const input = validateLoginInput(body);

    await enforceLoginRateLimit(request, input.email);

    const current = await getAuthenticatedUser(request);
    const device = getDeviceInfo(request);
    const user = await loginUser(input, current?.sessionId ?? null, device);
    await clearLoginRateLimit(input.email);

    const token = await createSession({
      userId: user.id,
      teamId: user.teamId,
      teamMember: user.teamMember,
      role: user.role,
      sessionId: user.sessionId,
    });

    // The session id lives only in the httpOnly cookie.
    const { sessionId: _sessionId, ...publicUser } = user;

    const response = NextResponse.json(
      {
        message: 'Login successful',
        user: publicUser,
      },
      { status: 200 },
    );

    setSessionCookie(response, token);
    setDeviceCookie(response, device);

    recordLogin('success', { userId: user.id, teamId: user.teamId });

    return response;
  } catch (error) {
    recordLogin(
      error instanceof TooManyRequestsError
        ? 'rate_limited'
        : error instanceof ApiError && error.status < 500
          ? 'rejected'
          : 'error',
    );
    return errorResponse(error);
  }
}