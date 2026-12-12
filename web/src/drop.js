// Reading files the person drops (single files, many files, or whole folders) and handing them from one screen to the next.
export const MAX_FILES = 60;
export const MAX_FILE_BYTES = 1_000_000;
export const MAX_TOTAL_BYTES = 3_000_000; // a pack holds 4 MB at most, and the text is not the only thing in it
const OK_EXT = /\.(md|markdown|txt)$/i;
const SKIP_DIR = /^(\.|node_modules$|__MACOSX$)/;

const entryFile = (e) => new Promise((res) => e.file(res, () => res(null)));
const readAll = (reader) => new Promise((res) => {
  const out = [];
  (function more() { reader.readEntries((b) => { if (!b.length) res(out); else { out.push(...b); more(); } }, () => res(out)); })();
});

/** Every file in a dropped item list, folders included, as [{file, path}] (path = where it was inside the dropped folder). */
export async function readDropped(dt) {
  const found = [];
  const walk = async (entry, depth) => {
    if (found.length > 400 || depth > 8) return;
    if (entry.isFile) { const f = await entryFile(entry); if (f) found.push({ file: f, path: entry.fullPath.replace(/^\//, '') }); return; }
    if (entry.isDirectory) {
      if (SKIP_DIR.test(entry.name)) return;
      for (const e of await readAll(entry.createReader())) await walk(e, depth + 1);
    }
  };
  const items = [...(dt.items || [])].map((i) => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null));
  if (items.length && items.every(Boolean)) { for (const e of items) await walk(e, 0); return found; }
  return [...(dt.files || [])].map((file) => ({ file, path: file.webkitRelativePath || file.name }));
}

/** Reads the chosen files as text. Returns {added: [{name, path, text, size}], skipped: [{name, why}]}. */
export async function readTexts(list, { have = 0, haveBytes = 0 } = {}) {
  const added = [], skipped = [];
  let bytes = haveBytes;
  for (const { file, path } of list.map((x) => (x.file ? x : { file: x, path: x.webkitRelativePath || x.name }))) {
    const name = path || file.name;
    if (!OK_EXT.test(file.name)) { skipped.push({ name, why: 'not a text file (.md, .markdown, .txt)' }); continue; }
    if (have + added.length >= MAX_FILES) { skipped.push({ name, why: `more than ${MAX_FILES} files` }); continue; }
    if (file.size > MAX_FILE_BYTES) { skipped.push({ name, why: 'larger than 1 MB' }); continue; }
    if (bytes + file.size > MAX_TOTAL_BYTES) { skipped.push({ name, why: 'the files together are too large for one tutorial' }); continue; }
    let text;
    try { text = await file.text(); } catch { skipped.push({ name, why: 'could not be read' }); continue; }
    if (text.includes('\u0000')) { skipped.push({ name, why: 'not a text file' }); continue; }
    bytes += file.size;
    added.push({ name, path: name, text, size: file.size });
  }
  return { added, skipped };
}

/** "02-css.md" before "10-x.md": compares numbers inside names as numbers. */
export const byName = (a, b) => a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' });

// Files dropped on another screen wait here until the import screen opens.
let waiting = null;
export const handOver = (list) => { waiting = list; };
export const takeHandedOver = () => { const w = waiting; waiting = null; return w; };
