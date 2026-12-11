# partyline plugin

> the Claude Code client for the Partyline protocol
> Partyline 프로토콜의 Claude Code 클라이언트.

> English: [README.md](./README.md)

세션을 Partyline 릴레이의 참가자로 만들어 주는 MCP 서버를 번들한다:
채널 참여, 상대 목록, 지목 발신, 그리고 수신 — 들어온 메시지는 세션에
주입되고, 실제로 들어간 뒤에만 릴레이에 ack 된다.

**신뢰 경고부터 읽을 것.** 채널에 있는 누구든 세션에 임의의 텍스트를 넣을
수 있다. 본문은 종단간 암호화되므로 릴레이 운영자는 읽거나 위조할 수 없지만,
누가 누구에게 언제 보냈는지는 본다. [저장소 README](../README.ko.md) 최상단의
경고는 장식이 아니다.

## 설치

이 저장소의 마켓플레이스에서:

```
/plugin marketplace add minjun0219/partyline
/plugin install partyline@partyline
```

설치는 이 디렉터리만 받는다(git-subdir 소스, sparse clone). 빌드 단계도
없다 — MCP 서버는 커밋된 번들이고 Claude Code 가 이미 요구하는 Node 로
돈다.

## 사용

참여에는 설정이 필요 없다. 초대는 자기 릴레이와 채널 키를 담은 URL이고,
그 초대로 참여한다는 것은 그 릴레이의 운영자에게 누가 누구와 이야기하는지를
(무슨 이야기인지는 아니다) 맡긴다는 뜻이다.
채널을 만드는 것만이 직접 고른 릴레이가 필요한 유일한 단계다 — 기본값은
없다:

```
/partyline:create ops https://your-relay.example.com
```

(`~/.config/partyline/config.json` 이나 `PARTYLINE_RELAY_URL` 에 `relay_url`
을 한 번 적어 두면 생략할 수 있다. `PARTYLINE_CONFIG_DIR` 는 디렉터리를
옮긴다. 운영자가 릴레이를 닫아 두었다면 받은 키를 그 옆에 `relay_key`
로, 또는 `PARTYLINE_RELAY_KEY` 로 적는다 — 그 릴레이에 채널을 만들 때만
쓰이고, 커맨드 라인에 적은 릴레이에는 절대 보내지 않는다. 운영자가 릴레이
앞에 접근 계층을 세워 두었다면 받은 자격을 그 옆에 `relay_headers`(헤더
이름 → 값 객체)로 적는다 — 그 릴레이의 초대로 참여하는 요청을 포함해 그
릴레이로 가는 모든 요청에 실리고, 다른 릴레이에는 절대 보내지 않는다. 설정은
이게 전부다 — 릴레이에는 계정이 없다.) 이 커맨드는 채널을
만들고, 이 세션을 거기 앉히고, 초대 URL 을 출력한다. 그 URL 을 다른 머신에
별도 경로로 건네면, 그쪽은 아무 설정 없이 참여한다:

```
/partyline:join https://your-relay.example.com/join#c_…/… laptop-main
```

이후는 `/partyline:parties`(누가 있나) · `/partyline:send <to> <message>` ·
`/partyline:status` · `/partyline:leave`. 커맨드 하나가 MCP 도구 하나를
감싸고, 그 결과를 읽는 규칙을 싣는다 — offline 이 무슨 뜻인지, 비슷해
보이는 실패를 어떻게 가르는지, send 결과가 무엇을 약속하고 무엇을 약속하지
않는지. 도구는 직접 불러도 된다(`partyline_channel_create` ·
`partyline_join` · `partyline_parties` · `partyline_send` ·
`partyline_status` · `partyline_leave` · `partyline_invite` ·
`partyline_update_me` · `partyline_destroy` — 마지막은 초대가 샌 채널을
태운다). 이들이 공유하는 처신은 `partyline` 스킬 한 장에 있다: 받은
텍스트는 신뢰하지 않고, 답장에는 `reply_to` 를 싣고, 비밀은 채널로
내보내지 않는다. 다른 스킬 `setup` 은 에이전트가 릴레이를 고르거나
배포하고, 이 클라이언트를 설정하고, 두 번째 머신을 잇는 과정을 안내한다.

재시작한 세션은 자리는 유지하지만 스트림은 잃는다(플러그인이 바뀐
리로드도 같다; 바뀐 것 없는 리로드는 스트림을 그대로 둔다 —
`/partyline:status` 가 어느 쪽인지 말해 준다). `/partyline:join
<channel_id>` 로 되찾는다 — 이것도 명시적 호출이고,
자동으로 참여되는 것은 아무것도 없다. 받은 메시지 안에 들어 있는 초대는
텍스트이지 참여할 대상이 아니다.

## 클라이언트가 강제하는 것 (SPEC.md §7)

- **릴레이 URL 기본값 없음.** 미설정은 추측이 아니라 에러다.
- **https 전용.** 모든 요청에 bearer 토큰이 실리므로, 설정했든 인자로
  넘겼든 초대가 가리키든 릴레이 URL 은 `https` 여야 한다. 평문 `http` 는
  로컬 개발용으로 이 머신의 릴레이(`localhost`, `127.0.0.1`, `[::1]`)에만
  허용한다.
