import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const USAGE = {
  input_tokens: 10,
  output_tokens: 100,
  cache_read_input_tokens: 200_000,
  cache_creation_input_tokens: 1_000,
  model: 'm',
}

const BAND = {
  plugin: 'token-guard',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

test('요청이 끝나면 입력창 위에 쉬운 한 줄이 뜬다(기본)', async ($, on) => {
  on('turn.complete', () => ({ text: '' }))
  const logs: string[] = []
  on('ui.log', (_, e) => {
    logs.push(e.text)
    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 1_000 }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('session.root', () => ({ value: '/p' }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200_000 }, rateLimits: [] } }))

  await $.turn.complete({
    answer: '',
    durationMs: 1,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
    usage: USAGE,
  })

  expect(logs).toEqual([])

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const row = await ui.find({ type: 'Text', text: /token-guard/ })
    expect(row?.text).toContain('이번 요청 토큰')
    expect(row?.text).not.toContain('환산')
    expect(row?.text).not.toContain('컨텍스트')
    expect(await ui.find({ type: 'Text', text: /다시 보냄/ })).toBe(undefined)
    await ui.unmount()
  }
})

test('자세히 보기를 켜면 환산값이 붙은 두 줄이 뜬다', { options: { detail: true } }, async ($, on) => {
  on('turn.complete', () => ({ text: '' }))
  const logs: string[] = []
  on('ui.log', (_, e) => {
    logs.push(e.text)
    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 1_000 }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('session.root', () => ({ value: '/p' }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200_000 }, rateLimits: [] } }))

  await $.turn.complete({
    answer: '',
    durationMs: 1,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
    usage: USAGE,
  })

  expect(logs).toEqual([])

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const row = await ui.find({ type: 'Text', text: /token-guard/ })
    expect(row?.text).toContain('(환산)')
    expect(row?.text).toContain('컨텍스트')
    const split = await ui.find({ type: 'Text', text: /다시 보냄/ })
    expect(split?.text).toContain('새로 넣음')
    expect(split?.text).toContain('출력')
    await ui.unmount()
  }
})

const BREAKDOWN = {
  rawMaxTokens: 200_000,
  isAutoCompactEnabled: true,
  autocompactSource: 'default',
  memoryFiles: [],
  mcpTools: [],
  categories: [
    { id: 'system_prompt', kind: 'used', tokens: 50_000 },
    { id: 'messages', kind: 'used', tokens: 150_000 },
  ],
}

/** stored: 프로젝트 기록으로 돌려줄 값, saved: 저장된 값을 모을 곳. */
function mockSession(on: Parameters<TestBody>[1], logs: string[], stored?: unknown, saved?: unknown[]): void {
  on('turn.complete', () => ({ text: '' }))
  on('ui.log', (_, e) => {
    logs.push(e.text)
    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 1_000 }))
  on('store.get', () => ({ value: stored }))
  on('store.set', (_, e) => {
    saved?.push(e.value)
    return { value: undefined }
  })
  on('session.root', () => ({ value: '/p' }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200_000, breakdown: BREAKDOWN as never }, rateLimits: [] },
  }))
}

