# Oh My Dev Company 개발 테스트

- 임시 프로젝트와 검증 결과는 이 저장소의 `.runtime/qa-*` 안에만 만든다. `myAPP`이나 다른 프로젝트에 테스트 폴더를 만들지 않는다.
- `npm.cmd test`, `npm.cmd run native:test` 또는 `npm.cmd run qa -- --test tests/파일명.test.ts`를 사용한다. 일회성 Node 검사는 `npm.cmd run qa -- 경로/검사파일.mjs` 또는 표준 입력을 받는 `npm.cmd run qa -- -`로 실행하고 출력은 임시 작업 디렉터리에 쓴다.
- 화면에서 테스트 프로젝트를 등록할 때는 `npm.cmd run demo`가 출력한 주소와 테스트용 폴더를 사용한다. 실제 대표실과 `ai-office-os-data`에는 테스트 프로젝트, 업무, 작업본을 남기지 않는다.
- 검증이 끝나면 테스트 서버를 종료하고 이번 실행의 임시 폴더가 사라졌는지 확인한다. 강제 종료 후 남은 폴더 정리는 실행기의 확인 절차에 맡긴다. 실행 중인 다른 테스트나 실제 업무용 작업본은 삭제하지 않는다.

## 버전 업데이트

- 버전을 올릴 때는 `CHANGELOG.md`의 기존 기록을 유지하고 첫 항목에 새 버전, 날짜, 공개 상태, 이전 버전에서 달라진 점을 한국어로 작성한다. `npm.cmd run version:sync` 후 `npm.cmd run version:check`로 확인한다.
- 의존성, Rust 도구 모음 또는 빌드 대상이 바뀌면 해당 환경에서 `npm.cmd run notices`와 `npm.cmd run notices:check`로 오픈소스 고지를 갱신하고 확인한다. 자세한 절차는 `docs/release.md`를 참고한다.

## 답변과 업무 보고

- 결론을 쉬운 한국어로 한 문장에 먼저 쓴다. 짧게 답할 수 있으면 거기서 끝낸다.
- 근거, 미확인 사항, 다음 조치는 필요한 것만 짧은 문단이나 목록으로 나눈다. 수치와 조건은 정확히 남기고 이미 설명한 작업 과정은 반복하지 않는다.
