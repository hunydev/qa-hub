// 배포 환경마다 다른 값. 서비스 정보는 project.json, 테스트 케이스는 cases.json에 둔다.
window.QA_CONFIG = {
  // Cloudflare Worker 주소 (wrangler deploy 출력의 https://... 주소)
  apiBase: 'https://qa-hub-api.<your-subdomain>.workers.dev',
};
