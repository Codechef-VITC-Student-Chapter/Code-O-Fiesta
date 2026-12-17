import crypto from 'crypto';
import type { Types } from 'mongoose';

import connectDB from '@/lib/db';
import User from '@/models/User';

import { BadRequestError, ConflictError, UnauthorizedError } from '../_lib/errors';
import { escapeHtml, isMailConfigured, sendMail } from '../_lib/mailer';

/*
 * Email verification for self-signed-up accounts, like CTFd's "verify your
 * email" step. A random token goes out in a link; only its SHA-256 hash is
 * stored, so a database leak can't be used to verify accounts.
 */

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function verificationEmail(name: string, email: string, link: string) {
  const text = [
    `Hi ${name},`,
    '',
    'Confirm your email address to finish signing up for Hackday:',
    link,
    '',
    'The link expires in 24 hours. If you did not sign up, you can ignore this email.',
    '',
    '— Hackday organizers',
  ].join('\n');

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f6f1e7;font-family:Arial,Helvetica,sans-serif;color:#15120d;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:0 auto;background:#ffffff;border:2px solid #15120d;border-radius:12px;">
      <tr><td style="padding:24px 28px;">
        <h1 style="margin:0 0 12px;font-size:20px;">Confirm your email</h1>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.5;">Hi ${escapeHtml(name)}, confirm this address to finish signing up for Hackday. You can then create or join a team.</p>
        <p style="margin:20px 0;"><a href="${escapeHtml(link)}" style="display:inline-block;background:#15120d;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold;font-size:14px;">Verify email</a></p>
        <p style="margin:0 0 8px;font-size:12px;color:#6b6558;line-height:1.5;">Or paste this link into your browser:<br><span style="word-break:break-all;">${escapeHtml(link)}</span></p>
        <p style="margin:0;font-size:12px;color:#6b6558;line-height:1.5;">The link expires in 24 hours. If you did not sign up, ignore this email.</p>
      </td></tr>
    </table>
  </body>
</html>`;

  return { to: email, subject: 'Confirm your email for Hackday', text, html };
}

export type VerificationEmailResult = { emailSent: boolean; emailError?: string };

/**
 * Issues a new token (replacing any earlier one) and emails the link.
 * `appUrl` is the site origin used to build the link.
 */
export async function sendVerificationEmail(
  user: { _id: Types.ObjectId | string; name: string; email: string },
  appUrl: string,
): Promise<VerificationEmailResult> {
  if (!isMailConfigured()) {
    return { emailSent: false, emailError: 'Mail is not configured on the server' };
  }

  const token = crypto.randomBytes(32).toString('base64url');

  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        emailVerifyTokenHash: hashToken(token),
        emailVerifyExpiresAt: new Date(Date.now() + TOKEN_TTL_MS),
      },
    },
  );

  const link = `${appUrl}/verify-email?token=${encodeURIComponent(token)}`;

  try {
    await sendMail(verificationEmail(user.name, user.email, link));
    return { emailSent: true };
  } catch (error) {
    console.error('Failed to send verification email', {
      to: user.email,
      error: error instanceof Error ? error.message : error,
    });
    return { emailSent: false, emailError: 'The email could not be sent. Try again shortly.' };
  }
}

/** Marks the account behind a valid, unexpired token as verified. */
export async function verifyEmailToken(token: string): Promise<{ email: string }> {
  if (typeof token !== 'string' || token.length < 20 || token.length > 200) {
    throw new BadRequestError('This verification link is invalid.');
  }

  await connectDB();

  const user = await User.findOneAndUpdate(
    {
      emailVerifyTokenHash: hashToken(token),
      emailVerifyExpiresAt: { $gt: new Date() },
    },
    {
      $set: { emailVerified: true },
      $unset: { emailVerifyTokenHash: '', emailVerifyExpiresAt: '' },
    },
    { returnDocument: 'after' },
  )
    .select('email')
    .lean();

  if (!user) {
    throw new BadRequestError(
      'This verification link is invalid or has expired. Log in and ask for a new one.',
    ).withCode('BAD_VERIFY_TOKEN');
  }

  return { email: user.email };
}

/** Sends a fresh link to the signed-in user, if they still need one. */
export async function resendVerificationEmail(
  userId: string,
  appUrl: string | null,
): Promise<VerificationEmailResult> {
  await connectDB();

  const user = await User.findById(userId).select('name email isActive emailVerified');
  if (!user || !user.isActive) throw new UnauthorizedError();

  if (user.emailVerified !== false) {
    throw new ConflictError('Your email is already verified.').withCode('ALREADY_VERIFIED');
  }

  if (!isMailConfigured() || !appUrl) {
    throw new BadRequestError(
      'Email is not set up on the server yet, so verification emails cannot be sent. Ask an organizer.',
    ).withCode('MAIL_NOT_CONFIGURED');
  }

  return sendVerificationEmail(user, appUrl);
}
