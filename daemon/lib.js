// 데몬과 MCP 서버가 함께 쓰는 도우미
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = dirname(fileURLToPath(import.meta.url));
export const DATA = join(HERE, '.data');
export const CONTROL_FILE = join(DATA, 'control.json');

/** 데몬이 시작할 때 쓰는 control.json ({ url, token, apiBase, repo }) */
export async function readControl() {
  return JSON.parse(await readFile(CONTROL_FILE, 'utf8'));
}

/** 데몬 제어 API 호출 */
export async function control(path, body, { method = 'POST', signal } = {}) {
  const c = await readControl();
  const res = await fetch(c.url + path, {
    method,
    signal,
    headers: { 'content-type': 'application/json', 'x-control-token': c.token },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `control ${path} → ${res.status}`);
  return data;
}

/** 프로세스 실행 (쉘 없이). stdin 입력을 줄 수 있다. */
export function run(cmd, args, { input, cwd, env } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, env: env ?? process.env, windowsHide: true });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(out);
      else reject(new Error(`${cmd} ${args[0] ?? ''} 실패 (${code}): ${err.trim() || out.trim()}`));
    });
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

export const SITE_DIR = join(HERE, '..', 'site');

/** 서비스 정보 (site/project.json) — 사이트와 데몬이 같은 파일을 쓴다 */
export async function loadProject() {
  return JSON.parse(await readFile(join(SITE_DIR, 'project.json'), 'utf8'));
}

/** 테스트 케이스 (site/cases.json) */
export async function loadCases() {
  return JSON.parse(await readFile(join(SITE_DIR, 'cases.json'), 'utf8')).cases;
}

/** project.json 의 areas → { 'area:x': '이름' } */
export const areaMap = (project) => Object.fromEntries(project.areas.map((a) => [a.label, a.name]));

export const SEVERITIES = {
  'severity:high': '높음',
  'severity:medium': '보통',
  'severity:low': '낮음',
};

export const log = (...a) => console.error(new Date().toISOString().slice(11, 19), ...a);
