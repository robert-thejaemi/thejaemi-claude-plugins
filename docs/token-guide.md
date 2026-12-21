# 토큰 줄이는 법

팀원이 Claude Code를 쓰면서 토큰을 덜 쓰는 방법이다. 재는 것과 경고는 [token-guard](../plugins/token-guard/README.md)가 하고, 이 문서는 사람이 바꿀 습관과 설정을 적는다.

## 비용이 생기는 원리

Claude가 도구를 한 번 쓸 때마다 대화 전체(시스템 프롬프트 · 도구 · CLAUDE.md · 스킬 목록 · 지금까지의 대화)를 다시 보낸다. 캐시가 살아 있으면 다시 보낸 부분은 싸지만(새 입력의 0.1) 공짜는 아니고, 출력은 새 입력의 5배다.

- 요청 하나 ≈ 호출 수 × 컨텍스트 ÷ 10 + 새로 넣은 것 + 출력
- 줄이는 손잡이는 셋: **컨텍스트 크기**, **호출 수**, **출력 길이**
- 무엇이 얼마나 실렸는지는 `/context` 로 본다

## 1. 셸로 되는 일은 MCP 대신 CLI

켜 둔 MCP는 도구 이름 목록이 매 요청 실리고, 브라우저 · 에디터 MCP는 동작할 때마다 화면 내용을 대화에 통째로 넣는다. CLI는 결과를 파일로 남기고 필요한 부분만 읽는다.

| MCP | 대신 쓸 것 |
|---|---|
| Playwright | `playwright-cli` (`npm install -g @playwright/cli@latest`). 로그인된 Chrome에 붙으려면 Chrome에 Playwright Extension을 깔고 `playwright-cli list --all` → `playwright-cli attach --extension=chrome` (다른 프로필은 `--profile-dir-name="Profile 1"`) |
| Unity | Unity CLI (`unity` 명령, winget 패키지 `Unity.CLI`). winget으로 깔았으면 `unity self-update` 대신 `winget upgrade --id Unity.CLI` 로 올리고 터미널 · Claude Code를 다시 켠다 |
| Notion · Slack | 로그인된 Chrome에서 `playwright-cli`. 따로 인증할 필요가 없다 |
| Figma | 대신할 것이 없어서 그대로 쓴다 |

- 지우기: `claude mcp remove <이름> -s user`. 프로젝트에만 넣은 것은 그 폴더에서 `-s local`.
- claude.ai 커넥터(Slack, Google Drive 등)는 설정 파일에 없다. `/mcp` 에서 골라 끈다.
- token-guard는 Playwright · Unity · Notion · Slack MCP가 켜져 있으면 대신 쓸 것을 함께 알려 준다.
- CLI로 아껴지는 것은 결과를 골라 읽을 때뿐이다. 스냅샷은 파일로 두고 `playwright-cli find` · `snapshot --depth=N` 으로 필요한 부분만 읽는다. 통째로 출력해 읽으면 MCP와 같다.

### 언제 얼마나 줄어드나

도구 설명 글자 수로 어림한 값이다. 지금 무엇이 실리는지는 `/context` 로 본다.

| 경우 | MCP | CLI | 차이 |
|---|---|---|---|
| Playwright MCP 여러 개(프로필마다 하나, 예: 14개) | 요청마다 도구 이름 약 5천 토큰 | 0 | 크다 |
| Playwright MCP 하나, tool search(필요할 때 불러오기) 켜짐 | 요청마다 도구 이름 약 360토큰 | 0 | 작다 |
| Playwright MCP 하나, tool search 꺼짐 | 요청마다 도구 설명 약 4,400토큰 | 0 | 크다 |
| 브라우저 동작이 많은 작업(Notion · Slack처럼 큰 페이지에서 여러 번 누르고 쓰기) | 동작마다 페이지 스냅샷이 대화에 들어가고, 이후 매 호출에 다시 실린다 | 스냅샷은 파일로, 필요한 부분만 읽는다 | 가장 크다 |
| 잠깐 한두 번 보기 | 스냅샷 한두 번 | 스킬 본문(약 4,500토큰)이 그 세션에 한 번 실린다 | 비슷하다 |

