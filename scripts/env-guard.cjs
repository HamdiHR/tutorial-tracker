// Which environment is this build for, and may it touch this database?
//   production = Vercel production deploys (branch main)      staging = every Vercel Preview deploy (branch staging and feature branches)
// Every database carries a label (table tt_instance, key 'env'). A build may only migrate a database whose label matches its own
// environment. This stops the one dangerous mistake: a staging/preview build migrating the production database (or the reverse).
'use strict';

/** The environment a build is for: APP_ENV if set (production|staging), else mapped from Vercel's VERCEL_ENV; null when unknown. */
function envLabel(env = process.env) {
  const explicit = String(env.APP_ENV || '').trim().toLowerCase();
  if (explicit && !['production', 'staging'].includes(explicit)) return { label: null, error: `APP_ENV must be "production" or "staging", got "${explicit}"` };
  const v = String(env.VERCEL_ENV || '').trim().toLowerCase();
  const mapped = v === 'production' ? 'production' : v === 'preview' ? 'staging' : null; // Vercel "development" is not a deploy target
  if (explicit && mapped && explicit !== mapped) return { label: null, error: `APP_ENV=${explicit} contradicts this Vercel ${v} build (that would be "${mapped}"). Fix the environment variable's scope in Vercel.` };
  return { label: explicit || mapped || null };
}

/**
 * Decide whether to migrate.
 * @param {{expected: string|null, dbLabel: string|null, hasData: boolean, urls?: string[], prodRef?: string}} x   urls = every connection/API URL this build uses
 * @returns {{ok: boolean, label: boolean, reason: string}} label = write the label into the database now
 */
function decide({ expected, dbLabel, hasData, urls = [], prodRef }) {
  if (!expected) return { ok: false, label: false, reason: 'cannot tell which environment this build is for (set APP_ENV to "production" or "staging")' };
  const ref = String(prodRef || '').trim().toLowerCase(); // the production Supabase project ref (it appears in the DB user, DB host and API URL)
  // urls: plain strings, or {name, value} so the message can say WHICH variable is wrong (never the value)
  const hits = ref ? urls.map((u, i) => (typeof u === 'string' ? { name: `URL #${i + 1}`, value: u } : u)).filter((u) => String(u.value || '').toLowerCase().includes(ref)).map((u) => u.name) : [];
  if (expected === 'staging' && hits.length) return { ok: false, label: false, reason: `this is a staging build but ${hits.join(', ')} points at the production project (check that variable, and that PRODUCTION_PROJECT_REF holds the PRODUCTION project's ref, not the staging one)` };
  if (dbLabel) {
    if (dbLabel !== expected) return { ok: false, label: false, reason: `this database is labelled "${dbLabel}" but this build is for "${expected}"` };
    return { ok: true, label: false, reason: `database label matches (${expected})` };
  }
  // Unlabelled database. Only an EMPTY database may become staging; an existing one with data can only be adopted as production.
  if (hasData && expected !== 'production') return { ok: false, label: false, reason: 'this database already has data and no label, so it is treated as production; a staging build will not migrate it' };
  return { ok: true, label: true, reason: hasData ? 'existing database labelled production' : `new empty database labelled ${expected}` };
}

module.exports = { envLabel, decide };
