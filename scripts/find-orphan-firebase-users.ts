/**
 * Reconciles Firebase Auth against the `users` table and prints every Firebase account
 * that has no matching row — an "orphan" (see docs/auth-signup-orphan-fix.md).
 *
 * Those accounts are the reason a user can end up unable to sign up ("email already
 * registered") and unable to sign in ("user is not synced") at the same time.
 *
 * READ-ONLY ON PURPOSE. It never deletes anything, and no bulk-delete mode should be added:
 * the list legitimately contains people who are mid-signup right now, plus the service
 * accounts created by scripts/create-business-logins.ts. Review the output by hand, using
 * `createdAt` to tell a stale orphan from a registration in flight.
 *
 * Fix 1 (login-time re-sync) heals these automatically on the user's next sign-in — this
 * script exists to measure how many there are, not to repair them.
 *
 * Usage:
 *   npx ts-node scripts/find-orphan-firebase-users.ts
 *   npx ts-node scripts/find-orphan-firebase-users.ts --older-than=1  # skip signups from the last N hours
 *
 * Reads FIREBASE_* and DATABASE_URL from .env — point those at the environment you want to audit.
 */
import 'dotenv/config';

import { PrismaClient } from '@prisma/client';
import * as admin from 'firebase-admin';

type Orphan = {
  uid: string;
  email?: string;
  createdAt: string;
};

const PAGE_SIZE = 1000;

function argNumber(name: string, fallback: number): number {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  if (!hit) return fallback;
  const parsed = Number(hit.slice(name.length + 3));
  return Number.isFinite(parsed) ? parsed : fallback;
}

// Accounts younger than this are almost certainly registrations still in flight, not orphans.
const OLDER_THAN_HOURS = argNumber('older-than', 0);

function initFirebase(): string {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');
  if (!projectId || !clientEmail || !privateKey) {
    throw new Error('FIREBASE_PROJECT_ID / FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY missing');
  }

  admin.initializeApp({
    credential: admin.credential.cert({ projectId, clientEmail, privateKey }),
    projectId,
  });

  return projectId;
}

async function main() {
  const projectId = initFirebase();
  const prisma = new PrismaClient();

  console.log(`Firebase project: ${projectId}`);
  if (OLDER_THAN_HOURS > 0) {
    console.log(`Ignoring accounts created in the last ${OLDER_THAN_HOURS}h.`);
  }
  console.log('');

  const cutoff = OLDER_THAN_HOURS > 0 ? Date.now() - OLDER_THAN_HOURS * 60 * 60 * 1000 : null;

  const orphans: Orphan[] = [];
  let scanned = 0;
  let pageToken: string | undefined;

  try {
    do {
      const page = await admin.auth().listUsers(PAGE_SIZE, pageToken);
      scanned += page.users.length;

      const uids = page.users.map((u) => u.uid);
      const known = await prisma.user.findMany({
        where: { authExternalId: { in: uids } },
        select: { authExternalId: true },
      });
      const knownSet = new Set(known.map((u) => u.authExternalId));

      for (const user of page.users) {
        if (knownSet.has(user.uid)) continue;

        const createdAt = user.metadata.creationTime;
        if (cutoff !== null && new Date(createdAt).getTime() > cutoff) continue;

        orphans.push({ uid: user.uid, email: user.email, createdAt });
      }

      pageToken = page.pageToken;
    } while (pageToken);
  } finally {
    await prisma.$disconnect();
  }

  orphans.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  for (const orphan of orphans) {
    console.log(
      `  ${(orphan.email ?? '<no email>').padEnd(40)} uid=${orphan.uid}  ${orphan.createdAt}`,
    );
  }

  console.log('');
  console.log(
    `Scanned ${scanned} Firebase accounts, found ${orphans.length} without a database row.`,
  );
  console.log('Nothing was modified. Review the list manually before touching any account.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
