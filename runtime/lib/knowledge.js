// Knowledge base for sub-sessions: local lexical search (BM25) over the instance's documents.
//
//   sources  spec · guide · cases · .qa-hub/knowledge/*.md (faq, known-issues, codemap, decisions, …) · content.context docs
//   chunks   markdown split by heading (≤ ~1200 chars), one chunk per test case
//   tokens   ASCII words (+ camelCase / snake_case parts) and CJK character bigrams — works for Korean without a morphology library
//
//   aliases  knowledge/aliases.yml — groups of words that mean the same thing (주말 = 토요일 = 일요일);
//            a query word from a group also matches the others
//
// No embeddings, no API keys, no network: the index is rebuilt in memory whenever a source file changes.
// decisions.md is appended by `qa-hub serve` each time the supervisor answers a question, so the next
// similar report is answered from the knowledge base instead of asking again.
// Tester questions a sub-session had to answer from the code are logged (state/knowledge-gaps.jsonl) → `qa-hub knowledge gaps`.
// `qa-hub knowledge promote` moves a settled decision into the spec / FAQ / known issues.
import { existsSync, statSync, readdirSync, readFileSync } from 'node:fs';
import { appendFile, readFile, writeFile, mkdir } from 'node:fs/promises';
import { basename, extname, join, relative, resolve } from 'node:path';
import YAML from 'yaml';
import { loadContent } from './content.js';
import { fmtDate } from './time.js';

const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'not', 'but', 'you', 'can',
  'when', 'what', 'how', 'why', 'does', 'did', 'have', 'has', 'its', 'into', 'then', 'than', 'there', 'will', 'should']);
const K1 = 1.2;
const B = 0.75;
const MAX_CHUNK = 1200;
const MAX_FILE = 512 * 1024;
const ALT_WEIGHT = 0.8; // a match through an alias counts a little less than the tester's own word
export const GOOD_COVERAGE = 0.5; // a past decision at least this similar is handed back instead of asking again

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

/** knowledge/aliases.yml: a list of groups (`- [주말, 토요일, 일요일]`) or a map (`주말: [토요일, 일요일]`). */
export function parseAliases(text) {
  const doc = YAML.parse(text) ?? [];
  const raw = Array.isArray(doc) ? doc : Object.entries(doc).map(([k, v]) => [k, ...[].concat(v ?? [])]);
  const groups = [];
  for (const g of raw) {
    if (!Array.isArray(g)) throw new Error(`each group must be a list of words, got ${JSON.stringify(g)}`);
    const words = [...new Set(g.map((w) => String(w ?? '').trim()).filter(Boolean))];
    if (words.length >= 2) groups.push(words);
  }
  return groups;
}

/** For each alias group the query uses: the query tokens it covers and the other phrasings to try. */
function expansions(qset, groups) {
  const out = [];
  for (const g of groups) {
    const phrases = g.map((w) => [...new Set(tokenize(w))]).filter((t) => t.length);
    const used = phrases.filter((t) => t.every((x) => qset.has(x)));
    const alts = phrases.filter((t) => !used.includes(t));
    if (used.length && alts.length) out.push({ from: [...new Set(used.flat())], alts });
  }
  return out;
}

/** Insert a line at the end of the section under `heading` (created at the end of the file if missing). */
function insertUnder(md, heading, line) {
  const lines = md.replace(/\s+$/, '').split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim() === heading);
  if (at < 0) return `${lines.join('\n')}\n\n${heading}\n\n${line}\n`;
  let end = lines.findIndex((l, i) => i > at && /^#{1,2}\s/.test(l));
  if (end < 0) end = lines.length;
  while (end - 1 > at && !lines[end - 1].trim()) end--;
  lines.splice(end, 0, line);
  return `${lines.join('\n')}\n`;
}

