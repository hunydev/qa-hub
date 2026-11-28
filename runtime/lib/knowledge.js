// Knowledge base for sub-sessions: local lexical search (BM25) over the instance's documents.
//
//   sources  spec · guide · cases · .qa-hub/knowledge/*.md (faq, known-issues, codemap, decisions, …) · content.context docs
//   chunks   markdown split by heading (≤ ~1200 chars), one chunk per test case
//   tokens   ASCII words (+ camelCase / snake_case parts) and CJK character bigrams — works for Korean without a morphology library
//
// No embeddings, no API keys, no network: the index is rebuilt in memory whenever a source file changes.
// decisions.md is appended by `qa-hub serve` each time the supervisor answers a question, so the next
// similar report is answered from the knowledge base instead of asking again.
import { existsSync, statSync, readdirSync, readFileSync } from 'node:fs';
import { appendFile, readFile, writeFile, mkdir } from 'node:fs/promises';
import { basename, extname, join, relative, resolve } from 'node:path';
import { loadContent } from './content.js';

const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'not', 'but', 'you', 'can',
  'when', 'what', 'how', 'why', 'does', 'did', 'have', 'has', 'its', 'into', 'then', 'than', 'there', 'will', 'should']);
const K1 = 1.2;
const B = 0.75;
const MAX_CHUNK = 1200;
const MAX_FILE = 512 * 1024;

export function tokenize(text) {
  const out = [];
  for (const m of String(text).normalize('NFKC').matchAll(/[A-Za-z0-9_]+|[\p{Script=Hangul}]+|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu)) {
    const w = m[0];
    if (/^[A-Za-z0-9_]/.test(w)) {
      const lower = w.toLowerCase();
      if (lower.length >= 2 && !STOP.has(lower)) out.push(lower);
      const parts = w.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[\s_]+/).map((x) => x.toLowerCase());
      if (parts.length > 1) for (const p of parts) if (p.length >= 2 && !STOP.has(p)) out.push(p);
    } else if (w.length === 1) out.push(w);
    else for (let i = 0; i < w.length - 1; i++) out.push(w.slice(i, i + 2));
  }
  return out;
}

/** Split markdown into chunks by heading; long sections are split at blank lines. */
export function chunkMarkdown(md, label) {
  const chunks = [];
  const path = [];
  let buf = [];
  let fence = false;
  const flush = () => {
    const body = buf.join('\n').trim();
    buf = [];
    if (!body) return;
    const title = [label, ...path.filter(Boolean)].join(' › ');
    let part = '';
    for (const para of body.split(/\n\s*\n/)) {
      if (part && part.length + para.length > MAX_CHUNK) {
        chunks.push({ title, text: part });
        part = '';
      }
      part = part ? `${part}\n\n${para}` : para;
    }
    if (part) chunks.push({ title, text: part });
  };
  for (const line of md.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const h = !fence && line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      flush();
      path.length = h[1].length - 1;
      path[h[1].length - 1] = h[2].trim();
      buf.push(line);
    } else buf.push(line);
  }
  flush();
  return chunks;
}

function knowledgeDir(inst) {
  return inst.path(inst.config.content?.knowledge ?? 'knowledge');
}

/** Files the index is built from (absolute path + source name). */
function sourceFiles(inst) {
  const c = inst.config.content ?? {};
  const files = [
    { file: inst.path(c.spec ?? 'spec.md'), source: 'spec' },
    { file: inst.path(c.guide ?? 'guide.md'), source: 'guide' },
    { file: inst.path(c.cases ?? 'cases.yml'), source: 'cases' },
  ];
  const kd = knowledgeDir(inst);
  if (existsSync(kd)) {
    for (const f of readdirSync(kd).sort()) {
      if (/\.(md|txt)$/i.test(f)) files.push({ file: join(kd, f), source: basename(f, extname(f)) });
    }
  }
  for (const p of c.context ?? []) {
    const file = resolve(inst.root, p);
    if (/\.(md|mdx|txt)$/i.test(file)) files.push({ file, source: 'context' });
  }
  return files.filter((f) => existsSync(f.file) && statSync(f.file).isFile());
}

/** Lint warnings for the knowledge folder. */
export function knowledgeWarnings(inst) {
  const kd = knowledgeDir(inst);
  const have = existsSync(kd) ? readdirSync(kd).map((f) => f.toLowerCase()) : [];
  const w = [];
  for (const f of ['faq.md', 'known-issues.md', 'codemap.md']) {
    if (!have.includes(f)) w.push(`knowledge/${f} is missing — sub-sessions answer faster with it (guide/03-content.md)`);
  }
  for (const f of have.filter((x) => /\.md$/.test(x))) {
    const md = readFileSync(join(kd, f), 'utf8');
    if (/<[^>\n]{3,80}>/.test(md.replace(/<!--[\s\S]*?-->/g, '')) && /<(question|answer|file|screen|symptom|what|where)/i.test(md)) {
      w.push(`knowledge/${f} still has template placeholders`);
    }
  }
  return w;
}

