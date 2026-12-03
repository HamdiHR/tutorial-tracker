// POST /api/import-url through the real handler: needs a signed-in person, only allowlisted hosts, errors are readable 400s, nothing is stored.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHosted } from '../hosted/handler.js';
import { startFake, psql, SERVICE, ANON } from '../hosted/test/fake-supabase.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let pgOk = false;
try { execFileSync('psql', ['-X', '-A', '-t', '-d', 'tt_test', '-c', 'select 1 from pg_proc where proname = \'tt_create_tutorial\''], { stdio: 'pipe' }); pgOk = true; } catch { pgOk = false; }
const t = pgOk ? test : test.skip;
const A = '51111111-1111-1111-1111-111111111111';

t('hosted: import-url needs sign-in, allows only listed hosts and relays the file', async () => {
  psql(`TRUNCATE tt_user_steps, tt_user_tickets, tt_drift, tt_step_versions, tt_activity, tt_badges, tt_meta, tt_profiles, tt_allowed_emails, tt_enrollments, tt_quota, tt_ops; DELETE FROM auth.users;
        INSERT INTO tt_allowed_emails (email, role) VALUES ('a@x.com','owner'); INSERT INTO auth.users (id, email) VALUES ('${A}','a@x.com');`);
  const fake = await startFake();
  const seen = [];
  const importFetch = async (url) => { seen.push(url); return new Response('# From the web\n\n## S\n\n### T\n\nbody', { status: 200, headers: { 'content-type': 'text/plain' } }); };
  const app = createHosted({ env: { SUPABASE_URL: fake.url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE }, contentPath: path.join(ROOT, 'hosted/content.db'), version: 't', importFetch });
  const call = async (headers, body) => { try { return await app.handle('POST', '/api/import-url', headers, body); } catch (e) { return { status: e.status ?? 500, json: { error: e.message } }; } };
  const auth = { authorization: `Bearer test.${A}.a@x.com` };
  try {
    assert.equal((await call({}, { url: 'https://github.com/o/r/blob/main/a.md' })).status, 401);
    assert.equal(seen.length, 0, 'nothing is fetched for a signed-out request');
    const ok = await call(auth, { url: 'https://github.com/o/r/blob/main/a.md' });
    assert.equal(ok.status, 200); assert.match(ok.json.text, /From the web/); assert.equal(ok.json.url, 'https://raw.githubusercontent.com/o/r/main/a.md');
    assert.deepEqual(seen, ['https://raw.githubusercontent.com/o/r/main/a.md']);
    for (const url of ['https://evil.example/a.md', 'http://github.com/o/r/blob/main/a.md', 'https://169.254.169.254/x', '', undefined, 42]) {
      const r = await call(auth, { url }); assert.equal(r.status, 400, String(url)); assert.ok(r.json.error.length > 10);
    }
    assert.equal(seen.length, 1, 'refused links are never fetched');
    const scoped = await app.handle('POST', '/api/t/51111111-1111-4111-8111-111111111111/import-url', auth, { url: 'https://github.com/o/r/blob/main/a.md' }).catch((e) => ({ status: e.status }));
    assert.ok(scoped.status >= 400, 'not available under a tutorial');
  } finally { await fake.close?.(); }
});
