import { atom, read, update } from 'claude-code'
import type { EngineInterface, ModelUsage, PluginOptions, Register, TurnUsage } from 'claude-code'

import type { TokenGuardLine, TokenGuardWarn, TokenGuardWarnLine } from '../types'

type $ = EngineInterface

// ───────────── 고정 값 ─────────────

/** 새 입력 1 기준 비용 가중치(가격표 비율). 가격이 바뀌면 여기를 고친다. */
export const WEIGHTS = { input: 1, write5m: 1.25, write1h: 2, read: 0.1, output: 5 } as const

const KEEP_REQUESTS = 50 // 보통값을 내는 최근 요청 수
const KEEP_BASES = 20 // 시작 비용 보통값을 내는 최근 세션 수
const MIN_SAMPLES_REQUEST = 10 // 이만큼 쌓이기 전에는 배수 경고를 하지 않는다
const MIN_SAMPLES_BASE = 3
const BASE_MIN_DELTA = 5_000 // 시작 비용이 이만큼은 늘어야 경고
const MEM_MIN_DELTA = 500 // 메모리 파일이 이만큼은 늘어야 경고(토큰)
const MEM_GROWTH = 0.2 // 그리고 20% 넘게
const LONG_STEP = 50_000 // 긴 세션 경고 뒤 이만큼 더 커질 때마다 한 줄
const IDLE_REBLOCK_MS = 10 * 60_000 // 한 번 멈춘 뒤 다시 막지 않는 시간
const KEEP_DOC_SESSIONS = 10 // 세션마다 읽는 문서를 가리는 최근 세션 수
const MIN_DOC_SESSIONS = 3 // 이만큼 쌓이기 전에는 세션마다 읽는 문서를 가리지 않는다
const HABIT_RATIO = 0.6 // 지난 세션의 이 비율 넘게 읽은 문서면 세션마다 읽는 문서

// ───────────── 설정 ─────────────

export type Cfg = {
  banned: string[]
  allowed: string[]
  mcpBlock: boolean
  autoCompactTarget: number
  longSessionTokens: number
  requestWarnRatio: number
  requestFloor: number
  idleBlock: boolean
  idleMinTokens: number
  oldSessionHours: number
  startGrowthPct: number
  watchDocs: string[]
  docCapChars: number
  docLineCapChars: number
  showStatus: boolean
  rereadWarn: boolean
  detail: boolean
  bigReadChars: number
  habitDocs: boolean
}

/**
 * 숫자 설정: 설정 화면에서 비울 수 있게 글자 칸으로 받는다(숫자 칸은 비우면 저장되지 않고 이전 값이 남는다).
 * 비었거나 숫자가 아니면 기본값. 키는 `<이름>Text` 로 바꿨다: 예전 키에 숫자로 저장된 값이 글자 칸과 맞지 않으면 모듈이 아예 로드되지 않아서다.
 */
function num(o: PluginOptions, k: string, d: number): number {
  const v = o[k]
  if (typeof v === 'number') return Number.isFinite(v) ? v : d
  if (typeof v !== 'string' || v.trim() === '') return d
  const n = Number(v.trim().replace(/[,_]/g, ''))
  return Number.isFinite(n) ? n : d
}
function bool(o: PluginOptions, k: string, d: boolean): boolean {
  const v = o[k]
  return typeof v === 'boolean' ? v : d
}
function text(o: PluginOptions, k: string, d = ''): string {
  const v = o[k]
  return typeof v === 'string' ? v : Array.isArray(v) ? v.join(',') : d
}

/** 팀 기본 금지 MCP(plugin.json 기본값과 같게): Higgsfield, Google 커넥터(Drive · Calendar), Gmail, 그리고 셸 CLI로 대신하는 Playwright · Unity · Notion · Slack. */
export const DEFAULT_BANNED_MCP = 'higgsfield, google, gmail, playwright, unity, notion, slack'

/** 금지 MCP 대신 쓸 것. 키는 서버 이름 일부(norm 한 값). */
export const MCP_INSTEAD: Readonly<Record<string, string>> = {
  playwright: 'playwright-cli(npm i -g @playwright/cli, 로그인된 Chrome은 attach --extension)',
  unity: 'Unity CLI(unity 명령)',
  notion: '로그인된 Chrome에서 playwright-cli',
  slack: '로그인된 Chrome에서 playwright-cli',
}

/** 서버 이름에 맞는 대신 쓸 것. 없으면 undefined. */
export function insteadFor(server: string): string | undefined {
  const n = norm(server)
  for (const [k, v] of Object.entries(MCP_INSTEAD)) if (n.includes(k)) return v
  return undefined
}

/** 금지 MCP 검사를 끄는 값. 빈 칸은 저장되지 않아 기본값으로 돌아가므로 끄는 값을 따로 둔다. */
const BANNED_OFF = new Set(['-', '없음', 'none'])

/** 금지 MCP 설정값: 비우면 팀 기본값, 끄는 값이면 빈 목록. */
function bannedList(o: PluginOptions): string[] {
  const raw = text(o, 'bannedMcp').trim()
  if (BANNED_OFF.has(raw.toLowerCase())) return []
  return splitList(raw === '' ? DEFAULT_BANNED_MCP : raw).map(norm).filter(s => s.length > 0)
}

export function readCfg(o: PluginOptions): Cfg {
  return {
    banned: bannedList(o),
    allowed: splitList(text(o, 'allowMcp')).map(norm).filter(s => s.length > 0),
    mcpBlock: text(o, 'mcpAction') === 'block',
    autoCompactTarget: num(o, 'autoCompactTargetText', 400_000),
    longSessionTokens: num(o, 'longSessionTokensText', 300_000),
    requestWarnRatio: num(o, 'requestWarnRatioText', 3),
    requestFloor: num(o, 'requestFloorText', 20_000),
    idleBlock: bool(o, 'idleBlock', true),
    idleMinTokens: num(o, 'idleMinTokensText', 100_000),
    oldSessionHours: num(o, 'oldSessionHoursText', 24),
    startGrowthPct: num(o, 'startGrowthPctText', 20),
    watchDocs: splitList(text(o, 'watchDocs')),
    docCapChars: num(o, 'docCapCharsText', 5_000),
    docLineCapChars: num(o, 'docLineCapCharsText', 300),
    showStatus: bool(o, 'showStatus', true),
    rereadWarn: bool(o, 'rereadWarn', true),
    detail: bool(o, 'detail', false),
    bigReadChars: num(o, 'bigReadCharsText', 50_000),
    habitDocs: bool(o, 'habitDocs', true),
  }
}

// ───────────── 계산 (시험 대상) ─────────────

/** 호출 한 번에 실린 컨텍스트: 새 입력 + 캐시 쓰기 + 캐시 읽기. */
export function contextOf(u: ModelUsage): number {
  return u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens
}

/** 환산 비용의 세 몫: 다시 보낸 앞부분(캐시 읽기) · 새로 넣은 것(입력 · 캐시 쓰기) · 출력. */
export type CostParts = { resent: number; added: number; output: number }

