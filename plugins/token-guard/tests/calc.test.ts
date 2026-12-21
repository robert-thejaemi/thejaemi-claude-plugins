import { expect, test } from 'claude-code/testing'

import {
  adviceFor,
  adviceSimple,
  fingerprint,
  fixedShare,
  fmt,
  fmtKo,
  habitOf,
  isBanned, insteadFor,
  measureDoc,
  median,
  mergeReads,
  norm,
  outputOf,
  parseCommit,
  readCfg,
  samePath,
  simpleLine,
  splitCost,
  splitLine,
  weighted,
} from '../hooks/register.tsx'

test('비용 나누기: 세 몫의 합이 환산 비용과 같다', () => {
  const u = {
    input_tokens: 100,
    output_tokens: 10,
    cache_read_input_tokens: 1000,
    cache_creation_input_tokens: 300,
    ephemeral_1h_input_tokens: 200,
    model: 'm',
  }
  const p = splitCost(u)
  expect(p).toEqual({ resent: 100, added: 100 + 125 + 400, output: 50 })
  expect(p.resent + p.added + p.output).toBe(weighted(u))
})

test('비용 나누기: 고정 몫은 쓰인 칸에서 대화를 뺀 것', () => {
  expect(fixedShare([])).toBe(undefined)
  expect(
    fixedShare([
      { id: 'system_prompt', kind: 'used', tokens: 30 },
      { id: 'memory_files', kind: 'used', tokens: 20 },
      { id: 'messages', kind: 'used', tokens: 150 },
      { id: 'mcp_tools_deferred', kind: 'deferred', tokens: 999 },
      { id: 'free_space', kind: 'free', tokens: 999 },
    ]),
  ).toBe(0.25)
})

test('비용 나누기 줄', () => {
  const p = { resent: 20_000, added: 1_260, output: 500 }
  expect(splitLine(p, 0.25, { count: 0, chars: 0 })).toBe('  └ 다시 보냄 20k(대화 15k · 고정 5k) · 새로 넣음 1.3k · 출력 500')
  expect(splitLine(p, undefined, { count: 2, chars: 12_000 })).toBe(
    '  └ 다시 보냄 20k · 새로 넣음 1.3k · 출력 500 · 다시 읽기 2번 12k자',
  )
})

test('내용 지문: 같으면 같고, 한 글자만 달라도 다르다', () => {
  expect(fingerprint('가나다')).toBe(fingerprint('가나다'))
  expect(fingerprint('가나다')).not.toBe(fingerprint('가나라'))
  expect(fingerprint('')).toBe(fingerprint(''))
})

test('환산 비용: 캐시 읽기는 0.1, 1시간 캐시 쓰기는 2, 출력은 5', () => {
  const cost = weighted({
    input_tokens: 100,
    output_tokens: 10,
    cache_read_input_tokens: 1000,
    cache_creation_input_tokens: 300,
    ephemeral_5m_input_tokens: 100,
    ephemeral_1h_input_tokens: 200,
    model: 'm',
  })
  // 100 + 100*1.25 + 200*2 + 1000*0.1 + 10*5
  expect(cost).toBe(100 + 125 + 400 + 100 + 50)
})

test('환산 비용: 캐시 수명을 모르면 5분으로 본다', () => {
  const cost = weighted({
    input_tokens: 0,
    output_tokens: 0,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 400,
    model: 'm',
  })
  expect(cost).toBe(500)
})

test('중앙값', () => {
  expect(median([])).toBe(undefined)
  expect(median([5, 1, 3])).toBe(3)
  expect(median([4, 1, 3, 2])).toBe(2.5)
})

test('숫자 줄임', () => {
  expect(fmt(950)).toBe('950')
  expect(fmt(1_500)).toBe('1.5k')
  expect(fmt(42_400)).toBe('42k')
  expect(fmt(400_000)).toBe('400k')
  expect(fmt(1_000_000)).toBe('1M')
})