/** Split decisions.md into its header and one entry per `## question`. */
export function parseDecisions(md) {
  const parts = md.split(/\r?\n(?=## )/);
  const head = parts[0].startsWith('## ') ? '' : parts.shift();
  const entries = parts.map((raw) => {
    const m = raw.match(/^- decision: \*\*(\w+)\*\* \(([^,]+), (\d{4}-\d{2}-\d{2}), ([\w-]+)\)/m);
    return {
      id: m?.[4] ?? null, question: raw.match(/^## (.*)/)?.[1]?.trim() ?? '', decision: m?.[1] ?? null,
      decidedBy: m?.[2] ?? null, date: m?.[3] ?? null,
      note: raw.match(/^- note: (.*)$/m)?.[1] ?? '', context: raw.match(/^- context: (.*)$/m)?.[1] ?? '',
      raw: raw.replace(/\s+$/, ''),
    };
  });
  return { head: head.replace(/\s+$/, ''), entries };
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
  if (have.includes('aliases.yml')) {
    try {
      parseAliases(readFileSync(join(kd, 'aliases.yml'), 'utf8'));
    } catch (e) {
      w.push(`knowledge/aliases.yml is ignored: ${e.message}`);
    }
  }
  return w;
}

function indexChunk(ch) {
  const toks = tokenize(`${ch.title}\n${ch.text}`);
  ch.len = toks.length;
  ch.tf = new Map();
  for (const t of toks) ch.tf.set(t, (ch.tf.get(t) ?? 0) + 1);
  return ch;
}

/** BM25 over indexed chunks, with alias expansion; coverage = IDF-weighted share of the query terms found. */
function score(query, chunks, { df, N, avg, aliases }) {
  const q = [...new Set(tokenize(query))];
  if (!q.length) return [];
  const idfOf = (t) => Math.log(1 + (N - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5));
  const qWeight = q.reduce((sum, t) => sum + idfOf(t), 0);
  const exps = expansions(new Set(q), aliases);
  const scored = [];
  for (const ch of chunks) {
    const bm = (t) => {
      const f = ch.tf.get(t) ?? 0;
      return f ? (idfOf(t) * f * (K1 + 1)) / (f + K1 * (1 - B + (B * ch.len) / avg)) : 0;
    };
    let total = 0;
    const found = new Set();
    for (const t of q) {
      if (!ch.tf.has(t)) continue;
      found.add(t);
      total += bm(t);
    }
    for (const e of exps) {
      let best = 0;
      for (const alt of e.alts) if (alt.every((t) => ch.tf.has(t))) best = Math.max(best, alt.reduce((sum, t) => sum + bm(t), 0));
      if (!best) continue;
      total += ALT_WEIGHT * best;
      for (const t of e.from) found.add(t);
    }
    const hit = [...found].reduce((sum, t) => sum + idfOf(t), 0);
    if (total > 0) scored.push({ ch, score: total, coverage: Math.min(1, hit / qWeight) });
  }
  return scored.sort((a, b) => b.score - a.score);
}

export function createKnowledge(inst) {
  let sig = '';
  let index = null;

  function loadAliases() {
    const f = join(knowledgeDir(inst), 'aliases.yml');
    if (!existsSync(f)) return [];
    try {
      return parseAliases(readFileSync(f, 'utf8'));
    } catch {
      return []; // lint / doctor report the error
    }
  }

  async function build() {
    const files = sourceFiles(inst);
    const af = join(knowledgeDir(inst), 'aliases.yml');
    const s = files.map((f) => `${f.file}:${statSync(f.file).mtimeMs}:${statSync(f.file).size}`).join('|') +
      (existsSync(af) ? `|${statSync(af).mtimeMs}:${statSync(af).size}` : '') + JSON.stringify(inst.config.areas ?? []);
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
      indexChunk(ch);
      total += ch.len;
      for (const t of ch.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    }
    index = { chunks, df, avg: total / Math.max(1, chunks.length), files: files.length, aliases: loadAliases() };
    sig = s;
    return index;
  }

  /**
   * @returns {Promise<Array<{source,file,title,text,score,coverage}>>} coverage = IDF-weighted share of the query terms
   *   found in the chunk (directly or through an alias)
   */
  async function search(query, { k = 5, sources } = {}) {
    const { chunks, df, avg, aliases } = await build();
    const want = sources?.length ? new Set(sources) : null;
    return score(query, want ? chunks.filter((ch) => want.has(ch.source)) : chunks, { df, N: chunks.length, avg, aliases })
      .slice(0, k)
      .map(({ ch, score: sc, coverage }) => ({
        source: ch.source, file: ch.file, title: ch.title,
        text: ch.text.length > 900 ? `${ch.text.slice(0, 900)}…` : ch.text,
        score: Math.round(sc * 100) / 100, coverage: Math.round(coverage * 100) / 100,
      }));
  }

  /**
   * Rank other documents (e.g. tickets) against a query with the same tokens, BM25 and aliases.
   * @param {Array<{text:string}>} docs  @returns {Promise<Array<{doc, score, coverage}>>} best first, matches only
   */
  async function rankDocs(query, docs) {
    const { aliases } = await build();
    const chunks = docs.map((doc) => indexChunk({ doc, title: '', text: doc.text }));
    const df = new Map();
    for (const ch of chunks) for (const t of ch.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    const avg = chunks.reduce((sum, ch) => sum + ch.len, 0) / Math.max(1, chunks.length);
    return score(query, chunks, { df, N: chunks.length, avg, aliases }).map(({ ch, score: sc, coverage }) => ({ doc: ch.doc, score: sc, coverage }));
  }

  async function stats() {
    const { chunks, files, aliases } = await build();
    const by = {};
    for (const c of chunks) by[c.source] = (by[c.source] ?? 0) + 1;
    return { files, chunks: chunks.length, bySource: by, aliasGroups: aliases.length,
      dir: relative(inst.root, knowledgeDir(inst)).replace(/\\/g, '/') };
  }

  // ---------------- gaps: tester questions the knowledge base could not answer ----------------
  // Reported by the sub-session (note_knowledge_gap) after it answered from the code instead. Search scores alone
  // cannot tell: conversational Korean scores low even when the right FAQ entry is the top hit.
  const gapsFile = () => inst.state('knowledge-gaps.jsonl');

  /** @param {{question:string, answer?:string, foundIn?:string, tester?:string}} g  Returns false if empty. */
  async function addGap({ question, answer, foundIn, tester }) {
    const clean = (s, n) => {
      let x = String(s ?? '').replace(/\s*\n\s*/g, ' ').trim();
      if (tester) x = x.split(tester).join('(tester)');
      return x.slice(0, n);
    };
    const q = clean(question, 300);
    if (!tokenize(q).length) return false;
    await mkdir(inst.stateDir ?? inst.state(), { recursive: true });
    await appendFile(gapsFile(), `${JSON.stringify({ at: new Date().toISOString(), question: q, answer: clean(answer, 600), foundIn: clean(foundIn, 200) })}\n`);
    return true;
  }

  /** Gaps with similar questions grouped (shared words), most frequent first; the latest answer is kept. */
  async function gaps() {
    if (!existsSync(gapsFile())) return [];
    const groups = [];
    for (const line of (await readFile(gapsFile(), 'utf8')).split('\n')) {
      let g;
      try {
        g = JSON.parse(line);
      } catch {
        continue;
      }
      const toks = new Set(tokenize(g.question));
      const same = groups.find((x) => {
        const shared = [...toks].filter((t) => x.toks.has(t)).length;
        return shared / Math.min(toks.size, x.toks.size) >= 0.6;
      });
      const cur = same ?? { toks, count: 0 };
      if (!same) groups.push(cur);
      cur.count++;
      Object.assign(cur, { question: g.question, lastAt: g.at, ...(g.answer ? { answer: g.answer } : {}), ...(g.foundIn ? { foundIn: g.foundIn } : {}) });
    }
    return groups
      .map(({ toks, ...g }) => ({ answer: '', foundIn: '', ...g }))
      .sort((a, b) => b.count - a.count || b.lastAt.localeCompare(a.lastAt));
  }

  async function clearGaps() {
    if (existsSync(gapsFile())) await writeFile(gapsFile(), '');
  }

  // ---------------- decisions ----------------
  const decisionsFile = () => join(knowledgeDir(inst), 'decisions.md');

  /** Append a supervisor decision to knowledge/decisions.md (no tester names — decisions are about behavior). */
  async function appendDecision(q, { decision, note, decidedBy }) {
    await mkdir(knowledgeDir(inst), { recursive: true });
    const file = decisionsFile();
    if (!existsSync(file)) {
      await writeFile(file, '# Supervisor decisions\n\nAppended by `qa-hub serve` when a question is answered. ' +
        'Sub-sessions search this before asking again. Move settled rules into the spec with `qa-hub knowledge promote`.\n');
    }
    const one = (s) => {
      let x = String(s ?? '').replace(/\s*\n\s*/g, ' ').trim();
      if (q.tester) x = x.split(q.tester).join('(tester)');
      return x;
    };
    await appendFile(file,
      `\n## ${one(q.question)}\n\n` +
      `- decision: **${decision}** (${decidedBy ?? 'agent'}, ${fmtDate()}, ${q.id})\n` +
      `- note: ${one(note) || '-'}\n` +
      (q.context ? `- context: ${one(q.context).slice(0, 600)}\n` : ''));
  }

  async function decisions() {
    if (!existsSync(decisionsFile())) return [];
    return parseDecisions(await readFile(decisionsFile(), 'utf8')).entries.map(({ raw, ...e }) => e);
  }

  /**
   * Move a decision out of decisions.md into the spec, the FAQ or known issues; the original goes to
   * .qa-hub/decisions-archive.md (not searched).
   * @param {string} id question id (q-…)
   * @param {{to:'spec'|'faq'|'known-issues', text?:string}} opts text = the rule / answer as it should read in the target
   */
  async function promote(id, { to, text } = {}) {
    const TARGETS = ['spec', 'faq', 'known-issues'];
    if (!TARGETS.includes(to)) throw new Error(`--to must be one of ${TARGETS.join(', ')}`);
    if (!existsSync(decisionsFile())) throw new Error('knowledge/decisions.md does not exist yet');
    const { head, entries } = parseDecisions(await readFile(decisionsFile(), 'utf8'));
    const e = entries.find((x) => x.id === id);
    if (!e) throw new Error(`no decision ${id} in knowledge/decisions.md (see: qa-hub knowledge decisions)`);
    const ko = inst.config.language === 'ko';
    const body = String(text ?? '').trim() || `${e.question} → ${e.decision}${e.note && e.note !== '-' ? ` (${e.note})` : ''}`;
    let target;
    let md;
    if (to === 'spec') {
      target = inst.path(inst.config.content?.spec ?? 'spec.md');
      md = insertUnder(existsSync(target) ? await readFile(target, 'utf8') : '', ko ? '## QA 중 정한 규칙' : '## Decided during QA', `- ${body} (${id})`);
    } else if (to === 'faq') {
      target = join(knowledgeDir(inst), 'faq.md');
      md = `${(existsSync(target) ? await readFile(target, 'utf8') : '# FAQ\n').replace(/\s+$/, '')}\n\n## ${e.question}\n\n${body}\n`;
    } else {
      target = join(knowledgeDir(inst), 'known-issues.md');
      md = insertUnder(existsSync(target) ? await readFile(target, 'utf8') : '', ko ? '## QA 중 정한 동작' : '## Decided during QA', `- ${body} (${id})`);
    }
    await writeFile(target, md);

    const archive = inst.path('decisions-archive.md');
    if (!existsSync(archive)) {
      await writeFile(archive, '# Promoted supervisor decisions\n\nMoved out of knowledge/decisions.md by `qa-hub knowledge promote`. Not searched by sub-sessions.\n');
    }
    await appendFile(archive, `\n${e.raw}\n- promoted: ${to} (${fmtDate()})\n`);
    const rest = entries.filter((x) => x !== e).map((x) => x.raw);
    await writeFile(decisionsFile(), `${[head, ...rest].join('\n\n')}\n`);
    return { file: relative(inst.root, target).replace(/\\/g, '/'), text: body };
  }

  return { search, rankDocs, stats, appendDecision, decisions, promote, addGap, gaps, clearGaps };
}