/** 캐시 쓰기의 수명을 모르면 5분으로 본다. */
export function splitCost(u: TurnUsage): CostParts {
  const write1h = u.ephemeral_1h_input_tokens ?? 0
  const write5m = Math.max(0, u.cache_creation_input_tokens - write1h)
  return {
    resent: u.cache_read_input_tokens * WEIGHTS.read,
    added: u.input_tokens * WEIGHTS.input + write5m * WEIGHTS.write5m + write1h * WEIGHTS.write1h,
    output: u.output_tokens * WEIGHTS.output,
  }
}

/** 새 입력으로 환산한 비용. */
export function weighted(u: TurnUsage): number {
  const p = splitCost(u)
  return p.resent + p.added + p.output
}

/** 컨텍스트에서 고정 부분(시스템 · 도구 · MCP · 메모리 · 스킬)이 차지하는 몫. 나머지는 대화. */
export function fixedShare(cats: readonly { id?: string; kind: string; tokens: number }[]): number | undefined {
  let fixed = 0
  let talk = 0
  for (const c of cats) {
    if (c.kind !== 'used') continue
    if (c.id === 'messages') talk += c.tokens
    else fixed += c.tokens
  }
  return fixed + talk > 0 ? fixed / (fixed + talk) : undefined
}

/** 입력창 위 둘째 줄: 이번 요청(메인)의 비용이 어디서 나왔는지. */
export function splitLine(p: CostParts, share: number | undefined, reread: { count: number; chars: number }): string {
  const resent =
    share === undefined
      ? `다시 보냄 ${fmt(p.resent)}`
      : `다시 보냄 ${fmt(p.resent)}(대화 ${fmt(p.resent * (1 - share))} · 고정 ${fmt(p.resent * share)})`
  const parts = [resent, `새로 넣음 ${fmt(p.added)}`, `출력 ${fmt(p.output)}`]
  if (reread.count > 0) parts.push(`다시 읽기 ${reread.count}번 ${fmt(reread.chars)}자`)
  return `  └ ${parts.join(' · ')}`
}

/** 같은 내용인지 견줄 짧은 지문(FNV-1a 32비트 + 길이). */
export function fingerprint(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return `${s.length}:${h.toString(16)}`
}

export function median(xs: readonly number[]): number | undefined {
  if (xs.length === 0) return undefined
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2
}

export function fmt(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`
  if (n >= 10_000) return `${Math.round(n / 1000)}k`
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`
  return String(Math.round(n))
}

/** 비개발자용 숫자: 천 · 만 단위. */
export function fmtKo(n: number): string {
  if (n >= 100_000) return `${Math.round(n / 10_000)}만`
  if (n >= 10_000) return `${(n / 10_000).toFixed(1).replace(/\.0$/, '')}만`
  if (n >= 1_000) {
    const k = Math.round(n / 1000)
    return k >= 10 ? '1만' : `${k}천`
  }
  return String(Math.round(n))
}

/** 입력창 위 기본 한 줄: 이번 요청의 토큰(환산)과 평소 대비 배수만. */
export function simpleLine(total: number, ratio: number | undefined): string {
  const head = `token-guard · 이번 요청 토큰 ${fmtKo(total)}`
  return ratio === undefined ? head : `${head} · 평소의 ${ratio.toFixed(1)}배`
}

export function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '')
}

/** 이름 일부가 금지 목록에 맞고 허용 목록에는 맞지 않을 때. 허용이 이긴다. */
export function isBanned(server: string, banned: readonly string[], allowed: readonly string[] = []): boolean {
  const n = norm(server)
  if (allowed.some(a => a.length > 0 && n.includes(a))) return false
  return banned.some(b => b.length > 0 && n.includes(b))
}

export function splitList(s: string): string[] {
  return s
    .split(',')
    .map(x => x.trim())
    .filter(x => x.length > 0)
}

export function globToRegExp(name: string): RegExp {
  const esc = name.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  return new RegExp(`^${esc}$`, 'i')
}

/** 셸 명령이 git commit 인지, `--` 뒤에 적은 경로가 무엇인지. */
export function parseCommit(command: string): { isCommit: boolean; paths: string[] } {
  const m = /\bgit\b(?:\s+-[cC]\s+(?:"[^"]*"|'[^']*'|\S+))*\s+commit\b/.exec(command)
  if (!m) return { isCommit: false, paths: [] }
  const rest = command.slice(m.index + m[0].length)
  const dd = /(?:^|\s)--\s+([^\n;&|]+)/.exec(rest)
  if (!dd) return { isCommit: true, paths: [] }
  const paths: string[] = []
  const tok = /"([^"]*)"|'([^']*)'|(\S+)/g
  for (let t = tok.exec(dd[1]!); t !== null; t = tok.exec(dd[1]!)) {
    const p = t[1] ?? t[2] ?? t[3] ?? ''
    if (p.length > 0) paths.push(p)
  }
  return { isCommit: true, paths }
}

function slash(p: string): string {
  return p.replace(/\\/g, '/')
}

/** 커밋 경로(상대)가 문서 절대 경로의 끝과 맞는지. */
export function samePath(abs: string, rel: string): boolean {
  const a = slash(abs).toLowerCase()
  const r = slash(rel)
    .replace(/^(\.\.?\/)+/, '')
    .toLowerCase()
  return r.length > 0 && (a === r || a.endsWith(`/${r}`))
}

export type DocMeasure = { chars: number; longLines: number; longest: number }

export function measureDoc(body: string, lineCap: number): DocMeasure {
  const lines = body.split(/\r?\n/)
  let longLines = 0
  let longest = 0
  for (const l of lines) {
    const n = [...l].length
    if (n > longest) longest = n
    if (lineCap > 0 && n > lineCap) longLines += 1
  }
  return { chars: [...body.replace(/\r\n/g, '\n')].length, longLines, longest }
}

/** 요청이 비싼 까닭에 맞춘 할 일. */
export function adviceFor(steps: number, avgCtx: number, subShare: number): string {
  if (subShare >= 0.5) return '서브에이전트가 절반 넘게 썼습니다. 꼭 필요한 일만 맡기고, 판독 · 조사는 범위를 좁혀 주세요.'
  if (avgCtx >= 200_000) return '세션이 길어 호출마다 비쌉니다. 남길 것을 적고 /clear 하거나 새 세션으로 넘어가세요.'
  if (steps >= 15) return '도구를 많이 불렀습니다. 같은 파일을 다시 읽거나 같은 명령을 되풀이하지 않았는지 보세요.'
  return '큰 파일 · 긴 명령 출력 · 여러 장의 그림을 한꺼번에 읽지 않았는지 보세요.'
}

/** 비싼 요청의 할 일(쉬운 말). */
export function adviceSimple(steps: number, avgCtx: number, subShare: number): string {
  if (subShare >= 0.5) return '서브에이전트가 절반 넘게 썼습니다. 꼭 필요한 일만 맡기세요.'
  if (avgCtx >= 200_000) return '대화가 길어서입니다. 하던 일을 마무리하고 /clear 로 새로 시작하세요.'
  if (steps >= 15) return '한 번에 많은 일을 시켰습니다. 일을 작게 나눠 시키세요.'
  return '큰 파일이나 그림을 한꺼번에 많이 읽었을 수 있습니다. 필요한 것만 읽게 하세요.'
}

