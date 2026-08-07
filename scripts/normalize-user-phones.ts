/* eslint-disable no-console */
/**
 * Rewrites every `users.phone` into the canonical storage format — E.164 digits without the
 * leading '+' ('13062036190') — using the same `normalizePhone()` the application code uses.
 *
 * Why: `users.phone` is UNIQUE and was, until now, compared as a raw string. A bulk SQL import
 * wrote Google's `international_phone_number` (E.164, with '+'), while the mobile app strips
 * every non-digit before sending. The same real number therefore exists as '+13062036190' and
 * '13062036190' in two rows, and the uniqueness check misses it. Canonicalising the column
 * closes that for all traffic coming from the current app, because the canonical form is
 * exactly what the app already sends.
 *
 * Safety rules, in order of importance:
 *   - A row whose number cannot be parsed is LEFT ALONE and reported as UNPARSEABLE. Blanking
 *     somebody's only contact number because a library disliked it is worse than a bad format.
 *   - Rows that collapse onto the SAME canonical value are LEFT ALONE and reported as COLLISION:
 *     updating them would hit the `users_phone_key` unique index. Resolving a collision means
 *     deciding which account keeps the number — a human call, not this script's.
 *   - Every write happens inside one transaction, so a failure leaves the column untouched.
 *   - Idempotent: a second run is a no-op, because normalizePhone() is idempotent.
 *
 * Exits non-zero when collisions were found, so a CI/deploy step can't silently skip them.
 *
 * Usage:
 *   npx ts-node scripts/normalize-user-phones.ts           # dry run — reports, writes nothing
 *   npx ts-node scripts/normalize-user-phones.ts --apply   # perform the updates
 *
 * Reads DATABASE_URL from .env — point it at production before running with --apply, and take
 * a backup first. Run the dry run and read its report before every --apply.
 */
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';

import { normalizePhone } from '../src/common/utils/phone.util';

const apply = process.argv.includes('--apply');

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
const prisma = new PrismaClient({ adapter });

type Row = {
  id: string;
  authExternalId: string | null;
  email: string | null;
  phone: string | null;
  createdAt: Date;
};

/** Pads for the aligned report columns; keeps long values readable instead of truncating them. */
function pad(value: string | null | undefined, width: number): string {
  return (value ?? '—').padEnd(width);
}

function describe(row: Row): string {
  return `${pad(row.phone, 15)} ${pad(row.authExternalId?.slice(0, 20), 21)} ${pad(row.email, 34)} ${row.createdAt.toISOString().slice(0, 10)}`;
}

async function main() {
  const rows = (await prisma.user.findMany({
    where: { phone: { not: null } },
    select: { id: true, authExternalId: true, email: true, phone: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  })) as Row[];

  console.log(`Loaded ${rows.length} user(s) with a phone number.\n`);

  const unparseable: Row[] = [];
  const byCanonical = new Map<string, Row[]>();

  for (const row of rows) {
    const canonical = normalizePhone(row.phone);

    if (!canonical) {
      unparseable.push(row);
      continue;
    }

    const group = byCanonical.get(canonical);
    if (group) group.push(row);
    else byCanonical.set(canonical, [row]);
  }

  const updates: Array<{ row: Row; canonical: string }> = [];
  const collisions: Array<{ canonical: string; rows: Row[] }> = [];
  let unchanged = 0;

  for (const [canonical, group] of byCanonical) {
    if (group.length > 1) {
      collisions.push({ canonical, rows: group });
      continue;
    }

    const [row] = group;
    if (row.phone === canonical) unchanged++;
    else updates.push({ row, canonical });
  }

  if (updates.length) {
    console.log(`── ${updates.length} row(s) to normalize ─────────────────────────────`);
    for (const { row, canonical } of updates) {
      console.log(
        `  ${pad(row.phone, 15)} -> ${pad(canonical, 15)} ${pad(row.authExternalId?.slice(0, 20), 21)} ${row.email ?? '—'}`,
      );
    }
    console.log('');
  }

  if (collisions.length) {
    console.log(`── ${collisions.length} COLLISION group(s) — left untouched, resolve by hand ──`);
    for (const { canonical, rows: group } of collisions) {
      console.log(`  ${canonical}:`);
      for (const row of group) console.log(`    ${describe(row)}`);
    }
    console.log('');
  }

  if (unparseable.length) {
    console.log(`── ${unparseable.length} UNPARSEABLE row(s) — left untouched ──────────`);
    for (const row of unparseable) console.log(`    ${describe(row)}`);
    console.log('');
  }

  if (!apply) {
    console.log('DRY RUN — nothing written. Re-run with --apply to perform the updates.');
  } else if (updates.length) {
    await prisma.$transaction(
      updates.map(({ row, canonical }) =>
        prisma.user.update({ where: { id: row.id }, data: { phone: canonical } }),
      ),
    );
    console.log(`Applied ${updates.length} update(s).`);
  } else {
    console.log('Nothing to apply — every parseable number is already canonical.');
  }

  console.log(
    `\nSummary: unchanged ${unchanged} · ${apply ? 'normalized' : 'to normalize'} ${updates.length} · ` +
      `collisions ${collisions.length} · unparseable ${unparseable.length}`,
  );

  if (collisions.length) {
    console.error('\nCollisions were found — those rows still hold duplicate numbers.');
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => {
    void prisma.$disconnect();
  });
