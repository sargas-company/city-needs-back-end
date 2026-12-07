/**
 * One-off cleanup: removes a fixed list of business accounts (test / abandoned ones) together
 * with everything that hangs off them — DB rows, Stripe customers, Firebase Auth users and
 * S3 objects. It mirrors the order of UsersService.deleteMe, but runs from the CLI for many
 * accounts at once.
 *
 * Safety model:
 *   - DRY RUN by default. It resolves the targets, prints the plan and runs the real DB deletion
 *     inside a transaction that is ALWAYS rolled back, so you see exact per-table row counts
 *     without changing anything. External systems (Stripe / Firebase / S3) are not touched.
 *   - `--apply` performs it for real, after you type the database host back as confirmation.
 *   - Every target is checked against an expected owner email. Any mismatch, any owner that
 *     also owns a business outside the list, and any ADMIN owner aborts the run before anything
 *     is changed.
 *   - A JSON manifest (user ids, Stripe ids, Firebase UIDs, S3 keys) is written to disk BEFORE
 *     the first change, so an interrupted run can be finished by hand.
 *
 * Order of operations with --apply (cheapest to redo first, irreversible last):
 *   1. write manifest
 *   2. Stripe: delete customers (this also cancels their subscriptions). Missing = already gone
 *   3. DB: ONE transaction — delete files, businesses, users. Any error rolls everything back
 *   4. Firebase: delete Auth users (missing = already gone)
 *   5. S3: delete objects by prefix and by stored key
 *   Steps 2, 4 and 5 are idempotent, so the script can simply be run again after a failure; once
 *   step 3 has committed the rows are gone and the manifest is the source of truth.
 *
 * NOT deleted on purpose: `stripe_webhook_events` (append-only Stripe log, no FK to anything).
 *
 * Usage:
 *   npx ts-node scripts/delete-accounts.ts                  # dry run, rolled back
 *   npx ts-node scripts/delete-accounts.ts --apply          # for real
 *   npx ts-node scripts/delete-accounts.ts --out=path.json  # manifest location
 *
 * Reads DATABASE_URL, FIREBASE_*, STRIPE_SECRET_KEY and S3_* from .env — point them at the
 * environment you mean to clean (production!) and double-check the printed host / project.
 */
import 'dotenv/config';
import { writeFileSync } from 'fs';
import { createInterface } from 'readline/promises';

import { DeleteObjectsCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '@prisma/client';
import * as admin from 'firebase-admin';
import Stripe from 'stripe';

type Target = { businessId: string; ownerEmail: string; label: string };

// businessId + the email of the owner we expect. A mismatch aborts the run.
const TARGETS: Target[] = [
  { businessId: '84c3490c-e448-41e2-94f2-96c94500c72d', ownerEmail: 'worktime3003@gmail.com', label: 'Test' },
  { businessId: '9ca0ea0e-d502-4e60-8007-9ef07f19b13c', ownerEmail: 'vjpanwar2001@gmail.com', label: 'Test' },
  { businessId: '337ff343-cbe9-48df-ab91-be7cbc99f69c', ownerEmail: 'test44bri@yopmail.com', label: 'Test TV & Streaming' },
  { businessId: 'd90de11c-c358-4b5c-86b8-d83213184073', ownerEmail: 'testbr12@yopmail.com', label: 'Test photography' },
  { businessId: '3fc9c46a-f1cb-4dca-817d-415efeec2804', ownerEmail: 'test11br@yopmail.com', label: 'Test Handyman' },
  { businessId: 'e49af167-d9b4-4429-b36d-a570fcc23a46', ownerEmail: 'testbrije@yopmail.com', label: 'Test Event Planners' },
  { businessId: '22ed18c9-8658-4d94-8cc4-08087cb87ee9', ownerEmail: 'testbrij@yopmail.com', label: 'Test Community' },
  { businessId: '113e7790-7988-41dc-90d4-b5f49a7e51fb', ownerEmail: 'sarafaniuk.dima@gmail.com', label: 'Move wheels' },
  { businessId: 'b87436f6-6e2a-45f8-8580-dd0401c41612', ownerEmail: 'pd@upnexo.com', label: 'FGH' },
  { businessId: 'c0576121-553f-4b00-8171-ac3b0bb94a46', ownerEmail: 'christophf5@compservmail.com', label: 'Ankit Thaker' },
  { businessId: '37b44160-0c65-48bb-b2fb-cab0e6affc14', ownerEmail: 'slayter.suhail@dropons.com', label: 'Abc yxe' },
  { businessId: '7076be52-ebb5-491a-b304-7b2ecd487dd7', ownerEmail: 'testbri@yopmail.com', label: 'Test (testbri)' },
  { businessId: '6778c071-1d1b-45e0-9f0e-e1348e9205e5', ownerEmail: 'testrb11@yopmail.com', label: 'Testing purpose' },
]

const APPLY = process.argv.includes('--apply');

function argString(name: string, fallback: string): string {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}

const MANIFEST_PATH = argString('out', `delete-accounts-manifest-${Date.now()}.json`);

class DryRunRollback extends Error {
  constructor(public readonly counts: Record<string, number>) {
    super('dry run rollback');
  }
}

type Plan = {
  businessIds: string[];
  userIds: string[];
  firebaseUids: string[];
  stripeCustomerIds: string[];
  s3Prefixes: string[];
  s3Keys: string[];
};

function requireEnv(...names: string[]) {
  const missing = names.filter((n) => !process.env[n]);
  if (missing.length) throw new Error(`Missing env: ${missing.join(', ')}`);
}

function dbHost(): string {
  return new URL(process.env.DATABASE_URL!).host;
}

async function buildPlan(prisma: PrismaClient): Promise<Plan> {
  const ids = TARGETS.map((t) => t.businessId);
  const businesses = await prisma.business.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, logoId: true, owner: { select: { id: true, email: true, role: true, authExternalId: true } }, billingCustomer: true },
  });

  const problems: string[] = [];
  const byId = new Map(businesses.map((b) => [b.id, b]));

  for (const t of TARGETS) {
    const b = byId.get(t.businessId);
    if (!b) {
      problems.push(`business ${t.businessId} (${t.label}) not found`);
      continue;
    }
    if (b.owner.email?.toLowerCase() !== t.ownerEmail.toLowerCase()) {
      problems.push(`business ${t.businessId} owner is ${b.owner.email}, expected ${t.ownerEmail}`);
    }
    if (b.owner.role === 'ADMIN') {
      problems.push(`business ${t.businessId} owner ${b.owner.email} is an ADMIN`);
    }
  }

  // An owner with a business outside the list would lose it through the user cascade.
  const ownerIds = [...new Set(businesses.map((b) => b.owner.id))];
  const foreign = await prisma.business.findMany({
    where: { ownerUserId: { in: ownerIds }, id: { notIn: ids } },
    select: { id: true, name: true, ownerUserId: true },
  });
  for (const f of foreign) problems.push(`owner ${f.ownerUserId} also owns business ${f.id} (${f.name}) that is not in the list`);

  if (problems.length) {
    throw new Error(`Refusing to continue:\n  - ${problems.join('\n  - ')}`);
  }

  const userIds = ownerIds;
  const files = await prisma.file.findMany({
    where: {
      OR: [{ businessId: { in: ids } }, { userId: { in: userIds } }, { uploadedByUserId: { in: userIds } }, { id: { in: businesses.map((b) => b.logoId).filter((x): x is string => !!x) } }],
    },
    select: { storageKey: true },
  });

  return {
    businessIds: ids,
    userIds,
    firebaseUids: businesses.map((b) => b.owner.authExternalId),
    stripeCustomerIds: businesses.map((b) => b.billingCustomer?.stripeCustomerId).filter((x): x is string => !!x),
    s3Prefixes: [
      ...userIds.map((id) => `public/users/${id}/`),
      ...ids.flatMap((id) => [`public/business/${id}/`, `private/business/${id}/`]),
    ],
    s3Keys: files.map((f) => f.storageKey).filter((x): x is string => !!x),
  };
}

async function countTables(tx: Prisma.TransactionClient): Promise<Record<string, number>> {
  const tables = await tx.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`;
  const counts: Record<string, number> = {};
  for (const { tablename } of tables) {
    const rows = await tx.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "public"."${tablename.replace(/"/g, '""')}"`);
    counts[tablename] = Number(rows[0].n);
  }
  return counts;
}

/** Deletes everything in one transaction. In dry-run mode it throws DryRunRollback at the end so Prisma rolls back. */
async function deleteInDb(prisma: PrismaClient, plan: Plan, dryRun: boolean): Promise<Record<string, number>> {
  try {
    return await prisma.$transaction(
      async (tx) => {
        const before = await countTables(tx);

        // Business.logo is ON DELETE SET NULL, so without this the logo file would be orphaned.
        const logos = await tx.business.findMany({ where: { id: { in: plan.businessIds }, logoId: { not: null } }, select: { logoId: true } });
        await tx.file.deleteMany({
          where: {
            OR: [
              { id: { in: logos.map((l) => l.logoId as string) } },
              { businessId: { in: plan.businessIds } },
              { userId: { in: plan.userIds } },
              { uploadedByUserId: { in: plan.userIds } },
            ],
          },
        });
        await tx.business.deleteMany({ where: { id: { in: plan.businessIds } } });
        await tx.user.deleteMany({ where: { id: { in: plan.userIds } } });

        const after = await countTables(tx);
        const diff: Record<string, number> = {};
        for (const t of Object.keys(before)) if (before[t] !== after[t]) diff[t] = before[t] - after[t];

        // Sanity: nothing of ours may be left.
        const leftBiz = await tx.business.count({ where: { id: { in: plan.businessIds } } });
        const leftUsers = await tx.user.count({ where: { id: { in: plan.userIds } } });
        if (leftBiz || leftUsers) throw new Error(`Verification failed: ${leftBiz} businesses / ${leftUsers} users still present`);

        if (dryRun) throw new DryRunRollback(diff);
        return diff;
      },
      { timeout: 120_000, maxWait: 10_000 },
    );
  } catch (e) {
    if (e instanceof DryRunRollback) return e.counts;
    throw e;
  }
}