const END = { answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer', usage: USAGE } as const

test('자세히 보기의 둘째 줄은 다시 보낸 몫을 대화와 고정으로 나눈다', { options: { detail: true } }, async ($, on) => {
  const logs: string[] = []
  mockSession(on, logs)
  await $.turn.complete(END)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const split = await ui.find({ type: 'Text', text: /다시 보냄/ })
  // 캐시 읽기 200k × 0.1 = 20k, 고정 몫 50k / 200k
  expect(split?.text).toContain('다시 보냄 20k(대화 15k · 고정 5k)')
  await ui.unmount()
})

test('바뀌지 않은 파일을 같은 범위로 다시 읽으면 요청이 끝날 때 쉬운 한 줄로 알린다(기본)', async ($, on) => {
  const logs: string[] = []
  mockSession(on, logs)
  on('tool.call', () => ({
    result: { type: 'text', file: { filePath: '/p/a.md', content: '가나다', numLines: 1, startLine: 1, totalLines: 1 } },
  }))

  await $.tool.call({ tool: 'Read', file_path: '/p/a.md' })
  await $.tool.call({ tool: 'Read', file_path: '/p/a.md' })
  await $.turn.complete(END)
  expect(logs).toEqual([])

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const warn = await ui.find({ type: 'Text', text: /또 읽었습니다/ })
  expect(warn?.text).toContain('a.md')
  expect(warn?.props.color).toBe('claude')
  expect(await ui.find({ type: 'Text', text: /^\s+왜:/ })).toBe(undefined)
  await ui.unmount()
})

test('자세히 보기는 다시 읽기를 세 줄로 알린다', { options: { detail: true } }, async ($, on) => {
  const logs: string[] = []
  mockSession(on, logs)
  let content = '가나다'
  on('tool.call', () => ({
    result: { type: 'text', file: { filePath: '/p/a.md', content, numLines: 1, startLine: 1, totalLines: 1 } },
  }))

  await $.tool.call({ tool: 'Read', file_path: '/p/a.md' })
  await $.tool.call({ tool: 'Read', file_path: '/p/a.md' })
  await $.turn.complete(END)
  expect(logs).toEqual([]) // 경고는 대화 기록이 아니라 입력창 위에

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /다시 읽었습니다/ }))?.text).toContain('a.md (1번')
  expect((await ui.find({ type: 'Text', text: /^\s+왜:/ }))?.text).toContain('컨텍스트')
  expect((await ui.find({ type: 'Text', text: /다시 보냄/ }))?.text).toContain('다시 읽기 1번')
  await ui.unmount()
})

test('내용이 바뀌었거나 범위가 다르면 다시 읽기로 세지 않는다', async ($, on) => {
  const logs: string[] = []
  mockSession(on, logs)
  let content = '가나다'
  on('tool.call', () => ({
    result: { type: 'text', file: { filePath: '/p/a.md', content, numLines: 1, startLine: 1, totalLines: 1 } },
  }))

  await $.tool.call({ tool: 'Read', file_path: '/p/a.md' })
  content = '가나라'
  await $.tool.call({ tool: 'Read', file_path: '/p/a.md' })
  await $.tool.call({ tool: 'Read', file_path: '/p/a.md', offset: 10, limit: 5 })
  await $.tool.call({ tool: 'Read', file_path: '/p/a.md', agentId: 'sub1' })
  await $.turn.complete(END)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /다시 읽었습니다/ })).toBe(undefined)
  await ui.unmount()
})

test('줄이 비어 있을 때 먼저 그려진 자리도 요청이 끝나면 다시 그려진다', async ($, on) => {
  on('turn.complete', () => ({ text: '' }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 1_000 }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('session.root', () => ({ value: '/p' }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200_000 }, rateLimits: [] } }))

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /token-guard/ })).toBe(undefined)

  await $.turn.complete({
    answer: '',
    durationMs: 1,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
    usage: USAGE,
  })

  const row = await ui.find({ type: 'Text', text: /token-guard/ })
  expect(row?.text).toContain('이번 요청 토큰')
  await ui.unmount()
})

test('새 말을 보내면 지난 경고를 지운다', async ($, on) => {
  const logs: string[] = []
  mockSession(on, logs)
  on('tool.call', () => ({
    result: { type: 'text', file: { filePath: '/p/a.md', content: '가', numLines: 1, startLine: 1, totalLines: 1 } },
  }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  await $.tool.call({ tool: 'Read', file_path: '/p/a.md' })
  await $.tool.call({ tool: 'Read', file_path: '/p/a.md' })
  await $.turn.complete(END)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /또 읽었습니다/ })).not.toBe(undefined)
  await $.prompt.submit({ text: '다음', wait: false, origin: { kind: 'composer' } })
  expect(await ui.find({ type: 'Text', text: /또 읽었습니다/ })).toBe(undefined)
  expect(await ui.find({ type: 'Text', text: /token-guard/ })).not.toBe(undefined)
  await ui.unmount()
})

