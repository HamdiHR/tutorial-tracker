// Runs on every Vercel build (before the app is built): applies hosted/sql/001_init.sql (idempotent),
// allows OWNER_EMAIL to register as owner and, if OWNER_BOOTSTRAP_PASSWORD is set, creates that account once.
// Skipped everywhere else (your laptop, tests) unless you pass --force.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const { envLabel, decide } = createRequire(import.meta.url)('./env-guard.cjs');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
if (!env.VERCEL && !process.argv.includes('--force')) { console.log('migrate: skipped (not a Vercel build)'); process.exit(0); }
const dbUrl = env.POSTGRES_URL_NON_POOLING || env.POSTGRES_URL;
if (!dbUrl) { console.log('migrate: no database URL in the environment, skipped'); process.exit(0); }

const { default: pg } = await import('pg');
const client = new pg.Client({ connectionString: dbUrl.replace(/\?.*$/, ''), ssl: /@(localhost|127\.0\.0\.1)[:/]/.test(dbUrl) ? false : { rejectUnauthorized: false } });
try {
  await client.connect();
  // ---- environment guard: never migrate a database that belongs to another environment (see scripts/env-guard.cjs, ENVIRONMENTS.md)
  const { label: expected, error } = envLabel(env);
  if (error) throw new Error(error);
  await client.query(`CREATE TABLE IF NOT EXISTS tt_instance (key text PRIMARY KEY, value text NOT NULL, set_at timestamptz NOT NULL DEFAULT now())`);
  await client.query('ALTER TABLE tt_instance ENABLE ROW LEVEL SECURITY'); // no policies: invisible to the public API
  const dbLabel = (await client.query(`SELECT value FROM tt_instance WHERE key = 'env'`)).rows[0]?.value ?? null;
  const hasData = !!(await client.query(`SELECT to_regclass('public.tt_profiles') AS t`)).rows[0].t && (await client.query('SELECT 1 FROM tt_profiles LIMIT 1')).rowCount > 0;
  const urls = [['the database URL used by this build', dbUrl], ['POSTGRES_URL', env.POSTGRES_URL], ['POSTGRES_URL_NON_POOLING', env.POSTGRES_URL_NON_POOLING], ['SUPABASE_URL', env.SUPABASE_URL], ['NEXT_PUBLIC_SUPABASE_URL', env.NEXT_PUBLIC_SUPABASE_URL]].map(([name, value]) => ({ name, value }));
  const verdict = decide({ expected, dbLabel, hasData, urls, prodRef: env.PRODUCTION_PROJECT_REF });
  if (!verdict.ok) {
    // Say what each checked URL looks like WITHOUT the password (user + host are not secret), so a wrong variable can be found from the log.
    const shape = (v) => { if (!v) return '(not set)'; try { const u = new URL(v); return `${u.protocol}//${u.username ? u.username + '@' : ''}${u.hostname}`; } catch { return '(not a valid URL)'; } };
    const pr = String(env.PRODUCTION_PROJECT_REF || '');
    console.error(`migrate: what this build sees (no passwords): PRODUCTION_PROJECT_REF has ${pr.length} characters and starts "${pr.slice(0, 4)}"; ` + urls.map((u) => `${u.name} = ${shape(u.value)}`).join('; '));
    throw new Error(`REFUSED to migrate: ${verdict.reason}. Nothing was changed. See ENVIRONMENTS.md.`);
  }
  if (verdict.label) await client.query(`INSERT INTO tt_instance (key, value) VALUES ('env', $1) ON CONFLICT (key) DO NOTHING`, [expected]);
  console.log(`migrate: environment guard ok (${expected}: ${verdict.reason})`);
  // 001 + 004 + 005 run in ONE transaction: 001 and 004 re-create the old function bodies and 005 replaces them with the tutorial-aware ones, so no request may see the state in between.
  const sql = (f) => fs.readFileSync(path.join(root, 'hosted/sql', f), 'utf8');
  await client.query(['BEGIN;', sql('001_init.sql'), sql('004_sync.sql'), sql('005_tutorials.sql'), sql('006_library.sql'), sql('007_create.sql'), sql('008_update.sql'), sql('009_manage.sql'), sql('010_orgs.sql'), 'COMMIT;'].join('\n'));
  console.log('migrate: schema, sync tables, tutorials and library applied');
  try {
    await client.query(fs.readFileSync(path.join(root, 'hosted/sql/003_storage.sql'), 'utf8'));
    console.log('migrate: file storage bucket + policies applied');
  } catch (e) {
    console.warn('migrate: WARNING file storage not set up (attachments stay disabled until it is):', e.message);
  }

  const owner = String(env.OWNER_EMAIL || '').trim().toLowerCase();
  if (owner) {
    await client.query(`INSERT INTO tt_allowed_emails (email, role) VALUES ($1, 'owner') ON CONFLICT (email) DO UPDATE SET role = 'owner'`, [owner]);
    console.log('migrate: owner email allowed:', owner.replace(/^(.).*(@.*)$/, '$1***$2'));
    const pw = env.OWNER_BOOTSTRAP_PASSWORD;
    const base = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
    const key = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY;
    const have = await client.query('SELECT 1 FROM tt_profiles WHERE email = $1', [owner]);
    if (pw && base && key && !have.rowCount) {
      const headers = { apikey: key, 'content-type': 'application/json' };
      if (key.startsWith('eyJ')) headers.authorization = `Bearer ${key}`;
      const r = await fetch(`${base}/auth/v1/admin/users`, { method: 'POST', headers, body: JSON.stringify({ email: owner, password: pw, email_confirm: true }) });
      const body = await r.text();
      console.log('migrate: owner account', r.ok ? 'created' : `not created (${r.status}) ${body.slice(0, 200).replace(pw, '***')}`);
    } else console.log('migrate: owner account', have.rowCount ? 'already exists' : 'not created (no bootstrap password)');
    const prof = await client.query('SELECT role FROM tt_profiles WHERE email = $1', [owner]);
    console.log('migrate: owner profile role =', prof.rows[0]?.role ?? '(none yet)');
  }
} catch (e) {
  console.error('migrate: FAILED:', e.message);
  process.exit(1);
} finally {
  await client.end().catch(() => {});
}