MCP를 여러 개 띄웠거나 브라우저 동작이 많을수록 CLI가 이득이다. 어느 경우든 스냅샷을 통째로 읽으면 이득이 사라진다.

## 2. 규칙 · 스킬 · 훅, 둘 곳 고르기

| 둘 곳 | 매 요청 실리는 것 | 맞는 내용 |
|---|---|---|
| CLAUDE.md | 글 전체 | 항상 지킬 짧은 행동 규칙 |
| 스킬 | 이름과 설명 한 줄. 본문은 부를 때만 | 가끔 쓰는 긴 절차 · 사용법 |
| 훅 · 스크립트 | 없음(출력을 대화에 넣을 때만) | 매번 똑같이 할 검사 · 차단 |

- 스킬 본문은 한 번 부르면 세션이 끝날 때까지 남는다. 본문은 짧게, 자세한 것은 따로 파일로 빼서 필요할 때만 읽게 한다.
- 사용자 범위(`~/.claude/skills`)의 스킬은 모든 프로젝트의 매 요청에 설명이 실린다. 한 프로젝트에서만 쓰는 것은 그 프로젝트의 `.claude/skills` 에 둔다.
- 같은 일을 하는 스킬이 둘이면 하나를 지운다(예: `unity skill install` 로 깐 `unity-cli` 와 unity 플러그인의 `unity:unity-cli`).
- 안 쓰는 플러그인은 끈다.

## 3. 세션 습관

- 상관없는 일로 넘어가면 `/clear` 나 새 세션. 긴 대화는 호출마다 통째로 다시 실린다.
- 오래 쉬었다 돌아온 큰 세션은 캐시가 사라져 전부 다시 쓴다. 새 세션으로 시작한다.
- 세션 중간에 모델을 바꾸면 캐시를 새로 쓴다. 한 세션에서는 모델을 유지한다.
- 쉬운 일에 높은 effort를 쓰지 않는다. 생각한 토큰도 출력으로 센다.
- 스크린샷 · 그림은 꼭 필요할 때만 넣는다.
- 실패한 명령을 계속 다시 돌리지 말고 원인부터 본다.

## 4. 모델 나눠 쓰기

- 계획은 Opus, 실행은 Sonnet: `/model opusplan` (또는 settings.json 의 `"model": "opusplan"`)
- 서브에이전트는 Sonnet: settings.json 의 `env` 에 `"CLAUDE_CODE_SUBAGENT_MODEL": "sonnet"`
- 서브에이전트는 저마다 시스템 프롬프트와 도구를 새로 싣고 시작한다. 큰 검색을 떼어 낼 때만 쓰고 보고는 짧게 받는다. 작은 일에 여러 개를 띄우지 않는다.

## 5. CLAUDE.md에 붙여 넣을 규칙

`~/.claude/CLAUDE.md` 에 그대로 붙여 넣는다. 매 요청 실리므로 영어로 짧게 두었다.

```markdown
## Token economy
- Read only the files/lines needed; don't re-read a file or re-run a check without a new change.
- Batch tool calls: one script or command per check, not many small calls.
- Never pull large output into context: filter with grep/head/tail, or write it to a file and read only the needed lines.
- Report results first and short: changes, blockers, pass/fail + evidence path. Edit only the changed part; don't re-paste files.
- Run only the tests the changed files can break; the full suite only when asked or the change is wide.
- Subagents only for independent work or big searches; their reports are 3 lines.
- When the user starts an unrelated task in a long session, suggest /clear in one line first.
```

이 규칙을 붙여 넣는 대신 플러그인이 넣게 만들 수도 있다. 팀 모두에게 자동으로 걸리지만 구조를 바꾸는 일이라 따로 정한다.
