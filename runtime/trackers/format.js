// Ticket body format shared by trackers (headings follow the hub language)
const H = {
  en: {
    reporter: 'Reporter', testCase: 'Test case', area: 'Area', severity: 'Severity', steps: 'Steps to reproduce',
    expected: 'Expected', actual: 'Actual', shots: 'Screenshots', env: 'Environment', notes: 'Agent analysis',
    none: '_none_', footer: (who) => `_Filed by the qa-hub agent from ${who}'s chat report._`,
    sev: { 'severity:high': 'High', 'severity:medium': 'Medium', 'severity:low': 'Low' },
    more: (who) => `**Additional report** — reporter: ${who}`,
    verified: (who) => `**Re-verified as fixed** by ${who}`, notFixed: (who) => `**Still failing** (re-verified by ${who})`,
  },
  ko: {
    reporter: '제보자', testCase: '관련 테스트 케이스', area: '영역', severity: '심각도', steps: '재현 절차',
    expected: '기대 결과', actual: '실제 결과', shots: '스크린샷', env: '환경', notes: '에이전트 분석',
    none: '_없음_', footer: (who) => `_qa-hub 에이전트가 ${who} 님의 채팅 제보를 정리해 등록했습니다._`,
    sev: { 'severity:high': '높음', 'severity:medium': '보통', 'severity:low': '낮음' },
    more: (who) => `**추가 제보** — 제보자: ${who}`,
    verified: (who) => `**재확인 결과: 해결됨** (${who})`, notFixed: (who) => `**재확인 결과: 여전히 재현됨** (${who})`,
  },
};
export const headings = (lang) => H[lang] ?? H.en;

export function shotsMarkdown(urls, prefix, h) {
  const ok = (urls ?? []).filter((u) => typeof u === 'string' && u.startsWith(prefix));
  return ok.length ? ok.map((u, i) => `![image ${i + 1}](${u})`).join('\n') : h.none;
}

export function ticketBody(t, { lang, areaName, shotPrefix }) {
  const h = headings(lang);
  return [
    `### ${h.reporter}\n\n${t.reporter}`,
    `### ${h.testCase}\n\n${t.caseId ?? h.none}`,
    `### ${h.area}\n\n${areaName ?? t.area}`,
    `### ${h.severity}\n\n${h.sev[t.severity] ?? (t.severity || h.none)}`,
    `### ${h.steps}\n\n${t.steps}`,
    `### ${h.expected}\n\n${t.expected}`,
    `### ${h.actual}\n\n${t.actual}`,
    `### ${h.shots}\n\n${shotsMarkdown(t.screenshotUrls, shotPrefix, h)}`,
    `### ${h.env}\n\n${t.environment || h.none}`,
    `### ${h.notes}\n\n${t.agentNotes || h.none}`,
    `---\n${h.footer(t.reporter)}\n<!-- qa-hub client=${t.clientId} -->`,
  ].join('\n\n');
}