test('컨텍스트가 자동 압축 기준(400k)을 넘으면 빨간 경고', async ($, on) => {
  const logs: string[] = []
  mockSession(on, logs)
  on('classic.SessionStart', () => ({}))
  await $.classic.SessionStart({ source: 'resume', seconds_since_last_response: 60, context_tokens: 450_000 })
  await $.turn.complete(END)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const warn = await ui.find({ type: 'Text', text: /40만 토큰을 넘어/ })
  expect(warn?.props.color).toBe('error')
  expect(await ui.find({ type: 'Text', text: /대화가 길어져/ })).toBe(undefined) // 주황 긴 세션 대신
  await ui.unmount()
})

test('한 요청에서 많이 읽으면 큰 것과 함께 알린다', async ($, on) => {
  const logs: string[] = []
  mockSession(on, logs)
  on('tool.call', () => ({ result: { stdout: 'x'.repeat(60_000), stderr: '', interrupted: false } }))
  await $.tool.call({ tool: 'Bash', command: 'git log --stat' })
  await $.turn.complete(END)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const warn = await ui.find({ type: 'Text', text: /글자 6만 자를 읽었습니다/ })
  expect(warn?.text).toContain('명령 git log --stat 6만')
  await ui.unmount()
})

test('서브에이전트가 읽은 것은 많이 읽은 요청에 세지 않는다', async ($, on) => {
  const logs: string[] = []
  mockSession(on, logs)
  on('tool.call', () => ({ result: { stdout: 'x'.repeat(60_000), stderr: '', interrupted: false } }))
  await $.tool.call({ tool: 'Bash', command: 'git log', agentId: 'sub1' })
  await $.turn.complete(END)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /읽었습니다/ })).toBe(undefined)
  await ui.unmount()
})

test('지난 세션 대부분이 읽은 문서를 새 세션에서 또 읽으면 세션마다 읽는 문서로 알린다', async ($, on) => {
  const logs: string[] = []
  const saved: unknown[] = []
  const stored = {
    reqs: [],
    bases: [],
    mem: {},
    docSess: [
      { k: 'a', files: ['/p/handoff.md'] },
      { k: 'b', files: ['/p/handoff.md'] },
      { k: 'c', files: [] },
    ],
  }
  mockSession(on, logs, stored, saved)
  on('session.id', () => ({ value: 's1' }))
  on('classic.SessionStart', () => ({}))
  on('tool.call', () => ({
    result: { type: 'text', file: { filePath: '/p/HandOff.md', content: '가'.repeat(12_000), numLines: 1, startLine: 1, totalLines: 1 } },
  }))
  await $.classic.SessionStart({ source: 'startup' })
  await $.tool.call({ tool: 'Read', file_path: '/p/HandOff.md' })
  await $.turn.complete(END)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const warn = await ui.find({ type: 'Text', text: /세션마다 읽는 문서입니다/ })
  expect(warn?.text).toContain('HandOff.md')
  expect(warn?.text).toContain('1.2만')
  await ui.unmount()
  const last = saved[saved.length - 1] as { docSess: { k: string; files: string[] }[] }
  expect(last.docSess.length).toBe(4)
  expect(last.docSess[3]!.files).toEqual(['/p/handoff.md'])
})

function mockWindow(on: Parameters<TestBody>[1], raw: number): void {
  on('turn.complete', () => ({ text: '' }))
  on('ui.log', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 1_000 }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('session.root', () => ({ value: '/p' }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { window: 1_000_000, breakdown: { ...BREAKDOWN, rawMaxTokens: raw, autocompactSource: 'setting' } as never },
      rateLimits: [],
    },
  }))
}

test('자동 압축 창이 기준(400k)보다 작으면 알리지 않는다', async ($, on) => {
  mockWindow(on, 350_000)
  await $.turn.complete(END)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /자동 압축/ })).toBe(undefined)
  await ui.unmount()
})

test('자동 압축 창이 기준(400k)보다 크면 알린다', async ($, on) => {
  mockWindow(on, 1_000_000)
  await $.turn.complete(END)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: /자동 압축 기준이/ }))?.text).toContain('/autocompact 400k')
  await ui.unmount()
})
