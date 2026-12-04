// Logical backup and restore of the app's own data (every public.tt_* table) as one JSON file. Used by backup-production.js and restore-backup.js,
// by the rehearsal on a copy of real data (hosted/test/rehearse.sh) and by the tests. Values travel as JSON and come back through
// jsonb_populate_recordset, so every column type round-trips (uuid, timestamptz, bigint, jsonb, ...) without any per-type code.
//   makeBackup(client)    read-only, one consistent snapshot, never writes
//   restoreBackup(client, backup, opts)   one transaction: all or nothing
export const FORMAT = 'tt-backup-1';
const BUILTIN = '00000000-0000-4000-8000-000000000001';
const NEVER_RESTORED = ['tt_instance']; // the environment label belongs to the database, not to the data

const q = (c, text, params) => c.query(text, params);

export async function makeBackup(client) {
  await q(client, 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    const tables = {};
    const names = (await q(client, `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name LIKE 'tt\\_%' ORDER BY 1`)).rows.map((r) => r.table_name);
    for (const name of names) {
      const columns = (await q(client, `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 ORDER BY ordinal_position`, [name])).rows.map((r) => r.column_name);
      const rows = (await q(client, `SELECT coalesce(jsonb_agg(to_jsonb(t)), '[]'::jsonb) AS r FROM public.${(await q(client, 'SELECT quote_ident($1) AS i', [name])).rows[0].i} t`)).rows[0].r;
      tables[name] = { columns, rows };
    }
    const optional = async (sql) => { try { await q(client, 'SAVEPOINT s'); const r = (await q(client, sql)).rows; await q(client, 'RELEASE SAVEPOINT s'); return r; } catch { await q(client, 'ROLLBACK TO SAVEPOINT s'); return null; } };
    const auth_users = await optional('SELECT id, email FROM auth.users ORDER BY id'); // ids and emails only: no passwords, no tokens
    const storage_objects = await optional('SELECT bucket_id, name FROM storage.objects ORDER BY bucket_id, name'); // names only: file contents are not part of this backup
    const label = (await optional(`SELECT value FROM tt_instance WHERE key = 'env'`))?.[0]?.value ?? null;
    return { format: FORMAT, made_at: new Date().toISOString(), environment: label, tables, auth_users, storage_objects };
  } finally { await q(client, 'ROLLBACK'); } // read-only: nothing to commit
}

export function summarize(b) {
  const rows = Object.fromEntries(Object.entries(b.tables).map(([n, t]) => [n, t.rows.length]));
  return { environment: b.environment, made_at: b.made_at, tables: rows, total_rows: Object.values(rows).reduce((a, n) => a + n, 0), people: b.auth_users?.length ?? null, stored_files: b.storage_objects?.length ?? null };
}

/** Parents first, so foreign keys are satisfied while inserting (reverse order for deleting). */
async function fkOrder(client, names) {
  const edges = (await q(client, `SELECT c.conrelid::regclass::text AS child, c.confrelid::regclass::text AS parent FROM pg_constraint c WHERE c.contype = 'f'`)).rows
    .map((e) => ({ child: e.child.replace(/^public\./, '').replace(/"/g, ''), parent: e.parent.replace(/^public\./, '').replace(/"/g, '') }))
    .filter((e) => names.includes(e.child) && names.includes(e.parent) && e.child !== e.parent);
  const out = []; const left = new Set(names);
  while (left.size) {
    const ready = [...left].filter((n) => !edges.some((e) => e.child === n && left.has(e.parent))).sort();
    if (!ready.length) throw new Error('foreign keys form a loop between: ' + [...left].join(', '));
    for (const n of ready) { out.push(n); left.delete(n); }
  }
  return out;
}

/**
 * Puts a backup back. Without replace every target table must be empty; with replace the listed tables are emptied first
 * (this removes anything saved after the backup was made). withAuthUsers (sandbox databases only) re-creates the people in auth.users.
 * A backup made before the tutorials migration can be restored after it: rows without tutorial_id belong to tutorial #1.
 */
