/** 입력창 위에 보일 요청당 토큰 한 줄. 아직 요청이 끝나지 않았으면 null. */
export type TokenGuardLine = string | null

/** 입력창 위 주황 경고 줄들. 없으면 null. */
export type TokenGuardWarn = readonly string[] | null

declare module 'claude-code' {
  interface PluginState {
    'token-guard': { line: TokenGuardLine; warn: TokenGuardWarn }
  }
}