/** 한 요청에서 읽은 것(파일 · 명령 출력 · 검색 결과). 이름이 같으면 더해 큰 순서로. */
export function mergeReads(reads: readonly { label: string; chars: number }[]): { label: string; chars: number }[] {
  const m = new Map<string, number>()
  for (const r of reads) m.set(r.label, (m.get(r.label) ?? 0) + r.chars)
  return [...m].map(([label, chars]) => ({ label, chars })).sort((a, b) => b.chars - a.chars)
}

/** 세션마다 읽는 문서인지: 지난 세션(각각 읽은 파일 목록)의 HABIT_RATIO 넘게 읽었으면 그 수를 돌려준다. */
export function habitOf(file: string, prev: readonly (readonly string[])[]): { hits: number; of: number } | undefined {
  if (prev.length < MIN_DOC_SESSIONS) return undefined
  const hits = prev.filter(s => s.includes(file)).length
  return hits / prev.length >= HABIT_RATIO ? { hits, of: prev.length } : undefined
}

// ───────────── 프로젝트 기록 ($.store) ─────────────

/** docSess: 최근 새 세션마다 메인 대화가 읽은 파일(경로 소문자). k 는 세션을 가리는 값. */
type DocSession = { k: string; files: string[] }
type ProjectStats = { reqs: number[]; bases: number[]; mem: Record<string, number>; docSess: DocSession[] }

function asStats(v: unknown): ProjectStats {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Partial<ProjectStats>
  const nums = (x: unknown) => (Array.isArray(x) ? x.filter((n): n is number => typeof n === 'number') : [])
  const mem: Record<string, number> = {}
  if (typeof o.mem === 'object' && o.mem !== null) {
    for (const [k, n] of Object.entries(o.mem)) if (typeof n === 'number') mem[k] = n
  }
  const docSess: DocSession[] = []
  if (Array.isArray(o.docSess)) {
    for (const d of o.docSess as unknown[]) {
      const x = d as Partial<DocSession>
      if (typeof x.k === 'string' && Array.isArray(x.files)) {
        docSess.push({ k: x.k, files: x.files.filter((f): f is string => typeof f === 'string') })
      }
    }
  }
  return { reqs: nums(o.reqs), bases: nums(o.bases), mem, docSess }
}

// ───────────── 모듈 ─────────────

// 설정은 register 가 채운다. 세션 상태는 모듈이 다시 읽히면 처음부터 센다.
let cfg: Cfg = readCfg({})

type Session = {
  projectKey: string
  isFresh: boolean // 시작 이벤트를 받은 새 세션(이어 쓰기 · 도중에 켜진 플러그인은 아님)
  firstTurnDone: boolean
  firstStepCtx: number | undefined
  lastCtx: number
  lastResponseAt: number
  compactWindow: number | undefined
  compactions: number
  longWarnedAt: number
  overWarnedAt: number
  checkedModel: string // 자동 압축 기준을 본 모델. 모델이 바뀌면 다시 본다
  sessionKey: string // 세션마다 읽는 문서 기록에서 이 세션을 가리는 값
  docReads: Map<string, { name: string; chars: number }> // 이 세션 메인 대화가 읽은 파일
  habitWarned: Set<string>
  idleBlockedAt: number
  noUsage: number
  formatWarned: boolean
  detailed: Set<string>
  seenServers: Set<string>
  blockedServers: Set<string>
  cur: { steps: number; ctxSum: number }
  sub: { cost: number; count: number }
  reads: Map<string, string> // 읽은 자리(에이전트 · 경로 · 범위) → 내용 지문. 압축하면 비운다
  reread: { count: number; chars: number; files: string[] } // 이번 요청의 다시 읽기
  reqReads: { label: string; chars: number }[] // 이번 요청에 메인 대화가 읽은 것
  reqDocs: Set<string> // 이번 요청에 메인 대화가 읽은 파일
}

function newSession(): Session {
  return {
    projectKey: '',
    isFresh: false,
    firstTurnDone: false,
    firstStepCtx: undefined,
    lastCtx: 0,
    lastResponseAt: 0,
    compactWindow: undefined,
    compactions: 0,
    longWarnedAt: 0,
    overWarnedAt: 0,
    checkedModel: '',
    sessionKey: '',
    docReads: new Map(),
    habitWarned: new Set(),
    idleBlockedAt: 0,
    noUsage: 0,
    formatWarned: false,
    detailed: new Set(),
    seenServers: new Set(),
    blockedServers: new Set(),
    cur: { steps: 0, ctxSum: 0 },
    sub: { cost: 0, count: 0 },
    reads: new Map(),
    reread: { count: 0, chars: 0, files: [] },
    reqReads: [],
    reqDocs: new Set(),
  }
}

let S: Session = newSession()

/** 입력창 위 한 줄(요청당 토큰). 플러그인 상태 줄은 ⚠ 머리가 붙어 경고처럼 보여서 쓰지 않는다. */
const lineAtom = atom({ plugin: 'token-guard', key: 'line' } as const, null as TokenGuardLine)

/** 입력창 위 경고 줄(주황, 자동 압축 기준을 넘으면 빨강). 사용자가 다음 말을 보내면 비운다. 대화 기록의 흐린 줄은 색을 줄 수 없어서 쓰지 않는다. */
const warnAtom = atom({ plugin: 'token-guard', key: 'warn' } as const, null as TokenGuardWarn, { shape: 'warn-2' })
const WARN_MAX_LINES = 12
let warnLines: TokenGuardWarnLine[] = []

/**
 * 경고 하나. simple 은 기본 화면의 한 줄(무슨 일과 할 일), detail 은 자세히 보기의 세 줄(무슨 일 · 왜 · 할 일).
 * simple 이 없으면 자세히 보기에서만 보인다.
 */
type Warn = { simple?: string; detail: readonly string[]; isRed?: boolean }

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** 실패해도 작업은 막지 않고, 숨기지도 않는다. */
function logError($: $, where: string, err: unknown): void {
  $.ui.log(`token-guard 오류 (${where}): ${errMsg(err)} · 작업은 그대로 진행됩니다. 되풀이되면 플러그인을 갱신해 주세요.`)
}

/** 경고는 입력창 위에 보인다(모델에 가지 않음). 자세히 보기에서는 같은 종류가 두 번째부터 첫 줄만. */
async function say($: $, kind: string, w: Warn): Promise<void> {
  let shown: readonly string[]
  if (cfg.detail) shown = S.detailed.has(kind) ? [w.detail[0]!] : w.detail.map((l, i) => (i === 0 ? l : `  ${l}`))
  else if (w.simple !== undefined) shown = [w.simple]
  else return
  S.detailed.add(kind)
  const isRed = w.isRed === true
  warnLines = [...warnLines, ...shown.map(text => ({ text, isRed }))].slice(-WARN_MAX_LINES)
  await update($, warnAtom, () => [...warnLines])
  $.ui.invalidate('ui.render')
}

/** 사용자가 새 말을 보낼 때: 지난 경고를 지운다. */
async function clearWarn($: $): Promise<void> {
  if (warnLines.length === 0) return
  warnLines = []
  await update($, warnAtom, () => null)
  $.ui.invalidate('ui.render')
}

