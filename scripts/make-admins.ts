import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import mongoose from 'mongoose';
import connectDB from '../src/lib/db';
import User from '../src/models/User';
import { UserRole } from '../src/constants/event';

// Creates several admins at once with generated passwords (create-admin.ts
// asks for one typed password instead).
//
// Usage (inside the app container, from /app):
//   docker compose exec app node --import tsx scripts/make-admins.ts "a@x.com|Name One" "b@x.com|Name Two"
// Creates each admin (or resets an existing admin) with a new random password
// and prints the logins once.
async function main() {
  await connectDB();
  const results: { email: string; password: string }[] = [];
  for (const arg of process.argv.slice(2)) {
    const [rawEmail, ...nameParts] = arg.split('|');
    const email = rawEmail.trim().toLowerCase();
    const name = nameParts.join('|').trim() || email;
    const existing = await User.find({ email });
    if (existing.some((u) => u.role !== UserRole.ADMIN)) {
      results.push({ email, password: 'SKIPPED - email belongs to a participant' });
      continue;
    }
    const password = randomBytes(15).toString('base64url'); // 20 characters
    const passwordHash = await argon2.hash(password);
    if (existing[0]) {
      Object.assign(existing[0], { name, passwordHash, isActive: true, sessionId: null });
      await existing[0].save();
    } else {
      await User.create({ name, email, passwordHash, role: UserRole.ADMIN, teamId: null, isActive: true });
    }
    results.push({ email, password });
  }
  console.log('\n===== ADMIN LOGINS (save these now) =====');
  for (const r of results) console.log(`${r.email}   ${r.password}`);
  console.log('=========================================\n');
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
