[한국어 안내](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.2/README.ko.md) · [English guide](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.2/README.md) · [화면 둘러보기 / Screenshots](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.2/docs/tour.md) · [정식판 / Stable v0.9.0](https://github.com/YoungsikMoon/oh-my-dev-company/releases/tag/v0.9.0)

## OMDC v1.0.0-rc.2 · Windows x64 출시 후보

**[ZIP 다운로드 / Download ZIP](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.0.0-rc.2/OMDC-1.0.0-rc.2-windows-x64.zip)** · [SHA-256](https://github.com/YoungsikMoon/oh-my-dev-company/releases/download/v1.0.0-rc.2/OMDC-1.0.0-rc.2-windows-x64.zip.sha256)

ZIP SHA-256  `2c37c00cae89ad7e20405908ff1a91896da75dfe82fd1e761b74fa1091308ef8`

업무 대화에서 화면 캡처와 문서를 함께 올리고 AI 기술이사에게 비교를 요청해 보세요. 앱의 업데이트 확인은 사전 릴리스를 제외하므로 위 링크에서 직접 받으세요.

### RC1 이후 달라진 점

- **한 번에 최대 6개**까지 이미지, PDF, DOCX, XLSX, PPTX, 코드, 로그, CSV 등을 섞어 첨부할 수 있습니다. 업무 대화나 새 업무 의논에 끌어 놓거나 붙여 넣으세요. 입력 한도를 넘는 긴 글은 텍스트 첨부로 바뀝니다.
- **파일 이름을 눌러 전송할 본문을 확인**하세요. 이 PC에서 추출한 텍스트는 합계 30,000자까지입니다. 스캔한 페이지와 그림은 별도 이미지로 첨부하세요. [첨부 예시와 형식별 제한](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.2/docs/tour.md#attachments)
- **요청마다 공유를 확인**합니다. 허용한 이미지와 파일명·추출문이 OpenAI로 전달됩니다. 이전 첨부는 다음 대화나 업무에 자동으로 포함되지 않습니다. 미전송 첨부는 재시작 후 복원되지 않습니다.

### 설치와 업데이트

1. 기존 ZIP 사용자는 OMDC를 종료하고 `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data` 아래의 업무 DB와 부속 파일, 필요한 작업본을 백업하세요. 인증 폴더 `codex-home`은 제외하세요. 일반 모드는 이전 버전과 같은 데이터를 사용합니다.
2. 체크섬을 확인하고 **ZIP 전체를 새 폴더**에 푸세요. [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)가 필요합니다. 실행 파일은 미서명 상태여서 Windows 경고가 표시될 수 있습니다.
3. 로그인 없이 연습하려면 해당 폴더에서 `.\omdc.exe --demo`를 실행하세요. 일반 모드는 **omdc.exe**를 더블클릭합니다. 실제 AI 업무에는 지원하는 Codex 앱과 로그인이 필요하며, 지시와 허용한 자료가 OpenAI에 전송되고 계정 사용량이 발생할 수 있습니다. 개발 업무에는 Git이 필요합니다.
4. 기존 [외부 AI 연동](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.2/docs/agent-tools.md) 사용자는 **전역 설정 → 외부 AI 연동**에서 스킬과 MCP 경로를 새 위치에 맞추고 Codex를 다시 시작하세요.

**검증 범위** — 가상 이미지와 Word 문서로 실제 기술이사 답변을 확인했습니다. 이미지의 수량과 문서의 목표를 정확히 비교했고 기존 업무의 완료 상태와 보고서는 유지됐습니다. Windows ZIP은 두 개의 새 데모 환경에서 실행과 종료를 확인했습니다. 새 PC의 최초 로그인은 이번 검사에서 다루지 않았습니다.

## English

This **Windows x64 release candidate** has a Korean interface. Use the direct downloads above. The in-app update check skips prereleases.

RC2 lets you compare a screenshot with a document in the same conversation. Drop or paste up to six images and files in task chat or planning. Supported documents include PDF, DOCX, XLSX, PPTX, code, logs and CSV. Long pastes become text attachments when they exceed the input limit.

Click a file to review the text extracted locally. The combined limit is 30,000 characters. Attach scanned pages as images. Sharing with OpenAI covers approved images, file names and extracted text for that request. Unsent attachments are lost on restart.

1. Close OMDC. Back up the database, companion files and work copies in `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`. Exclude `codex-home`. Normal mode shares that data with earlier ZIP installations.
2. Check the SHA-256, extract **all files into a new folder** and launch **omdc.exe**. WebView2 is required. Windows may warn about the unsigned executable. Try `.\omdc.exe --demo` for a temporary workspace without sign-in.
3. Live AI work requires a supported Codex installation and sign-in. OMDC sends instructions and permitted materials to OpenAI and may use your account quota. Development tasks require Git. If you use external AI, update the skill and MCP path in OMDC and restart Codex.

**Verification scope.** In a live chat using synthetic data, the director compared a quantity in an image with a target in a Word document. The task stayed complete and the report was unchanged. Two fresh demo profiles started and exited successfully with the packaged app. These checks did not cover first sign-in on a new PC.

[Changes](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.2/CHANGELOG.md) · [Privacy and permissions](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.2/SECURITY.md) · [Third-party notices](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v1.0.0-rc.2/THIRD_PARTY_NOTICES.md)
