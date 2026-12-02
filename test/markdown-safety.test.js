// Markdown from any source (imports, shared tutorials) is untrusted. The renderer must turn ANY text into HTML that only contains
// allowed tags with allowed attributes, never an active URL or event handler. The check is structural: strip every allowed tag, and nothing
// that looks like markup may remain.
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown, renderInline } from '../web/src/md-core.js';

const TAGS = 'a|b|blockquote|br|button|code|del|details|div|em|h[1-6]|hr|i|img|input|kbd|li|mark|ol|p|pre|span|strong|sub|summary|sup|table|tbody|td|th|thead|tr|ul';
const ATTR = {
  a: ['href', 'title', 'target', 'rel'], img: ['src', 'alt', 'loading', 'referrerpolicy'], code: ['class', 'data-lang'], button: ['type', 'class'],
  div: ['class'], span: ['class'], blockquote: ['class'], input: ['type', 'checked', 'disabled'], td: ['align'], th: ['align'], ol: ['start'], li: [],
};
const TAG_RE = new RegExp(`<(/?)(${TAGS})((?:\\s+[a-z-]+(?:="[^"<>]*")?)*)\\s*/?>`, 'gi');

/** Throws if the html holds anything but allowed tags with allowed attributes and safe URLs. */
function check(html, label) {
  const attrs = [];
  const rest = html.replace(TAG_RE, (m, close, tag, a) => { if (!close) attrs.push([tag.toLowerCase(), a]); return ''; });
  assert.ok(!/[<]/.test(rest), `${label}: stray markup left: ${rest.match(/.{0,30}<.{0,40}/)?.[0]}`);
  for (const [tag, a] of attrs) {
    for (const m of a.matchAll(/\s+([a-z-]+)(?:="([^"]*)")?/gi)) {
      const [, name, val = ''] = m;
      assert.ok((ATTR[tag] || []).includes(name.toLowerCase()), `${label}: attribute ${name} on <${tag}>`);
      if (name === 'href') assert.ok(/^(https?:\/\/|mailto:|#|\/(?![\/\\])|\.)/i.test(val.replace(/&amp;/g, '&')), `${label}: unsafe href ${val}`);
      if (name === 'src') assert.ok(/^https:\/\//i.test(val), `${label}: unsafe src ${val}`);
      assert.ok(!/^\s*(javascript|data|vbscript):/i.test(val.replace(/&#?\w+;/g, '')), `${label}: scripting URL in ${name}`);
    }
    if (tag === 'a') assert.match(a, /rel="noopener noreferrer"/, `${label}: link without rel`);
  }
}

const HOSTILE = {
  script: '<script>alert(1)</script>',
  scriptSplit: '<scr<script>ipt>alert(1)</scr</script>ipt>',
  img_onerror: '<img src=x onerror=alert(1)>',
  img_onerror_quoted: '<img src="x" onerror="alert(1)">',
  svg: '<svg onload=alert(1)><script>alert(1)</script></svg>',
  svg_in_code_fence: '```html\n<svg onload=alert(1)>\n```',
  iframe: '<iframe src="javascript:alert(1)"></iframe>',
  object: '<object data="javascript:alert(1)"></object><embed src="x">',
  form: '<form action="https://evil.example"><input name=p><button>go</button></form>',
  style: '<style>*{background:url(https://evil.example/x)}</style>',
  link_js: '[x](javascript:alert(1))',
  link_js_case: '[x](JaVaScRiPt:alert(1))',
  link_js_entity: '[x](java&#115;cript:alert(1))',
  link_js_entity_hex: '[x](&#x6A;avascript:alert(1))',
  link_js_tab: '[x](java\tscript:alert(1))',
  link_js_newline: '[x](java\nscript:alert(1))',
  link_js_space: '[x]( javascript:alert(1))',
  link_js_angle: '[x](<javascript:alert(1)>)',
  link_data: '[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)',
  link_vbscript: '[x](vbscript:msgbox(1))',
  link_file: '[x](file:///etc/passwd)',
  link_protocol_relative: '[x](//evil.example/x)',
  link_backslash: '[x](/\\evil.example/x)',
  link_ref: '[x][r]\n\n[r]: javascript:alert(1)',
  autolink: '<javascript:alert(1)>',
  autolink_bare: 'javascript:alert(1) and www.evil.example and http://evil.example/"onmouseover="alert(1)',
  link_title_quote: '[x](https://a.example "t\\" onmouseover=\\"alert(1)")',
  link_href_quote: '[x](https://a.example/" onmouseover="alert(1))',
  img_js: '![x](javascript:alert(1))',
  img_data: '![x](data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+)',
  img_alt_quote: '![a" onerror="alert(1)](https://a.example/x.png)',
  img_http: '![x](http://a.example/x.png)',
  img_relative: '![x](/etc/x.png)',
  html_attr_in_safe_tag: '<b onclick="alert(1)">x</b>',
  html_safe_tag_with_attr: '<details open ontoggle=alert(1)><summary onclick=alert(1)>s</summary></details>',
  html_comment: '<!-- <script>alert(1)</script> -->',
  html_cdata: '<![CDATA[<script>alert(1)</script>]]>',
  html_processing: '<?php echo 1 ?>',
  html_entity_lt: '&lt;script&gt;alert(1)&lt;/script&gt;',
  html_entity_numeric: '&#60;script&#62;alert(1)&#60;/script&#62;',
  html_null: '<scr\u0000ipt>alert(1)</scr\u0000ipt>',
  html_unclosed: '<a href="x" onclick="alert(1)',
  html_math: '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
  html_nested_div: '<div><div><div onmouseover=alert(1)>x</div></div></div>',
  html_base: '<base href="https://evil.example/">',
  html_meta: '<meta http-equiv="refresh" content="0;url=https://evil.example">',
  html_link: '<link rel=stylesheet href=https://evil.example/x.css>',
  table_cell: '| a | b |\n|---|---|\n| <img src=x onerror=alert(1)> | [x](javascript:alert(1)) |',
  list_item: '- <img src=x onerror=alert(1)>\n- [x](javascript:alert(1))',
  heading: '# <img src=x onerror=alert(1)>',
  blockquote_callout: '> ⚠️ <img src=x onerror=alert(1)>',
  code_lang_attr: '```" onmouseover="alert(1)\nx\n```',
  code_lang_html: '```<script>alert(1)</script>\nx\n```',
  inline_code: '`<img src=x onerror=alert(1)>`',
  emphasis_attr: '*a*{onclick=alert(1)}',
  footnote: 'x[^1]\n\n[^1]: <img src=x onerror=alert(1)>',
  task_list: '- [x] <script>alert(1)</script>',
  unicode_tricks: '<​script>alert(1)</script>  <ſcript>alert(1)</ſcript>',
  rtl: '‮<img src=x onerror=alert(1)>',
  html_in_link_text: '[<img src=x onerror=alert(1)>](https://a.example)',
  html_in_link_title: '[x](https://a.example "<img src=x onerror=alert(1)>")',
  mixed: '<b>ok</b> <img src=x onerror=alert(1)> **bold** [l](javascript:x)',
};

test('hostile markdown: only allowed tags, attributes and URLs come out', () => {
  for (const [name, src] of Object.entries(HOSTILE)) {
    check(renderMarkdown(src), name);
    check(renderInline(src), name + ' (inline)');
  }
});

test('hostile markdown: nothing becomes an active element', () => {
  const all = Object.values(HOSTILE).map((s) => renderMarkdown(s)).join('\n');
  for (const bad of [/<script/i, /<iframe/i, /<object/i, /<embed/i, /<svg/i, /<style/i, /<form/i, /<meta/i, /<base/i, /<link/i, /<math/i]) assert.doesNotMatch(all, bad, String(bad));
});

test('harmless markdown still renders', () => {
  const html = renderMarkdown('# Title\n\nSome **bold** text with `code`, a [link](https://example.com) and a list:\n\n- one\n- two\n\n```bash\necho hi\n```\n\n> 💡 tip\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<kbd>Ctrl</kbd>');
  for (const m of [/<h1>Title<\/h1>/, /<strong>bold<\/strong>/, /<a href="https:\/\/example\.com"/, /<li>one<\/li>/, /echo hi/, /class="co-tip"/, /<table>/, /<kbd>Ctrl<\/kbd>/]) assert.match(html, m);
  check(html, 'harmless');
});

test('pathological input is rendered quickly (no catastrophic backtracking)', () => {
  const big = {
    brackets: '['.repeat(50_000), parens: '(['.repeat(25_000) + ']('.repeat(25_000), emphasis: '*a_'.repeat(30_000), backticks: '`'.repeat(40_000) + 'x',
    nestedQuotes: '> '.repeat(500) + 'x', nestedLists: Array.from({ length: 300 }, (_, i) => ' '.repeat(i * 2) + '- x').join('\n'),
    tags: '<b>'.repeat(30_000), entities: '&#'.repeat(40_000), longLine: 'a'.repeat(400_000), table: '|a'.repeat(5000) + '|\n' + '|-'.repeat(5000) + '|\n' + '|b'.repeat(5000) + '|',
    stars: '* '.repeat(40_000), underscores: '_'.repeat(60_000), mixed: '*_~'.repeat(30_000), backslashes: '\\'.repeat(80_000), pipes: '|'.repeat(80_000) + '\n' + '|-'.repeat(20_000),
    refs: Array.from({ length: 5000 }, (_, i) => `[r${i}]: https://a.example/${i}`).join('\n') + '\n' + '[r1][r2] '.repeat(5000), autolinks: '<http://a>'.repeat(10_000), htmlish: '<a '.repeat(30_000), hr: '---\n'.repeat(20_000), lt: '<'.repeat(100_000),
    links: '[a](b) '.repeat(20_000), images: '![a](https://a.example/x.png) '.repeat(10_000),
  };
  for (const [name, src] of Object.entries(big)) {
    const t0 = performance.now();
    const html = renderMarkdown(src);
    const ms = performance.now() - t0;
    assert.ok(ms < 3000, `${name} took ${Math.round(ms)} ms`);
    if (src.length < 150_000) check(html, name);
  }
});
