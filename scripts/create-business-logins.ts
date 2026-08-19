/**
 * Creates Firebase Auth accounts (email + generated password) for the businesses
 * imported by CityNeeds_Import_11.sql, and writes a Markdown file of the credentials.
 *
 * The Firebase UID is set explicitly to the same `authExternalId` value that the
 * SQL script already wrote into `users` (e.g. "import:<uuid>"), so the imported
 * Postgres row and the Firebase account line up with no further DB changes.
 *
 * The import SQL is already limited to records with a real email, but the
 * placeholder-domain check below stays as a guard in case an older/unfiltered
 * file is passed in — an account on a nonexistent domain can never receive its
 * credentials or a password reset.
 *
 * This script talks only to the Firebase Admin API and the local filesystem — it
 * never connects to Postgres or S3. So it does NOT need to run on a server: run it
 * from any machine with the target project's FIREBASE_* credentials in .env.
 *
 * Usage:
 *   npx ts-node scripts/create-business-logins.ts                      # dry run
 *   npx ts-node scripts/create-business-logins.ts --apply              # create in Firebase
 *   npx ts-node scripts/create-business-logins.ts --sql=path/to.sql --out=path/to.md
 *
 * Paths default to the current working directory. Reads FIREBASE_* from .env —
 * point those at production before running with --apply.
 */
import 'dotenv/config';
import { randomInt } from 'crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { dirname, resolve } from 'path';

import * as admin from 'firebase-admin';

function argValue(name: string, fallback: string): string {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return resolve(hit ? hit.slice(name.length + 3) : fallback);
}

const SQL_PATH = argValue('sql', 'CityNeeds_Import_8.sql');
const MD_PATH = argValue('out', 'CityNeeds_Logins.md');
const PLACEHOLDER_EMAIL_DOMAIN = '@pending.cityneeds.ca';

const apply = process.argv.includes('--apply');

type Account = {
  businessName: string;
  uid: string;
  email: string;
  phone: string;
  password: string;
  /** Set once we know whether the Firebase account actually carries this password. */
  failure?: string;
};

/** Ambiguous glyphs (0/O, 1/l/I) removed so passwords survive being read aloud / retyped. */
const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generatePassword(length = 14): string {
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

/** Pipes would break the surrounding Markdown table. */
function mdCell(v: string): string {
  return v.replace(/\|/g, '\\|');
}

/**
 * Splits one `VALUES (...)` tuple into its raw values, respecting '' escaping inside string
 * literals — so a description carrying a comma or an apostrophe cannot shift the columns.
 */
function splitTuple(valuesLine: string): string[] | null {
  const open = valuesLine.indexOf('(');

  if (!valuesLine.startsWith('VALUES ') || open === -1) return null;

  const out: string[] = [];
  let current = '';
  let inString = false;
  // now() and other calls nest parens/commas that must not be read as value separators.
  let depth = 0;

  for (let i = open + 1; i < valuesLine.length; i++) {
    const ch = valuesLine[i];

    if (inString) {
      if (ch !== "'") {
        current += ch;
      } else if (valuesLine[i + 1] === "'") {
        current += "'";
        i++;
      } else {
        inString = false;
      }
      continue;
    }

    if (ch === "'") inString = true;
    else if (ch === '(') {
      depth++;
      current += ch;
    } else if (ch === ')' && depth > 0) {
      depth--;
      current += ch;
    } else if (ch === ',' && depth === 0) {
      out.push(current.trim());
      current = '';
    } else if (ch === ')') {
      out.push(current.trim());
      return out;
    } else current += ch;
  }

  return null;
}

/** Maps an `INSERT INTO <table> (a, "b")` line plus its `VALUES (...)` line to { column: value }. */
function parseInsert(
  insertLine: string,
  valuesLine: string | undefined,
): Record<string, string> | null {
  const columns = insertLine.match(/\(([^)]*)\)/)?.[1];

  if (!columns || valuesLine === undefined) return null;

  const names = columns.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
  const values = splitTuple(valuesLine.trim());

  if (!values || values.length !== names.length) return null;

  return Object.fromEntries(names.map((name, i) => [name, values[i]]));
}

/**
 * Pulls (uid, email, phone) out of the users INSERTs, and the business name out of the
 * businesses INSERT that owns each of them. The `-- ==== <name> (Listing Form) ====` section
 * header is only a fallback now: when it failed to match, every Business cell in the generated
 * credentials file came out blank with nothing in the output saying so.
 */
function parseSql(): Account[] {
  const lines = readFileSync(SQL_PATH, 'utf8')
    .split('\n')
    .map((l) => l.replace(/\r$/, ''));
  const accounts: Account[] = [];
  const byUserId = new Map<string, Account>();
  let currentName = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    const header = line.match(/^--\s*=+\s*(.+?)\s*\((?:Listing Form|Leads)\)/);

    if (header) {
      currentName = header[1];
      continue;
    }

    if (line.startsWith('INSERT INTO businesses ')) {
      const row = parseInsert(line, lines[i + 1]);
      const owner = row?.ownerUserId ? byUserId.get(row.ownerUserId) : undefined;

      if (row?.name && owner) owner.businessName = row.name;
      continue;
    }

    if (!line.startsWith('INSERT INTO users ')) continue;

    const row = parseInsert(line, lines[i + 1]);

    if (!row?.id || !row.authExternalId || !row.email) {
      throw new Error(`Could not parse users INSERT: ${line.slice(0, 120)}\n${lines[i + 1] ?? ''}`);
    }

    if (row.email.endsWith(PLACEHOLDER_EMAIL_DOMAIN)) {
      console.warn(`  skipping ${currentName} — placeholder email ${row.email}`);
      continue;
    }

    const account: Account = {
      businessName: currentName,
      uid: row.authExternalId,
      email: row.email,
      phone: row.phone ?? '',
      password: generatePassword(),
    };

    byUserId.set(row.id, account);
    accounts.push(account);
  }

  const unnamed = accounts.filter((a) => !a.businessName);

  if (unnamed.length) {
    throw new Error(
      `No business name for: ${unnamed.map((a) => a.email).join(', ')}.\n` +
        'Every account needs one — the credentials file is handed to the owners by name. ' +
        'Add a `-- ==== <name> (Listing Form) ====` header above the block, or an ' +
        '`INSERT INTO businesses` whose "ownerUserId" points at the user.',
    );
  }

  return accounts;
}

