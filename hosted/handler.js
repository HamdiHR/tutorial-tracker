// Hosted (Vercel + Supabase) request handler. Transport-agnostic: handle(method, url, headers, body) -> {status, json}.
// Per request: verify the person -> load their saved state (one RPC) -> run the normal app API on a private copy of the
// tutorial -> save only what changed (one RPC). Their own token is used for data calls, so Postgres row-level
// security is the real wall between people; the service key is used only for invites and the first-login flag.
import { createApi, HttpError } from '../server/api.js';
import { bulk } from '../server/progress.js';
import { award } from '../server/badges.js';
import { openWorking, openWorkingFromPack, hydrate, extract, diff, textHash } from './state.js';
import { validatePack, canonicalJson } from './pack.js';
import { createHash } from 'node:crypto';
import { fetchMarkdown, ImportUrlError } from './import-url.js';

const BUILTIN = '00000000-0000-4000-8000-000000000001'; // tutorial #1: has a ready-made content file, and old app calls without a tutorial mean this one
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;

export function createHosted({ env = process.env, contentPath, fetchImpl = fetch, importFetch = fetch, version = '0.0.0', build = '' }) {
  const base = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '');
  const anon = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_PUBLISHABLE_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY || '';
  const service = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || '';
  const siteUrl = (env.SITE_URL || (env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '')).replace(/\/$/, '');
  const cfg = { version, hosted: true, dataDir: '', dbPath: '', contentDir: '', exportDir: '' };
  const verified = new Map();
  const packs = new Map(); // `${tutorialId}:${version}` -> pack. A version never changes, so this is safe to keep; only reached after tt_state proved the person follows the tutorial.

  const configured = () => { if (!base || !anon) throw new HttpError(503, 'Hosting is not configured (missing Supabase settings).'); };
  async function call(method, pathQuery, { key, bearer, body, headers = {} } = {}) {
    const h = { apikey: key, 'content-type': 'application/json', ...headers };
    if (bearer) h.authorization = `Bearer ${bearer}`; // the person's own access token
    else if (String(key).startsWith('eyJ')) h.authorization = `Bearer ${key}`; // legacy JWT keys; new-style secret keys are not JWTs: apikey alone is enough
    let res;
    try { res = await fetchImpl(base + pathQuery, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }); }
    catch { throw new HttpError(502, 'Could not reach the database.'); }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    return { status: res.status, ok: res.ok, data };
  }

  async function who(token) {
    const hit = verified.get(token);
    if (hit && hit.exp > Date.now()) return hit.user;
    const r = await call('GET', '/auth/v1/user', { key: anon, bearer: token });
    if (!r.ok || !r.data?.id) throw new HttpError(401, 'Please sign in again.');
    const user = { id: r.data.id, email: String(r.data.email || '').toLowerCase() };
    if (verified.size > 200) verified.clear();
    verified.set(token, { user, exp: Date.now() + 60_000 });
    return user;
  }
  const rpc = async (name, args, token) => {
    const r = await call('POST', `/rest/v1/rpc/${name}`, { key: anon, bearer: token, body: args });
    if (r.status === 403 && /not following this tutorial/i.test(JSON.stringify(r.data))) throw new HttpError(403, 'You are not following this tutorial.'); // a wall around one tutorial, not a sign-in problem
    if (r.status === 401 || r.status === 403) throw new HttpError(401, 'Please sign in again.');
    if (r.status === 400 && name === 'tt_create_tutorial' && typeof r.data?.message === 'string') throw new HttpError(400, r.data.message.slice(0, 300)); // limits and checks written for people
    if (!r.ok) { console.error(`rpc ${name} failed`, r.status, JSON.stringify(r.data)?.slice(0, 300)); throw new HttpError(502, name.startsWith('tt_apply') ? 'Could not save your changes. Try again.' : 'Could not load your data. Try again.'); }
    return r.data;
  };
  const asService = (method, pathQuery, body, headers) => {
    if (!service) throw new HttpError(503, 'Server key missing (SUPABASE_SERVICE_ROLE_KEY).');
    return call(method, pathQuery, { key: service, body, headers });
  };

  /** Run fn(api, db, state) on this person's data; save what changed when `write`. */
  /** An operation made offline is dated when it was made, not when it uploaded. Only rows this operation changed are re-dated. */
  function retime(d, before, ms) {
    const iso = new Date(ms).toISOString();
    const was = new Map([...before.steps.values()].map((v) => [`${v.t}|${v.k}`, v.done_at]));
    for (const st of d.steps.set) if (st.done && st.done_at && was.get(`${st.t}|${st.k}`) !== st.done_at) st.done_at = iso;
    for (const a of d.activity || []) a.ts = iso;
    for (const v of d.versions || []) v.ts = iso;
  }
