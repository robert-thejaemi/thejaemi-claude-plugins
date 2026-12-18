# thejaemi-claude-plugins

팀이 함께 쓰는 Claude Code 플러그인 모음이다.

| 플러그인 | 하는 일 |
|---|---|
| [token-guard](plugins/token-guard/README.md) | 토큰이 새는 곳을 재서 사용자 화면에만 알린다. 요청당 토큰과 그 나눔(다시 보냄 · 새로 넣음 · 출력), 바뀌지 않은 파일 다시 읽기, 긴 · 쉬었다 돌아온 · 오래된 세션, 시작 비용과 문서 크기, 자동 압축 기준, 금지 MCP |

## 설치

터미널의 Claude Code 입력창에서 한 줄을 입력한다.

```
/plugin install token-guard --marketplace robert-thejaemi/thejaemi-claude-plugins
```

1. `Add marketplace?` 에 `y` 를 누른다.
2. 설치 범위는 맨 위의 사용자(user)를 고른다. 모든 프로젝트와 폴더에 함께 걸린다.
3. `Installed token-guard` 가 뜨면 그 세션부터 바로 동작한다.
4. Higgsfield 를 쓰는 디자이너는 token-guard 설정(`/config` 의 token-guard 항목, 설치 때 설정 화면에서도 된다)의 허용 MCP에 `higgsfield` 를 넣는다. 팀 금지 목록에 들어 있다.

셸에서 설치할 때:

```
claude plugin install token-guard --marketplace robert-thejaemi/thejaemi-claude-plugins
```

데스크톱 앱에서는 입력창 옆 + → Plugins → Add marketplace 에 `robert-thejaemi/thejaemi-claude-plugins` 를 넣고 Add plugin 을 누른다.

비공개 저장소이면 GitHub에서 이 저장소를 읽을 수 있는 계정이어야 하고, 그 PC에 github.com 용 git 로그인(`gh auth login` 뒤 `gh auth setup-git`, 또는 SSH 키)이 있어야 한다. 설치는 로그인을 따로 묻지 않는다.

## 갱신

이 저장소에 새 판이 올라오면 각자 아래를 입력한다.

```
/plugin marketplace update thejaemi-claude-plugins
```

`/plugin` 의 Marketplaces 탭에서 이 배포 목록의 자동 갱신을 켜 두면 손으로 하지 않아도 된다.

이미 열려 있는 창은 `/reload-plugins` 를 입력하면 새 판으로 바뀐다.
