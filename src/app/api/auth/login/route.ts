import { NextResponse } from 'next/server';

import { createSession } from '../../_lib/auth';
import { ApiError, TooManyRequestsError } from '../../_lib/errors';
import { clearLoginRateLimit, enforceLoginRateLimit } from '../../_lib/rate-limit';
import { errorResponse } from '../../_lib/response';
import { recordLogin } from '../../_lib/telemetry';
import { loginUser } from '../../_services/auth.service';
import { validateLoginInput } from '../../_validators/auth';

export async function POST(request: Request) {
  try {
    const body = await request.json();

    const input = validateLoginInput(body);

    await enforceLoginRateLimit(request, input.email);

    const user = await loginUser(input);
    await clearLoginRateLimit(input.email);

    const token = await createSession({
      userId: user.id,
      teamId: user.teamId,
      teamMember: user.teamMember,
      role: user.role,
      sessionId: user.sessionId,
    });

    const response = NextResponse.json(
      {
        message: 'Login successful',
        user,
      },
      { status: 200 },
    );

    response.cookies.set({
      name: 'session',
      value: token,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24 * 7,
    });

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