/**
   * Two devices changed the same thing while apart. `base` holds what this change started from (fingerprints of the texts, the old
   * checkbox/status); `st` is the server's current state. Rule (decided in the plan): the newest change is the value, and for notes
   * the other version is kept visibly as a "Conflict copy". Returns the number of notes that had a conflict.
   */
  function resolve(d, state, base, opTime) {
    if (!base) return 0;
    let n = 0;
    const mine = opTime || Date.now();
    const stamp = new Date(mine).toISOString().slice(0, 16).replace('T', ' ');
    const merge = (offline, server, srvMs) => {
      const offlineWins = mine >= srvMs;
      const [win, lose] = offlineWins ? [offline, server] : [server, offline];
      if (!lose || !win) return win || lose;
      return `${win}\n\n— Conflict copy (${offlineWins ? 'the version it replaced' : 'saved offline ' + stamp}) —\n${lose}`;
    };
    const srvSteps = new Map((state.steps || []).map((r) => [`${r.t}|${r.k}`, r]));
    for (const st of d.steps.set) {
      const b = base.s?.[`${st.t}|${st.k}`]; if (!b) continue;
      const srv = srvSteps.get(`${st.t}|${st.k}`);
      const srvNote = srv?.note ?? '', srvMs = srv?.ua ? Date.parse(srv.ua) : 0;
      if (textHash(srvNote) !== b.n && st.note !== srvNote) { st.note = merge(st.note, srvNote, srvMs); n++; }
      // step text: body gets a conflict copy like a note (only when both sides really have edited text), title: the newest wins
      if (b.b !== undefined && srv?.body && st.body && textHash(srv.body) !== b.b && st.body !== srv.body) { st.body = merge(st.body, srv.body, srvMs); n++; }
      if (b.h !== undefined && srv?.title && st.title && textHash(srv.title) !== b.h && st.title !== srv.title && mine < srvMs) st.title = srv.title;
      if (srv && srv.done !== b.d && st.done !== srv.done && mine < srvMs) { st.done = srv.done; st.done_at = srv.done_at; } // checkbox: the newest wins
    }
    const srvTickets = new Map((state.tickets || []).map((r) => [r.t, r]));
    for (const t of d.tickets.set) {
      const b = base.t?.[t.t]; if (!b) continue;
      const srv = srvTickets.get(t.t);
      const srvNote = srv?.note ?? '', srvMs = srv?.ua ? Date.parse(srv.ua) : 0;
      if (textHash(srvNote) !== b.n && t.note !== srvNote) { t.note = merge(t.note, srvNote, srvMs); n++; }
      if (srv && (srv.ov ?? null) !== b.o && (t.ov ?? null) !== (srv.ov ?? null) && mine < srvMs) t.ov = srv.ov ?? null; // status: the newest wins
    }
    return n;
  }
  /** tt_state for the app's tutorial #1 (old shape, no argument) or for a named tutorial. */
  const stateRpc = (token, days, tutorialId) => rpc('tt_state', tutorialId ? { p_days: days, p_tutorial: tutorialId } : { p_days: days }, token);
  /** A private working copy of the tutorial's content: the ready-made file for #1, otherwise built from the stored pack (checked again here: a stored pack is data, not code). */
  async function openContent(token, tutorialId, state) {
    if (!tutorialId || tutorialId === BUILTIN) return openWorking(contentPath);
    const version = state?.tutorial?.pinned_version || state?.tutorial?.latest_version;
    if (!version) throw new HttpError(409, 'This tutorial has no content yet.');
    const key = `${tutorialId}:${version}`;
    let pack = packs.get(key);
    if (!pack) {
      const got = await rpc('tt_get_pack', { p_tutorial: tutorialId }, token);
      if (!got?.pack) throw new HttpError(409, 'This tutorial has no content yet.');
      const v = validatePack(got.pack);
      if (!v.ok) { console.error('stored pack failed validation', tutorialId, got.version, v.errors.slice(0, 3)); throw new HttpError(500, 'This tutorial\'s content is damaged.'); }
      pack = got.pack;
      if (packs.size >= 20) packs.delete(packs.keys().next().value);
      packs.set(`${tutorialId}:${got.version}`, pack);
    }
    return openWorkingFromPack(pack);
  }
  async function withUser(token, write, fn, opId, opTime, base, info, tutorialId) {
    const state = await stateRpc(token, 400, tutorialId);
    if (!state?.profile) throw new HttpError(403, 'This account has not been invited.');
    const work = await openContent(token, tutorialId, state);
    try {
      hydrate(work.db, state);
      const before = extract(work.db);
      const api = createApi(work.db, cfg);
      const out = await fn(api, work.db, state);
      if (write) {
        const d = diff(work.db, before, extract(work.db));
        if (d && opTime) retime(d, before, opTime);
        if (d && base && info) info.conflicts = resolve(d, state, base, opTime);
        const scope = tutorialId ? { p_tutorial: tutorialId } : {};
        if (d) await (opId ? rpc('tt_apply_v2', { p: d, p_op: opId, ...scope }, token) : rpc('tt_apply', { p: d, ...scope }, token)); // with an operation id a retried save is applied at most once
      }
      return out;
    } finally { work.close(); }
  }

  const requireOwner = (state) => { if (state.profile.role !== 'owner') throw new HttpError(403, 'Only the owner can do this.'); };

  async function handle(method, url, headers, body) {
    const u = new URL(url, 'http://x');
    let p = u.pathname.replace(/\/+$/, '') || '/';
    if (p === '/api/health') return { status: 200, json: { ok: true, hosted: true } };
    configured();
    if (p === '/api/config' && method === 'GET') return { status: 200, json: { hosted: true, supabaseUrl: base, anonKey: anon, version, build } };

    const token = /^Bearer (.+)$/i.exec(String(headers.authorization || headers.Authorization || ''))?.[1];
    if (!token) throw new HttpError(401, 'Please sign in.');
    const user = await who(token);

    // /api/t/<tutorialId>/<same routes as before>: the same app API, on one tutorial. Without the prefix everything means tutorial #1 (so the live app keeps working).
    let tutorialId = null;
    const tm = /^\/api\/t\/([^/]+)(\/.*)?$/.exec(p);
    if (tm) {
      if (!UUID.test(tm[1])) throw new HttpError(404, 'Unknown tutorial.');
      const rest = tm[2] || '/';
      if (/^\/(me|onboarding|admin|config|health|tutorials|t)(\/|$)/.test(rest) || rest === '/') throw new HttpError(404, 'Unknown endpoint');
      tutorialId = tm[1].toLowerCase();
      p = '/api' + rest;
    }
    // The tutorials I follow (library home, switcher). Only my own enrolments, through my token.
    if (p === '/api/tutorials' && method === 'GET' && !tutorialId) {
      const lib = await rpc('tt_library', {}, token);
      return { status: 200, json: { tutorials: Array.isArray(lib) ? lib : [] } };
    }

    // Create a tutorial from a pack (the importer built it in the browser; it is checked again here, so nothing invalid is ever stored).
    if (p === '/api/tutorials' && method === 'POST' && !tutorialId) {
      const pack = body?.pack;
      const v = validatePack(pack);
      if (!v.ok) throw new HttpError(400, `This tutorial cannot be saved: ${v.errors.slice(0, 3).join(' ')}`);
      const hash = createHash('sha256').update(canonicalJson(pack)).digest('hex');
      const made = await rpc('tt_create_tutorial', { p_title: pack.title, p_description: pack.description || '', p_lang: pack.lang || 'en', p_pack: pack, p_hash: hash }, token);
      return { status: 201, json: made };
    }

    // Pause, archive or restore a tutorial in my library (only my own enrolment changes; progress stays).
    const sm = /^\/api\/tutorials\/([^/]+)\/status$/.exec(p);
    if (sm && method === 'PUT' && !tutorialId) {
      if (!UUID.test(sm[1])) throw new HttpError(404, 'Unknown tutorial.');
      const res = await rpc('tt_set_enrollment', { p_tutorial: sm[1].toLowerCase(), p_status: String(body?.status || '') }, token);
      return { status: 200, json: res };
    }

    // Fetch a markdown file for the importer (allowlisted file hosts only; see import-url.js). Needs a signed-in person, stores nothing.
    if (p === '/api/import-url' && method === 'POST' && !tutorialId) {
      try { return { status: 200, json: await fetchMarkdown(body?.url, { fetchImpl: importFetch }) }; }
      catch (e) { if (e instanceof ImportUrlError) throw new HttpError(400, e.message); throw e; }
    }

    if (p === '/api/me' && method === 'GET') {
      return { status: 200, json: await withUser(token, false, (_a, _d, st) => ({ id: user.id, email: user.email, role: st.profile.role, onboarded: !!st.profile.start_mode, start: { mode: st.profile.start_mode, ticket: st.profile.start_ticket, markedPrevious: !!st.profile.marked_previous } })) };
    }

    if (p === '/api/onboarding' && method === 'POST') {
      return { status: 200, json: await withUser(token, true, async (api, db, st) => {
        const redo = body.redo === true;
        if (st.profile.start_mode && !redo) throw new HttpError(409, 'You already chose where to start.');
        const mode = body.mode;
        if (mode !== 'zero' && mode !== 'point') throw new HttpError(400, 'Choose "zero" or "point".');
        let marked = 0;
        let ticketId = null;
        if (redo) bulk(db, 'reset', { all: true });
        if (mode === 'point') {
          ticketId = String(body.ticketId || '');
          const order = db.prepare(`SELECT t.id FROM tickets t JOIN sprints s ON s.id=t.sprint_id WHERE t.kind='ticket' AND t.deferred=0 AND t.orphan=0 ORDER BY s.ord, t.ord`).all().map((r) => r.id);
          const at = order.indexOf(ticketId);
          if (at < 0) throw new HttpError(400, 'Unknown ticket.');
          if (body.markPrevious === true && at > 0) {
            marked = bulk(db, 'done', { ticketIds: order.slice(0, at) }).steps;
            db.prepare(`INSERT INTO activity (type, ticket_id, info) VALUES ('start', ?, ?)`).run(ticketId, `${marked} steps marked done`);
          }
          db.prepare(`INSERT INTO meta (key,value) VALUES ('resume',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`).run(JSON.stringify({ ticketId, stepId: null }));
        }
        award(db); // badges for what you already did are recorded silently, not celebrated
        return { mode, ticketId, marked, markPrevious: body.markPrevious === true, redo };
      }).then(async (res) => {
        const r = await asService('PATCH', `/rest/v1/tt_profiles?user_id=eq.${encodeURIComponent(user.id)}`, { start_mode: res.mode, start_ticket: res.ticketId, marked_previous: res.mode === 'point' && res.markPrevious, onboarded_at: new Date().toISOString() }, { Prefer: 'return=minimal' });
        if (!r.ok) throw new HttpError(502, 'Could not save your choice. Try again.');
        return { ok: true, mode: res.mode, ticketId: res.ticketId, marked: res.marked };
      }) };
    }

    if (p.startsWith('/api/admin/')) {
      const st = await rpc('tt_state', { p_days: 1 }, token);
      if (!st?.profile) throw new HttpError(403, 'This account has not been invited.');
      requireOwner(st);
      if (p === '/api/admin/people' && method === 'GET') {
        const [al, pr] = await Promise.all([asService('GET', '/rest/v1/tt_allowed_emails?select=email,role,created_at&order=created_at'), asService('GET', '/rest/v1/tt_profiles?select=email,role,start_mode,created_at&order=created_at')]);
        if (!al.ok || !pr.ok) throw new HttpError(502, 'Could not load people.');
        const joined = new Map(pr.data.map((x) => [x.email, x]));
        return { status: 200, json: { people: al.data.map((a) => ({ email: a.email, role: a.role, joined: joined.has(a.email), onboarded: !!joined.get(a.email)?.start_mode })) } };
      }
      if (p === '/api/admin/invite' && method === 'POST') {
        const email = String(body.email || '').trim().toLowerCase();
        if (!EMAIL.test(email)) throw new HttpError(400, 'Enter a valid email address.');
        const r = await asService('POST', '/rest/v1/tt_allowed_emails?on_conflict=email', { email, role: 'member', invited_by: user.id }, { Prefer: 'resolution=ignore-duplicates,return=minimal' });
        if (!r.ok) throw new HttpError(502, 'Could not save the invite.');
        let sent = false;
        const inv = await asService('POST', `/auth/v1/invite${siteUrl ? `?redirect_to=${encodeURIComponent(siteUrl)}` : ''}`, { email });
        sent = inv.ok;
        return { status: 200, json: { ok: true, email, emailSent: sent, note: sent ? 'Invitation email sent.' : 'Invite saved. The email could not be sent (it may already have an account, or the email limit was reached). They can still open the site and choose "Create account" with this email.' } };
      }
      if (p === '/api/admin/invite' && method === 'DELETE') {
        const email = String(body.email || '').trim().toLowerCase();
        const pr = await asService('GET', `/rest/v1/tt_profiles?select=user_id&email=eq.${encodeURIComponent(email)}`);
        if (pr.ok && pr.data.length) throw new HttpError(409, 'This person already has an account.');
        await asService('DELETE', `/rest/v1/tt_allowed_emails?email=eq.${encodeURIComponent(email)}`, undefined, { Prefer: 'return=minimal' });
        return { status: 200, json: { ok: true } };
      }
      throw new HttpError(404, 'Unknown endpoint');
    }

    // The person's saved state (what tt_state returns), for the in-browser engine. Only their own rows: the call uses their token.
    if (p === '/api/state' && method === 'GET') {
      const st = await stateRpc(token, 400, tutorialId);
      if (!st?.profile) throw new HttpError(403, 'This account has not been invited.');
      return { status: 200, json: st };
    }
    // The content of one tutorial I follow (the version I pinned), for the in-browser engine. Immutable per version, so the browser keeps it.
    if (p === '/api/pack' && method === 'GET' && tutorialId) {
      const got = await rpc('tt_get_pack', { p_tutorial: tutorialId }, token);
      if (!got?.pack) throw new HttpError(404, 'This tutorial has no content yet.');
      return { status: 200, json: got };
    }
    // Update a tutorial I own with new content (the browser matched it to the old ids first). Adds an immutable version; `dry: true` only measures what
    // would happen to my finished steps. Checked again here, like creating.
    if (p === '/api/pack' && method === 'PUT' && tutorialId) {
      const pack = body?.pack;
      const v = validatePack(pack);
      if (!v.ok) throw new HttpError(400, `This tutorial cannot be saved: ${v.errors.slice(0, 3).join(' ')}`);
      const hash = createHash('sha256').update(canonicalJson(pack)).digest('hex');
      const res = await rpc('tt_update_tutorial', { p_tutorial: tutorialId, p_title: pack.title, p_description: pack.description || '', p_pack: pack, p_hash: hash, p_dry: body?.dry === true }, token);
      return { status: 200, json: res };
    }
    // Restore from a backup file made by "Export my data": the rows in the file overwrite the current ones. Only the person's own rows (their token),
    // only steps that exist in the tutorial, activity history is not restored (it would double up).
    if (p === '/api/restore' && method === 'POST') {
      let info_restored;
      const st = body?.state;
      if (!st || !Array.isArray(st.steps) || !Array.isArray(st.tickets)) throw new HttpError(400, 'This file is not a Tutorial Tracker backup.');
      if (st.steps.length > 20000 || st.tickets.length > 5000) throw new HttpError(400, 'This backup is too large.');
      const cur = await stateRpc(token, 1, tutorialId);
      if (!cur?.profile) throw new HttpError(403, 'This account has not been invited.');
      const work = await openContent(token, tutorialId, cur);
      let payload;
      try {
        const hasStep = work.db.prepare('SELECT 1 FROM steps WHERE ticket_id=? AND key=?'), hasTicket = work.db.prepare('SELECT 1 FROM tickets WHERE id=?');
        const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : null);
        const steps = st.steps.filter((x) => x && typeof x.t === 'string' && typeof x.k === 'string' && hasStep.get(x.t, x.k)).map((x) => ({ t: x.t, k: x.k, done: !!x.done, done_at: x.done ? str(x.done_at, 40) : null, note: str(x.note, 20000) ?? '', title: str(x.title, 500), body: str(x.body, 100000) }));
        const tickets = st.tickets.filter((x) => x && typeof x.t === 'string' && hasTicket.get(x.t)).map((x) => ({ t: x.t, ov: str(x.ov, 20), note: str(x.note, 20000) ?? '' }));
        const meta = {};
        for (const [k, v] of Object.entries(st.meta && typeof st.meta === 'object' ? st.meta : {})) if (/^[A-Za-z0-9:_.-]{1,80}$/.test(k) && typeof v === 'string' && v.length <= 200_000) meta[k] = v;
        payload = { steps: { set: steps, del: [] }, tickets: { set: tickets, del: [] }, meta: { set: meta, del: [] } };
        info_restored = { steps: steps.length, tickets: tickets.length, skipped: st.steps.length - steps.length };
      } finally { work.close(); }
      await rpc('tt_apply', tutorialId ? { p: payload, p_tutorial: tutorialId } : { p: payload }, token);
      return { status: 200, json: { ok: true, ...info_restored } };
    }
    if (p === '/api/info') return { status: 200, json: await withUser(token, false, (api) => ({ version, build, hosted: true, sprints: api('GET', '/api/overview', new URLSearchParams(), {}).sprints.map((s) => ({ id: s.id, title: s.title })) }), undefined, undefined, undefined, undefined, tutorialId) };
    if (/^\/api\/(import|export)/.test(p)) throw new HttpError(404, 'Not available in the hosted version.');
    if (!p.startsWith('/api/')) throw new HttpError(404, 'Not found');

    const write = method !== 'GET' && method !== 'HEAD';
    const op = String(headers['x-op-id'] || '');
    const opId = write && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(op) ? op.toLowerCase() : null;
    // Offline changes carry the time they were made (x-op-time, ms). Accepted only if it is in the past and at most 30 days old.
    const t = Number(headers['x-op-time']), now = Date.now();
    const opTime = opId && Number.isFinite(t) && t <= now && t >= now - 30 * 86400_000 ? Math.floor(t) : null;
    let opBase = null;
    if (opId && headers['x-op-base']) { try { opBase = JSON.parse(String(headers['x-op-base'])); } catch {} }
    const info = { conflicts: 0 };
    const out = await withUser(token, write, (api) => api(method === 'HEAD' ? 'GET' : method, p, u.searchParams, body || {}), opId, opTime, opBase, info, tutorialId);
    return { status: 200, json: out, headers: info.conflicts ? { 'x-conflicts': String(info.conflicts) } : undefined };
  }

  return { handle };
}
export { HttpError };
