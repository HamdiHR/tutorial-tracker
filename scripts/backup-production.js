// Writes a backup of the app's data to one JSON file on this computer. It only READS (a read-only transaction), prints no password and no
// secret, and does nothing else. Usage (guide on the progress page):
//   BACKUP_DB_URL="<connection string>" node scripts/backup-production.js [output-file]
// Needs: Node, and `npm install` done once in this folder. File contents (images, attachments) are not included, only their names.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { makeBackup, summarize } from './backup-lib.js';

const url = process.env.BACKUP_DB_URL;
if (!url) { console.error('Set BACKUP_DB_URL to the database connection string first (see the guide). Nothing was done.'); process.exit(1); }
let host; try { const u = new URL(url); host = `${u.username ? u.username + '@' : ''}${u.hostname}`; } catch { console.error('BACKUP_DB_URL does not look like a connection string (it should start with postgres:// or postgresql://). Nothing was done.'); process.exit(1); }
const out = process.argv[2] || `tutorial-tracker-backup-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.json`;
if (fs.existsSync(out)) { console.error(`${out} already exists. Choose another file name. Nothing was done.`); process.exit(1); }

const { default: pg } = await import('pg');
const client = new pg.Client({ connectionString: url.replace(/\?.*$/, ''), ssl: /@(localhost|127\.0\.0\.1)[:/]/.test(url) ? false : { rejectUnauthorized: false } });
try {
  console.log(`Connecting to ${host} (read-only)...`);
  await client.connect();
  const backup = await makeBackup(client);
  const text = JSON.stringify(backup);
  fs.writeFileSync(out, text, { mode: 0o600 });
  const s = summarize(backup);
  console.log(`\nBackup written: ${out}  (${(text.length / 1024).toFixed(0)} KB, sha256 ${crypto.createHash('sha256').update(text).digest('hex').slice(0, 16)}...)`);
  console.log(`Environment label of this database: ${s.environment ?? '(none)'}`);
  console.log(`People: ${s.people ?? 'not readable'}, stored files: ${s.stored_files ?? 'not readable'}, rows: ${s.total_rows}`);
  for (const [t, n] of Object.entries(s.tables)) console.log(`  ${t.padEnd(22)} ${n}`);
  console.log('\nKeep this file private: it contains your progress, notes and the e-mail addresses of the people using the app.');
} catch (e) {
  console.error('\nBackup FAILED:', e.message.replace(/postgres(ql)?:\/\/[^\s]+/g, 'postgres://...')); process.exitCode = 1;
  if (/ENOTFOUND|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|ECONNREFUSED/.test(String(e.code) + e.message)) console.error('This computer could not reach the database. Supabase direct connections (db.xxxx.supabase.co) need IPv6; try the other connection string (the one with "pooler" in its address) and run the command again.');
  if (/password authentication failed|SASL|28P01/.test(e.message)) console.error('The password in the connection string was refused. Copy the connection string again from Vercel (see the guide).');
} finally { await client.end().catch(() => {}); }
