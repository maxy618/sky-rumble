// TODO dashboard + gate validator. Usage:
//   node tools/todo.mjs           -> progress by section
//   node tools/todo.mjs --check   -> fail if ledger is inconsistent (run before commits)
//   node tools/todo.mjs --json    -> machine-readable state for scripts/subagents
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\//, '')), '..');
const read = (rel) => {
  const p = path.join(root, rel);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null;
};

const todo = read('TODO.md');
const state = read('STATE.md');
const gates = read('QA-GATES.md');
const agents = read('AGENTS.md');

const problems = [];
if (!todo) problems.push('TODO.md missing');
if (!state) problems.push('STATE.md missing');
if (!gates) problems.push('QA-GATES.md missing');
if (!agents) problems.push('AGENTS.md missing (every-chat protocol)');
if (state && !state.includes('TODO.md')) problems.push('STATE.md does not reference TODO.md');
if (agents && !agents.includes('QA-GATES.md')) problems.push('AGENTS.md does not reference QA-GATES.md');

const sections = [];
const seenIds = new Set();
let current = null;
if (todo) {
  for (const line of todo.split(/\r?\n/)) {
    const h = line.match(/^##\s+(.+)$/);
    if (h) {
      current = { title: h[1].trim(), done: 0, total: 0, items: [] };
      sections.push(current);
      continue;
    }
    const m = line.match(/^- \[([ xX])\]\s+\*\*(R\d+(?:\.\d+)?)\*\*\s*(.*)$/);
    if (m && current) {
      const done = m[1].toLowerCase() === 'x';
      const id = m[2];
      if (seenIds.has(id)) problems.push(`duplicate TODO id ${id}`);
      seenIds.add(id);
      current.total++;
      if (done) {
        current.done++;
        if (!m[3].includes('evidence:')) problems.push(`${id} marked done without 'evidence:' suffix`);
      }
      current.items.push({ id, done, text: m[3].trim() });
    }
  }
}

const total = sections.reduce((a, s) => a + s.total, 0);
const done = sections.reduce((a, s) => a + s.done, 0);

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ done, total, problems, sections }, null, 2));
} else {
  console.log('SKY RUMBLE — TODO dashboard (source: TODO.md, protocol: AGENTS.md, gates: QA-GATES.md)');
  for (const s of sections) {
    if (!s.total) continue;
    const pct = s.total ? Math.round((s.done / s.total) * 100) : 0;
    const bar = '#'.repeat(Math.round((s.done / s.total) * 20)).padEnd(20, '-');
    console.log(`${s.title.padEnd(52)} ${s.done}/${s.total} [${bar}] ${pct}%`);
  }
  console.log(`\nTOTAL ${done}/${total} done`);
  const next = sections.flatMap((s) => s.items).find((i) => !i.done);
  if (next) console.log(`Next: ${next.id} ${next.text.slice(0, 110)}`);
  if (problems.length) {
    console.log('\nLEDGER PROBLEMS:');
    for (const p of problems) console.log(' - ' + p);
  } else {
    console.log('\nLedger OK: no problems.');
  }
}
process.exit(process.argv.includes('--check') && problems.length ? 1 : 0);
