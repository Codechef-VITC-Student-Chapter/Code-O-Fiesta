import { NextResponse } from 'next/server';

import { createSession, setSessionCookie } from './auth';

type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  teamId: string | null;
  teamMember: string | null;
  sessionId: string;
};

/**
 * Signs a session for the user and returns it as the session cookie. Used
 * after sign-up and after creating or joining a team, because the session
 * token carries teamId and teamMember.
 */
export async function sessionResponse(
  user: SessionUser,
  body: Record<string, unknown>,
  status = 200,
) {
  const token = await createSession({
    userId: user.id,
    teamId: user.teamId,
    teamMember: user.teamMember,
    role: user.role,
    sessionId: user.sessionId,
  });

  const { sessionId: _sessionId, ...publicUser } = user;
  const response = NextResponse.json({ ...body, user: publicUser }, { status });
  setSessionCookie(response, token);
  return response;
}