test('금지 MCP: 이름 일부, 대소문자 · 기호 무시', () => {
  const banned = ['gmail', 'higgsfield'].map(norm)
  expect(isBanned('claude.ai Gmail', banned)).toBe(true)
  expect(isBanned('claude_ai_Higgsfield', banned)).toBe(true)
  expect(isBanned('context7', banned)).toBe(false)
  expect(isBanned('anything', [])).toBe(false)
})

test('git commit 경로 읽기', () => {
  expect(parseCommit('git status').isCommit).toBe(false)
  expect(parseCommit('git commit -m "x"')).toEqual({ isCommit: true, paths: [] })
  expect(parseCommit('git commit -m "a -b" -- HandOff_UI.md "Art/Decisions UI.md"')).toEqual({
    isCommit: true,
    paths: ['HandOff_UI.md', 'Art/Decisions UI.md'],
  })
  expect(parseCommit('git -C "/d/Git/x" commit -F msg.txt -- a.md && git log -1').paths).toEqual(['a.md'])
  expect(parseCommit("git commit -m \"$(cat <<'EOF'\n제목\nEOF\n)\" -- docs/a.md").paths).toEqual(['docs/a.md'])
})

test('커밋 경로와 문서 경로 맞추기', () => {
  expect(samePath('D:/Git/P/Art/HandOff_UI.md', 'HandOff_UI.md')).toBe(true)
  expect(samePath('D:/Git/P/Art/HandOff_UI.md', './Art/HandOff_UI.md')).toBe(true)
  expect(samePath('D:\\Git\\P\\Art\\HandOff_UI.md', 'art/handoff_ui.md')).toBe(true)
  expect(samePath('D:/Git/P/Art/HandOff_UI.md', 'UI.md')).toBe(false)
})

test('문서 재기: 글자 수와 긴 줄', () => {
  const m = measureDoc(`가나다\r\n${'라'.repeat(301)}\n짧음`, 300)
  expect(m.longLines).toBe(1)
  expect(m.longest).toBe(301)
  expect(m.chars).toBe(3 + 1 + 301 + 1 + 2)
})

test('할 일은 까닭에 맞춘다', () => {
  expect(adviceFor(3, 50_000, 0.6)).toContain('서브에이전트')
  expect(adviceFor(3, 250_000, 0)).toContain('/clear')
  expect(adviceFor(20, 50_000, 0)).toContain('같은 파일')
})

test('설정 기본값', () => {
  const cfg = readCfg({})
  expect(cfg.autoCompactTarget).toBe(400_000)
  expect(cfg.longSessionTokens).toBe(300_000)
  expect(cfg.banned).toEqual(['higgsfield', 'google', 'gmail', 'playwright', 'unity', 'notion', 'slack'])
  expect(cfg.allowed).toEqual([])
  expect(readCfg({ bannedMcp: '' }).banned).toEqual(cfg.banned)
  expect(readCfg({ bannedMcp: ' - ' }).banned).toEqual([])
  // 숫자 칸은 글자로 받는다: 비우면 기본값, 예전에 숫자로 저장된 값도 읽는다
  expect(readCfg({ longSessionTokensText: '' }).longSessionTokens).toBe(300_000)
  expect(readCfg({ longSessionTokensText: ' 250,000 ' }).longSessionTokens).toBe(250_000)
  expect(readCfg({ longSessionTokensText: 'abc' }).longSessionTokens).toBe(300_000)
  expect(readCfg({ longSessionTokensText: 200_000 }).longSessionTokens).toBe(200_000)
  expect(readCfg({ longSessionTokens: 200_000 }).longSessionTokens).toBe(300_000)
  expect(readCfg({ bannedMcp: '없음' }).banned).toEqual([])
  expect(cfg.mcpBlock).toBe(false)
  expect(readCfg({ mcpAction: 'block', bannedMcp: ' Gmail , ' }).banned).toEqual(['gmail'])
  expect(cfg.detail).toBe(false)
  expect(cfg.bigReadChars).toBe(50_000)
  expect(cfg.habitDocs).toBe(true)
})