export async function restoreBackup(client, backup, { replace = false, withAuthUsers = false } = {}) {
  if (!backup || backup.format !== FORMAT || !backup.tables) throw new Error('This file is not a Tutorial Tracker backup.');
  await q(client, 'BEGIN');
  const touched = []; const disabled = [];
  try {
    const present = (await q(client, `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name LIKE 'tt\\_%'`)).rows.map((r) => r.table_name);
    const names = Object.keys(backup.tables).filter((n) => present.includes(n) && !NEVER_RESTORED.includes(n));
    const missing = Object.keys(backup.tables).filter((n) => !present.includes(n) && !NEVER_RESTORED.includes(n) && backup.tables[n].rows.length);
    if (missing.length) throw new Error(`The backup has data for tables this database does not have: ${missing.join(', ')}. Nothing was changed.`);
    const order = await fkOrder(client, names);
    for (const n of order) { await q(client, `ALTER TABLE public.${n} DISABLE TRIGGER USER`); disabled.push(`public.${n}`); } // keep updated_at and skip the automatic enrolment
    if (!replace) for (const n of order) if ((await q(client, `SELECT 1 FROM public.${n} LIMIT 1`)).rowCount) throw new Error(`Table ${n} already has rows. Nothing was changed. (Use replace only when you mean to overwrite them.)`);
    if (replace) for (const n of [...order].reverse()) await q(client, `DELETE FROM public.${n}`);
    if (withAuthUsers && backup.auth_users?.length) {
      await q(client, 'ALTER TABLE auth.users DISABLE TRIGGER USER'); disabled.push('auth.users');
      await q(client, `INSERT INTO auth.users (id, email) SELECT id, email FROM jsonb_populate_recordset(null::auth.users, $1::jsonb) ON CONFLICT (id) DO NOTHING`, [JSON.stringify(backup.auth_users.map(({ id, email }) => ({ id, email })))]);
    }
    for (const n of order) {
      const cols = (await q(client, `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND is_generated = 'NEVER'`, [n])).rows.map((r) => r.column_name);
      const src = backup.tables[n].rows;
      const addTutorial = cols.includes('tutorial_id') && src.length && !('tutorial_id' in src[0]);
      let done = 0;
      for (let i = 0; i < src.length; i += 2000) {
        const chunk = src.slice(i, i + 2000).map((r) => (addTutorial ? { tutorial_id: BUILTIN, ...r } : r));
        const use = cols.filter((c) => c in chunk[0] || (addTutorial && c === 'tutorial_id'));
        const list = use.map((c) => `"${c}"`).join(', ');
        await q(client, `INSERT INTO public.${n} (${list}) SELECT ${list} FROM jsonb_populate_recordset(null::public.${n}, $1::jsonb)`, [JSON.stringify(chunk)]);
        done += chunk.length;
      }
      for (const s of (await q(client, `SELECT a.attname AS col, pg_get_serial_sequence('public.' || $1, a.attname) AS seq FROM pg_attribute a WHERE a.attrelid = ('public.' || $1)::regclass AND a.attnum > 0 AND NOT a.attisdropped`, [n])).rows.filter((x) => x.seq)) {
        await q(client, `SELECT setval($1, greatest(coalesce((SELECT max("${s.col}") FROM public.${n}), 0), 1), (SELECT count(*) > 0 FROM public.${n}))`, [s.seq]);
      }
      touched.push({ table: n, rows: done });
    }
    for (const t of disabled.reverse()) await q(client, `ALTER TABLE ${t} ENABLE TRIGGER USER`);
    await q(client, 'COMMIT');
    return { tables: touched, total_rows: touched.reduce((a, t) => a + t.rows, 0) };
  } catch (e) { await q(client, 'ROLLBACK').catch(() => {}); throw e; }
}
