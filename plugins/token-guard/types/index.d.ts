/** 입력창 위에 보일 요청당 토큰 한 줄. 아직 요청이 끝나지 않았으면 null. */
export type TokenGuardLine = string | null

declare module 'claude-code' {
  interface PluginState {
    'token-guard': { line: TokenGuardLine }
  }
}