export function createKnowledge(inst) {
  let sig = '';
  let index = null;

  async function build() {
    const files = sourceFiles(inst);
    const s = files.map((f) => `${f.file}:${statSync(f.file).mtimeMs}:${statSync(f.file).size}`).join('|') + JSON.stringify(inst.config.areas ?? []);
    if (index && s === sig) return index;
    const chunks = [];
    const content = await loadContent(inst);
    for (const f of files) {
      const rel = relative(inst.root, f.file).replace(/\\/g, '/');
      if (f.source === 'cases') {
        for (const c of content.cases) {
          chunks.push({ source: 'case', file: rel, title: `case ${c.id} ${c.title}`,
            text: `${c.id} ${c.title}${c.feature ? ` [${c.feature}]` : ''}\nsteps: ${c.steps.join(' / ')}\nexpected: ${c.expected.join(' / ')}` });
        }
        continue;
      }
      if (statSync(f.file).size > MAX_FILE) continue;
      const md = await readFile(f.file, 'utf8');
      for (const ch of chunkMarkdown(md, f.source === 'context' ? rel : f.source)) chunks.push({ source: f.source, file: rel, ...ch });
    }
    for (const a of inst.config.areas ?? []) {
      chunks.push({ source: 'area', file: 'qa-hub.config.json', title: `area ${a.label}`,
        text: `${a.label} ${a.name}${a.features?.length ? ` — features: ${a.features.join(', ')}` : ''}` });
    }
    const df = new Map();
    let total = 0;
    for (const ch of chunks) {
      const toks = tokenize(`${ch.title}\n${ch.text}`);
      ch.len = toks.length;
      total += toks.length;
      ch.tf = new Map();
      for (const t of toks) ch.tf.set(t, (ch.tf.get(t) ?? 0) + 1);
      for (const t of ch.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    }
    index = { chunks, df, avg: total / Math.max(1, chunks.length), files: files.length };
    sig = s;
    return index;
  }

  /**
   * @returns {Promise<Array<{source,file,title,text,score,coverage}>>} coverage = IDF-weighted share of the query terms found in the chunk
   */
  async function search(query, { k = 5, sources } = {}) {
    const { chunks, df, avg } = await build();
    const q = [...new Set(tokenize(query))];
    if (!q.length) return [];
    const N = chunks.length;
    const want = sources?.length ? new Set(sources) : null;
    const idfOf = (t) => Math.log(1 + (N - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
    const qWeight = q.reduce((sum, t) => sum + idfOf(t), 0);
    const scored = [];
    for (const ch of chunks) {
      if (want && !want.has(ch.source)) continue;
      let score = 0;
      let hit = 0;
      for (const t of q) {
        const f = ch.tf.get(t);
        if (!f) continue;
        const idf = idfOf(t);
        hit += idf;
        score += (idf * f * (K1 + 1)) / (f + K1 * (1 - B + (B * ch.len) / avg));
      }
      if (score > 0) scored.push({ ch, score, coverage: hit / qWeight });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, k).map(({ ch, score, coverage }) => ({
      source: ch.source, file: ch.file, title: ch.title,
      text: ch.text.length > 900 ? `${ch.text.slice(0, 900)}…` : ch.text,
      score: Math.round(score * 100) / 100, coverage: Math.round(coverage * 100) / 100,
    }));
  }

  async function stats() {
    const { chunks, files } = await build();
    const by = {};
    for (const c of chunks) by[c.source] = (by[c.source] ?? 0) + 1;
    return { files, chunks: chunks.length, bySource: by, dir: relative(inst.root, knowledgeDir(inst)).replace(/\\/g, '/') };
  }

  /** Append a supervisor decision to knowledge/decisions.md (no tester names — decisions are about behavior). */
  async function appendDecision(q, { decision, note, decidedBy }) {
    const dir = knowledgeDir(inst);
    await mkdir(dir, { recursive: true });
    const file = join(dir, 'decisions.md');
    if (!existsSync(file)) {
      await writeFile(file, '# Supervisor decisions\n\nAppended by `qa-hub serve` when a question is answered. ' +
        'Sub-sessions search this before asking again. Move settled rules into the spec between rounds.\n');
    }
    const one = (s) => {
      let x = String(s ?? '').replace(/\s*\n\s*/g, ' ').trim();
      if (q.tester) x = x.split(q.tester).join('(tester)');
      return x;
    };
    await appendFile(file,
      `\n## ${one(q.question)}\n\n` +
      `- decision: **${decision}** (${decidedBy ?? 'agent'}, ${new Date().toISOString().slice(0, 10)}, ${q.id})\n` +
      `- note: ${one(note) || '-'}\n` +
      (q.context ? `- context: ${one(q.context).slice(0, 600)}\n` : ''));
  }

  return { search, stats, appendDecision };
}
