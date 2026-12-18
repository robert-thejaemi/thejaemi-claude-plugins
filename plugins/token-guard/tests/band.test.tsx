import { expect, test } from 'claude-code/testing'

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
    await ui.unmount()
  }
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
