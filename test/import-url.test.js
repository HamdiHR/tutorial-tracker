import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveImportUrl, fetchMarkdown, ImportUrlError } from '../hosted/import-url.js';

const bad = (x, re) => assert.throws(() => resolveImportUrl(x), (e) => e instanceof ImportUrlError && re.test(e.message), String(x));

test('resolve: file pages become raw addresses, search and hash are dropped', () => {
  assert.equal(resolveImportUrl('https://github.com/o/r/blob/main/docs/tut.md?plain=1#L4'), 'https://raw.githubusercontent.com/o/r/main/docs/tut.md');
  assert.equal(resolveImportUrl('https://github.com/o/r/raw/v1/a.md'), 'https://raw.githubusercontent.com/o/r/v1/a.md');
  assert.equal(resolveImportUrl('https://raw.githubusercontent.com/o/r/main/a.md'), 'https://raw.githubusercontent.com/o/r/main/a.md');
  assert.equal(resolveImportUrl('https://gist.github.com/user/0123456789abcdef0123'), 'https://gist.githubusercontent.com/user/0123456789abcdef0123/raw');
  assert.equal(resolveImportUrl('https://gitlab.com/g/sub/p/-/blob/main/a.md'), 'https://gitlab.com/g/sub/p/-/raw/main/a.md');
  assert.equal(resolveImportUrl('  https://GitHub.com/o/r/blob/main/a.md '), 'https://raw.githubusercontent.com/o/r/main/a.md');
});

test('resolve: everything else is refused with a readable reason', () => {
  bad('', /Paste the link/); bad('nonsense', /web address/); bad('http://github.com/o/r/blob/main/a.md', /https/);
  bad('https://user:pw@github.com/o/r/blob/main/a.md', /user name/); bad('https://github.com:8443/o/r/blob/main/a.md', /port/);
  bad('https://example.com/a.md', /not supported/); bad('https://localhost/a.md', /not supported/); bad('https://127.0.0.1/a.md', /not supported/);
  bad('https://169.254.169.254/latest/meta-data', /not supported/); bad('https://[::1]/a.md', /not supported/);
  bad('https://github.com.evil.com/o/r/blob/main/a.md', /not supported/); bad('https://evilgithub.com/o/r/blob/main/a.md', /not supported/);
  bad('https://github.com/o/r', /file page/); bad('https://github.com/o/r/tree/main/docs', /file page/); bad('https://gist.github.com/user', /gist/);
  bad('https://gitlab.com/g/p/-/tree/main', /GitLab/); bad('https://raw.githubusercontent.com/o', /file/); bad('https://' + 'a'.repeat(2100), /too long/);
  bad('file:///etc/passwd', /https/); bad('javascript:alert(1)', /https/);
});

const R = (body, init = {}) => new Response(body, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' }, ...init });
const seq = (...responses) => { const calls = []; const f = async (url, init) => { calls.push({ url, init }); const r = responses.shift(); if (r instanceof Error) throw r; return r; }; f.calls = calls; return f; };
const fail = (p, re) => assert.rejects(p, (e) => e instanceof ImportUrlError && re.test(e.message));

test('fetch: returns text, final address and a name; sends no cookies or credentials', async () => {
  const f = seq(R('﻿# Hi\n\ntext'));
  const r = await fetchMarkdown('https://github.com/o/r/blob/main/my-first_tutorial.md', { fetchImpl: f });
  assert.deepEqual(r, { text: '# Hi\n\ntext', url: 'https://raw.githubusercontent.com/o/r/main/my-first_tutorial.md', name: 'my first tutorial' });
  assert.equal(f.calls[0].init.redirect, 'manual'); assert.ok(!f.calls[0].init.credentials && !f.calls[0].init.headers.cookie && !f.calls[0].init.headers.authorization);
});

test('fetch: redirects are followed only to allowed hosts, a few times', async () => {
  const ok = await fetchMarkdown('https://raw.githubusercontent.com/o/r/main/a.md', { fetchImpl: seq(R('', { status: 302, headers: { location: 'https://raw.githubusercontent.com/o/r/dev/a.md' } }), R('# x')) });
  assert.equal(ok.url, 'https://raw.githubusercontent.com/o/r/dev/a.md');
  for (const to of ['https://evil.example/a.md', 'http://raw.githubusercontent.com/o/r/a.md', 'https://169.254.169.254/x', '//evil.example/a.md']) {
    await fail(fetchMarkdown('https://raw.githubusercontent.com/o/r/main/a.md', { fetchImpl: seq(R('', { status: 302, headers: { location: to } })) }), /not supported|https/);
  }
  const loop = () => R('', { status: 302, headers: { location: 'https://raw.githubusercontent.com/o/r/main/a.md' } });
  await fail(fetchMarkdown('https://raw.githubusercontent.com/o/r/main/a.md', { fetchImpl: seq(loop(), loop(), loop(), loop(), loop()) }), /too many/);
  await fail(fetchMarkdown('https://raw.githubusercontent.com/o/r/main/a.md', { fetchImpl: seq(R('', { status: 302 })) }), /too many/);
});

test('fetch: not found, errors, wrong type, size, encoding, empty, network and time-outs', async () => {
  const u = 'https://raw.githubusercontent.com/o/r/main/a.md';
  await fail(fetchMarkdown(u, { fetchImpl: seq(R('nope', { status: 404 })) }), /not found.*public/);
  await fail(fetchMarkdown(u, { fetchImpl: seq(R('x', { status: 500 })) }), /error \(500\)/);
  await fail(fetchMarkdown(u, { fetchImpl: seq(R('<html>', { headers: { 'content-type': 'text/html' } })) }), /not a text file/);
  await fail(fetchMarkdown(u, { fetchImpl: seq(R('{}', { headers: { 'content-type': 'application/json' } })) }), /not a text file/);
  await fail(fetchMarkdown(u, { fetchImpl: seq(R('x'.repeat(2000))), maxBytes: 1000 }), /larger than 1 MB/);
  await fail(fetchMarkdown(u, { fetchImpl: seq(R('x', { headers: { 'content-type': 'text/plain', 'content-length': '9999999' } })) }), /larger than 1 MB/);
  await fail(fetchMarkdown(u, { fetchImpl: seq(R(new Uint8Array([0xff, 0xfe, 0x41]))) }), /UTF-8/);
  await fail(fetchMarkdown(u, { fetchImpl: seq(R('a\u0000b')) }), /not a text file/);
  await fail(fetchMarkdown(u, { fetchImpl: seq(R('  \n ')) }), /empty/);
  await fail(fetchMarkdown(u, { fetchImpl: seq(new TypeError('fetch failed')) }), /Could not reach/);
  await fail(fetchMarkdown(u, { fetchImpl: seq(Object.assign(new Error('t'), { name: 'TimeoutError' })) }), /too long/);
  const slow = (_u, { signal }) => new Promise((_, rej) => signal.addEventListener('abort', () => rej(signal.reason)));
  await fail(fetchMarkdown(u, { fetchImpl: slow, timeoutMs: 30 }), /too long/);
});