function buildMarkdown(accounts: Account[], projectId: string): string {
  const ok = accounts.filter((a) => !a.failure);
  const failed = accounts.filter((a) => a.failure);

  const out: string[] = [];
  out.push('# CityNeeds — business login credentials');
  out.push('');
  out.push(
    `Firebase project: \`${projectId}\` · working credentials: ${ok.length}` +
      (failed.length ? ` · not created: ${failed.length}` : ''),
  );
  out.push('');
  out.push(
    'The owner enters the email and password in the app and lands straight in their profile.',
  );
  out.push('');

  out.push('## Credentials');
  out.push('');
  out.push('| # | Business | Login (email) | Password |');
  out.push('|---|----------|---------------|----------|');
  ok.forEach((a, i) => {
    out.push(`| ${i + 1} | ${mdCell(a.businessName)} | \`${a.email}\` | \`${a.password}\` |`);
  });
  out.push('');

  out.push('## One by one (easy to copy)');
  out.push('');
  for (const a of ok) {
    out.push(`**${a.businessName}**`);
    out.push('');
    out.push('```');
    out.push(a.email);
    out.push(a.password);
    out.push('```');
    out.push('');
  }

  out.push('## Phones and Firebase UIDs');
  out.push('');
  out.push('| Business | Phone | Firebase UID |');
  out.push('|----------|-------|--------------|');
  for (const a of ok) {
    out.push(`| ${mdCell(a.businessName)} | \`${a.phone}\` | \`${a.uid}\` |`);
  }
  out.push('');

  if (failed.length) {
    out.push('## Not created — needs manual attention');
    out.push('');
    out.push('These businesses have no password and cannot log in.');
    out.push('');
    out.push('| Business | Email | Reason |');
    out.push('|----------|-------|--------|');
    for (const a of failed) {
      out.push(`| ${mdCell(a.businessName)} | \`${a.email}\` | ${mdCell(a.failure!)} |`);
    }
    out.push('');
  }

  out.push('---');
  out.push(`Generated ${new Date().toISOString().slice(0, 10)} from \`${SQL_PATH}\`.`);
  out.push('');

  return out.join('\n');
}

async function main() {
  if (!existsSync(SQL_PATH)) {
    throw new Error(`SQL file not found: ${SQL_PATH}\nPass one with --sql=<path>`);
  }
  console.log(`Reading: ${SQL_PATH}`);

  const accounts = parseSql();
  console.log(`Parsed ${accounts.length} businesses with a real email.\n`);

  if (!apply) {
    console.log('DRY RUN — nothing written to Firebase. Re-run with --apply to create accounts.\n');
    for (const acc of accounts)
      console.log(
        `  would create ${acc.email.padEnd(34)} ${acc.businessName.padEnd(30)} uid=${acc.uid}`,
      );
    // Deliberately no file on a dry run: the passwords above were never set on any
    // account, so writing them out would leave a credentials file nobody can log in with.
    console.log(`\nNo file written (dry run). ${MD_PATH} left untouched.`);
    return;
  }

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
  console.log(`Firebase project: ${projectId}\n`);

  const auth = admin.auth();

  for (const acc of accounts) {
    try {
      await auth.createUser({
        uid: acc.uid,
        email: acc.email,
        password: acc.password,
        displayName: acc.businessName,
        emailVerified: true, // credentials are handed over out-of-band, not self-signup
      });
      console.log(`  created  ${acc.email.padEnd(34)} uid=${acc.uid}`);
    } catch (err: any) {
      const code = err?.errorInfo?.code ?? String(err);

      if (code === 'auth/uid-already-exists') {
        // Re-run: reset the password to the freshly generated one so the file stays truthful.
        // Keep the failure local — one bad account must not abort the loop and cost every
        // other account its (already set) password, which only exists in memory until the
        // Markdown file is written at the end.
        try {
          await auth.updateUser(acc.uid, { email: acc.email, password: acc.password });
          console.log(`  updated  ${acc.email.padEnd(34)} uid=${acc.uid} (already existed)`);
        } catch (updateErr: any) {
          acc.failure = `uid exists but could not be updated: ${
            updateErr?.errorInfo?.code ?? String(updateErr)
          }`;
          console.error(`  FAILED   ${acc.email} — ${acc.failure}`);
        }
      } else if (code === 'auth/email-already-exists') {
        acc.failure = 'email already belongs to a different Firebase UID — resolve manually';
        console.error(`  SKIPPED  ${acc.email} — ${acc.failure}`);
      } else {
        acc.failure = code;
        console.error(`  FAILED   ${acc.email}: ${code}`);
      }
    }
  }

  const okCount = accounts.filter((a) => !a.failure).length;
  const failedCount = accounts.length - okCount;

  mkdirSync(dirname(MD_PATH), { recursive: true });
  writeFileSync(MD_PATH, buildMarkdown(accounts, projectId), 'utf8');
  console.log(`\nWrote ${MD_PATH} — ${okCount} working credentials`);
  if (failedCount) {
    console.log(`WARNING: ${failedCount} account(s) not created — see the file's last section.`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
