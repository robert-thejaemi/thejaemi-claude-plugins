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

test('요청이 끝나면 입력창 위에 환산값이 붙은 한 줄이 뜬다', async ($, on) => {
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

function mockSession(on: Parameters<TestBody>[1], logs: string[]): void {
  on('turn.complete', () => ({ text: '' }))
  on('ui.log', (_, e) => {
    logs.push(e.text)
    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 1_000 }))
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: undefined }))
  on('session.root', () => ({ value: '/p' }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200_000, breakdown: BREAKDOWN as never }, rateLimits: [] },
  }))
}

const END = { answer: '', durationMs: 1, isAborted: false, turnId: 't1', reason: 'answer', usage: USAGE } as const

test('둘째 줄은 다시 보낸 몫을 대화와 고정으로 나눈다', async ($, on) => {
  const logs: string[] = []
  mockSession(on, logs)
  await $.turn.complete(END)
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const split = await ui.find({ type: 'Text', text: /다시 보냄/ })
  // 캐시 읽기 200k × 0.1 = 20k, 고정 몫 50k / 200k
  expect(split?.text).toContain('다시 보냄 20k(대화 15k · 고정 5k)')
  await ui.unmount()
})

test('바뀌지 않은 파일을 같은 범위로 다시 읽으면 요청이 끝날 때 알린다', async ($, on) => {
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
  expect(row?.text).toContain('(환산)')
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
  expect(await ui.find({ type: 'Text', text: /다시 읽었습니다/ })).not.toBe(undefined)
  await $.prompt.submit({ text: '다음', wait: false, origin: { kind: 'composer' } })
  expect(await ui.find({ type: 'Text', text: /다시 읽었습니다/ })).toBe(undefined)
  expect(await ui.find({ type: 'Text', text: /token-guard/ })).not.toBe(undefined)
  await ui.unmount()
})