async function deleteStripe(stripe: Stripe, ids: string[]) {
  for (const id of ids) {
    try {
      await stripe.customers.del(id); // also cancels the customer's active subscriptions
      console.log(`  stripe: deleted ${id}`);
    } catch (e) {
      if ((e as { code?: string }).code === 'resource_missing') console.log(`  stripe: ${id} already gone`);
      else throw e;
    }
  }
}

async function deleteFirebase(uids: string[]) {
  for (const uid of uids) {
    try {
      await admin.auth().deleteUser(uid);
      console.log(`  firebase: deleted ${uid}`);
    } catch (e) {
      if ((e as { code?: string }).code === 'auth/user-not-found') console.log(`  firebase: ${uid} already gone`);
      else throw e;
    }
  }
}

async function deleteS3(s3: S3Client, bucket: string, prefixes: string[], keys: string[]) {
  const remove = async (objects: { Key: string }[]) => {
    for (let i = 0; i < objects.length; i += 1000) {
      await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects.slice(i, i + 1000), Quiet: true } }));
    }
  };

  for (const prefix of prefixes) {
    let token: string | undefined;
    let n = 0;
    do {
      const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
      const objects = (page.Contents ?? []).flatMap((o) => (o.Key ? [{ Key: o.Key }] : []));
      await remove(objects);
      n += objects.length;
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    console.log(`  s3: ${prefix} -> ${n} objects`);
  }

  // Keys stored in `files` that live outside the prefixes above (chat uploads etc.). Deleting a missing key is a no-op.
  await remove(keys.map((Key) => ({ Key })));
  console.log(`  s3: ${keys.length} stored keys`);
}

async function confirm(host: string) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`\nType the database host (${host}) to confirm deleting ${TARGETS.length} accounts: `);
    if (answer.trim() !== host) throw new Error('Confirmation did not match. Nothing was changed.');
  } finally {
    rl.close();
  }
}

async function main() {
  requireEnv('DATABASE_URL');
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

  try {
    console.log(`Database host: ${dbHost()}`);
    console.log(APPLY ? 'Mode: APPLY (real deletion)' : 'Mode: DRY RUN (DB transaction is rolled back, nothing external is touched)');

    const plan = await buildPlan(prisma);
    console.log(
      `\nTargets: ${plan.businessIds.length} businesses, ${plan.userIds.length} users, ${plan.firebaseUids.length} Firebase UIDs, ` +
        `${plan.stripeCustomerIds.length} Stripe customers, ${plan.s3Prefixes.length} S3 prefixes, ${plan.s3Keys.length} stored file keys`,
    );

    const counts = await deleteInDb(prisma, plan, true);
    console.log('\nRows the DB deletion removes (verified in a rolled-back transaction):');
    for (const [t, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) console.log(`  ${t.padEnd(32)} ${n}`);

    if (!APPLY) {
      console.log('\nDry run only. Nothing was modified. Re-run with --apply to delete for real.');
      return;
    }

    requireEnv('STRIPE_SECRET_KEY', 'FIREBASE_PROJECT_ID', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_BUCKET');
    console.log(`Firebase project: ${process.env.FIREBASE_PROJECT_ID}  S3 bucket: ${process.env.S3_BUCKET}`);
    await confirm(dbHost());

    writeFileSync(MANIFEST_PATH, JSON.stringify({ createdAt: new Date().toISOString(), host: dbHost(), targets: TARGETS, plan }, null, 2));
    console.log(`\nManifest written: ${MANIFEST_PATH}`);

    admin.initializeApp({
      credential: admin.credential.cert({
        projectId: process.env.FIREBASE_PROJECT_ID!,
        clientEmail: process.env.FIREBASE_CLIENT_EMAIL!,
        privateKey: process.env.FIREBASE_PRIVATE_KEY!.replace(/\\n/g, '\n'),
      }),
    });
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
    const s3 = new S3Client({
      region: process.env.S3_REGION!,
      credentials: { accessKeyId: process.env.S3_ACCESS_KEY_ID!, secretAccessKey: process.env.S3_SECRET_ACCESS_KEY! },
    });

    console.log('\n[1/4] Stripe');
    await deleteStripe(stripe, plan.stripeCustomerIds);

    console.log('\n[2/4] Database (single transaction)');
    await deleteInDb(prisma, plan, false);
    console.log('  committed');

    // From here the rows are gone. A failure below is reported but must not undo anything; re-run the manifest ids by hand.
    const failures: string[] = [];
    console.log('\n[3/4] Firebase');
    await deleteFirebase(plan.firebaseUids).catch((e) => failures.push(`firebase: ${String(e)}`));
    console.log('\n[4/4] S3');
    await deleteS3(s3, process.env.S3_BUCKET!, plan.s3Prefixes, plan.s3Keys).catch((e) => failures.push(`s3: ${String(e)}`));

    if (failures.length) {
      console.error(`\nDB is clean but external cleanup failed:\n  - ${failures.join('\n  - ')}\nFinish it using ${MANIFEST_PATH}.`);
      process.exitCode = 1;
    } else {
      console.log('\nDone.');
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
