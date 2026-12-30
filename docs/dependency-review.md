# 공개 범위와 외부 구성 요소 검토

공개 저장소에는 소스와 잠금 파일을, [릴리스](https://github.com/YoungsikMoon/oh-my-dev-company/releases)에는 Windows x64 ZIP과 SHA-256 체크섬을 제공합니다. [프로젝트 MIT 원문](../LICENSE), [외부 구성 요소 목록](../THIRD_PARTY_NOTICES.md), [앱에 포함한 고지 원문](../apps/web/src/thirdParty.json)을 함께 유지합니다. MIT는 프로젝트가 작성한 코드에 적용되며, 외부 구성 요소의 조건은 각 항목의 원문을 따릅니다.

## 재배포할 때 확인할 사항

| 라이선스 | 해당 항목에 적용할 조치 |
| --- | --- |
| [MIT](https://opensource.org/license/mit), [ISC](https://opensource.org/license/isc) | 저작권 및 허가 문구를 유지합니다. Lucide와 Feather는 두 고지를 함께 보존합니다. |
| [BSD 3조항](https://opensource.org/license/bsd-3-clause) | 소스에는 저작권·조건·면책문을 보존하고 바이너리는 함께 제공하는 자료에 싣습니다. 저작권자나 기여자의 보증을 암시하지 않습니다. |
| [Apache 2.0 제4조](https://www.apache.org/licenses/LICENSE-2.0#redistribution) | 라이선스 사본을 제공하고 수정한 파일에 변경 사실을 표시합니다. 소스의 관련 고지와 공급자가 제공한 NOTICE의 해당 출처 표기를 보존합니다. |
| [MPL 2.0](https://www.mozilla.org/en-US/MPL/2.0/FAQ/#q8) | 실행 파일 수령자가 MPL 적용 파일의 소스를 구할 수 있도록 방법을 알립니다. 원본은 버전별 링크를 검증하고, 해당 파일을 수정했다면 실제 수정본을 MPL에 따라 제공합니다. |
| [Unicode 3.0](https://spdx.org/licenses/Unicode-3.0.html), [Zlib](https://spdx.org/licenses/Zlib.html) | Unicode의 저작권과 허가 문구는 사본 또는 관련 문서에 싣습니다. Zlib 소스의 고지를 유지하고 원본과 수정본을 표시해 출처를 오인하지 않도록 합니다. |
| [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | 데이터 출처와 저작자, 라이선스 링크를 제공하고 변경 사항이 있으면 표시합니다. |

여러 조건이 `AND`로 묶이면 모두 적용하고 `OR`이면 선택한 조건과 해당 고지문을 함께 확인합니다. [SQLite](https://www.sqlite.org/copyright.html)는 퍼블릭 도메인입니다. 이 구성에서는 SQLCipher를 사용하지 않습니다.

## 자산과 별도 도구

- 데스크톱 아이콘은 [프로젝트에서 만든 도안](../scripts/icon.mjs)입니다. README 이미지는 가상 업무로 실행한 데모 화면입니다. 웹 UI는 설치된 글꼴을 사용하며 글꼴 파일을 동봉하지 않습니다.
- [격리 테스트용 npm 환경](../scripts/windows-fixture/package-lock.json)은 별도 임시 폴더에 설치하고 삭제합니다. 해당 패키지의 배포본은 앱에 포함하지 않습니다.
- CI는 [checkout](https://github.com/actions/checkout), [setup-node](https://github.com/actions/setup-node), [Gitleaks](https://github.com/gitleaks/gitleaks), [cargo-audit](https://github.com/rustsec/rustsec/tree/main/cargo-audit)를 별도 도구로 사용합니다. 이 실행 파일들을 소스나 앱과 함께 배포하지 않습니다.

## Windows 실행용 ZIP

실행용 ZIP에는 Windows x64용 OMDC와 검사 도우미, WebView2 로더, 웹 번들, 작업기에 필요한 소스와 npm 패키지, Node.js 실행 파일이 포함됩니다. Node.js는 [공식 Windows x64 배포본](https://nodejs.org/dist/v24.24.0/)의 실행 파일과 고지를 그대로 사용하고 압축 파일과 실행 파일의 SHA-256을 각각 대조합니다. 라이선스 원문은 ZIP 안의 `runtime/LICENSE`에서 확인할 수 있습니다. Git, WebView2 런타임과 Codex는 별도로 설치합니다.

소스에서 Windows 실행용 ZIP을 만들려면 Windows x64에서 잠금 파일에 따라 의존성을 설치한 뒤 `npm.cmd run portable:build`, `npm.cmd run portable:package`를 차례로 실행합니다. 빌드는 일반 실행본과 분리된 경로를 사용합니다. 패키징은 임시 폴더에서 지정한 파일만 복사하고 작업기 실행을 확인한 뒤 `.runtime/releases/`에 ZIP과 SHA-256을 저장합니다. 같은 이름의 기존 파일은 덮어쓰지 않습니다.

마지막으로 `npm.cmd run release:verify`를 실행합니다. 로컬 ZIP 검증과 두 번의 데모 실행이 성공하면 [Cargo 중간 파일을 자동 정리](release.md#빌드-중간-파일-자동-정리)합니다.

## 검증과 바이너리 배포 전 점검

1. Windows x64에서 `npm.cmd ci --ignore-scripts`와 두 Rust 앱의 의존성 설치를 마친 후 `npm.cmd run notices:check`로 원문과 목록을 대조합니다. [CI](../.github/workflows/windows.yml)는 소스 고지의 기준인 GNU 도구 모음으로 검사하고 MSVC에서 별도로 컴파일합니다.
2. 패키지·빌드 대상·도구 모음 변경 시 해당 배포 환경에서 `npm.cmd run notices`를 실행합니다. 목록과 JSON의 차이, 라이선스 변경, 패키지에 포함된 별도 코드 및 자산, 추가 고지와 버전별 소스 링크를 직접 검토합니다. 기준 Rust 버전이 바뀌면 CI의 비교용 버전도 일치시킵니다.
3. `npm.cmd run qa -- scripts/audit-rust.mjs`는 RustSec 공개 권고를 받아 두 잠금 파일을 로컬에서 대조합니다. `npm.cmd run qa -- scripts/scan-secrets.mjs`는 스테이징된 파일과 모든 로컬 참조의 Git 이력을 가려서 검사합니다. 두 도구는 실행 전 공개 릴리스의 SHA-256을 확인합니다. `npm.cmd audit --audit-level=high`는 루트와 `scripts/windows-fixture`에서 각각 실행하며 npm 레지스트리에 의존성 정보를 보냅니다.
4. 설치 프로그램, 정적 링크 라이브러리, DLL, 웹 번들, WASM, 런타임 등 실제 동봉 목록과 라이선스를 다시 대조합니다. [WebView2 로더](../scripts/notices/webview2.txt) 고지와 런타임 자체의 재배포 조건을 구분합니다. 플러그인·모델·글꼴·기타 외부 프로그램 추가 시 별도 검토합니다.
5. 최종 배포물에서 오프라인으로 원문을 볼 수 있는지, 한국어 변경 기록과 버전이 일치하는지, 소스 제공 경로가 유효한지 확인합니다. 미확인 고지나 민감정보가 남아 있으면 공개를 보류합니다.
