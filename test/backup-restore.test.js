// Backup and restore of the app's data (scripts/backup-lib.js) on real Postgres: round trip, read-only, safety refusals, and restoring a
// pre-tutorials backup into a migrated database. Needs the local test Postgres (skipped when it is down, like the other database tests).
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { makeBackup, restoreBackup, summarize } from '../scripts/backup-lib.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SQL = (f) => path.join(ROOT, 'hosted/sql', f);
const TST = (f) => path.join(ROOT, 'hosted/test', f);
const psql = (db, args, input) => execFileSync('psql', ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', db, ...args], { input, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, PGOPTIONS: '-c client_min_messages=warning' } });
let pgOk = true; try { psql('postgres', ['-c', 'select 1']); } catch { pgOk = false; }
const t = pgOk ? test : test.skip;
const MIGRATE = ['001_init.sql', '004_sync.sql', '005_tutorials.sql', '006_library.sql', '007_create.sql', '008_update.sql', '009_manage.sql', '010_orgs.sql'];
const fresh = (db) => { psql('postgres', ['-c', `drop database if exists ${db}`, '-c', `create database ${db}`]); psql(db, ['-f', TST('stub-supabase.sql')]); };
const migrate = (db, files) => psql(db, [], ['BEGIN;', ...files.map((f) => fs.readFileSync(SQL(f), 'utf8')), 'COMMIT;'].join('\n'));
const connect = async (db) => { const c = new pg.Client({ database: db }); await c.connect(); return c; };
const dump = async (c, name) => (await c.query(`SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text), '[]') AS r FROM ${name} t`)).rows[0].r;

t('backup: round trip of realistic data into an empty database, identical table by table (updated_at included)', async () => {
  fresh('tt_bk_a'); fresh('tt_bk_b');
  migrate('tt_bk_a', ['001_init.sql', '004_sync.sql']); psql('tt_bk_a', ['-f', TST('parity-before.sql')]);
  const a = await connect('tt_bk_a'); const b = await connect('tt_bk_b');
  try {
    const before = await dump(a, 'tt_user_steps');
    const backup = await makeBackup(a);
    assert.equal(await dump(a, 'tt_user_steps').then((x) => JSON.stringify(x)), JSON.stringify(before), 'making a backup changes nothing');
    const s = summarize(backup); assert.equal(s.people, 2); assert.ok(s.tables.tt_user_steps === 600 && s.tables.tt_activity === 100, JSON.stringify(s.tables));
    assert.ok(!JSON.stringify(backup).includes('password'), 'no credentials in the file');
    migrate('tt_bk_b', ['001_init.sql', '004_sync.sql']);
    const r = await restoreBackup(b, JSON.parse(JSON.stringify(backup)), { withAuthUsers: true });
    assert.equal(r.total_rows, s.total_rows - (s.tables.tt_instance || 0));
    for (const tbl of Object.keys(backup.tables).filter((n) => n !== 'tt_instance')) assert.deepEqual(await dump(b, tbl), await dump(a, tbl), tbl);
    // sequences continue after the restored ids
    await b.query(`INSERT INTO tt_activity (user_id, type, ticket_id, step_key) VALUES ('00000000-0000-0000-0000-0000000000a1','done','S1-T1','new')`);
    assert.equal((await b.query('SELECT count(*)::int AS n FROM tt_activity')).rows[0].n, 101);
  } finally { await a.end(); await b.end(); }
});

t('restore: refuses a non-empty database and a wrong file, and is all-or-nothing', async () => {
  const a = await connect('tt_bk_a'); const b = await connect('tt_bk_b');
  try {
    const backup = await makeBackup(a);
    await assert.rejects(restoreBackup(b, backup, {}), /already has rows/);
    await assert.rejects(restoreBackup(b, { format: 'nope' }, {}), /not a Tutorial Tracker backup/);
    const bad = JSON.parse(JSON.stringify(backup)); bad.tables.tt_badges.rows.push({ user_id: '99999999-9999-9999-9999-999999999999', key: 'x', family: 'f', tier: 1 }); // person who does not exist: foreign key fails late
    const before = await dump(b, 'tt_user_steps');
    await assert.rejects(restoreBackup(b, bad, { replace: true }));
    assert.deepEqual(await dump(b, 'tt_user_steps'), before, 'a failed restore leaves everything as it was');
    const extra = JSON.parse(JSON.stringify(backup)); extra.tables.tt_from_the_future = { columns: ['id'], rows: [{ id: 1 }] };
    await assert.rejects(restoreBackup(b, extra, { replace: true }), /does not have: tt_from_the_future/);
  } finally { await a.end(); await b.end(); }
});

t('restore: a backup from before the tutorials migration goes back into a migrated database (tutorial #1), tt_state unchanged', async () => {
  const a = await connect('tt_bk_a'); const b = await connect('tt_bk_b');
  try {
    const old = await makeBackup(a); // schema 001 + 004 only
    assert.ok(!('tt_tutorials' in old.tables));
    migrate('tt_bk_b', MIGRATE); // b now has the new schema (its old rows got tutorial_id by the migration)
    const BUILTIN = '00000000-0000-4000-8000-000000000001';
    const before = JSON.stringify(await dump(b, 'tt_user_steps'));
    await b.query(`INSERT INTO tt_user_steps (user_id, ticket_id, step_key, done, tutorial_id) VALUES ('00000000-0000-0000-0000-0000000000a1','Z','new',true,'${BUILTIN}')`); // "newer" data that the restore will remove
    await restoreBackup(b, old, { replace: true });
    assert.equal(JSON.stringify(await dump(b, 'tt_user_steps')), before);
    assert.equal((await b.query(`SELECT count(*)::int AS n FROM tt_user_steps WHERE tutorial_id <> '${BUILTIN}'`)).rows[0].n, 0);
    for (const u of ['00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a2']) {
      await b.query(`SELECT set_config('request.jwt.claim.sub', '${u}', false)`);
      const s = (await b.query('SELECT tt_state(400) AS s')).rows[0].s; assert.equal(s.steps.length, 300);
    }
    assert.ok((await b.query('SELECT count(*)::int AS n FROM tt_enrollments')).rows[0].n >= 2, 'tables not in the backup are left alone');
  } finally { await a.end(); await b.end(); psql('postgres', ['-c', 'drop database if exists tt_bk_a', '-c', 'drop database if exists tt_bk_b']); }
});
