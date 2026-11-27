# 감독 세션 실행: 모노레포 폴더에서 대화형 claude 를 QA 허브 채널과 함께 띄운다.
# 데몬(npm start)이 먼저 한 번 실행되어 .data/supervisor.mcp.json 이 만들어져 있어야 한다.
# 추가 인자는 claude 에 그대로 넘긴다. (예: --continue 로 이전 대화 이어가기)
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$cfg = Get-Content (Join-Path $here 'config.json') -Raw | ConvertFrom-Json
$mcp = Join-Path $here '.data\supervisor.mcp.json'
if (-not (Test-Path $mcp)) { throw "먼저 데몬을 실행하세요 (npm start): $mcp 없음" }
Set-Location $cfg.monorepoPath
& $cfg.claudePath --mcp-config $mcp --dangerously-load-development-channels server:qa-supervisor @args
