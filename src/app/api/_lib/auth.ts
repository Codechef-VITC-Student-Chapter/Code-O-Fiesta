import { SignJWT, jwtVerify } from 'jose';
import type { NextResponse } from 'next/server';

const secretKey = process.env.JWT_SECRET;

if (!secretKey) {
  throw new Error('JWT_SECRET is not defined');
}

const secret = new TextEncoder().encode(secretKey);

export type SessionPayload = {
  userId: string;
  teamId: string | null;
  teamMember: string | null;
  role: string;
  sessionId: string;
};

export async function createSession(payload: SessionPayload) {
  return await new SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(secret);
}

export async function verifySession(token: string) {
  const { payload } = await jwtVerify(token, secret);

  return payload as SessionPayload;
}
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

export function setSessionCookie(response: NextResponse, token: string) {
  response.cookies.set({
    name: 'session',
    value: token,
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}
