// Fetching a markdown file for the importer, on the server. Only a few well-known file hosts are allowed, over https, with no logins:
// the browser's security policy stays as it is, and this server cannot be used to reach anything else (no private addresses, no other sites).
// Every redirect is checked against the same list again. The result is plain text that the importer then treats like pasted text.
export class ImportUrlError extends Error {}
const bad = (m) => { throw new ImportUrlError(m); };

export const IMPORT_HOSTS = ['raw.githubusercontent.com', 'gist.githubusercontent.com', 'github.com', 'gist.github.com', 'gitlab.com'];
export const HOSTS_HELP = 'Links from github.com (a file page), gist.github.com, raw.githubusercontent.com or gitlab.com are supported.';

/** Turns what the person pasted into the address of the raw file, or throws a readable error. */
export function resolveImportUrl(input) {
  const raw = String(input ?? '').trim();
  if (!raw) bad('Paste the link to a markdown file.');
  if (raw.length > 2000) bad('That link is too long.');
  let u; try { u = new URL(raw); } catch { bad('That does not look like a web address. It should start with https://'); }
  if (u.protocol !== 'https:') bad('Only https:// links are supported.');
  if (u.username || u.password) bad('Links with a user name or password are not supported.');
  if (u.port) bad('Links with a port number are not supported.');
  const host = u.hostname.toLowerCase();
  if (!IMPORT_HOSTS.includes(host)) bad(`${host} is not supported. ${HOSTS_HELP}`);
  const parts = u.pathname.split('/').filter(Boolean);
  const out = (h, path) => { const r = new URL(`https://${h}`); r.pathname = path; return r.toString(); }; // search and hash are dropped on purpose
  if (host === 'github.com') {
    const [owner, repo, kind, ...rest] = parts;
    if (!owner || !repo || (kind !== 'blob' && kind !== 'raw') || rest.length < 2) bad('Use the link of a file page on GitHub, like https://github.com/owner/repo/blob/main/tutorial.md');
    return out('raw.githubusercontent.com', '/' + [owner, repo, ...rest].join('/'));
  }
  if (host === 'gist.github.com') {
    const [user, id] = parts;
    if (!user || !/^[0-9a-f]{8,64}$/i.test(id || '')) bad('Use the link of a gist, like https://gist.github.com/user/0123abcd…');
    return out('gist.githubusercontent.com', `/${user}/${id}/raw`);
  }
  if (host === 'gitlab.com') {
    const i = parts.indexOf('-');
    if (i < 2 || (parts[i + 1] !== 'blob' && parts[i + 1] !== 'raw') || parts.length < i + 4) bad('Use the link of a file page on GitLab, like https://gitlab.com/group/project/-/blob/main/tutorial.md');
    return out('gitlab.com', '/' + [...parts.slice(0, i), '-', 'raw', ...parts.slice(i + 2)].join('/'));
  }
  if (parts.length < 3) bad('That link does not point to a file.');
  return out(host, '/' + parts.join('/'));
}

async function readLimited(res, max) {
  const declared = Number(res.headers.get('content-length'));
  if (declared > max) bad('That file is larger than 1 MB. Split it into several tutorials first.');
  if (!res.body?.getReader) { const b = Buffer.from(await res.arrayBuffer()); if (b.length > max) bad('That file is larger than 1 MB. Split it into several tutorials first.'); return b; }
  const reader = res.body.getReader(); const chunks = []; let n = 0;
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    n += value.length;
    if (n > max) { try { await reader.cancel(); } catch { /* already closed */ } bad('That file is larger than 1 MB. Split it into several tutorials first.'); }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c)));
}

/** Downloads the file behind the link. Returns { text, url, name }. Throws ImportUrlError with a message meant for a person. */
export async function fetchMarkdown(input, { fetchImpl = fetch, maxBytes = 1_000_000, timeoutMs = 8000, maxRedirects = 3 } = {}) {
  let url = resolveImportUrl(input);
  const ac = new AbortController(); const signal = ac.signal; // one time limit for the whole download, redirects and body included
  const timer = setTimeout(() => ac.abort(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), timeoutMs);
  try { return await download(); } finally { clearTimeout(timer); }
  async function download() {
  for (let hop = 0; ; hop++) {
    let res;
    try { res = await fetchImpl(url, { redirect: 'manual', signal, headers: { accept: 'text/markdown, text/plain;q=0.9, */*;q=0.1', 'user-agent': 'tutorial-tracker-import' } }); }
    catch (e) { bad(e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'The site took too long to answer.' : 'Could not reach the site. Try again in a moment.'); }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc || hop >= maxRedirects) bad('The link redirects too many times.');
      try { await res.body?.cancel?.(); } catch { /* ignore */ }
      url = resolveImportUrl(new URL(loc, url).toString()); // a redirect may only lead to another allowed file host
      continue;
    }
    if (res.status === 404 || res.status === 403) bad('The file was not found. Is the repository public, and is the link to a file?');
    if (!res.ok) bad(`The site answered with an error (${res.status}).`);
    const type = String(res.headers.get('content-type') || '').toLowerCase();
    if (type && !/^(text\/(plain|markdown|x-markdown)|application\/(octet-stream|markdown))\b/.test(type)) bad('That link is not a text file.');
    const buf = await readLimited(res, maxBytes);
    let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { bad('That file is not valid UTF-8 text.'); }
    text = text.replace(/^﻿/, '');
    if (text.includes('\u0000')) bad('That file is not a text file.');
    if (!text.trim()) bad('That file is empty.');
    const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || '').replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
    return { text, url, name };
  }
  }
}