test('금지 MCP: 팀 기본값은 Higgsfield · Google 커넥터 · CLI로 대신하는 것, 허용 목록이 앞선다', () => {
  const cfg = readCfg({})
  for (const server of ['claude.ai Higgsfield', 'claude.ai Google Drive', 'claude.ai Google Calendar', 'claude.ai Gmail', 'playwright', 'playwright-default', 'unity', 'unity-mcp', 'unity-editor-mcp', 'claude.ai Notion', 'notion', 'claude.ai Slack']) {
    expect(isBanned(server, cfg.banned, cfg.allowed)).toBe(true)
  }
  expect(isBanned('figma', cfg.banned, cfg.allowed)).toBe(false)
  const designer = readCfg({ allowMcp: 'higgsfield' })
  expect(isBanned('claude.ai Higgsfield', designer.banned, designer.allowed)).toBe(false)
  expect(isBanned('claude.ai Gmail', designer.banned, designer.allowed)).toBe(true)
})

test('금지 MCP: 대신 쓸 것을 알려 준다', () => {
  expect(insteadFor('playwright')).toContain('playwright-cli')
  expect(insteadFor('my-playwright')).toContain('playwright-cli')
  expect(insteadFor('unity-mcp')).toContain('Unity CLI')
  expect(insteadFor('claude.ai Notion')).toContain('playwright-cli')
  expect(insteadFor('claude.ai Slack')).toContain('Chrome')
  expect(insteadFor('claude.ai Gmail')).toBeUndefined()
})

test('쉬운 숫자: 천 · 만 단위', () => {
  expect(fmtKo(950)).toBe('950')
  expect(fmtKo(8_300)).toBe('8천')
  expect(fmtKo(9_600)).toBe('1만')
  expect(fmtKo(40_000)).toBe('4만')
  expect(fmtKo(42_400)).toBe('4.2만')
  expect(fmtKo(345_000)).toBe('35만')
  expect(fmtKo(400_000)).toBe('40만')
})

test('기본 한 줄: 토큰과 평소 대비 배수만', () => {
  expect(simpleLine(40_000, 0.22)).toBe('token-guard · 이번 요청 토큰 4만 · 평소의 0.2배')
  expect(simpleLine(40_000, undefined)).toBe('token-guard · 이번 요청 토큰 4만')
})

test('쉬운 할 일도 까닭에 맞춘다', () => {
  expect(adviceSimple(3, 50_000, 0.6)).toContain('서브에이전트')
  expect(adviceSimple(3, 250_000, 0)).toContain('/clear')
  expect(adviceSimple(20, 50_000, 0)).toContain('나눠')
})

test('읽은 것: 이름이 같으면 더해 큰 순서로', () => {
  expect(mergeReads([
    { label: 'a.md', chars: 10 },
    { label: 'b.md', chars: 30 },
    { label: 'a.md', chars: 25 },
  ])).toEqual([
    { label: 'a.md', chars: 35 },
    { label: 'b.md', chars: 30 },
  ])
})

test('명령 출력 · 검색 결과의 글자 수', () => {
  expect(outputOf('Bash', { command: 'git status' }, { stdout: 'abc', stderr: 'de' })).toEqual({ label: '명령 git status', chars: 5 })
  expect(outputOf('Bash', { command: 'x'.repeat(40) }, { stdout: '', stderr: '' })?.label).toBe(`명령 ${'x'.repeat(24)}…`)
  expect(outputOf('Grep', { pattern: 'foo' }, { content: 'a\nb', filenames: [] })).toEqual({ label: '검색 foo', chars: 3 })
  expect(outputOf('Grep', { pattern: 'foo' }, { filenames: ['a', 'bc'] })?.chars).toBe(4)
  expect(outputOf('Glob', { pattern: '*.md' }, { filenames: ['a.md'] })).toEqual({ label: '파일 찾기 *.md', chars: 4 })
  expect(outputOf('Edit', {}, {})).toBe(undefined)
})

test('세션마다 읽는 문서: 지난 세션 3개부터, 60% 넘게 읽었을 때', () => {
  expect(habitOf('a', [['a'], ['a']])).toBe(undefined)
  expect(habitOf('a', [['a'], ['a'], []])).toEqual({ hits: 2, of: 3 })
  expect(habitOf('a', [['a'], [], [], []])).toBe(undefined)
})