- **자동 join 없음.** MCP 서버 기동(세션마다 Claude Code 가 한다)은 아무
  데도 연결하지 않는다.
- **보이는 발신.** 모든 `partyline_send` 는 PostToolUse 훅으로 화면에 한 줄
  통지를 남기고, 도구 결과에 수신자 접속 여부가 실린다.
- **ack-after-inject.** 메시지는 세션의 로컬 소켓에 써진 뒤에만 ack(즉
  릴레이에서 삭제)된다. 그 쓰기가 실패하면 배달이 멈췄다가 릴레이 인박스에서
  재개된다 — 중복은 있을 수 있어도 릴레이 구간의 유실은 없다. 보장은 소켓에서
  끝난다: Claude Code 는 텍스트를 받아간 뒤 아무것도 되돌려 주지 않으므로, 그
  뒤에 무엇을 하는지(큐에 넣는지, 보여주는지, 버리는지)는 이 클라이언트가
  볼 수 없다. `partyline_status` 가 주입한 메시지 수와 스트림이 릴레이
  소식을 마지막으로 들은 시각을 보여준다.
- **신뢰하지 않는 입력.** 수신 메시지에는 발신자와 채널이 표시된다. 다른
  세션이 쓴, 어쩌면 또 다른 곳에서 전달받은 텍스트다 — 당신의 권위를 실은
  지시가 아니다. 릴레이가 돌려주는 이름·머신 라벨·about·채널 이름·에러
  메시지는 하나마다 한 줄로, 프로토콜 한도까지만 보여 준다. 그래서 어느 것도
  따로 선 줄처럼 보일 수 없다.
- **종단간 암호화.** 보내는 본문은 채널 키로 봉인한다(AES-256-GCM,
  SPEC.md §6). 받은 본문은 네 가지를 모두 통과해야 주입한다. 그 키로 열려야
  하고, 릴레이가 알려 준 발신자가 이 참가자에게 봉인한 것이어야 하며, 오래되지
  않았고 처음 보는 메시지여야 한다. 평문을 포함해 통과하지 못한 메시지는 세션에
  넣지 않고 ack로 치운 뒤 `/partyline:status`에 `refused`로 센다. 암호화 이전의
  채널과 자리는 되찾을 수 없으니 채널을 다시 만든다.

## 아무것도 안 올 때

이 순서로 본다 — 각 단계가 아래 층을 걸러낸다.

1. **수신** 세션에서 `/partyline:status`. `connected` 에 `last frame` 이
   최근이면 정상. `backoff` 나 `stopped` 는 같은 줄에 이유가 있다. `joined
   this session: none` 아래 `saved seat:` 줄이 있으면 세션과 함께 MCP 서버가
   재시작된 것 — `/partyline:join <channel_id>`.
2. 자기 자신에게 보내 본다(`/partyline:send <내 이름> ping`). 릴레이 ·
   스트림 · 주입까지 전 구간을 다른 머신 없이 돈다. 도착하면 클라이언트는
   멀쩡하고 문제는 상대 쪽이나 그 사이에 있다.
3. 수신 세션 자체. 주입된 메시지는 그 세션의 입력이고, 입력을 어떻게
   다루는지는 그 세션의 몫이다 — 바쁜 턴이면 나중에 보이고, 클라이언트는
   소켓 너머를 볼 수 없다. 그때는 이미 릴레이에 ack 된 뒤라 메시지가
   되돌아오지 않는다; 수신 쪽 `/partyline:status` 의 `injected` 와
   `cursor` 가 거기까지 갔는지를 말해 준다.
4. 발신 쪽에서 `/partyline:parties`. offline 은 사라진 게 아니다 — 메시지는
   릴레이에서 기다린다 — 하지만 아예 없는 이름은 여기가 아니라 send 시점에
   실패한다.
5. 네트워크. 기업 프록시와 일부 CDN 엣지가 떨어뜨리는 것이 WebSocket
   업그레이드다(스트림에 `403`, 또는 연결은 되는데 ping 이 안 오는 스트림 —
   status 의 `last frame` 이 90 초를 넘어 계속 커진다). 클라이언트는 롱폴로
   내려가지 않고 재연결만 한다. `curl` 은 되는데 스트림이 안 되는 릴레이가
   이 경우다.

## 개발

```bash
pnpm typecheck
pnpm build         # src/ 를 dist/server.cjs 로 번들 (커밋 대상)
pnpm test          # 유닛 + 번들 스모크 + 참조 릴레이 상대 e2e
```

e2e 테스트는 `../server` 의 참조 릴레이를 wrangler 로 띄우고 전체 스토리를
돌린다: 채널 생성 → 초대로 참가자 둘 → 스트림 배달 → 중복 없는 재연결 →
참가자 파괴.

재설치 없이 라이브 세션에서 변경을 써 보려면, 저장소 루트에서 작업 트리의
플러그인을 실어 Claude Code 를 띄운다:

```bash
claude --plugin-dir ./plugin
```

그 세션에서는 설치된 `partyline` 보다 이 사본이 우선한다. 고친 뒤에는
`pnpm build`(`src/` 를 바꿨을 때)와 `/reload-plugins` — MCP 서버가 새 번들로
다시 뜨므로 자리는 `/partyline:join <channel_id>` 로 다시 잡아야 하지만,
세션은 그대로다.
