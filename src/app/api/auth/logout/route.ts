import { NextResponse } from 'next/server';

import connectDB from '@/lib/db';
import User from '@/models/User';

import { getAuthenticatedUser } from '../../_lib/authorization';
import { errorResponse } from '../../_lib/response';

export async function POST(request: Request) {
  const session = await getAuthenticatedUser(request);

  // Release the account so another device can sign in. Only this device's
  // session is cleared: a stale cookie cannot sign out a newer device.
  if (session?.sessionId) {
    try {
      await connectDB();
      await User.updateOne(
        { _id: session.userId, sessionId: session.sessionId },
        { $set: { sessionId: null, sessionExpiresAt: null } },
      );
    } catch (error) {
      // Keep the cookie: the account is still claimed, so the user should
      // stay signed in here and can try again.
      return errorResponse(error);
    }
  }

  const response = NextResponse.json(
    {
      message: 'Logout successful',
    },
    { status: 200 },
  );

  response.cookies.set({
    name: 'session',
    value: '',
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });

  return response;
}
