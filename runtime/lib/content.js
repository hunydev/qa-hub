// Test content of an instance: guide, spec, areas, cases → hub payload, lint, sub-session prompt
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import YAML from 'yaml';
import { HARNESS } from './util.js';
import { getTimeZone, zoneLabel } from './time.js';

const read = (p) => (existsSync(p) ? readFile(p, 'utf8') : Promise.resolve(''));

export async function loadContent(inst) {
  const c = inst.config.content ?? {};
  const casesRaw = await read(inst.path(c.cases ?? 'cases.yml'));
  let cases = [];
  if (casesRaw.trim()) {
    const parsed = YAML.parse(casesRaw);
    cases = Array.isArray(parsed) ? parsed : parsed?.cases ?? [];
  }
  return {
    language: inst.config.language ?? 'en',
    timezone: getTimeZone(),
    theme: inst.config.hub?.theme ?? {},
    access: { sharedCode: inst.config.hub?.sharedCode !== false, imageRetentionDays: inst.config.hub?.imageRetentionDays ?? 90 },
    service: inst.config.service ?? {},
    target: inst.config.target ?? {},
    areas: inst.config.areas ?? [],
    guide: await read(inst.path(c.guide ?? 'guide.md')),
    spec: await read(inst.path(c.spec ?? 'spec.md')),
    cases: cases.map((x) => ({
      id: String(x.id),
      title: String(x.title ?? ''),
      area: x.area ?? null,
      feature: x.feature ?? null,
      steps: [].concat(x.steps ?? []).map(String),
      expected: [].concat(x.expected ?? []).map(String),
    })),
  };
}

/** Returns { errors: string[], warnings: string[] } */
export function lintContent(content) {
  const errors = [];
  const warnings = [];
  if (!content.service.name) errors.push('config.service.name is empty');
  if (!content.target.url) warnings.push('config.target.url is empty — testers will not know where to test');
  if (!content.spec.trim()) errors.push('spec is empty — sub-sessions judge reports against the spec');
  else if (!/^#+\s*(out of scope|범위 밖|이번 테스트 범위 밖)/im.test(content.spec)) {
    warnings.push('spec has no "Out of scope" section — every unimplemented feature will become a question');
  }
  if (!content.guide.trim()) warnings.push('guide is empty — testers get no instructions');
  if (!content.areas.length) errors.push('config.areas is empty');
  const labels = new Set(content.areas.map((a) => a.label));
  for (const a of content.areas) if (!a.label || !a.name) errors.push(`area needs label and name: ${JSON.stringify(a)}`);
  if (!content.cases.length) warnings.push('no test cases');
  const ids = new Set();
  for (const c of content.cases) {
    if (!/^[\w.-]{1,40}$/.test(c.id)) errors.push(`case id "${c.id}" must match [A-Za-z0-9_.-]{1,40}`);
    if (ids.has(c.id)) errors.push(`duplicate case id ${c.id}`);
    ids.add(c.id);
    if (c.area && !labels.has(c.area)) errors.push(`${c.id}: unknown area ${c.area}`);
    if (!c.steps.length || !c.expected.length) warnings.push(`${c.id}: steps and expected should not be empty`);
  }
  return { errors, warnings };
}

const LANG_NAMES = { ko: 'Korean', en: 'English', ja: 'Japanese', zh: 'Chinese' };
const SPEC_INLINE_LIMIT = 40_000;

/** Render the sub-session instructions for this instance and runner. */
export async function renderSubsessionPrompt(inst, content, runnerId) {
  const override = inst.path('prompts/subsession.md');
  const template = await readFile(existsSync(override) ? override : join(HARNESS, 'runtime', 'prompts', 'subsession.md'), 'utf8');
  const specPath = relative(inst.root, inst.path(inst.config.content?.spec ?? 'spec.md')).replace(/\\/g, '/');
  const ctx = (inst.config.content?.context ?? []).map((p) => `\`${p}\``).join(', ') || '(none)';
  const spec =
    content.spec.length <= SPEC_INLINE_LIMIT
      ? `The full spec (\`${specPath}\`) is below.\n\n<spec>\n${content.spec}\n</spec>`
      : `The spec is long; read \`${specPath}\` before judging.`;
  const fill = {
    SERVICE_NAME: content.service.name ?? 'the service',
    SERVICE_DESC: content.service.description ?? '',
    SERVICE_VERSION: content.service.version ?? '',
    TARGET_URL: content.target.url ?? '',
    LANGUAGE: LANG_NAMES[content.language] ?? content.language,
    CONTEXT_DOCS: ctx,
    SPEC: spec,
    AREAS: content.areas.map((a) => `- \`${a.label}\` ${a.name}${a.features?.length ? ` (${a.features.join(', ')})` : ''}`).join('\n'),
    CASES: content.cases
      .map((c) => `- ${c.id} ${c.title}${c.feature ? ` [${c.feature}]` : ''} — steps: ${c.steps.join(' / ')} — expected: ${c.expected.join(' / ')}`)
      .join('\n'),
    TOOL_PREFIX: runnerId === 'claude' ? 'mcp__qa__' : '',
    TIMEZONE: `${content.timezone ?? getTimeZone()} (${zoneLabel(content.timezone)})`,
  };
  return template.replace(/\{\{(\w+)\}\}/g, (m, k) => fill[k] ?? m);
}
