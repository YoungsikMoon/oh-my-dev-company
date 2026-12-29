[한국어 안내](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.9.0/README.ko.md) · [English guide](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.9.0/README.md) · [화면 둘러보기 / Screenshots](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.9.0/docs/tour.md)

## 다음 업무에 쓸 지식과 직원별 사용량

- **프로젝트 지식**에서 반복해서 쓰는 규칙을 저장하고, 허용한 파일에서 함수와 관련 테스트를 찾을 수 있습니다. 기억은 이 PC에만 저장하는 것이 기본입니다. AI 직원과 외부 AI에 공유할 범위를 각각 선택하세요.
- **최종 보고**에서 직원별 입력·출력 토큰, 캐시 입력, 전달한 파일과 인계 건수를 확인할 수 있습니다. 개발자는 맡은 범위에 집중하고 독립 검토자는 변경 내용과 검증 근거를 이어받습니다.
- **CLI·MCP**에서 공유한 기억, 과거 파일 경로, 업무별 변경 범위와 사용량을 필요한 만큼 조회합니다. Windows용 Codex 앱 26.1218.14179.0에서 확인한 실행 파일을 지원합니다.

실제 Codex로 같은 세 업무를 버전별로 한 번씩 실행한 결과, 합산 입력은 30.25%, 총 토큰은 29.21% 줄었습니다. 병렬 개발 업무는 시간이 더 걸렸습니다. 청구액은 측정하지 않았습니다. [검증 방법과 한계](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.9.0/docs/verification-0-9-0.md)

### Windows x64 설치와 업데이트

1. 기존 사용자는 OMDC를 종료하고 `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`를 백업하세요.
2. **Assets**에서 `OMDC-0.9.0-windows-x64.zip`과 `.zip.sha256` 파일을 받아 체크섬을 확인하세요. ZIP 전체를 새 폴더에 풀고 **omdc.exe**를 실행하세요. 코드 서명이 없어 Windows 경고가 표시될 수 있습니다.
3. 로그인 없이 체험하려면 압축을 푼 폴더에서 `.\omdc.exe --demo`를 실행하세요. 실제 AI 업무에는 지원하는 Codex 앱과 로그인이 필요합니다. 지시와 허용한 자료가 OpenAI로 전송되며 계정 사용량이 발생할 수 있습니다.
4. 기존 외부 AI 연동 사용자는 **전역 설정 → 외부 AI 연동**에서 새 스킬과 MCP 실행 경로를 확인하고 Codex를 다시 시작하세요. [연결 가이드](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.9.0/docs/agent-tools.md)

## English

Save project rules with separate sharing controls for the team and external AI clients. Find related files in approved folders and review per-role token counts and handoffs. The CLI and MCP can now return shared notes, historical file paths, recorded changes and usage separately.

In a live comparison of three tasks run once per version, total tokens fell 29.21%. The parallel task took longer. Billing was not measured. [Method and limitations](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.9.0/docs/verification-0-9-0.md)

Close OMDC and back up the data folder above. Verify the Windows x64 ZIP against the checksum, extract all files to a new folder and launch **omdc.exe**. Windows may warn about unsigned software. Try the Korean interface offline with `.\omdc.exe --demo`. Live AI work sends authorized material to OpenAI and may use your account quota. If you use the integration, update the skill and MCP executable path, then restart Codex.

[Privacy and permissions](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.9.0/SECURITY.md) · [Changes](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.9.0/CHANGELOG.md) · [Third-party notices](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.9.0/THIRD_PARTY_NOTICES.md)

### Windows x64 ZIP · SHA-256

`33aa48549d51b896f29492e0f59639fd3fdbba12f5307e80902cd2bcc1a65cd2`
