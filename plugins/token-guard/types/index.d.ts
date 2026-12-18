/** 입력창 위에 보일 요청당 토큰 줄(자세히 보기면 두 줄, 줄바꿈으로 나눔). 아직 요청이 끝나지 않았으면 null. */
export type TokenGuardLine = string | null

/** 입력창 위 경고 한 줄. isRed 면 빨강(컨텍스트가 자동 압축 기준을 넘음), 아니면 주황. */
export type TokenGuardWarnLine = { text: string; isRed: boolean }

/** 입력창 위 경고 줄들. 없으면 null. */
export type TokenGuardWarn = readonly TokenGuardWarnLine[] | null

declare module 'claude-code' {
  interface PluginState {
    'token-guard': { line: TokenGuardLine; warn: Shaped<TokenGuardWarn> }
  }
}
