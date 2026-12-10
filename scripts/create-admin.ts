// Creates an admin account, or resets the password of an existing one.
// The password is typed in at the prompt (hidden), so it never appears in the
// code, the shell history or the process list.
//
//   Local:   npm run admin:create -- you@example.com "Your Name"
//   Docker:  docker compose exec app node --import tsx scripts/create-admin.ts you@example.com "Your Name"
import argon2 from 'argon2';
import mongoose from 'mongoose';
import { loadEnvConfig } from '@next/env';

loadEnvConfig(process.cwd());

import connectDB from '../src/lib/db';
import User from '../src/models/User';
import { UserRole } from '../src/constants/event';
import { EMAIL_PATTERN } from '../src/app/api/_validators/registration';
import { PASSWORD_MAX } from '../src/app/api/_validators/auth';

// Stricter than the participant minimum: an admin account controls the event.
const ADMIN_PASSWORD_MIN = 12;

function usage(): never {
  console.error('Usage: node --import tsx scripts/create-admin.ts <email> "<name>"');
  process.exit(1);
}

function askHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    if (!stdin.isTTY) {
      reject(new Error('Run this in an interactive terminal so the password can be typed in hidden.'));
      return;
    }

    stdout.write(question);
    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.resume();

    let value = '';
    const cleanup = () => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write('\n');
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          cleanup();
          resolve(value);
          return;
        }
        if (ch === '\u0003') {
          cleanup();
          reject(new Error('Cancelled.'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          value = value.slice(0, -1);
        } else if (ch >= ' ') {
          value += ch;
        }
      }
    };
    stdin.on('data', onData);
  });
}

async function main() {
  const [rawEmail, ...nameParts] = process.argv.slice(2);
  const email = rawEmail?.trim().toLowerCase();
  const name = nameParts.join(' ').trim();

  if (!email || !name) usage();
  if (!EMAIL_PATTERN.test(email)) {
    throw new Error(`"${email}" is not a valid email address.`);
  }

  const password = await askHidden(`Password for ${email} (min ${ADMIN_PASSWORD_MIN} characters): `);
  if (password.length < ADMIN_PASSWORD_MIN || password.length > PASSWORD_MAX) {
    throw new Error(`Password must be ${ADMIN_PASSWORD_MIN}-${PASSWORD_MAX} characters.`);
  }
  if ((await askHidden('Type it again: ')) !== password) {
    throw new Error('Passwords do not match.');
  }

  await connectDB();

  const existing = await User.find({ email });
  if (existing.some((user) => user.role !== UserRole.ADMIN)) {
    throw new Error(
      `${email} already belongs to a participant or judge account. Use a different email for the admin.`,
    );
  }

  const passwordHash = await argon2.hash(password);
  const admin = existing[0];

  if (admin) {
    admin.name = name;
    admin.passwordHash = passwordHash;
    admin.isActive = true;
    // Signs the admin out everywhere, so an old session can't outlive the reset.
    admin.sessionId = null;
    await admin.save();
    console.log(`Updated admin ${email}: new password set, existing sessions signed out.`);
  } else {
    await User.create({
      name,
      email,
      passwordHash,
      role: UserRole.ADMIN,
      teamId: null,
      isActive: true,
    });
    console.log(`Created admin ${email}. Sign in at /admin/login.`);
  }
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
