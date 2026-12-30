# Contributing to Oh My Dev Company

Start with the [Windows setup and demo](README.md#try-the-demo) or [한국어 설치 안내](README.ko.md#모의-업무로-시작하기). You can develop and test without a Codex login. For a suspected security issue, follow the [private reporting guidance](SECURITY.md#report-a-security-concern) before opening a public issue or pull request.

Use the [source map](docs/03-architecture.md) to locate the desktop entry point, shared contracts and execution paths. Review the [acceptance checks](docs/04-delivery.md) for the behavior you change.

## Make a focused change

1. Work on a branch in a dedicated checkout. Two checkouts with the same parent share live data. Keep your development checkout separate from any live installation.
2. Reproduce the behavior with synthetic data. Use `npm.cmd run demo` for UI work. Open the URL printed by the command and use its temporary `project` folder if you need to register a project. Leave live accounts, external tools and real project folders disconnected.
3. Add a regression test for a behavior change. Use mock responses for Codex and local fixtures for integrations. Update both [English](README.md) and [Korean](README.ko.md) guides when changing labels or commands.
4. Follow the [language guide](docs/i18n.md) for visible text, accessibility labels, AI instructions and error messages. Check both interface languages with an existing task and a new sample. Keep stored content, protocol values and permissions intact.

## Run local checks

Run these commands in PowerShell at the repository root. The checks use local fixtures and require no live model calls. npm and Cargo may download dependencies.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run doctor
npm.cmd run check
npm.cmd run build
npm.cmd test
```

`doctor` checks local prerequisites. A pending Windows helper or missing Codex app is fine for the demo. For a full local compatibility check, run `npm.cmd run native:build` after the web build, then rerun `npm.cmd run doctor`. `check` runs Prettier. `build` checks version consistency, type-checks the project and builds the web assets.

For Rust, desktop or server integration changes, also run the following after the web build. Install the Rust components `rustfmt` and `clippy` for `native:check`.

```powershell
npm.cmd run native:check
npm.cmd run native:test
npm.cmd run qa -- scripts/windows-tests.mjs
```

The quick Node suite skips two native integration tests and six Windows fixture checks on a fresh checkout. `native:test` builds the server and runs its tests. The last command installs locked fixture packages in a temporary directory and runs the complete Node suite with the native server and Windows AppContainer checks. Report skipped tests separately from passing ones.

For desktop changes, follow the [Windows workflow](.github/workflows/windows.yml) for the separate desktop test and build. For dependency changes, review the [license checklist](docs/dependency-review.md) and regenerate the [notices](THIRD_PARTY_NOTICES.md) on the documented toolchain. Review generated files alongside your lockfile changes.

## Keep temporary work inside the checkout

Use `npm.cmd run qa -- --test tests/qa.test.ts` to run one test file, substituting the file you are working on. For a one-off Node script use `npm.cmd run qa -- path/to/script.mjs`. Write temporary projects, databases and review copies under `process.env.OMDC_QA_DIR`.

The runner creates a separate `.runtime/qa-*/` directory for each run and cleans it up on exit, including test failures. Close child processes and files before returning. Stop the demo with Ctrl+C and check that its directory disappeared. After a forced exit, let the next run verify and clean up eligible leftovers. Never delete another run's folder or use `../ai-office-os-data/` for testing.

## Before opening a pull request

- Review `git status --short` and `git diff --cached`. Check your commit author name and email before publishing. Include only intended changes. Exclude credentials, private paths, real task history, databases, copied repositories, build output and raw logs.
- Explain the problem, how to reproduce it with sample data, what changed and which checks ran. For UI changes, use a cropped demo screenshot with no private information.
- Call out any change to data storage, external requests, project permissions or approval behavior. Document how existing users are affected.

## 한국어 핵심 안내

1. 별도 개발 폴더에서 브랜치를 만들고 `npm.cmd run demo`가 출력하는 임시 주소와 폴더로 재현해 주세요. 실제 업무 데이터나 계정은 사용하지 마세요.
2. 위의 로컬 검사를 실행하고 [테스트 폴더 정리 방법](README.ko.md#개발-테스트와-자동-정리)을 확인해 주세요. Windows 전체 검사는 웹 빌드 후 `npm.cmd run native:test`와 `npm.cmd run qa -- scripts/windows-tests.mjs`를 순서대로 실행합니다.
3. 제출 전 변경 파일에 개인 경로와 인증 정보가 없는지 확인하고, 재현 방법과 통과·실패·건너뛴 검사를 구분해 적어 주세요. 보안 문제는 [비공개 신고 안내](SECURITY.md#한국어-핵심-안내)를 따라 주세요.
4. 화면 문구·접근성 이름·AI 응답 지침을 바꿀 때는 [다국어 개발 안내](docs/i18n.md#한국어-안내)를 확인해 주세요. 한국어와 영어에서 새 업무와 기존 이력을 각각 확인하고 두 README의 안내도 함께 수정해 주세요.