async function statsKey($: $): Promise<string> {
  if (S.projectKey === '') S.projectKey = slash(await $.session.root())
  return `p:${S.projectKey}`
}

async function loadStats($: $): Promise<ProjectStats> {
  return asStats(await $.store.get(await statsKey($)))
}

async function saveStats($: $, stats: ProjectStats): Promise<void> {
  await $.store.set(await statsKey($), stats)
}

/** 감시 문서 패턴을 실제 파일로 펼친다. */
async function expandWatch($: $): Promise<{ abs: string; rel: string }[]> {
  const root = slash(await $.session.root())
  const out: { abs: string; rel: string }[] = []
  for (const pattern of cfg.watchDocs) {
    const p = slash(pattern).replace(/^\.\//, '')
    const cut = p.lastIndexOf('/')
    const dirRel = cut >= 0 ? p.slice(0, cut) : ''
    const name = cut >= 0 ? p.slice(cut + 1) : p
    const dir = dirRel === '' ? root : `${root}/${dirRel}`
    if (!/[*?]/.test(name)) {
      if (await $.fs.exists(`${dir}/${name}`)) out.push({ abs: `${dir}/${name}`, rel: p })
      continue
    }
    if (!(await $.fs.exists(dir))) continue
    const re = globToRegExp(name)
    for (const entry of await $.fs.list(dir)) {
      if (entry.kind === 'file' && re.test(entry.name)) {
        out.push({ abs: `${dir}/${entry.name}`, rel: dirRel === '' ? entry.name : `${dirRel}/${entry.name}` })
      }
    }
  }
  return out
}

/** 상한을 넘은 감시 문서의 설명 줄. */
async function overCap($: $, docs: readonly { abs: string; rel: string }[]): Promise<string[]> {
  const found: string[] = []
  for (const d of docs) {
    const m = measureDoc(await $.fs.read(d.abs), cfg.docLineCapChars)
    const parts: string[] = []
    if (m.chars > cfg.docCapChars) parts.push(`${m.chars.toLocaleString()}자(상한 ${cfg.docCapChars.toLocaleString()})`)
    if (m.longLines > 0) parts.push(`${cfg.docLineCapChars}자 넘는 줄 ${m.longLines}개(가장 긴 줄 ${m.longest}자)`)
    if (parts.length > 0) found.push(`${d.rel} ${parts.join(', ')}`)
  }
  return found
}

type StartInfo = {
  source: string
  seconds_since_last_response?: number
  context_tokens?: number
  estimated_cache_write_usd?: number
}

/** 세션 시작 · 이어 쓰기. */
async function onSessionStart($: $, e: StartInfo): Promise<void> {
  if (e.source === 'compact') return
  S = newSession()
  await update($, lineAtom, () => null)
  warnLines = []
  await update($, warnAtom, () => null)
  $.ui.invalidate('ui.render')
  S.isFresh = e.source === 'startup' || e.source === 'clear'
  if (S.isFresh) S.sessionKey = `${await $.session.id()}:${await $.clock.now()}` // /clear 뒤는 다른 세션으로 센다
  const away = e.seconds_since_last_response
  if ((e.source === 'resume' || e.source === 'fork') && away !== undefined) {
    S.lastResponseAt = (await $.clock.now()) - away * 1000
    S.lastCtx = e.context_tokens ?? 0
    const hours = away / 3600
    if (hours >= cfg.oldSessionHours) {
      const days = Math.floor(hours / 24)
      const when = days > 0 ? `${days}일 ${Math.round(hours - days * 24)}시간` : `${Math.round(hours)}시간`
      const usd = e.estimated_cache_write_usd !== undefined ? `(약 $${e.estimated_cache_write_usd.toFixed(2)}, 추정)` : ''
      await say($, 'old', {
        simple: `⚠ ${when} 지난 대화를 이어 씁니다. 이어서 할 일이 아니면 /clear 로 새로 시작하세요.`,
        detail: [
          `⚠ 오래된 세션을 이어 씁니다: 마지막 응답 뒤 ${when}, 컨텍스트 ${fmt(S.lastCtx)}.`,
          `왜: 그사이 바뀐 파일과 결정을 Claude는 옛것으로 알고 있습니다. 첫 요청은 캐시가 지나서 ${fmt(S.lastCtx)}를 처음부터 다시 저장합니다${usd}.`,
          '할 일: 이어서 할 일이 아니면 새 세션으로 시작하세요. 이어서 한다면 바뀐 파일을 다시 읽게 하세요.',
        ],
      })
    }
  }
}

type TurnEnd = { agentId?: string; usage?: TurnUsage; reason: string }

/** 요청 하나의 끝: 요청당 토큰 · 읽은 것 · 긴 세션 · 첫 요청 뒤 점검 · 모델이 바뀌면 자동 압축 다시 보기. */
async function onTurnComplete($: $, e: TurnEnd): Promise<void> {
  if (e.agentId !== undefined) {
    if (e.usage) {
      S.sub.cost += weighted(e.usage)
      S.sub.count += 1
    }
    return
  }
  S.lastResponseAt = await $.clock.now()
  if (!e.usage) {
    if (e.reason === 'answer') S.noUsage += 1
    if (S.noUsage >= 2 && !S.formatWarned) {
      S.formatWarned = true
      await say($, 'format', {
        simple: '⚠ token-guard: 사용량을 읽지 못했습니다. 플러그인을 갱신해 주세요.',
        detail: [
          '⚠ token-guard: 이번 요청의 사용량을 읽지 못했습니다. Claude Code 업데이트로 형식이 바뀌었을 수 있습니다. 숫자가 빠진 것이지 0이 아닙니다. 플러그인을 갱신해 주세요.',
        ],
      })
    }
    return
  }
  S.noUsage = 0
  $.ui.status(undefined) // 0.1.0 이 남긴 상태 줄을 지운다

  const stats = await loadStats($)
  const sub = S.sub
  S.sub = { cost: 0, count: 0 }
  const reread = S.reread
  S.reread = { count: 0, chars: 0, files: [] }
  const reads = mergeReads(S.reqReads)
  S.reqReads = []
  const reqDocs = S.reqDocs
  S.reqDocs = new Set()
  const parts3 = splitCost(e.usage)
  const usage = await $.session.usage({ breakdown: 'summary' })
  const bd = usage.context.breakdown
  const share = bd ? fixedShare(bd.categories) : undefined
  const split = splitLine(parts3, share, reread)
  const total = weighted(e.usage) + sub.cost
  const steps = Math.max(S.cur.steps, 1)
  const avgCtx = S.cur.ctxSum / steps
  const med = stats.reqs.length >= MIN_SAMPLES_REQUEST ? median(stats.reqs) : undefined
  const ratio = med !== undefined && med > 0 ? total / med : undefined

  if (cfg.showStatus) {
    let text: string
    if (cfg.detail) {
      const head =
        ratio !== undefined
          ? `이번 요청 ${fmt(total)}(환산, 보통 ${fmt(med!)}의 ${ratio.toFixed(1)}배)`
          : `이번 요청 ${fmt(total)}(환산)`
      const parts = [head, `호출 ${S.cur.steps}번 × 평균 ${fmt(avgCtx)}`]
      if (sub.count > 0) parts.push(`서브에이전트 ${sub.count}개 ${fmt(sub.cost)}`)
      parts.push(`컨텍스트 ${fmt(S.lastCtx)}`)
      text = `token-guard · ${parts.join(' · ')}\n${split}`
    } else {
      text = simpleLine(total, ratio)
    }
    await update($, lineAtom, () => text)
    $.ui.invalidate('ui.render') // 줄을 다시 그리게 한다
  }

  if (ratio !== undefined && ratio >= cfg.requestWarnRatio && total >= cfg.requestFloor) {
    const subText = sub.count > 0 ? `, 서브에이전트 ${sub.count}개가 ${fmt(sub.cost)}` : ''
    const subShare = total > 0 ? sub.cost / total : 0
    await say($, 'spike', {
      simple: `⚠ 이번 요청이 평소의 ${ratio.toFixed(1)}배를 썼습니다. ${adviceSimple(S.cur.steps, avgCtx, subShare)}`,
      detail: [
        `⚠ 이번 요청이 이 프로젝트 보통의 ${ratio.toFixed(1)}배입니다 (${fmt(total)}, 보통 ${fmt(med!)}).`,
        `왜: 요청 하나의 비용은 대략 '호출 수 × 컨텍스트 크기'입니다. 이번은 호출 ${S.cur.steps}번 × 평균 ${fmt(avgCtx)}${subText}. 나눠 보면 ${split.replace(/^\s*└ /, '')}.`,
        `할 일: ${adviceFor(S.cur.steps, avgCtx, subShare)}`,
      ],
    })
  }

  if (cfg.rereadWarn && reread.count > 0) {
    await say($, 'reread', {
      simple: `⚠ Claude가 바뀌지 않은 파일을 또 읽었습니다: ${reread.files.join(', ')}. '앞에서 읽은 내용을 쓰라'고 말하세요.`,
      detail: [
        `⚠ 바뀌지 않은 파일을 다시 읽었습니다: ${reread.files.join(', ')} (${reread.count}번, ${fmt(reread.chars)}자).`,
        '왜: 앞에서 읽은 내용이 컨텍스트에 그대로 있는데 같은 내용이 한 번 더 실렸습니다. 이 요청의 남은 호출과 이후 모든 요청에 그만큼 더 보냅니다.',
        "할 일: 앞에서 읽은 내용을 쓰라고 하거나, 규칙 문서에 '바뀌지 않은 파일은 다시 읽지 않는다'를 적어 두세요. 압축한 뒤 다시 읽는 것은 세지 않습니다.",
      ],
    })
  }

  // 많이 읽은 요청: 파일 · 명령 출력 · 검색 결과의 글자 수
  const readChars = reads.reduce((a, r) => a + r.chars, 0)
  if (cfg.bigReadChars > 0 && readChars >= cfg.bigReadChars) {
    const top = reads.slice(0, 3)
    await say($, 'bigread', {
      simple: `⚠ 이번 요청에서 글자 ${fmtKo(readChars)} 자를 읽었습니다(큰 것: ${top.map(r => `${r.label} ${fmtKo(r.chars)}`).join(', ')}). 필요한 부분만 읽게 하세요.`,
      detail: [
        `⚠ 많이 읽은 요청: 파일 · 명령 출력 · 검색 결과 ${fmt(readChars)}자 (기준 ${fmt(cfg.bigReadChars)}자). 큰 것: ${top.map(r => `${r.label} ${fmt(r.chars)}자`).join(', ')}.`,
        '왜: 읽은 내용은 컨텍스트에 남아, 이 세션의 남은 모든 호출에 다시 실립니다.',
        '할 일: 파일 전체 대신 필요한 절이나 줄 범위만 읽게 하고, 긴 명령 출력은 줄여서 보게 하세요.',
      ],
    })
  }

  // 세션마다 읽는 문서: 새 세션마다 읽는 같은 파일
  if (cfg.habitDocs && S.isFresh && S.sessionKey !== '') {
    const prev = stats.docSess.filter(d => d.k !== S.sessionKey).map(d => d.files)
    const found: { name: string; chars: number; hits: number; of: number }[] = []
    for (const f of reqDocs) {
      if (S.habitWarned.has(f)) continue
      const h = habitOf(f, prev)
      const r = S.docReads.get(f)
      if (h === undefined || r === undefined) continue
      S.habitWarned.add(f)
      found.push({ name: r.name, chars: r.chars, hits: h.hits, of: h.of })
    }
    if (found.length > 0) {
      const sum = found.reduce((a, d) => a + d.chars, 0)
      await say($, 'habit', {
        simple: `⚠ 세션마다 읽는 문서입니다: ${found.map(d => d.name).join(', ')} (글자 ${fmtKo(sum)} 자). 새 세션마다 같은 비용이 드니, 꼭 필요한 내용만 남기고 줄이세요.`,
        detail: [
          `⚠ 세션마다 읽는 문서: ${found.map(d => `${d.name} ${fmt(d.chars)}자(최근 세션 ${d.of}번 중 ${d.hits}번)`).join(', ')}.`,
          '왜: 세션마다 처음 읽는 것이라 다시 읽기로 잡히지 않지만, 새 세션마다 같은 양을 쓰고 그 세션의 모든 호출에 함께 실립니다.',
          '할 일: 문서를 줄이거나 나누고, 시작할 때 전체를 읽지 않고 필요한 절만 읽도록 규칙을 고치세요.',
        ],
      })
    }
    const mine = stats.docSess.find(d => d.k === S.sessionKey)
    const files = [...S.docReads.keys()]
    if (mine) mine.files = files
    else stats.docSess = [...stats.docSess, { k: S.sessionKey, files }].slice(-KEEP_DOC_SESSIONS)
  }

  stats.reqs = [...stats.reqs, total].slice(-KEEP_REQUESTS)

  if (!S.firstTurnDone) {
    S.firstTurnDone = true
    S.checkedModel = e.usage.model
    await firstTurnChecks($, stats, usage)
  } else if (e.usage.model !== S.checkedModel) {
    // 세션 도중 /model 로 바꿨다: 자동 압축 기준을 다시 본다
    S.checkedModel = e.usage.model
    S.detailed.delete('autocompact')
    await checkAutoCompact($, usage)
  }

  const target = cfg.autoCompactTarget
  if (S.lastCtx > target) {
    // 자동 압축 기준을 넘음: 빨강
    if (S.overWarnedAt === 0 || S.lastCtx >= S.overWarnedAt + LONG_STEP) {
      S.overWarnedAt = S.lastCtx
      S.longWarnedAt = S.lastCtx
      await say($, 'over', {
        isRed: true,
        simple: `⚠ 대화가 ${fmtKo(target)} 토큰을 넘어 요청마다 아주 비쌉니다. 지금 /clear 로 새로 시작하세요.`,
        detail: [
          `⚠ 컨텍스트 ${fmt(S.lastCtx)}: 자동 압축 기준 ${fmt(target)}을 넘었습니다${S.compactions > 0 ? ` (압축 ${S.compactions}번)` : ''}.`,
          '왜: 기준을 넘었다는 것은 자동 압축 창이 기준보다 크거나, 꺼져 있거나, 압축이 듣지 않았다는 뜻입니다. 요청마다 대화 전체를 다시 보냅니다.',
          `할 일: 남길 것을 적고 /clear 하세요. 자동 압축 창은 /autocompact ${fmt(target)} 로 맞춥니다.`,
        ],
      })
    }
  } else {
    const limit = Math.min(cfg.longSessionTokens, S.compactWindow !== undefined ? S.compactWindow * 0.75 : Infinity)
    if (S.lastCtx >= limit && (S.longWarnedAt === 0 || S.lastCtx >= S.longWarnedAt + LONG_STEP)) {
      S.longWarnedAt = S.lastCtx
      const first = S.firstStepCtx
      const times = first !== undefined && first > 0 ? ` 지금 호출 한 번이 이 세션 첫 호출의 ${(S.lastCtx / first).toFixed(1)}배입니다.` : ''
      await say($, 'long', {
        simple: '⚠ 대화가 길어져 요청마다 비용이 큽니다. 하던 일을 마무리하고 /clear 로 새로 시작하세요.',
        detail: [
          `⚠ 긴 세션: 컨텍스트 ${fmt(S.lastCtx)}${S.compactions > 0 ? `, 압축 ${S.compactions}번` : ''}.`,
          `왜: 요청마다 대화 전체를 다시 보냅니다.${times} 압축하면 세부가 빠져 문서를 다시 읽게 됩니다.`,
          '할 일: 이 작업이 끝났으면 남길 것을 적고 /clear 하거나 새 세션으로 시작하세요.',
        ],
      })
    }
  }

  await saveStats($, stats)
}

type SessionUsage = Awaited<ReturnType<$['session']['usage']>>

/** 자동 압축 기준: 모델 창이 기준보다 큰데 자동 압축 창이 기준보다 크거나 꺼져 있으면 알린다. 모두에게 보인다. */
async function checkAutoCompact($: $, usage: SessionUsage): Promise<void> {
  const window = usage.context.window
  const bd = usage.context.breakdown
  if (!bd) return
  S.compactWindow = bd.isAutoCompactEnabled ? bd.rawMaxTokens : undefined
  const target = cfg.autoCompactTarget
  if (window <= target) return
  const isEnv = bd.autocompactSource === 'env'
  const fix = isEnv
    ? `환경 변수 CLAUDE_CODE_AUTO_COMPACT_WINDOW 를 ${target}으로 바꾸거나 지우세요.`
    : `/autocompact ${fmt(target)} 를 입력하면 이 모델에 저장됩니다.`
  const fixSimple = isEnv ? '환경 변수 CLAUDE_CODE_AUTO_COMPACT_WINDOW 를 지우세요.' : `/autocompact ${fmt(target)} 를 입력하세요.`
  if (!bd.isAutoCompactEnabled) {
    await say($, 'autocompact', {
      simple: `⚠ 자동 압축이 꺼져 있어 대화가 끝없이 커집니다. ${fixSimple}`,
      detail: [
        `⚠ 자동 압축이 꺼져 있습니다 (모델 창 ${fmt(window)}, 기준 ${fmt(target)}).`,
        '왜: 압축 없이 컨텍스트가 창 끝까지 커지면 호출 한 번이 그만큼 비싸집니다.',
        `할 일: ${fix}`,
      ],
    })
  } else if (bd.rawMaxTokens > target) {
    // 기준보다 작은 창은 알리지 않는다(더 일찍 압축할 뿐)
    await say($, 'autocompact', {
      simple: `⚠ 자동 압축 기준이 ${fmtKo(bd.rawMaxTokens)}로 팀 기준 ${fmtKo(target)}보다 큽니다. ${fixSimple}`,
      detail: [
        `⚠ 자동 압축 창이 ${fmt(bd.rawMaxTokens)}입니다 (기준 ${fmt(target)}, 정한 곳: ${bd.autocompactSource}).`,
        '왜: 창이 크면 압축 전까지 컨텍스트가 커져서, 호출 한 번이 그만큼 비싸집니다.',
        `할 일: ${fix}`,
      ],
    })
  }
}

/** 첫 요청이 끝난 뒤 한 번: 자동 압축 · 금지 MCP · 시작 비용 · 문서 크기. */
async function firstTurnChecks($: $, stats: ProjectStats, usage: SessionUsage): Promise<void> {
  const bd = usage.context.breakdown
  await checkAutoCompact($, usage)

  if (bd) {
    // 금지 MCP (목록이 있을 때만)
    if (cfg.banned.length > 0) {
      const servers = new Map<string, number>()
      for (const t of bd.mcpTools) servers.set(t.serverName, (servers.get(t.serverName) ?? 0) + (t.isLoaded ? t.tokens : 0)) // 필요할 때 불러오는 도구는 이름만 실린다
      for (const s of S.seenServers) if (!servers.has(s)) servers.set(s, 0)
      const hits = [...servers].filter(([s]) => isBanned(s, cfg.banned, cfg.allowed) && !S.blockedServers.has(s))
      if (hits.length > 0) {
        const instead = [...new Set(hits.map(([s]) => insteadFor(s)).filter((x): x is string => x !== undefined))].join(', ')
        await say($, 'mcp', {
          simple: `⚠ 팀에서 쓰지 않기로 한 MCP가 켜져 있습니다: ${hits.map(([s]) => s).join(', ')}. /mcp 에서 끄세요.${instead ? ` 대신 ${instead} 를 쓰세요.` : ''} 일에 꼭 쓰는 것이면 설정의 허용 MCP에 넣으세요.`,
          detail: [
            `⚠ 금지 MCP가 켜져 있습니다: ${hits.map(([s, t]) => (t > 0 ? `${s}(${fmt(t)})` : s)).join(', ')}.`,
            '왜: 켜진 MCP의 도구 설명은, 필요할 때 읽는 방식이어도 이름 목록이 요청마다 실립니다.',
            (instead ? `할 일: /mcp 에서 끄고 ${instead} 를 쓰세요. ` : '할 일: /mcp 에서 끄세요. ') + '설정의 금지 MCP 처리를 block 으로 바꾸면 다음 세션부터 연결을 막습니다. 일에 꼭 쓰는 MCP면(예: 디자이너의 Higgsfield) 설정의 허용 MCP에 이름을 넣으세요.',
          ],
        })
      }
    }

    // 시작 비용: 새 세션의 첫 호출에 실린 양(자세히 보기에서만)
    const base = S.firstStepCtx
    if (S.isFresh && base !== undefined) {
      const medBase = stats.bases.length >= MIN_SAMPLES_BASE ? median(stats.bases) : undefined
      if (medBase !== undefined && base >= medBase * (1 + cfg.startGrowthPct / 100) && base - medBase >= BASE_MIN_DELTA) {
        const top = bd.categories
          .filter(c => c.kind === 'used' && c.id !== 'messages')
          .sort((a, b) => b.tokens - a.tokens)
          .slice(0, 3)
          .map(c => `${c.name} ${fmt(c.tokens)}`)
          .join(', ')
        await say($, 'base', {
          detail: [
            `⚠ 시작 비용이 늘었습니다: 매번 실리는 양 ${fmt(base)} (이 프로젝트 보통 ${fmt(medBase)}, +${Math.round((base / medBase - 1) * 100)}%).`,
            `왜: 시스템 프롬프트 · CLAUDE.md · 메모리 · 스킬 목록 · MCP 도구는 요청마다 다시 실립니다. 큰 것: ${top}.`,
            '할 일: 커진 문서를 줄이거나, 안 쓰는 플러그인 · MCP를 끄세요.',
          ],
        })
      }
      stats.bases = [...stats.bases, base].slice(-KEEP_BASES)
    }

    // 매번 실리는 문서(CLAUDE.md · 메모리)가 커졌는지(자세히 보기에서만)
    const grown: string[] = []
    for (const f of bd.memoryFiles) {
      const prev = stats.mem[f.path]
      if (prev !== undefined && f.tokens - prev >= MEM_MIN_DELTA && f.tokens >= prev * (1 + MEM_GROWTH)) {
        grown.push(`${f.path} ${fmt(prev)} → ${fmt(f.tokens)} 토큰`)
      }
      stats.mem[f.path] = f.tokens
    }
    if (grown.length > 0) {
      await say($, 'memory', {
        detail: [
          `⚠ 매번 실리는 문서가 커졌습니다: ${grown.join(', ')}.`,
          '왜: 이 파일은 세션마다 통째로 실려 모든 요청에 비용이 붙습니다.',
          '할 일: 끝난 일과 겹치는 줄을 지우고, 자세한 내용은 필요할 때 읽는 문서로 옮기세요.',
        ],
      })
    }
  }

  // 감시 문서 상한(자세히 보기에서만)
  if (cfg.watchDocs.length > 0) {
    const over = await overCap($, await expandWatch($))
    if (over.length > 0) {
      await say($, 'docs', {
        detail: [
          `⚠ 감시 문서가 상한을 넘었습니다: ${over.join(' / ')}.`,
          '왜: 시작할 때 읽는 문서가 커지면 모든 세션의 시작 비용이 같이 늘어납니다.',
          '할 일: 끝난 항목을 지우고, 자세한 값과 경과는 다른 기록으로 옮기세요.',
        ],
      })
    }
  }
}

type Submit = { text: string; command?: unknown; isMeta?: true; turnId?: string; origin: { kind: string } }

/** 쉬었다 돌아옴: 멈출 까닭(보일 글)을 돌려준다. 멈추지 않으면 undefined. */
async function idleDrop($: $, e: Submit): Promise<string | undefined> {
  if (e.command !== undefined || e.isMeta === true || e.turnId !== undefined || e.origin.kind !== 'composer') return undefined
  const usage = await $.session.usage()
  const cache = usage.promptCache
  if (cache === undefined || cache.isWarm) return undefined
  const tokens = cache.recacheTokens ?? usage.context.tokens ?? S.lastCtx
  if (tokens < cfg.idleMinTokens) return undefined
  const now = await $.clock.now()
  if (S.idleBlockedAt > 0 && now - S.idleBlockedAt < IDLE_REBLOCK_MS) return undefined

  const mins = S.lastResponseAt > 0 ? Math.round((now - S.lastResponseAt) / 60_000) : undefined
  const write = cache.ttl === '1h' ? WEIGHTS.write1h : WEIGHTS.write5m
  const lines = [
    `⚠ 쉬었다 돌아왔습니다: ${mins !== undefined ? `마지막 응답 뒤 ${mins}분, ` : ''}컨텍스트 ${fmt(tokens)}.`,
    `왜: 캐시(${cache.ttl === '1h' ? '1시간' : '5분'})가 지나서, 이번 요청은 ${fmt(tokens)}를 처음부터 다시 저장합니다. 캐시를 읽을 때보다 약 ${Math.round(write / WEIGHTS.read)}배 비쌉니다.`,
    cfg.idleBlock
      ? '할 일: 새 작업이면 남길 것을 적고 /clear 하세요. 이어서 할 일이면 Tab으로 방금 말을 다시 넣어 보내세요(10분 동안은 다시 막지 않습니다).'
      : '할 일: 새 작업이면 남길 것을 적고 /clear 하세요.',
  ]
  const simple = cfg.idleBlock
    ? '⚠ 오래 쉬었다 돌아와 이번 요청은 대화 전체를 다시 저장해 비쌉니다. 새 일이면 /clear 하세요. 이어서 할 일이면 Tab 을 눌러 방금 말을 다시 보내세요.'
    : '⚠ 오래 쉬었다 돌아와 이번 요청은 대화 전체를 다시 저장해 비쌉니다. 새 일이면 /clear 하세요.'
  await say($, 'idle', { simple, detail: lines })
  if (!cfg.idleBlock) return undefined
  S.idleBlockedAt = now
  offerAgain($, e.text)
  return cfg.detail ? `${lines[0]} 자세한 내용은 입력창 위에 있습니다.` : '⚠ 오래 쉬었다 돌아와 한 번 멈췄습니다. 할 일은 입력창 위에 있습니다.'
}

/** 막은 말을 입력창 제안으로 돌려준다(Tab · 오른쪽 화살표로 받기). */
function offerAgain($: $, said: string): void {
  let tries = 0
  const attempt = async () => {
    tries += 1
    const { isShown } = await $.prompt.suggest({ text: said })
    if (!isShown && tries < 8) $.clock.after(400, attempt)
  }
  $.clock.after(200, attempt)
}

/** 다시 읽기: 같은 에이전트가 같은 자리를 같은 내용으로 또 읽었으면 이번 요청에 센다. */
function noteRead(key: string, path: string, content: string): void {
  const fp = fingerprint(content)
  if (S.reads.get(key) === fp) {
    S.reread.count += 1
    S.reread.chars += content.length
    const name = slash(path).split('/').pop() ?? path
    if (!S.reread.files.includes(name)) S.reread.files.push(name)
  }
  S.reads.set(key, fp)
}

/** 메인 대화가 읽은 파일: 이번 요청에 읽은 것 · 이 세션에 읽은 문서로 센다. */
function noteMainRead(path: string, chars: number): void {
  const name = slash(path).split('/').pop() ?? path
  S.reqReads.push({ label: name, chars })
  const key = slash(path).toLowerCase()
  S.reqDocs.add(key)
  S.docReads.set(key, { name, chars: (S.docReads.get(key)?.chars ?? 0) + chars })
}

function short(s: unknown, n = 24): string {
  const t = String(s ?? '').split(/\r?\n/)[0]!.trim()
  return t.length > n ? `${t.slice(0, n)}…` : t
}

/** 명령 출력 · 검색 결과가 대화에 넣은 글자 수와 이름. 그 밖의 도구는 세지 않는다(파일 읽기는 Read 훅이 센다). */
export function outputOf(tool: string, input: Record<string, unknown>, result: unknown): { label: string; chars: number } | undefined {
  const r = (typeof result === 'object' && result !== null ? result : {}) as Record<string, unknown>
  const len = (v: unknown) => (typeof v === 'string' ? v.length : 0)
  const names = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').join('\n').length : 0)
  if (tool === 'Bash' || tool === 'PowerShell') return { label: `명령 ${short(input.command)}`, chars: len(r.stdout) + len(r.stderr) }
  if (tool === 'Grep') return { label: `검색 ${short(input.pattern)}`, chars: typeof r.content === 'string' ? r.content.length : names(r.filenames) }
  if (tool === 'Glob') return { label: `파일 찾기 ${short(input.pattern)}`, chars: names(r.filenames) }
  return undefined
}

/** 커밋 때 감시 문서 상한(경고만). */
async function commitCheck($: $, command: string): Promise<void> {
  const parsed = parseCommit(command)
  if (!parsed.isCommit) return
  let paths = parsed.paths
  if (paths.length === 0) {
    const run = await $.process.run(['git', '-c', 'core.quotePath=false', 'diff', '--cached', '--name-only'], {
      cwd: await $.session.root(),
      timeoutMs: 5_000,
    })
    paths = run.stdout.split(/\r?\n/).filter(p => p.length > 0)
  }
  const docs = (await expandWatch($)).filter(d => paths.some(p => samePath(d.abs, p)))
  const over = await overCap($, docs)
  if (over.length > 0) {
    await say($, 'commit', {
      detail: [
        `⚠ 커밋하는 감시 문서가 상한을 넘었습니다: ${over.join(' / ')}.`,
        '왜: 이 문서는 세션을 시작할 때마다 읽혀서, 커질수록 모든 세션이 비싸집니다.',
        '할 일: 끝난 항목을 지우고 다시 커밋하세요. 이번 커밋은 막지 않았습니다.',
      ],
    })
  }
}

export const register: Register = (on, options) => {
  cfg = readCfg(options)

  on('classic.SessionStart', async ($, e, next) => {
    const result = await next(e)
    try {
      await onSessionStart($, e)
    } catch (err) {
      logError($, 'SessionStart', err)
    }
    return result
  }).catch(($, e, next) => next(e))

  // 금지 MCP: 막기를 고른 경우 연결 전에 막는다
  on('mcp.connect', async ($, e, next) => {
    S.seenServers.add(e.server)
    if (cfg.mcpBlock && isBanned(e.server, cfg.banned, cfg.allowed)) {
      S.blockedServers.add(e.server)
      $.ui.log(`token-guard: 금지 MCP라 연결하지 않았습니다 (${e.server}). 풀려면 설정의 금지 MCP 처리를 warn 으로 바꾸세요.`)
      return { value: { isConnected: false as const, reason: 'policy' as const, message: `token-guard: 금지 MCP (${e.server})` } }
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // 입력창 위: 경고 줄들(주황, 기준을 넘으면 빨강), 그 아래 흐린 요청당 토큰 줄
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const line = cfg.showStatus ? await read($, lineAtom) : null
    const warn = (await read($, warnAtom)) ?? []
    if (e.props.hasSurvey || (line === null && warn.length === 0)) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    const rows = line === null ? [] : line.split('\n')
    return (
      <Box flexDirection="column">
        {warn.map((w, i) => (
          <Text key={`w${i}`} color={w.isRed ? 'error' : 'claude'}>
            {w.text}
          </Text>
        ))}
        {rows.map((t, i) => (
          <Text key={`l${i}`} dimColor>
            {t}
          </Text>
        ))}
      </Box>
    )
  })

  // 요청 하나의 시작: 호출 수 · 컨텍스트 합 · 다시 읽기 · 읽은 것을 새로 센다
  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined) {
      S.cur = { steps: 0, ctxSum: 0 }
      S.reread = { count: 0, chars: 0, files: [] }
      S.reqReads = []
      S.reqDocs = new Set()
    }
    return next(e)
  })

  // 호출 하나: 그때 실린 컨텍스트
  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    if (e.agentId === undefined && result.usage) {
      const c = contextOf(result.usage)
      S.cur.steps += 1
      S.cur.ctxSum += c
      S.lastCtx = c
      if (S.firstStepCtx === undefined && S.isFresh) S.firstStepCtx = c
    }
    return result
  })

  // 압축 횟수
  on('session.compact', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && result.messages !== undefined) {
      S.compactions += 1
      S.longWarnedAt = 0
      S.overWarnedAt = 0
      S.reads.clear() // 압축 뒤 다시 읽는 것은 낭비가 아니다
    }
    return result
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    try {
      await onTurnComplete($, e)
    } catch (err) {
      logError($, 'turn.complete', err)
    }
    return result
  })

  // 쉬었다 돌아옴: 캐시가 지난 큰 세션의 첫 요청을 한 번 멈춘다. 검사가 실패하면 그대로 보낸다.
  on('prompt.submit', async ($, e, next) => {
    if (e.origin.kind === 'composer' && e.isMeta !== true) await clearWarn($)
    const drop = await idleDrop($, e)
    return drop === undefined ? next(e) : { drop }
  }).catch(($, e, next) => next(e))

  // 커밋 때 감시 문서 상한(경고만), 그리고 많이 읽은 요청: 메인 대화가 받은 명령 출력 · 검색 결과의 글자 수.
  // 실행은 막지 않는다. 실패는 안에서 알린다.
  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)
    if (cfg.watchDocs.length > 0 && (tool === 'Bash' || tool === 'PowerShell')) {
      const command = (e as unknown as { command?: unknown }).command
      if (typeof command === 'string') {
        try {
          await commitCheck($, command)
        } catch (err) {
          logError($, 'commit', err)
        }
      }
    }
    const result = await next(e)
    if (e.agentId === undefined && result.deny === undefined) {
      try {
        const got = outputOf(tool, e as unknown as Record<string, unknown>, (result as { result?: unknown }).result)
        if (got !== undefined && got.chars > 0) S.reqReads.push(got)
      } catch (err) {
        logError($, 'bigread', err)
      }
    }
    return result
  }).catch(($, e, next) => next(e))

  // 다시 읽기: 읽은 뒤 내용 지문을 견준다. 읽기는 막지 않는다(경고는 요청이 끝날 때).
  // .catch 로 next 를 다시 부르면 읽기가 두 번 돌므로, 실패는 안에서 알리고 결과를 그대로 넘긴다.
  // 메인 대화가 읽은 파일은 많이 읽은 요청 · 세션마다 읽는 문서에도 센다.
  on('tool.call', { tool: 'Read' }, async ($, e, next) => {
    const result = await next(e)
    if (result.deny !== undefined || result.isError) return result
    try {
      const out = (result as { result?: unknown }).result as { type?: unknown; file?: { content?: unknown } } | undefined
      const content = out?.type === 'text' ? out.file?.content : undefined
      if (typeof content === 'string') {
        const path = String(e.file_path)
        if (cfg.rereadWarn) {
          const key = [e.agentId ?? '', slash(path), e.offset ?? '', e.limit ?? '', e.pages ?? ''].join('|')
          noteRead(key, path, content)
        }
        if (e.agentId === undefined) noteMainRead(path, content.length)
      }
    } catch (err) {
      logError($, 'reread', err)
    }
    return result
  })
}
