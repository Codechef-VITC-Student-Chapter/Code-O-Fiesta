import { UserRole } from '@/constants/event';

import {
  ForbiddenError,
  UnauthorizedError,
} from './errors';

import {
  type SessionPayload,
  verifySession,
} from './auth';

import { markUserActive } from './telemetry';

const SESSION_COOKIE_NAME = 'session';

export async function getAuthenticatedUser(
  request: Request,
): Promise<SessionPayload | null> {
  const cookieHeader = request.headers.get('cookie');

  if (!cookieHeader) {
    return null;
  }

  const sessionCookie = cookieHeader
    .split(';')
    .find((cookie) =>
      cookie.trim().startsWith(`${SESSION_COOKIE_NAME}=`),
    );

  if (!sessionCookie) {
    return null;
  }

  const token = sessionCookie.split('=').slice(1).join('=');

  if (!token) {
    return null;
  }

  try {
    return await verifySession(token);
  } catch {
    return null;
  }
}

export async function requireAuthentication(
  request: Request,
): Promise<SessionPayload> {
  const session = await getAuthenticatedUser(request);

  if (!session) {
    throw new UnauthorizedError();
  }

  // Single device per account: the session must still be the one on record.
  // It stops matching after logout or when an admin signs the account out.
  // Deactivated or demoted accounts lose access at once, too.
  const User = (await import('@/models/User')).default;
  const connectDB = (await import('@/lib/db')).default;
  await connectDB();
  const user = await User.findById(session.userId).select('sessionId isActive role').lean();

  if (
    !session.sessionId ||
    !user ||
    user.sessionId !== session.sessionId ||
    !user.isActive ||
    user.role !== session.role
  ) {
    throw new UnauthorizedError('Your session has ended. Please sign in again.');
  }

  if (session.role !== UserRole.ADMIN) {
    markUserActive(session.userId);
  }

  return session;
}

export async function requireAdmin(
  request: Request,
): Promise<SessionPayload> {
  const session = await requireAuthentication(request);

  if (session.role !== UserRole.ADMIN) {
    throw new ForbiddenError();
  }

  return session;
}