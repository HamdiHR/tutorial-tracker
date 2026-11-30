// Runs on every Vercel build, after hosted/content.db is built: stores the built-in tutorial as an immutable "pack" version
// in the database (tutorial #1), but only when its content changed. Nothing in the app reads packs yet (phase 2), so a failure here only warns.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { dbToPack } from '../hosted/pack-sqlite.js';
import { validatePack, canonicalJson } from '../hosted/pack.js';
const { envLabel } = createRequire(import.meta.url)('./env-guard.cjs');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const BUILTIN = '00000000-0000-4000-8000-000000000001';
if (!env.VERCEL && !process.argv.includes('--force')) { console.log('seed-pack: skipped (not a Vercel build)'); process.exit(0); }
const dbUrl = env.POSTGRES_URL_NON_POOLING || env.POSTGRES_URL;
if (!dbUrl) { console.log('seed-pack: no database URL in the environment, skipped'); process.exit(0); }

const src = new DatabaseSync(path.join(root, 'hosted/content.db'), { readOnly: true });
const pack = dbToPack(src, { title: 'Built-in tutorial', description: 'The tutorial that ships with the app.' });
src.close();
const check = validatePack(pack);
if (!check.ok) { console.warn('seed-pack: WARNING the built-in tutorial is not a valid pack, not stored:', check.errors.slice(0, 5).join(' | ')); process.exit(0); }
const hash = crypto.createHash('sha256').update(canonicalJson(pack)).digest('hex');

const { default: pg } = await import('pg');
const client = new pg.Client({ connectionString: dbUrl.replace(/\?.*$/, ''), ssl: /@(localhost|127\.0\.0\.1)[:/]/.test(dbUrl) ? false : { rejectUnauthorized: false } });
try {
  await client.connect();
  // same rule as the migration guard: only write into a database labelled for THIS environment
  const { label: expected, error } = envLabel(env);
  const dbLabel = (await client.query(`SELECT value FROM tt_instance WHERE key = 'env'`)).rows[0]?.value ?? null;
  if (error || !expected || dbLabel !== expected) { console.warn(`seed-pack: WARNING skipped (database label "${dbLabel}" does not match this build's environment "${expected}")`); process.exit(0); }
  await client.query('BEGIN');
  const latest = (await client.query(`SELECT latest_version FROM tt_tutorials WHERE id = $1 FOR UPDATE`, [BUILTIN])).rows[0];
  if (!latest) throw new Error('tutorial #1 is missing (005_tutorials.sql has not run)');
  const same = latest.latest_version > 0 && (await client.query(`SELECT 1 FROM tt_tutorial_versions WHERE tutorial_id = $1 AND version = $2 AND content_hash = $3`, [BUILTIN, latest.latest_version, hash])).rowCount;
  if (same) { await client.query('ROLLBACK'); console.log(`seed-pack: built-in tutorial unchanged (version ${latest.latest_version}, ${check.stats.steps} steps)`); }
  else {
    const v = latest.latest_version + 1;
    await client.query(`INSERT INTO tt_tutorial_versions (tutorial_id, version, pack, content_hash, source_md_ref) VALUES ($1, $2, $3::jsonb, $4, $5)`, [BUILTIN, v, JSON.stringify(pack), hash, env.VERCEL_GIT_COMMIT_SHA || null]);
    await client.query(`UPDATE tt_tutorials SET latest_version = $2 WHERE id = $1`, [BUILTIN, v]);
    await client.query('COMMIT');
    console.log(`seed-pack: built-in tutorial stored as version ${v} (${check.stats.steps} steps, ${(check.stats.bytes / 1048576).toFixed(2)} MB)`);
  }
} catch (e) {
  try { await client.query('ROLLBACK'); } catch {}
  console.warn('seed-pack: WARNING not stored:', e.message);
} finally { await client.end().catch(() => {}); }
