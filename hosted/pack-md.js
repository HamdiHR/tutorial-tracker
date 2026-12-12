// A pack back to markdown, one file per sprint, in the shape the importer reads ("# sprint", "## ticket", "### step"). Lets someone download a
// tutorial, edit the files, and drop them back to update it. Pure (browser and Node).
const slug = (s) => String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'sprint';

/** Returns [{name, text}] in reading order: "01-<sprint-title>.md", ... */
export function packToFiles(pack) {
  const pad = String(pack.sprints.length).length < 2 ? 2 : String(pack.sprints.length).length;
  return pack.sprints.map((sp, i) => {
    const out = [`# ${sp.title}`, ''];
    const tickets = pack.tickets.filter((t) => t.sprint === sp.id).sort((a, b) => (a.ord ?? 0) - (b.ord ?? 0));
    for (const t of tickets) {
      if (t.kind === 'ref') { for (const s of t.steps) if (s.body) out.push(s.body, ''); continue; } // a sprint intro is plain text under the sprint heading
      out.push(`## ${t.title}`, '');
      for (const s of t.steps) {
        if (s.key === 'intro' && s.title === 'Overview') { if (s.body) out.push(s.body, ''); continue; } // a ticket intro is plain text under the ticket heading
        out.push(`### ${s.title}`, '', s.body || '', '');
      }
    }
    return { name: `${String(i + 1).padStart(pad, '0')}-${slug(sp.title)}.md`, text: out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n' };
  });
}
