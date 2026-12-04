// Puts a backup file (from backup-production.js) back into a database. DESTRUCTIVE with --replace (it empties the app's tables first), so it
// refuses to run unless you name the database host you mean. Usage:
//   RESTORE_DB_URL="<connection string>" node scripts/restore-backup.js <backup.json> --confirm-host=<host> [--replace] [--with-auth-users]
// --with-auth-users re-creates the people in auth.users and is meant for throw-away local databases only (production keeps its own people).
import fs from 'node:fs';
import { restoreBackup, summarize } from './backup-lib.js';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
const flag = (n) => args.includes(`--${n}`);
const confirm = (args.find((a) => a.startsWith('--confirm-host=')) || '').slice('--confirm-host='.length);
const url = process.env.RESTORE_DB_URL;
if (!file || !url) { console.error('Usage: RESTORE_DB_URL="..." node scripts/restore-backup.js <backup.json> --confirm-host=<host> [--replace] [--with-auth-users]'); process.exit(1); }
let host; try { host = new URL(url).hostname; } catch { console.error('RESTORE_DB_URL does not look like a connection string.'); process.exit(1); }
if (confirm !== host) { console.error(`Safety check: this would write into the database on host "${host}". Add --confirm-host=${host} if that is really what you mean. Nothing was done.`); process.exit(1); }
const backup = JSON.parse(fs.readFileSync(file, 'utf8'));
const s = summarize(backup);
console.log(`Backup from ${s.made_at} (environment "${s.environment}"): ${s.total_rows} rows in ${Object.keys(s.tables).length} tables.`);
const { default: pg } = await import('pg');
const client = new pg.Client({ connectionString: url.replace(/\?.*$/, ''), ssl: /^(localhost|127\.0\.0\.1)$/.test(host) ? false : { rejectUnauthorized: false } });
try {
  await client.connect();
  const r = await restoreBackup(client, backup, { replace: flag('replace'), withAuthUsers: flag('with-auth-users') });
  console.log(`Restored ${r.total_rows} rows:`); for (const t of r.tables) console.log(`  ${t.table.padEnd(22)} ${t.rows}`);
} catch (e) { console.error('Restore FAILED, nothing was changed:', e.message.replace(/postgres(ql)?:\/\/[^\s]+/g, 'postgres://...')); process.exitCode = 1; }
finally { await client.end().catch(() => {}); }
