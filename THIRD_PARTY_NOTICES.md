# 외부 구성 요소와 라이선스

Oh My Dev Company의 자체 소스 코드에는 [MIT 라이선스](LICENSE)가 적용됩니다. 데스크톱 아이콘은 [자체 제작한 도안](scripts/icon.mjs)입니다. 외부 구성 요소에는 각 저작권자의 라이선스가 적용됩니다.

총 478개 항목의 [저작권 표시와 라이선스 원문](apps/web/src/thirdParty.json)은 **전역 설정 → 앱 정보 → 오픈소스 고지**에서 검색할 수 있습니다. 같은 생태계에서 이름과 버전이 같은 항목은 한 번만 표시합니다. JSON의 각 항목에 있는 `texts` 번호는 최상위 `texts` 배열의 0부터 시작하는 위치입니다.

- Windows x64 앱의 직접·간접 의존성과 빌드·개발 도구를 포함합니다. 별도 검증 환경에만 설치하는 패키지는 저장소의 외부 구성 요소 문서에서 확인할 수 있습니다.
- MPL 2.0 구성 요소는 각 항목의 고지문에서 해당 버전의 소스 다운로드 주소를 확인하세요.
- Windows 실행용 ZIP에 포함된 Node.js의 고지 원문은 runtime/LICENSE에 있습니다. 별도 설치하는 Git, Codex, WebView2 런타임과 사용자 플러그인은 각 공급자의 고지를 따릅니다.

## 주요 구성 요소의 용도

| 사용처 | 구성 요소 |
| --- | --- |
| 업무 화면과 아이콘 | React, React DOM, Material UI, Emotion, Lucide, Feather |
| 업무 흐름과 데이터 갱신 | React Flow, TanStack Query |
| Windows 데스크톱 창 | Tauri, WebView2 로더 |
| 로컬 서버와 데이터 저장 | Axum, Tokio, rusqlite, SQLite, Fastify |
| 코드 검사와 화면 빌드 | QuickJS, TypeScript, Vite, Rollup, esbuild |

## 고지 범위와 출처

- [라이선스별 배포 조건, 검사 도구 및 바이너리 검토 절차](docs/dependency-review.md)를 확인하세요.
- 기준은 [npm 잠금 파일](package-lock.json), [네이티브 서버](apps/native/Cargo.lock)와 [데스크톱](apps/desktop/Cargo.lock)의 Cargo 의존성 및 Rust 1.100.1의 표준 라이브러리입니다. 대상은 `x86_64-pc-windows-gnu`입니다.
- `lucide-react`에는 Lucide의 ISC 고지와 Feather의 MIT 고지가 모두 포함됩니다. QuickJS는 `@jitl/quickjs-wasmfile-release-sync`에 들어 있습니다. TypeScript와 Vite 등은 배포 패키지에 포함된 추가 고지를 함께 수록했습니다.
- 개별 라이선스 파일이 없는 항목의 고지는 동일 버전의 @napi-rs/canvas와 esbuild, [abstract-logging의 작성자 및 MIT 선언](https://www.npmjs.com/package/abstract-logging/v/2.0.1), [WebView2 Rust 바인딩](https://github.com/wravery/webview2-rs/blob/edc2caf886175ccaebe86078c9cfe1ae2a187328/LICENSE)과 [매크로](https://github.com/wravery/webview2-rs/blob/dffa41a8a46d3f5565eefbff2de57d38d399f158/LICENSE), selectors에 명시된 MPL 2.0을 기준으로 보완했습니다.
- [SQLite](https://www.sqlite.org/copyright.html)는 libsqlite3-sys가 포함하는 퍼블릭 도메인 라이브러리입니다. [Microsoft의 로더 고지](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3800.47/License)는 함께 제공되는 WebView2Loader.dll에 해당합니다.

### MPL 2.0 소스 받기

다음 구성 요소의 소스는 [Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/)에 따라 제공됩니다. 아래에서 각 버전의 원본 소스 압축 파일을 받을 수 있습니다. 재배포 전 [Mozilla의 배포 안내](https://www.mozilla.org/en-US/MPL/2.0/FAQ/#q8)와 수정한 파일의 소스 제공 여부를 확인하세요.

- [cssparser-macros 0.7.1](https://crates.io/api/v1/crates/cssparser-macros/0.7.1/download)
- [cssparser 0.38.0](https://crates.io/api/v1/crates/cssparser/0.38.0/download)
- [dtoa-short 0.3.5](https://crates.io/api/v1/crates/dtoa-short/0.3.5/download)
- [option-ext 0.2.0](https://crates.io/api/v1/crates/option-ext/0.2.0/download)
- [selectors 0.41.0](https://crates.io/api/v1/crates/selectors/0.41.0/download)

## 고지 갱신

Windows x64에서 `npm.cmd ci`와 두 Rust 앱 빌드를 마친 후 `npm.cmd run notices`로 이 문서와 앱 고지를 다시 만듭니다. 동일한 빌드 환경에서 `npm.cmd run notices:check`로 결과를 대조합니다. 릴리스에 사용하는 Rust 버전이나 대상 플랫폼이 달라졌다면 그 환경에서 다시 생성하세요. 빌드 산출물에 별도로 추가한 자산과 런타임은 실제 배포 전에 확인하세요.

## JavaScript와 TypeScript · 211개

| 구성 요소 및 출처 | 버전 | 라이선스 |
| --- | --- | --- |
| [@babel/code-frame](https://www.npmjs.com/package/@babel/code-frame/v/7.29.17) | 7.29.17 | MIT |
| [@babel/compat-data](https://www.npmjs.com/package/@babel/compat-data/v/7.29.17) | 7.29.17 | MIT |
| [@babel/core](https://www.npmjs.com/package/@babel/core/v/7.29.19) | 7.29.19 | MIT |
| [@babel/generator](https://www.npmjs.com/package/@babel/generator/v/7.29.19) | 7.29.19 | MIT |
| [@babel/helper-compilation-targets](https://www.npmjs.com/package/@babel/helper-compilation-targets/v/7.29.17) | 7.29.17 | MIT |
| [@babel/helper-globals](https://www.npmjs.com/package/@babel/helper-globals/v/7.29.17) | 7.29.17 | MIT |
| [@babel/helper-module-imports](https://www.npmjs.com/package/@babel/helper-module-imports/v/7.29.17) | 7.29.17 | MIT |
| [@babel/helper-module-transforms](https://www.npmjs.com/package/@babel/helper-module-transforms/v/7.29.17) | 7.29.17 | MIT |
| [@babel/helper-plugin-utils](https://www.npmjs.com/package/@babel/helper-plugin-utils/v/7.29.17) | 7.29.17 | MIT |
| [@babel/helper-string-parser](https://www.npmjs.com/package/@babel/helper-string-parser/v/7.29.17) | 7.29.17 | MIT |
| [@babel/helper-validator-identifier](https://www.npmjs.com/package/@babel/helper-validator-identifier/v/7.29.17) | 7.29.17 | MIT |
| [@babel/helper-validator-option](https://www.npmjs.com/package/@babel/helper-validator-option/v/7.29.17) | 7.29.17 | MIT |
| [@babel/helpers](https://www.npmjs.com/package/@babel/helpers/v/7.29.19) | 7.29.19 | MIT |
| [@babel/parser](https://www.npmjs.com/package/@babel/parser/v/7.29.19) | 7.29.19 | MIT |
| [@babel/plugin-transform-react-jsx-self](https://www.npmjs.com/package/@babel/plugin-transform-react-jsx-self/v/7.29.7) | 7.29.7 | MIT |
| [@babel/plugin-transform-react-jsx-source](https://www.npmjs.com/package/@babel/plugin-transform-react-jsx-source/v/7.29.7) | 7.29.7 | MIT |
| [@babel/runtime](https://www.npmjs.com/package/@babel/runtime/v/7.29.19) | 7.29.19 | MIT |
| [@babel/template](https://www.npmjs.com/package/@babel/template/v/7.29.17) | 7.29.17 | MIT |
| [@babel/traverse](https://www.npmjs.com/package/@babel/traverse/v/7.29.18) | 7.29.18 | MIT |
| [@babel/types](https://www.npmjs.com/package/@babel/types/v/7.29.18) | 7.29.18 | MIT |
| [@emotion/babel-plugin](https://www.npmjs.com/package/@emotion/babel-plugin/v/11.13.5) | 11.13.5 | MIT |
| [@emotion/cache](https://www.npmjs.com/package/@emotion/cache/v/11.14.0) | 11.14.0 | MIT |
| [@emotion/hash](https://www.npmjs.com/package/@emotion/hash/v/0.9.2) | 0.9.2 | MIT |
| [@emotion/is-prop-valid](https://www.npmjs.com/package/@emotion/is-prop-valid/v/1.4.0) | 1.4.0 | MIT |
| [@emotion/memoize](https://www.npmjs.com/package/@emotion/memoize/v/0.9.0) | 0.9.0 | MIT |
| [@emotion/react](https://www.npmjs.com/package/@emotion/react/v/11.14.0) | 11.14.0 | MIT |
| [@emotion/serialize](https://www.npmjs.com/package/@emotion/serialize/v/1.3.3) | 1.3.3 | MIT |
| [@emotion/sheet](https://www.npmjs.com/package/@emotion/sheet/v/1.4.0) | 1.4.0 | MIT |
| [@emotion/styled](https://www.npmjs.com/package/@emotion/styled/v/11.14.1) | 11.14.1 | MIT |
| [@emotion/unitless](https://www.npmjs.com/package/@emotion/unitless/v/0.10.0) | 0.10.0 | MIT |
| [@emotion/use-insertion-effect-with-fallbacks](https://www.npmjs.com/package/@emotion/use-insertion-effect-with-fallbacks/v/1.2.0) | 1.2.0 | MIT |
| [@emotion/utils](https://www.npmjs.com/package/@emotion/utils/v/1.4.2) | 1.4.2 | MIT |
| [@emotion/weak-memoize](https://www.npmjs.com/package/@emotion/weak-memoize/v/0.4.0) | 0.4.0 | MIT |
| [@esbuild/win32-x64](https://www.npmjs.com/package/@esbuild/win32-x64/v/0.28.2) | 0.28.2 | MIT |
| [@fastify/ajv-compiler](https://www.npmjs.com/package/@fastify/ajv-compiler/v/4.0.9) | 4.0.9 | MIT |
| [@fastify/deepmerge](https://www.npmjs.com/package/@fastify/deepmerge/v/3.2.4) | 3.2.4 | MIT |
| [@fastify/error](https://www.npmjs.com/package/@fastify/error/v/4.3.0) | 4.3.0 | MIT |
| [@fastify/fast-json-stringify-compiler](https://www.npmjs.com/package/@fastify/fast-json-stringify-compiler/v/5.2.0) | 5.2.0 | MIT |
| [@fastify/forwarded](https://www.npmjs.com/package/@fastify/forwarded/v/3.1.2) | 3.1.2 | MIT |
| [@fastify/merge-json-schemas](https://www.npmjs.com/package/@fastify/merge-json-schemas/v/0.2.2) | 0.2.2 | MIT |
| [@fastify/proxy-addr](https://www.npmjs.com/package/@fastify/proxy-addr/v/5.1.3) | 5.1.3 | MIT |
| [@jitl/quickjs-ffi-types](https://www.npmjs.com/package/@jitl/quickjs-ffi-types/v/0.32.0) | 0.32.0 | MIT |
| [@jitl/quickjs-wasmfile-release-sync](https://www.npmjs.com/package/@jitl/quickjs-wasmfile-release-sync/v/0.32.0) | 0.32.0 | MIT |
| [@jridgewell/gen-mapping](https://www.npmjs.com/package/@jridgewell/gen-mapping/v/0.3.13) | 0.3.13 | MIT |
| [@jridgewell/remapping](https://www.npmjs.com/package/@jridgewell/remapping/v/2.3.5) | 2.3.5 | MIT |
| [@jridgewell/resolve-uri](https://www.npmjs.com/package/@jridgewell/resolve-uri/v/3.1.3) | 3.1.3 | MIT |
| [@jridgewell/sourcemap-codec](https://www.npmjs.com/package/@jridgewell/sourcemap-codec/v/1.6.0) | 1.6.0 | MIT |
| [@jridgewell/trace-mapping](https://www.npmjs.com/package/@jridgewell/trace-mapping/v/0.3.31) | 0.3.31 | MIT |
| [@mui/core-downloads-tracker](https://www.npmjs.com/package/@mui/core-downloads-tracker/v/7.3.11) | 7.3.11 | MIT |
| [@mui/material](https://www.npmjs.com/package/@mui/material/v/7.3.11) | 7.3.11 | MIT |
| [@mui/private-theming](https://www.npmjs.com/package/@mui/private-theming/v/7.3.11) | 7.3.11 | MIT |
| [@mui/styled-engine](https://www.npmjs.com/package/@mui/styled-engine/v/7.3.10) | 7.3.10 | MIT |
| [@mui/system](https://www.npmjs.com/package/@mui/system/v/7.3.11) | 7.3.11 | MIT |
| [@mui/types](https://www.npmjs.com/package/@mui/types/v/7.4.12) | 7.4.12 | MIT |
| [@mui/utils](https://www.npmjs.com/package/@mui/utils/v/7.3.11) | 7.3.11 | MIT |
| [@napi-rs/canvas-win32-x64-msvc](https://www.npmjs.com/package/@napi-rs/canvas-win32-x64-msvc/v/1.2.1) | 1.2.1 | MIT |
| [@napi-rs/canvas](https://www.npmjs.com/package/@napi-rs/canvas/v/1.2.1) | 1.2.1 | MIT |
| [@pinojs/redact](https://www.npmjs.com/package/@pinojs/redact/v/0.4.0) | 0.4.0 | MIT |
| [@popperjs/core](https://www.npmjs.com/package/@popperjs/core/v/2.11.8) | 2.11.8 | MIT |
| [@rolldown/pluginutils](https://www.npmjs.com/package/@rolldown/pluginutils/v/1.0.0-rc.3) | 1.0.0-rc.3 | MIT |
| [@rollup/rollup-win32-x64-gnu](https://www.npmjs.com/package/@rollup/rollup-win32-x64-gnu/v/4.71.0) | 4.71.0 | MIT |
| [@rollup/rollup-win32-x64-msvc](https://www.npmjs.com/package/@rollup/rollup-win32-x64-msvc/v/4.71.0) | 4.71.0 | MIT |
| [@tanstack/query-core](https://www.npmjs.com/package/@tanstack/query-core/v/5.108.7) | 5.108.7 | MIT |
| [@tanstack/react-query](https://www.npmjs.com/package/@tanstack/react-query/v/5.108.7) | 5.108.7 | MIT |
| [@types/babel__core](https://www.npmjs.com/package/@types/babel__core/v/7.20.5) | 7.20.5 | MIT |
| [@types/babel__generator](https://www.npmjs.com/package/@types/babel__generator/v/7.27.1) | 7.27.1 | MIT |
| [@types/babel__template](https://www.npmjs.com/package/@types/babel__template/v/7.4.4) | 7.4.4 | MIT |
| [@types/babel__traverse](https://www.npmjs.com/package/@types/babel__traverse/v/7.28.0) | 7.28.0 | MIT |
| [@types/d3-color](https://www.npmjs.com/package/@types/d3-color/v/3.1.3) | 3.1.3 | MIT |
| [@types/d3-drag](https://www.npmjs.com/package/@types/d3-drag/v/3.0.7) | 3.0.7 | MIT |
| [@types/d3-interpolate](https://www.npmjs.com/package/@types/d3-interpolate/v/3.0.4) | 3.0.4 | MIT |
| [@types/d3-selection](https://www.npmjs.com/package/@types/d3-selection/v/3.0.14) | 3.0.14 | MIT |
| [@types/d3-transition](https://www.npmjs.com/package/@types/d3-transition/v/3.0.9) | 3.0.9 | MIT |
| [@types/d3-zoom](https://www.npmjs.com/package/@types/d3-zoom/v/3.0.9) | 3.0.9 | MIT |
| [@types/estree](https://www.npmjs.com/package/@types/estree/v/1.0.11) | 1.0.11 | MIT |
| [@types/node](https://www.npmjs.com/package/@types/node/v/24.19.5) | 24.19.5 | MIT |
| [@types/parse-json](https://www.npmjs.com/package/@types/parse-json/v/4.0.2) | 4.0.2 | MIT |
| [@types/prop-types](https://www.npmjs.com/package/@types/prop-types/v/15.7.15) | 15.7.15 | MIT |
| [@types/react-dom](https://www.npmjs.com/package/@types/react-dom/v/19.3.0) | 19.3.0 | MIT |
| [@types/react-transition-group](https://www.npmjs.com/package/@types/react-transition-group/v/4.4.12) | 4.4.12 | MIT |
| [@types/react](https://www.npmjs.com/package/@types/react/v/19.3.4) | 19.3.4 | MIT |
| [@vitejs/plugin-react](https://www.npmjs.com/package/@vitejs/plugin-react/v/5.2.0) | 5.2.0 | MIT |
| [@xyflow/react](https://www.npmjs.com/package/@xyflow/react/v/12.12.1) | 12.12.1 | MIT |
| [@xyflow/system](https://www.npmjs.com/package/@xyflow/system/v/0.0.84) | 0.0.84 | MIT |
| [abstract-logging](https://www.npmjs.com/package/abstract-logging/v/2.0.1) | 2.0.1 | MIT |
| [ajv-formats](https://www.npmjs.com/package/ajv-formats/v/3.0.1) | 3.0.1 | MIT |
| [ajv](https://www.npmjs.com/package/ajv/v/8.20.0) | 8.20.0 | MIT |
| [atomic-sleep](https://www.npmjs.com/package/atomic-sleep/v/1.0.0) | 1.0.0 | MIT |
| [avvio](https://www.npmjs.com/package/avvio/v/9.3.1) | 9.3.1 | MIT |
| [babel-plugin-macros](https://www.npmjs.com/package/babel-plugin-macros/v/3.1.0) | 3.1.0 | MIT |
| [baseline-browser-mapping](https://www.npmjs.com/package/baseline-browser-mapping/v/2.11.44) | 2.11.44 | Apache-2.0 |
| [browserslist](https://www.npmjs.com/package/browserslist/v/4.29.6) | 4.29.6 | MIT |
| [callsites](https://www.npmjs.com/package/callsites/v/3.1.0) | 3.1.0 | MIT |
| [caniuse-lite](https://www.npmjs.com/package/caniuse-lite/v/1.0.30001833) | 1.0.30001833 | CC-BY-4.0 |
| [classcat](https://www.npmjs.com/package/classcat/v/5.0.5) | 5.0.5 | MIT |
| [clsx](https://www.npmjs.com/package/clsx/v/2.1.1) | 2.1.1 | MIT |
| [convert-source-map](https://www.npmjs.com/package/convert-source-map/v/1.9.0) | 1.9.0 | MIT |
| [convert-source-map](https://www.npmjs.com/package/convert-source-map/v/2.0.0) | 2.0.0 | MIT |
| [cookie](https://www.npmjs.com/package/cookie/v/2.0.2) | 2.0.2 | MIT |
| [cosmiconfig](https://www.npmjs.com/package/cosmiconfig/v/7.1.0) | 7.1.0 | MIT |
| [csstype](https://www.npmjs.com/package/csstype/v/3.2.4) | 3.2.4 | MIT |
| [d3-color](https://www.npmjs.com/package/d3-color/v/3.1.1) | 3.1.1 | ISC |
| [d3-dispatch](https://www.npmjs.com/package/d3-dispatch/v/3.0.2) | 3.0.2 | ISC |
| [d3-drag](https://www.npmjs.com/package/d3-drag/v/3.0.1) | 3.0.1 | ISC |
| [d3-ease](https://www.npmjs.com/package/d3-ease/v/3.0.2) | 3.0.2 | BSD-3-Clause |
| [d3-interpolate](https://www.npmjs.com/package/d3-interpolate/v/3.0.2) | 3.0.2 | ISC |
| [d3-selection](https://www.npmjs.com/package/d3-selection/v/3.0.1) | 3.0.1 | ISC |
| [d3-timer](https://www.npmjs.com/package/d3-timer/v/3.0.2) | 3.0.2 | ISC |
| [d3-transition](https://www.npmjs.com/package/d3-transition/v/3.0.2) | 3.0.2 | ISC |
| [d3-zoom](https://www.npmjs.com/package/d3-zoom/v/3.0.1) | 3.0.1 | ISC |
| [debug](https://www.npmjs.com/package/debug/v/4.4.3) | 4.4.3 | MIT |
| [dequal](https://www.npmjs.com/package/dequal/v/2.0.3) | 2.0.3 | MIT |
| [dom-helpers](https://www.npmjs.com/package/dom-helpers/v/5.2.1) | 5.2.1 | MIT |
| [electron-to-chromium](https://www.npmjs.com/package/electron-to-chromium/v/1.5.507) | 1.5.507 | ISC |
| [error-ex](https://www.npmjs.com/package/error-ex/v/1.3.4) | 1.3.4 | MIT |
| [es-errors](https://www.npmjs.com/package/es-errors/v/1.3.0) | 1.3.0 | MIT |
| [esbuild](https://www.npmjs.com/package/esbuild/v/0.28.2) | 0.28.2 | MIT |
| [escalade](https://www.npmjs.com/package/escalade/v/3.2.0) | 3.2.0 | MIT |
| [escape-string-regexp](https://www.npmjs.com/package/escape-string-regexp/v/4.0.0) | 4.0.0 | MIT |
| [fast-decode-uri-component](https://www.npmjs.com/package/fast-decode-uri-component/v/1.0.1) | 1.0.1 | MIT |
| [fast-deep-equal](https://www.npmjs.com/package/fast-deep-equal/v/3.1.3) | 3.1.3 | MIT |
| [fast-json-stringify](https://www.npmjs.com/package/fast-json-stringify/v/7.4.1) | 7.4.1 | MIT |
| [fast-querystring](https://www.npmjs.com/package/fast-querystring/v/1.1.2) | 1.1.2 | MIT |
| [fast-uri](https://www.npmjs.com/package/fast-uri/v/3.1.9) | 3.1.9 | BSD-3-Clause |
| [fast-uri](https://www.npmjs.com/package/fast-uri/v/4.2.4) | 4.2.4 | BSD-3-Clause |
| [fastify](https://www.npmjs.com/package/fastify/v/5.12.9) | 5.12.9 | MIT |
| [fastq](https://www.npmjs.com/package/fastq/v/1.20.5) | 1.20.5 | ISC |
| [fdir](https://www.npmjs.com/package/fdir/v/6.5.0) | 6.5.0 | MIT |
| [find-my-way](https://www.npmjs.com/package/find-my-way/v/9.10.2) | 9.10.2 | MIT |
| [find-root](https://www.npmjs.com/package/find-root/v/1.1.0) | 1.1.0 | MIT |
| [function-bind](https://www.npmjs.com/package/function-bind/v/1.1.2) | 1.1.2 | MIT |
| [gensync](https://www.npmjs.com/package/gensync/v/1.0.0-beta.2) | 1.0.0-beta.2 | MIT |
| [hasown](https://www.npmjs.com/package/hasown/v/2.0.4) | 2.0.4 | MIT |
| [hoist-non-react-statics](https://www.npmjs.com/package/hoist-non-react-statics/v/3.3.2) | 3.3.2 | BSD-3-Clause |
| [html-parse-stringify](https://www.npmjs.com/package/html-parse-stringify/v/4.0.1) | 4.0.1 | MIT |
| [i18next](https://www.npmjs.com/package/i18next/v/27.2.17) | 27.2.17 | MIT |
| [import-fresh](https://www.npmjs.com/package/import-fresh/v/3.3.1) | 3.3.1 | MIT |
| [ipaddr.js](https://www.npmjs.com/package/ipaddr.js/v/2.5.0) | 2.5.0 | MIT |
| [is-arrayish](https://www.npmjs.com/package/is-arrayish/v/0.2.1) | 0.2.1 | MIT |
| [is-core-module](https://www.npmjs.com/package/is-core-module/v/2.18.0) | 2.18.0 | MIT |
| [js-tokens](https://www.npmjs.com/package/js-tokens/v/4.0.0) | 4.0.0 | MIT |
| [jsesc](https://www.npmjs.com/package/jsesc/v/3.1.0) | 3.1.0 | MIT |
| [json-parse-even-better-errors](https://www.npmjs.com/package/json-parse-even-better-errors/v/2.3.1) | 2.3.1 | MIT |
| [json-schema-ref-resolver](https://www.npmjs.com/package/json-schema-ref-resolver/v/3.0.1) | 3.0.1 | MIT |
| [json-schema-traverse](https://www.npmjs.com/package/json-schema-traverse/v/1.0.0) | 1.0.0 | MIT |
| [json5](https://www.npmjs.com/package/json5/v/2.2.3) | 2.2.3 | MIT |
| [light-my-request](https://www.npmjs.com/package/light-my-request/v/6.8.4) | 6.8.4 | BSD-3-Clause |
| [lines-and-columns](https://www.npmjs.com/package/lines-and-columns/v/1.2.4) | 1.2.4 | MIT |
| [loose-envify](https://www.npmjs.com/package/loose-envify/v/1.4.0) | 1.4.0 | MIT |
| [lru-cache](https://www.npmjs.com/package/lru-cache/v/5.1.1) | 5.1.1 | ISC |
| [lucide-react](https://www.npmjs.com/package/lucide-react/v/0.554.0) | 0.554.0 | ISC AND MIT |
| [ms](https://www.npmjs.com/package/ms/v/2.1.3) | 2.1.3 | MIT |
| [nanoid](https://www.npmjs.com/package/nanoid/v/3.3.20) | 3.3.20 | MIT |
| [node-releases](https://www.npmjs.com/package/node-releases/v/2.0.69) | 2.0.69 | MIT |
| [object-assign](https://www.npmjs.com/package/object-assign/v/4.1.1) | 4.1.1 | MIT |
| [on-exit-leak-free](https://www.npmjs.com/package/on-exit-leak-free/v/2.1.2) | 2.1.2 | MIT |
| [parent-module](https://www.npmjs.com/package/parent-module/v/1.0.1) | 1.0.1 | MIT |
| [parse-json](https://www.npmjs.com/package/parse-json/v/5.2.0) | 5.2.0 | MIT |
| [path-parse](https://www.npmjs.com/package/path-parse/v/1.0.7) | 1.0.7 | MIT |
| [path-type](https://www.npmjs.com/package/path-type/v/4.0.0) | 4.0.0 | MIT |
| [pdfjs-dist](https://www.npmjs.com/package/pdfjs-dist/v/6.5.438) | 6.5.438 | Apache-2.0 |
| [picocolors](https://www.npmjs.com/package/picocolors/v/1.1.1) | 1.1.1 | ISC |
| [picomatch](https://www.npmjs.com/package/picomatch/v/4.0.7) | 4.0.7 | MIT |
| [pino-abstract-transport](https://www.npmjs.com/package/pino-abstract-transport/v/3.0.0) | 3.0.0 | MIT |
| [pino-std-serializers](https://www.npmjs.com/package/pino-std-serializers/v/7.1.0) | 7.1.0 | MIT |
| [pino](https://www.npmjs.com/package/pino/v/10.4.0) | 10.4.0 | MIT |
| [postcss](https://www.npmjs.com/package/postcss/v/8.5.35) | 8.5.35 | MIT |
| [prettier](https://www.npmjs.com/package/prettier/v/3.10.3) | 3.10.3 | MIT |
| [process-warning](https://www.npmjs.com/package/process-warning/v/5.1.1) | 5.1.1 | MIT |
| [prop-types](https://www.npmjs.com/package/prop-types/v/15.8.1) | 15.8.1 | MIT |
| [quick-format-unescaped](https://www.npmjs.com/package/quick-format-unescaped/v/4.0.4) | 4.0.4 | MIT |
| [quickjs-emscripten-core](https://www.npmjs.com/package/quickjs-emscripten-core/v/0.32.0) | 0.32.0 | MIT |
| [react-dom](https://www.npmjs.com/package/react-dom/v/19.3.1) | 19.3.1 | MIT |
| [react-i18next](https://www.npmjs.com/package/react-i18next/v/18.0.5) | 18.0.5 | MIT |
| [react-is](https://www.npmjs.com/package/react-is/v/16.13.1) | 16.13.1 | MIT |
| [react-is](https://www.npmjs.com/package/react-is/v/19.3.1) | 19.3.1 | MIT |
| [react-refresh](https://www.npmjs.com/package/react-refresh/v/0.18.0) | 0.18.0 | MIT |
| [react-transition-group](https://www.npmjs.com/package/react-transition-group/v/4.4.5) | 4.4.5 | BSD-3-Clause |
| [react](https://www.npmjs.com/package/react/v/19.3.1) | 19.3.1 | MIT |
| [real-require](https://www.npmjs.com/package/real-require/v/1.0.0) | 1.0.0 | MIT |
| [require-from-string](https://www.npmjs.com/package/require-from-string/v/2.0.2) | 2.0.2 | MIT |
| [resolve-from](https://www.npmjs.com/package/resolve-from/v/4.0.0) | 4.0.0 | MIT |
| [resolve](https://www.npmjs.com/package/resolve/v/1.22.14) | 1.22.14 | MIT |
| [ret](https://www.npmjs.com/package/ret/v/0.5.1) | 0.5.1 | MIT |
| [reusify](https://www.npmjs.com/package/reusify/v/1.1.0) | 1.1.0 | MIT |
| [rfdc](https://www.npmjs.com/package/rfdc/v/1.4.1) | 1.4.1 | MIT |
| [rollup](https://www.npmjs.com/package/rollup/v/4.71.0) | 4.71.0 | MIT |
| [safe-regex2](https://www.npmjs.com/package/safe-regex2/v/5.1.2) | 5.1.2 | MIT |
| [safe-stable-stringify](https://www.npmjs.com/package/safe-stable-stringify/v/2.5.0) | 2.5.0 | MIT |
| [scheduler](https://www.npmjs.com/package/scheduler/v/0.28.0) | 0.28.0 | MIT |
| [secure-json-parse](https://www.npmjs.com/package/secure-json-parse/v/4.1.1) | 4.1.1 | BSD-3-Clause |
| [semver](https://www.npmjs.com/package/semver/v/6.3.2) | 6.3.2 | ISC |
| [semver](https://www.npmjs.com/package/semver/v/7.8.6) | 7.8.6 | ISC |
| [set-cookie-parser](https://www.npmjs.com/package/set-cookie-parser/v/4.1.0) | 4.1.0 | MIT |
| [sonic-boom](https://www.npmjs.com/package/sonic-boom/v/4.2.1) | 4.2.1 | MIT |
| [source-map-js](https://www.npmjs.com/package/source-map-js/v/1.3.0) | 1.3.0 | BSD-3-Clause |
| [source-map](https://www.npmjs.com/package/source-map/v/0.5.7) | 0.5.7 | BSD-3-Clause |
| [split2](https://www.npmjs.com/package/split2/v/4.2.0) | 4.2.0 | ISC |
| [stylis](https://www.npmjs.com/package/stylis/v/4.2.0) | 4.2.0 | MIT |
| [supports-preserve-symlinks-flag](https://www.npmjs.com/package/supports-preserve-symlinks-flag/v/1.0.0) | 1.0.0 | MIT |
| [thread-stream](https://www.npmjs.com/package/thread-stream/v/4.2.1) | 4.2.1 | MIT |
| [tinyglobby](https://www.npmjs.com/package/tinyglobby/v/0.2.17) | 0.2.17 | MIT |
| [toad-cache](https://www.npmjs.com/package/toad-cache/v/3.7.4) | 3.7.4 | MIT |
| [typescript](https://www.npmjs.com/package/typescript/v/5.9.3) | 5.9.3 | Apache-2.0 |
| [undici-types](https://www.npmjs.com/package/undici-types/v/7.24.6) | 7.24.6 | MIT |
| [update-browserslist-db](https://www.npmjs.com/package/update-browserslist-db/v/1.4.0) | 1.4.0 | MIT |
| [use-sync-external-store](https://www.npmjs.com/package/use-sync-external-store/v/1.7.0) | 1.7.0 | MIT |
| [vite](https://www.npmjs.com/package/vite/v/7.3.8) | 7.3.8 | MIT |
| [yallist](https://www.npmjs.com/package/yallist/v/3.1.1) | 3.1.1 | ISC |
| [yaml](https://www.npmjs.com/package/yaml/v/1.10.3) | 1.10.3 | ISC |
| [zustand](https://www.npmjs.com/package/zustand/v/4.5.7) | 4.5.7 | MIT |

## Rust 크레이트 · 263개

| 구성 요소 및 출처 | 버전 | 라이선스 |
| --- | --- | --- |
| [adler2](https://crates.io/crates/adler2/2.0.1) | 2.0.1 | 0BSD OR MIT OR Apache-2.0 |
| [aho-corasick](https://crates.io/crates/aho-corasick/1.1.5) | 1.1.5 | Unlicense OR MIT |
| [anyhow](https://crates.io/crates/anyhow/1.0.105) | 1.0.105 | MIT OR Apache-2.0 |
| [async-stream-impl](https://crates.io/crates/async-stream-impl/0.3.6) | 0.3.6 | MIT |
| [async-stream](https://crates.io/crates/async-stream/0.3.6) | 0.3.6 | MIT |
| [atomic-waker](https://crates.io/crates/atomic-waker/1.1.2) | 1.1.2 | Apache-2.0 OR MIT |
| [axum-core](https://crates.io/crates/axum-core/0.5.6) | 0.5.6 | MIT |
| [axum](https://crates.io/crates/axum/0.8.9) | 0.8.9 | MIT |
| [base64](https://crates.io/crates/base64/0.23.1) | 0.23.1 | MIT OR Apache-2.0 |
| [bit-set](https://crates.io/crates/bit-set/0.11.1) | 0.11.1 | Apache-2.0 OR MIT |
| [bit-vec](https://crates.io/crates/bit-vec/0.10.2) | 0.10.2 | Apache-2.0 OR MIT |
| [bitflags](https://crates.io/crates/bitflags/2.13.2) | 2.13.2 | MIT OR Apache-2.0 |
| [block-buffer](https://crates.io/crates/block-buffer/0.10.4) | 0.10.4 | MIT OR Apache-2.0 |
| [block-buffer](https://crates.io/crates/block-buffer/0.12.2) | 0.12.2 | MIT OR Apache-2.0 |
| [byteorder](https://crates.io/crates/byteorder/1.5.1) | 1.5.1 | Unlicense OR MIT |
| [bytes](https://crates.io/crates/bytes/1.12.2) | 1.12.2 | MIT |
| [camino](https://crates.io/crates/camino/1.2.6) | 1.2.6 | MIT OR Apache-2.0 |
| [cargo-platform](https://crates.io/crates/cargo-platform/0.3.3) | 0.3.3 | MIT OR Apache-2.0 |
| [cargo_metadata](https://crates.io/crates/cargo_metadata/0.23.1) | 0.23.1 | MIT |
| [cargo_toml](https://crates.io/crates/cargo_toml/1.0.1) | 1.0.1 | Apache-2.0 OR MIT |
| [cc](https://crates.io/crates/cc/1.14.0) | 1.14.0 | MIT OR Apache-2.0 |
| [cfb](https://crates.io/crates/cfb/0.14.0) | 0.14.0 | MIT |
| [cfg-if](https://crates.io/crates/cfg-if/1.0.5) | 1.0.5 | MIT OR Apache-2.0 |
| [const-oid](https://crates.io/crates/const-oid/0.10.3) | 0.10.3 | Apache-2.0 OR MIT |
| [cookie](https://crates.io/crates/cookie/0.18.4) | 0.18.4 | MIT OR Apache-2.0 |
| [cpufeatures](https://crates.io/crates/cpufeatures/0.2.17) | 0.2.17 | MIT OR Apache-2.0 |
| [cpufeatures](https://crates.io/crates/cpufeatures/0.3.2) | 0.3.2 | MIT OR Apache-2.0 |
| [crc32fast](https://crates.io/crates/crc32fast/1.5.6) | 1.5.6 | MIT OR Apache-2.0 |
| [crossbeam-channel](https://crates.io/crates/crossbeam-channel/0.5.17) | 0.5.17 | MIT OR Apache-2.0 |
| [crossbeam-utils](https://crates.io/crates/crossbeam-utils/0.8.23) | 0.8.23 | MIT OR Apache-2.0 |
| [crypto-common](https://crates.io/crates/crypto-common/0.1.7) | 0.1.7 | MIT OR Apache-2.0 |
| [crypto-common](https://crates.io/crates/crypto-common/0.2.2) | 0.2.2 | MIT OR Apache-2.0 |
| [cssparser-macros](https://crates.io/crates/cssparser-macros/0.7.1) | 0.7.1 | MPL-2.0 |
| [cssparser](https://crates.io/crates/cssparser/0.38.0) | 0.38.0 | MPL-2.0 |
| [ctor](https://crates.io/crates/ctor/1.0.14) | 1.0.14 | Apache-2.0 OR MIT |
| [darling](https://crates.io/crates/darling/0.24.1) | 0.24.1 | MIT |
| [darling_core](https://crates.io/crates/darling_core/0.24.1) | 0.24.1 | MIT |
| [darling_macro](https://crates.io/crates/darling_macro/0.24.1) | 0.24.1 | MIT |
| [deranged](https://crates.io/crates/deranged/0.5.9) | 0.5.9 | MIT OR Apache-2.0 |
| [derive_more-impl](https://crates.io/crates/derive_more-impl/2.1.1) | 2.1.1 | MIT |
| [derive_more](https://crates.io/crates/derive_more/2.1.1) | 2.1.1 | MIT |
| [digest](https://crates.io/crates/digest/0.10.7) | 0.10.7 | MIT OR Apache-2.0 |
| [digest](https://crates.io/crates/digest/0.11.3) | 0.11.3 | MIT OR Apache-2.0 |
| [dirs-sys](https://crates.io/crates/dirs-sys/0.5.0) | 0.5.0 | MIT OR Apache-2.0 |
| [dirs](https://crates.io/crates/dirs/7.0.0) | 7.0.0 | MIT OR Apache-2.0 |
| [displaydoc](https://crates.io/crates/displaydoc/0.2.7) | 0.2.7 | MIT OR Apache-2.0 |
| [dom_query](https://crates.io/crates/dom_query/0.30.0) | 0.30.0 | MIT |
| [dpi](https://crates.io/crates/dpi/0.1.2) | 0.1.2 | Apache-2.0 AND MIT |
| [dtoa-short](https://crates.io/crates/dtoa-short/0.3.5) | 0.3.5 | MPL-2.0 |
| [dtoa](https://crates.io/crates/dtoa/1.0.11) | 1.0.11 | MIT OR Apache-2.0 |
| [dunce](https://crates.io/crates/dunce/1.0.5) | 1.0.5 | CC0-1.0 OR MIT-0 OR Apache-2.0 |
| [dyn-clone](https://crates.io/crates/dyn-clone/1.0.20) | 1.0.20 | MIT OR Apache-2.0 |
| [embed-resource](https://crates.io/crates/embed-resource/3.0.12) | 3.0.12 | MIT |
| [equivalent](https://crates.io/crates/equivalent/1.0.3) | 1.0.3 | Apache-2.0 OR MIT |
| [erased-serde](https://crates.io/crates/erased-serde/0.4.12) | 0.4.12 | MIT OR Apache-2.0 |
| [fallible-iterator](https://crates.io/crates/fallible-iterator/0.3.0) | 0.3.0 | MIT OR Apache-2.0 |
| [fallible-streaming-iterator](https://crates.io/crates/fallible-streaming-iterator/0.1.9) | 0.1.9 | MIT OR Apache-2.0 |
| [fastrand](https://crates.io/crates/fastrand/2.5.0) | 2.5.0 | Apache-2.0 OR MIT |
| [fdeflate](https://crates.io/crates/fdeflate/0.3.7) | 0.3.7 | MIT OR Apache-2.0 |
| [find-msvc-tools](https://crates.io/crates/find-msvc-tools/0.1.18) | 0.1.18 | MIT OR Apache-2.0 |
| [flate2](https://crates.io/crates/flate2/1.1.11) | 1.1.11 | MIT OR Apache-2.0 |
| [fnv](https://crates.io/crates/fnv/1.0.7) | 1.0.7 | Apache-2.0 OR MIT |
| [foldhash](https://crates.io/crates/foldhash/0.2.0) | 0.2.0 | Zlib |
| [form_urlencoded](https://crates.io/crates/form_urlencoded/1.2.3) | 1.2.3 | MIT OR Apache-2.0 |
| [futures-channel](https://crates.io/crates/futures-channel/0.3.34) | 0.3.34 | MIT OR Apache-2.0 |
| [futures-core](https://crates.io/crates/futures-core/0.3.34) | 0.3.34 | MIT OR Apache-2.0 |
| [futures-io](https://crates.io/crates/futures-io/0.3.34) | 0.3.34 | MIT OR Apache-2.0 |
| [futures-macro](https://crates.io/crates/futures-macro/0.3.34) | 0.3.34 | MIT OR Apache-2.0 |
| [futures-sink](https://crates.io/crates/futures-sink/0.3.34) | 0.3.34 | MIT OR Apache-2.0 |
| [futures-task](https://crates.io/crates/futures-task/0.3.34) | 0.3.34 | MIT OR Apache-2.0 |
| [futures-util](https://crates.io/crates/futures-util/0.3.34) | 0.3.34 | MIT OR Apache-2.0 |
| [generic-array](https://crates.io/crates/generic-array/0.14.7) | 0.14.7 | MIT |
| [getrandom](https://crates.io/crates/getrandom/0.3.4) | 0.3.4 | MIT OR Apache-2.0 |
| [getrandom](https://crates.io/crates/getrandom/0.4.4) | 0.4.4 | MIT OR Apache-2.0 |
| [glob](https://crates.io/crates/glob/0.3.4) | 0.3.4 | MIT OR Apache-2.0 |
| [hashbrown](https://crates.io/crates/hashbrown/0.17.2) | 0.17.2 | MIT OR Apache-2.0 |
| [hashlink](https://crates.io/crates/hashlink/0.12.3) | 0.12.3 | MIT OR Apache-2.0 |
| [heck](https://crates.io/crates/heck/0.5.0) | 0.5.0 | MIT OR Apache-2.0 |
| [html5ever](https://crates.io/crates/html5ever/0.40.1) | 0.40.1 | MIT OR Apache-2.0 |
| [http-body-util](https://crates.io/crates/http-body-util/0.1.5) | 0.1.5 | MIT |
| [http-body](https://crates.io/crates/http-body/1.1.0) | 1.1.0 | MIT |
| [http](https://crates.io/crates/http/1.6.0) | 1.6.0 | MIT OR Apache-2.0 |
| [httparse](https://crates.io/crates/httparse/1.10.1) | 1.10.1 | MIT OR Apache-2.0 |
| [httpdate](https://crates.io/crates/httpdate/1.0.4) | 1.0.4 | MIT OR Apache-2.0 |
| [hybrid-array](https://crates.io/crates/hybrid-array/0.4.16) | 0.4.16 | MIT OR Apache-2.0 |
| [hyper-util](https://crates.io/crates/hyper-util/0.1.22) | 0.1.22 | MIT |
| [hyper](https://crates.io/crates/hyper/1.13.1) | 1.13.1 | MIT |
| [ico](https://crates.io/crates/ico/0.6.0) | 0.6.0 | MIT |
| [icu_collections](https://crates.io/crates/icu_collections/2.4.0) | 2.4.0 | Unicode-3.0 |
| [icu_locale_core](https://crates.io/crates/icu_locale_core/2.4.0) | 2.4.0 | Unicode-3.0 |
| [icu_normalizer](https://crates.io/crates/icu_normalizer/2.4.0) | 2.4.0 | Unicode-3.0 |
| [icu_normalizer_data](https://crates.io/crates/icu_normalizer_data/2.4.0) | 2.4.0 | Unicode-3.0 |
| [icu_properties](https://crates.io/crates/icu_properties/2.4.0) | 2.4.0 | Unicode-3.0 |
| [icu_properties_data](https://crates.io/crates/icu_properties_data/2.4.0) | 2.4.0 | Unicode-3.0 |
| [icu_provider](https://crates.io/crates/icu_provider/2.4.0) | 2.4.0 | Unicode-3.0 |
| [ident_case](https://crates.io/crates/ident_case/1.0.1) | 1.0.1 | MIT OR Apache-2.0 |
| [idna](https://crates.io/crates/idna/1.1.0) | 1.1.0 | MIT OR Apache-2.0 |
| [idna_adapter](https://crates.io/crates/idna_adapter/1.2.2) | 1.2.2 | Apache-2.0 OR MIT |
| [indexmap](https://crates.io/crates/indexmap/2.15.0) | 2.15.0 | Apache-2.0 OR MIT |
| [infer](https://crates.io/crates/infer/0.22.0) | 0.22.0 | MIT |
| [ipnet](https://crates.io/crates/ipnet/2.12.3) | 2.12.3 | MIT OR Apache-2.0 |
| [itoa](https://crates.io/crates/itoa/1.0.19) | 1.0.19 | MIT OR Apache-2.0 |
| [json-patch](https://crates.io/crates/json-patch/5.0.0) | 5.0.0 | MIT OR Apache-2.0 |
| [jsonptr](https://crates.io/crates/jsonptr/0.8.2) | 0.8.2 | MIT OR Apache-2.0 |
| [keyboard-types](https://crates.io/crates/keyboard-types/0.8.3) | 0.8.3 | MIT OR Apache-2.0 |
| [libc](https://crates.io/crates/libc/0.2.191) | 0.2.191 | MIT OR Apache-2.0 |
| [libsqlite3-sys](https://crates.io/crates/libsqlite3-sys/0.39.1) | 0.39.1 | MIT |
| [litemap](https://crates.io/crates/litemap/0.8.3) | 0.8.3 | Unicode-3.0 |
| [lock_api](https://crates.io/crates/lock_api/0.4.14) | 0.4.14 | MIT OR Apache-2.0 |
| [log](https://crates.io/crates/log/0.4.35) | 0.4.35 | MIT OR Apache-2.0 |
| [markup5ever](https://crates.io/crates/markup5ever/0.40.0) | 0.40.0 | MIT OR Apache-2.0 |
| [matchit](https://crates.io/crates/matchit/0.8.4) | 0.8.4 | MIT AND BSD-3-Clause |
| [memchr](https://crates.io/crates/memchr/2.8.4) | 2.8.4 | Unlicense OR MIT |
| [mime](https://crates.io/crates/mime/0.3.18) | 0.3.18 | MIT OR Apache-2.0 |
| [miniz_oxide](https://crates.io/crates/miniz_oxide/0.8.9) | 0.8.9 | MIT OR Zlib OR Apache-2.0 |
| [miniz_oxide](https://crates.io/crates/miniz_oxide/0.9.1) | 0.9.1 | MIT OR Zlib OR Apache-2.0 |
| [mio](https://crates.io/crates/mio/1.2.6) | 1.2.6 | MIT |
| [muda](https://crates.io/crates/muda/0.22.2) | 0.22.2 | Apache-2.0 OR MIT |
| [new_debug_unreachable](https://crates.io/crates/new_debug_unreachable/1.0.6) | 1.0.6 | MIT |
| [num-conv](https://crates.io/crates/num-conv/0.2.2) | 0.2.2 | MIT OR Apache-2.0 |
| [once_cell](https://crates.io/crates/once_cell/1.21.4) | 1.21.4 | MIT OR Apache-2.0 |
| [option-ext](https://crates.io/crates/option-ext/0.2.0) | 0.2.0 | MPL-2.0 |
| [parking_lot](https://crates.io/crates/parking_lot/0.12.5) | 0.12.5 | MIT OR Apache-2.0 |
| [parking_lot_core](https://crates.io/crates/parking_lot_core/0.9.12) | 0.9.12 | MIT OR Apache-2.0 |
| [percent-encoding](https://crates.io/crates/percent-encoding/2.3.2) | 2.3.2 | MIT OR Apache-2.0 |
| [phf](https://crates.io/crates/phf/0.14.0) | 0.14.0 | MIT |
| [phf_codegen](https://crates.io/crates/phf_codegen/0.14.0) | 0.14.0 | MIT |
| [phf_generator](https://crates.io/crates/phf_generator/0.14.0) | 0.14.0 | MIT |
| [phf_macros](https://crates.io/crates/phf_macros/0.14.0) | 0.14.0 | MIT |
| [phf_shared](https://crates.io/crates/phf_shared/0.14.0) | 0.14.0 | MIT |
| [pin-project-lite](https://crates.io/crates/pin-project-lite/0.2.19) | 0.2.19 | Apache-2.0 OR MIT |
| [pkg-config](https://crates.io/crates/pkg-config/0.3.34) | 0.3.34 | MIT OR Apache-2.0 |
| [plist](https://crates.io/crates/plist/1.10.5) | 1.10.5 | MIT |
| [png](https://crates.io/crates/png/0.18.1) | 0.18.1 | MIT OR Apache-2.0 |
| [potential_utf](https://crates.io/crates/potential_utf/0.1.6) | 0.1.6 | Unicode-3.0 |
| [powerfmt](https://crates.io/crates/powerfmt/0.2.1) | 0.2.1 | MIT OR Apache-2.0 |
| [precomputed-hash](https://crates.io/crates/precomputed-hash/0.1.1) | 0.1.1 | MIT |
| [proc-macro2](https://crates.io/crates/proc-macro2/1.0.107) | 1.0.107 | MIT OR Apache-2.0 |
| [quick-xml](https://crates.io/crates/quick-xml/0.42.0) | 0.42.0 | MIT |
| [quote](https://crates.io/crates/quote/1.0.47) | 1.0.47 | MIT OR Apache-2.0 |
| [raw-window-handle](https://crates.io/crates/raw-window-handle/0.6.2) | 0.6.2 | MIT OR Apache-2.0 OR Zlib |
| [regex-automata](https://crates.io/crates/regex-automata/0.4.19) | 0.4.19 | MIT OR Apache-2.0 |
| [regex-syntax](https://crates.io/crates/regex-syntax/0.8.12) | 0.8.12 | MIT OR Apache-2.0 |
| [regex](https://crates.io/crates/regex/1.13.2) | 1.13.2 | MIT OR Apache-2.0 |
| [rusqlite](https://crates.io/crates/rusqlite/0.41.1) | 0.41.1 | MIT |
| [rustc-hash](https://crates.io/crates/rustc-hash/2.1.5) | 2.1.5 | Apache-2.0 OR MIT |
| [rustc_version](https://crates.io/crates/rustc_version/0.4.1) | 0.4.1 | MIT OR Apache-2.0 |
| [ryu](https://crates.io/crates/ryu/1.0.23) | 1.0.23 | Apache-2.0 OR BSL-1.0 |
| [same-file](https://crates.io/crates/same-file/1.0.6) | 1.0.6 | Unlicense OR MIT |
| [schemars](https://crates.io/crates/schemars/0.8.22) | 0.8.22 | MIT |
| [schemars_derive](https://crates.io/crates/schemars_derive/0.8.22) | 0.8.22 | MIT |
| [scopeguard](https://crates.io/crates/scopeguard/1.2.0) | 1.2.0 | MIT OR Apache-2.0 |
| [selectors](https://crates.io/crates/selectors/0.41.0) | 0.41.0 | MPL-2.0 |
| [semver](https://crates.io/crates/semver/1.0.28) | 1.0.28 | MIT OR Apache-2.0 |
| [serde-untagged](https://crates.io/crates/serde-untagged/0.1.9) | 0.1.9 | MIT OR Apache-2.0 |
| [serde](https://crates.io/crates/serde/1.0.230) | 1.0.230 | MIT OR Apache-2.0 |
| [serde_core](https://crates.io/crates/serde_core/1.0.230) | 1.0.230 | MIT OR Apache-2.0 |
| [serde_derive](https://crates.io/crates/serde_derive/1.0.230) | 1.0.230 | MIT OR Apache-2.0 |
| [serde_derive_internals](https://crates.io/crates/serde_derive_internals/0.29.1) | 0.29.1 | MIT OR Apache-2.0 |
| [serde_json](https://crates.io/crates/serde_json/1.0.157) | 1.0.157 | MIT OR Apache-2.0 |
| [serde_path_to_error](https://crates.io/crates/serde_path_to_error/0.1.20) | 0.1.20 | MIT OR Apache-2.0 |
| [serde_repr](https://crates.io/crates/serde_repr/0.1.21) | 0.1.21 | MIT OR Apache-2.0 |
| [serde_spanned](https://crates.io/crates/serde_spanned/1.1.3) | 1.1.3 | MIT OR Apache-2.0 |
| [serde_urlencoded](https://crates.io/crates/serde_urlencoded/0.7.1) | 0.7.1 | MIT OR Apache-2.0 |
| [serde_with](https://crates.io/crates/serde_with/3.25.0) | 3.25.0 | MIT OR Apache-2.0 |
| [serde_with_macros](https://crates.io/crates/serde_with_macros/3.25.0) | 3.25.0 | MIT OR Apache-2.0 |
| [serialize-to-javascript-impl](https://crates.io/crates/serialize-to-javascript-impl/0.1.2) | 0.1.2 | MIT OR Apache-2.0 |
| [serialize-to-javascript](https://crates.io/crates/serialize-to-javascript/0.1.2) | 0.1.2 | MIT OR Apache-2.0 |
| [servo_arc](https://crates.io/crates/servo_arc/0.5.0) | 0.5.0 | MIT OR Apache-2.0 |
| [sha2](https://crates.io/crates/sha2/0.10.9) | 0.10.9 | MIT OR Apache-2.0 |
| [sha2](https://crates.io/crates/sha2/0.11.3) | 0.11.3 | MIT OR Apache-2.0 |
| [shlex](https://crates.io/crates/shlex/2.0.1) | 2.0.1 | MIT OR Apache-2.0 |
| [simd-adler32](https://crates.io/crates/simd-adler32/0.3.10) | 0.3.10 | MIT |
| [siphasher](https://crates.io/crates/siphasher/1.0.5) | 1.0.5 | MIT OR Apache-2.0 |
| [slab](https://crates.io/crates/slab/0.4.12) | 0.4.12 | MIT |
| [smallvec](https://crates.io/crates/smallvec/1.16.6) | 1.16.6 | MIT OR Apache-2.0 |
| [socket2](https://crates.io/crates/socket2/0.6.7) | 0.6.7 | MIT OR Apache-2.0 |
| [stable_deref_trait](https://crates.io/crates/stable_deref_trait/1.2.1) | 1.2.1 | MIT OR Apache-2.0 |
| [static_vcruntime](https://crates.io/crates/static_vcruntime/3.0.0) | 3.0.0 | MIT OR Apache-2.0 OR Zlib |
| [string_cache](https://crates.io/crates/string_cache/0.11.0) | 0.11.0 | MIT OR Apache-2.0 |
| [string_cache_codegen](https://crates.io/crates/string_cache_codegen/0.11.2) | 0.11.2 | MIT OR Apache-2.0 |
| [strsim](https://crates.io/crates/strsim/0.11.1) | 0.11.1 | MIT |
| [syn](https://crates.io/crates/syn/2.0.119) | 2.0.119 | MIT OR Apache-2.0 |
| [syn](https://crates.io/crates/syn/3.0.10) | 3.0.10 | MIT OR Apache-2.0 |
| [sync_wrapper](https://crates.io/crates/sync_wrapper/1.0.3) | 1.0.3 | Apache-2.0 |
| [synstructure](https://crates.io/crates/synstructure/0.14.0) | 0.14.0 | MIT |
| [tao](https://crates.io/crates/tao/0.38.0) | 0.38.0 | Apache-2.0 |
| [tauri-build](https://crates.io/crates/tauri-build/2.8.1) | 2.8.1 | Apache-2.0 OR MIT |
| [tauri-codegen](https://crates.io/crates/tauri-codegen/2.8.1) | 2.8.1 | Apache-2.0 OR MIT |
| [tauri-macros](https://crates.io/crates/tauri-macros/2.8.1) | 2.8.1 | Apache-2.0 OR MIT |
| [tauri-runtime-wry](https://crates.io/crates/tauri-runtime-wry/2.14.0) | 2.14.0 | Apache-2.0 OR MIT |
| [tauri-runtime](https://crates.io/crates/tauri-runtime/2.13.1) | 2.13.1 | Apache-2.0 OR MIT |
| [tauri-utils](https://crates.io/crates/tauri-utils/2.11.1) | 2.11.1 | Apache-2.0 OR MIT |
| [tauri-winres](https://crates.io/crates/tauri-winres/0.3.7) | 0.3.7 | MIT |
| [tauri](https://crates.io/crates/tauri/2.13.1) | 2.13.1 | Apache-2.0 OR MIT |
| [tempfile](https://crates.io/crates/tempfile/3.27.0) | 3.27.0 | MIT OR Apache-2.0 |
| [tendril](https://crates.io/crates/tendril/0.5.1) | 0.5.1 | MIT OR Apache-2.0 |
| [thiserror-impl](https://crates.io/crates/thiserror-impl/2.0.21) | 2.0.21 | MIT OR Apache-2.0 |
| [thiserror](https://crates.io/crates/thiserror/2.0.21) | 2.0.21 | MIT OR Apache-2.0 |
| [time-core](https://crates.io/crates/time-core/0.1.9) | 0.1.9 | MIT OR Apache-2.0 |
| [time-macros](https://crates.io/crates/time-macros/0.2.32) | 0.2.32 | MIT OR Apache-2.0 |
| [time](https://crates.io/crates/time/0.3.55) | 0.3.55 | MIT OR Apache-2.0 |
| [tinystr](https://crates.io/crates/tinystr/0.8.5) | 0.8.5 | Unicode-3.0 |
| [tokio-macros](https://crates.io/crates/tokio-macros/2.7.2) | 2.7.2 | MIT |
| [tokio](https://crates.io/crates/tokio/1.54.2) | 1.54.2 | MIT |
| [toml](https://crates.io/crates/toml/1.2.3+spec-1.1.0) | 1.2.3+spec-1.1.0 | MIT OR Apache-2.0 |
| [toml_datetime](https://crates.io/crates/toml_datetime/1.1.3+spec-1.1.0) | 1.1.3+spec-1.1.0 | MIT OR Apache-2.0 |
| [toml_edit](https://crates.io/crates/toml_edit/0.25.21+spec-1.1.0) | 0.25.21+spec-1.1.0 | MIT OR Apache-2.0 |
| [toml_parser](https://crates.io/crates/toml_parser/1.1.7+spec-1.1.0) | 1.1.7+spec-1.1.0 | MIT OR Apache-2.0 |
| [toml_writer](https://crates.io/crates/toml_writer/1.2.0+spec-1.1.0) | 1.2.0+spec-1.1.0 | MIT OR Apache-2.0 |
| [tower-layer](https://crates.io/crates/tower-layer/0.3.3) | 0.3.3 | MIT |
| [tower-service](https://crates.io/crates/tower-service/0.3.3) | 0.3.3 | MIT |
| [tower](https://crates.io/crates/tower/0.5.3) | 0.5.3 | MIT |
| [tracing-core](https://crates.io/crates/tracing-core/0.1.37) | 0.1.37 | MIT |
| [tracing](https://crates.io/crates/tracing/0.1.45) | 0.1.45 | MIT |
| [try-lock](https://crates.io/crates/try-lock/0.2.5) | 0.2.5 | MIT |
| [typeid](https://crates.io/crates/typeid/1.0.3) | 1.0.3 | MIT OR Apache-2.0 |
| [typenum](https://crates.io/crates/typenum/1.20.1) | 1.20.1 | MIT OR Apache-2.0 |
| [unicode-ident](https://crates.io/crates/unicode-ident/1.0.27) | 1.0.27 | (MIT OR Apache-2.0) AND Unicode-3.0 |
| [unicode-segmentation](https://crates.io/crates/unicode-segmentation/1.14.0) | 1.14.0 | MIT OR Apache-2.0 |
| [url](https://crates.io/crates/url/2.5.9) | 2.5.9 | MIT OR Apache-2.0 |
| [urlpattern](https://crates.io/crates/urlpattern/0.6.0) | 0.6.0 | MIT |
| [utf8_iter](https://crates.io/crates/utf8_iter/1.1.0) | 1.1.0 | Apache-2.0 OR MIT |
| [utf_types](https://crates.io/crates/utf_types/1.0.0) | 1.0.0 | Apache-2.0 OR MIT |
| [uuid](https://crates.io/crates/uuid/1.29.3) | 1.29.3 | Apache-2.0 OR MIT |
| [vcpkg](https://crates.io/crates/vcpkg/0.2.15) | 0.2.15 | MIT OR Apache-2.0 |
| [version_check](https://crates.io/crates/version_check/0.9.5) | 0.9.5 | MIT OR Apache-2.0 |
| [walkdir](https://crates.io/crates/walkdir/2.5.1) | 2.5.1 | Unlicense OR MIT |
| [want](https://crates.io/crates/want/0.3.2) | 0.3.2 | MIT |
| [web-time](https://crates.io/crates/web-time/1.1.0) | 1.1.0 | MIT OR Apache-2.0 |
| [web_atoms](https://crates.io/crates/web_atoms/0.3.0) | 0.3.0 | MIT OR Apache-2.0 |
| [webview2-com-macros](https://crates.io/crates/webview2-com-macros/0.8.1) | 0.8.1 | MIT |
| [webview2-com-sys](https://crates.io/crates/webview2-com-sys/0.39.1) | 0.39.1 | MIT |
| [webview2-com](https://crates.io/crates/webview2-com/0.39.1) | 0.39.1 | MIT |
| [winapi-util](https://crates.io/crates/winapi-util/0.1.11) | 0.1.11 | Unlicense OR MIT |
| [window-vibrancy](https://crates.io/crates/window-vibrancy/0.8.1) | 0.8.1 | Apache-2.0 OR MIT |
| [windows-collections](https://crates.io/crates/windows-collections/0.3.2) | 0.3.2 | MIT OR Apache-2.0 |
| [windows-core](https://crates.io/crates/windows-core/0.62.2) | 0.62.2 | MIT OR Apache-2.0 |
| [windows-future](https://crates.io/crates/windows-future/0.3.2) | 0.3.2 | MIT OR Apache-2.0 |
| [windows-implement](https://crates.io/crates/windows-implement/0.60.2) | 0.60.2 | MIT OR Apache-2.0 |
| [windows-interface](https://crates.io/crates/windows-interface/0.59.3) | 0.59.3 | MIT OR Apache-2.0 |
| [windows-link](https://crates.io/crates/windows-link/0.101.0) | 0.101.0 | MIT OR Apache-2.0 |
| [windows-link](https://crates.io/crates/windows-link/0.2.1) | 0.2.1 | MIT OR Apache-2.0 |
| [windows-numerics](https://crates.io/crates/windows-numerics/0.3.1) | 0.3.1 | MIT OR Apache-2.0 |
| [windows-result](https://crates.io/crates/windows-result/0.4.1) | 0.4.1 | MIT OR Apache-2.0 |
| [windows-strings](https://crates.io/crates/windows-strings/0.5.1) | 0.5.1 | MIT OR Apache-2.0 |
| [windows-sys](https://crates.io/crates/windows-sys/0.101.0) | 0.101.0 | MIT OR Apache-2.0 |
| [windows-sys](https://crates.io/crates/windows-sys/0.61.2) | 0.61.2 | MIT OR Apache-2.0 |
| [windows-threading](https://crates.io/crates/windows-threading/0.2.1) | 0.2.1 | MIT OR Apache-2.0 |
| [windows-version](https://crates.io/crates/windows-version/0.1.7) | 0.1.7 | MIT OR Apache-2.0 |
| [windows](https://crates.io/crates/windows/0.62.2) | 0.62.2 | MIT OR Apache-2.0 |
| [winnow](https://crates.io/crates/winnow/1.0.5) | 1.0.5 | MIT |
| [writeable](https://crates.io/crates/writeable/0.6.4) | 0.6.4 | Unicode-3.0 |
| [wry](https://crates.io/crates/wry/0.58.2) | 0.58.2 | Apache-2.0 OR MIT |
| [yoke-derive](https://crates.io/crates/yoke-derive/0.8.4) | 0.8.4 | Unicode-3.0 |
| [yoke](https://crates.io/crates/yoke/0.8.4) | 0.8.4 | Unicode-3.0 |
| [zerofrom-derive](https://crates.io/crates/zerofrom-derive/0.1.8) | 0.1.8 | Unicode-3.0 |
| [zerofrom](https://crates.io/crates/zerofrom/0.1.8) | 0.1.8 | Unicode-3.0 |
| [zerotrie](https://crates.io/crates/zerotrie/0.2.5) | 0.2.5 | Unicode-3.0 |
| [zerovec-derive](https://crates.io/crates/zerovec-derive/0.11.7) | 0.11.7 | Unicode-3.0 |
| [zerovec](https://crates.io/crates/zerovec/0.11.9) | 0.11.9 | Unicode-3.0 |
| [zlib-rs](https://crates.io/crates/zlib-rs/0.6.10) | 0.6.10 | Zlib |
| [zmij](https://crates.io/crates/zmij/1.0.23) | 1.0.23 | MIT |

## 번들 구성 요소와 표준 라이브러리 · 4개

| 구성 요소 및 출처 | 버전 | 라이선스 |
| --- | --- | --- |
| [Microsoft WebView2Loader.dll](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3800.47/License) | 1.0.3800.47 | BSD-3-Clause |
| [QuickJS](https://github.com/bellard/quickjs/commit/f1139494d18a2053630c5ed3384a42bb70db3c53) | 2025-09-13+f1139494 | MIT |
| [Rust standard library](https://github.com/rust-lang/rust/tree/1.100.1/library) | 1.100.1 | Apache-2.0 OR MIT |
| [SQLite](https://www.sqlite.org/copyright.html) | 3.54.1 | Public domain |

## Windows 격리 테스트 전용 환경 · 137개

[별도 잠금 파일](scripts/windows-fixture/package-lock.json)에 따른 Windows x64 검사 환경의 목록입니다. 이 설치본은 테스트가 끝나면 삭제됩니다. 앱 목록과 겹치는 항목이 있으며 위 총계에는 더하지 않습니다.

| 구성 요소 및 출처 | 버전 | 라이선스 |
| --- | --- | --- |
| [@acemir/cssom](https://www.npmjs.com/package/@acemir/cssom/v/0.9.33) | 0.9.33 | MIT |
| [@asamuzakjp/css-color](https://www.npmjs.com/package/@asamuzakjp/css-color/v/4.1.2) | 4.1.2 | MIT |
| [@asamuzakjp/dom-selector](https://www.npmjs.com/package/@asamuzakjp/dom-selector/v/6.8.1) | 6.8.1 | MIT |
| [@asamuzakjp/nwsapi](https://www.npmjs.com/package/@asamuzakjp/nwsapi/v/2.3.9) | 2.3.9 | MIT |
| [@babel/code-frame](https://www.npmjs.com/package/@babel/code-frame/v/7.29.20) | 7.29.20 | MIT |
| [@babel/compat-data](https://www.npmjs.com/package/@babel/compat-data/v/7.29.17) | 7.29.17 | MIT |
| [@babel/core](https://www.npmjs.com/package/@babel/core/v/7.29.21) | 7.29.21 | MIT |
| [@babel/generator](https://www.npmjs.com/package/@babel/generator/v/7.29.21) | 7.29.21 | MIT |
| [@babel/helper-compilation-targets](https://www.npmjs.com/package/@babel/helper-compilation-targets/v/7.29.17) | 7.29.17 | MIT |
| [@babel/helper-globals](https://www.npmjs.com/package/@babel/helper-globals/v/7.29.17) | 7.29.17 | MIT |
| [@babel/helper-module-imports](https://www.npmjs.com/package/@babel/helper-module-imports/v/7.29.17) | 7.29.17 | MIT |
| [@babel/helper-module-transforms](https://www.npmjs.com/package/@babel/helper-module-transforms/v/7.29.20) | 7.29.20 | MIT |
| [@babel/helper-plugin-utils](https://www.npmjs.com/package/@babel/helper-plugin-utils/v/7.29.17) | 7.29.17 | MIT |
| [@babel/helper-string-parser](https://www.npmjs.com/package/@babel/helper-string-parser/v/7.29.20) | 7.29.20 | MIT |
| [@babel/helper-validator-identifier](https://www.npmjs.com/package/@babel/helper-validator-identifier/v/7.29.20) | 7.29.20 | MIT |
| [@babel/helper-validator-option](https://www.npmjs.com/package/@babel/helper-validator-option/v/7.29.17) | 7.29.17 | MIT |
| [@babel/helpers](https://www.npmjs.com/package/@babel/helpers/v/7.29.20) | 7.29.20 | MIT |
| [@babel/parser](https://www.npmjs.com/package/@babel/parser/v/7.29.21) | 7.29.21 | MIT |
| [@babel/plugin-transform-react-jsx-self](https://www.npmjs.com/package/@babel/plugin-transform-react-jsx-self/v/7.29.7) | 7.29.7 | MIT |
| [@babel/plugin-transform-react-jsx-source](https://www.npmjs.com/package/@babel/plugin-transform-react-jsx-source/v/7.29.7) | 7.29.7 | MIT |
| [@babel/template](https://www.npmjs.com/package/@babel/template/v/7.29.17) | 7.29.17 | MIT |
| [@babel/traverse](https://www.npmjs.com/package/@babel/traverse/v/7.29.20) | 7.29.20 | MIT |
| [@babel/types](https://www.npmjs.com/package/@babel/types/v/7.29.20) | 7.29.20 | MIT |
| [@csstools/color-helpers](https://www.npmjs.com/package/@csstools/color-helpers/v/6.1.3) | 6.1.3 | MIT-0 |
| [@csstools/css-calc](https://www.npmjs.com/package/@csstools/css-calc/v/3.4.4) | 3.4.4 | MIT |
| [@csstools/css-color-parser](https://www.npmjs.com/package/@csstools/css-color-parser/v/4.2.8) | 4.2.8 | MIT |
| [@csstools/css-parser-algorithms](https://www.npmjs.com/package/@csstools/css-parser-algorithms/v/4.0.3) | 4.0.3 | MIT |
| [@csstools/css-syntax-patches-for-csstree](https://www.npmjs.com/package/@csstools/css-syntax-patches-for-csstree/v/1.1.17) | 1.1.17 | MIT-0 |
| [@csstools/css-tokenizer](https://www.npmjs.com/package/@csstools/css-tokenizer/v/4.0.3) | 4.0.3 | MIT |
| [@esbuild/win32-x64](https://www.npmjs.com/package/@esbuild/win32-x64/v/0.28.2) | 0.28.2 | MIT |
| [@exodus/bytes](https://www.npmjs.com/package/@exodus/bytes/v/1.16.0) | 1.16.0 | MIT |
| [@jridgewell/gen-mapping](https://www.npmjs.com/package/@jridgewell/gen-mapping/v/0.3.13) | 0.3.13 | MIT |
| [@jridgewell/remapping](https://www.npmjs.com/package/@jridgewell/remapping/v/2.3.5) | 2.3.5 | MIT |
| [@jridgewell/resolve-uri](https://www.npmjs.com/package/@jridgewell/resolve-uri/v/3.1.3) | 3.1.3 | MIT |
| [@jridgewell/sourcemap-codec](https://www.npmjs.com/package/@jridgewell/sourcemap-codec/v/1.6.0) | 1.6.0 | MIT |
| [@jridgewell/trace-mapping](https://www.npmjs.com/package/@jridgewell/trace-mapping/v/0.3.31) | 0.3.31 | MIT |
| [@rolldown/pluginutils](https://www.npmjs.com/package/@rolldown/pluginutils/v/1.0.0-rc.3) | 1.0.0-rc.3 | MIT |
| [@rollup/rollup-win32-x64-gnu](https://www.npmjs.com/package/@rollup/rollup-win32-x64-gnu/v/4.71.1) | 4.71.1 | MIT |
| [@rollup/rollup-win32-x64-msvc](https://www.npmjs.com/package/@rollup/rollup-win32-x64-msvc/v/4.71.1) | 4.71.1 | MIT |
| [@standard-schema/spec](https://www.npmjs.com/package/@standard-schema/spec/v/1.1.0) | 1.1.0 | MIT |
| [@types/babel__core](https://www.npmjs.com/package/@types/babel__core/v/7.20.5) | 7.20.5 | MIT |
| [@types/babel__generator](https://www.npmjs.com/package/@types/babel__generator/v/7.27.1) | 7.27.1 | MIT |
| [@types/babel__template](https://www.npmjs.com/package/@types/babel__template/v/7.4.4) | 7.4.4 | MIT |
| [@types/babel__traverse](https://www.npmjs.com/package/@types/babel__traverse/v/7.28.0) | 7.28.0 | MIT |
| [@types/chai](https://www.npmjs.com/package/@types/chai/v/5.2.3) | 5.2.3 | MIT |
| [@types/deep-eql](https://www.npmjs.com/package/@types/deep-eql/v/4.0.2) | 4.0.2 | MIT |
| [@types/estree](https://www.npmjs.com/package/@types/estree/v/1.0.11) | 1.0.11 | MIT |
| [@types/react-dom](https://www.npmjs.com/package/@types/react-dom/v/19.3.0) | 19.3.0 | MIT |
| [@types/react](https://www.npmjs.com/package/@types/react/v/19.3.4) | 19.3.4 | MIT |
| [@vitejs/plugin-react](https://www.npmjs.com/package/@vitejs/plugin-react/v/5.2.0) | 5.2.0 | MIT |
| [@vitest/expect](https://www.npmjs.com/package/@vitest/expect/v/4.1.12) | 4.1.12 | MIT |
| [@vitest/mocker](https://www.npmjs.com/package/@vitest/mocker/v/4.1.12) | 4.1.12 | MIT |
| [@vitest/pretty-format](https://www.npmjs.com/package/@vitest/pretty-format/v/4.1.12) | 4.1.12 | MIT |
| [@vitest/runner](https://www.npmjs.com/package/@vitest/runner/v/4.1.12) | 4.1.12 | MIT |
| [@vitest/snapshot](https://www.npmjs.com/package/@vitest/snapshot/v/4.1.12) | 4.1.12 | MIT |
| [@vitest/spy](https://www.npmjs.com/package/@vitest/spy/v/4.1.12) | 4.1.12 | MIT |
| [@vitest/utils](https://www.npmjs.com/package/@vitest/utils/v/4.1.12) | 4.1.12 | MIT |
| [agent-base](https://www.npmjs.com/package/agent-base/v/7.1.4) | 7.1.4 | MIT |
| [assertion-error](https://www.npmjs.com/package/assertion-error/v/2.0.1) | 2.0.1 | MIT |
| [baseline-browser-mapping](https://www.npmjs.com/package/baseline-browser-mapping/v/2.11.46) | 2.11.46 | Apache-2.0 |
| [bidi-js](https://www.npmjs.com/package/bidi-js/v/1.1.0) | 1.1.0 | MIT |
| [browserslist](https://www.npmjs.com/package/browserslist/v/4.30.0) | 4.30.0 | MIT |
| [caniuse-lite](https://www.npmjs.com/package/caniuse-lite/v/1.0.30001835) | 1.0.30001835 | CC-BY-4.0 |
| [chai](https://www.npmjs.com/package/chai/v/6.3.0) | 6.3.0 | MIT |
| [convert-source-map](https://www.npmjs.com/package/convert-source-map/v/2.0.0) | 2.0.0 | MIT |
| [css-tree](https://www.npmjs.com/package/css-tree/v/3.2.1) | 3.2.1 | MIT |
| [cssstyle](https://www.npmjs.com/package/cssstyle/v/5.3.7) | 5.3.7 | MIT |
| [csstype](https://www.npmjs.com/package/csstype/v/3.2.4) | 3.2.4 | MIT |
| [data-urls](https://www.npmjs.com/package/data-urls/v/6.0.1) | 6.0.1 | MIT |
| [debug](https://www.npmjs.com/package/debug/v/4.4.3) | 4.4.3 | MIT |
| [decimal.js](https://www.npmjs.com/package/decimal.js/v/10.6.0) | 10.6.0 | MIT |
| [electron-to-chromium](https://www.npmjs.com/package/electron-to-chromium/v/1.5.514) | 1.5.514 | ISC |
| [entities](https://www.npmjs.com/package/entities/v/9.0.0) | 9.0.0 | BSD-2-Clause |
| [es-module-lexer](https://www.npmjs.com/package/es-module-lexer/v/2.3.2) | 2.3.2 | MIT |
| [esbuild](https://www.npmjs.com/package/esbuild/v/0.28.2) | 0.28.2 | MIT |
| [escalade](https://www.npmjs.com/package/escalade/v/3.2.0) | 3.2.0 | MIT |
| [estree-walker](https://www.npmjs.com/package/estree-walker/v/3.0.3) | 3.0.3 | MIT |
| [expect-type](https://www.npmjs.com/package/expect-type/v/1.4.0) | 1.4.0 | Apache-2.0 |
| [fdir](https://www.npmjs.com/package/fdir/v/6.5.0) | 6.5.0 | MIT |
| [gensync](https://www.npmjs.com/package/gensync/v/1.0.0-beta.2) | 1.0.0-beta.2 | MIT |
| [html-encoding-sniffer](https://www.npmjs.com/package/html-encoding-sniffer/v/6.0.0) | 6.0.0 | MIT |
| [http-proxy-agent](https://www.npmjs.com/package/http-proxy-agent/v/7.0.2) | 7.0.2 | MIT |
| [https-proxy-agent](https://www.npmjs.com/package/https-proxy-agent/v/7.0.6) | 7.0.6 | MIT |
| [is-potential-custom-element-name](https://www.npmjs.com/package/is-potential-custom-element-name/v/1.0.1) | 1.0.1 | MIT |
| [js-tokens](https://www.npmjs.com/package/js-tokens/v/4.0.0) | 4.0.0 | MIT |
| [jsdom](https://www.npmjs.com/package/jsdom/v/27.4.0) | 27.4.0 | MIT |
| [jsesc](https://www.npmjs.com/package/jsesc/v/3.1.0) | 3.1.0 | MIT |
| [json5](https://www.npmjs.com/package/json5/v/2.2.3) | 2.2.3 | MIT |
| [lru-cache](https://www.npmjs.com/package/lru-cache/v/11.6.6) | 11.6.6 | BlueOak-1.0.0 |
| [lru-cache](https://www.npmjs.com/package/lru-cache/v/5.1.1) | 5.1.1 | ISC |
| [magic-string](https://www.npmjs.com/package/magic-string/v/0.30.21) | 0.30.21 | MIT |
| [mdn-data](https://www.npmjs.com/package/mdn-data/v/2.27.1) | 2.27.1 | CC0-1.0 |
| [ms](https://www.npmjs.com/package/ms/v/2.1.3) | 2.1.3 | MIT |
| [nanoid](https://www.npmjs.com/package/nanoid/v/3.3.20) | 3.3.20 | MIT |
| [node-releases](https://www.npmjs.com/package/node-releases/v/2.0.70) | 2.0.70 | MIT |
| [obug](https://www.npmjs.com/package/obug/v/2.2.1) | 2.2.1 | MIT |
| [parse5](https://www.npmjs.com/package/parse5/v/8.1.1) | 8.1.1 | MIT |
| [pathe](https://www.npmjs.com/package/pathe/v/2.0.3) | 2.0.3 | MIT |
| [picocolors](https://www.npmjs.com/package/picocolors/v/1.1.1) | 1.1.1 | ISC |
| [picomatch](https://www.npmjs.com/package/picomatch/v/4.0.7) | 4.0.7 | MIT |
| [postcss](https://www.npmjs.com/package/postcss/v/8.5.35) | 8.5.35 | MIT |
| [punycode](https://www.npmjs.com/package/punycode/v/2.3.1) | 2.3.1 | MIT |
| [react-dom](https://www.npmjs.com/package/react-dom/v/19.3.1) | 19.3.1 | MIT |
| [react-refresh](https://www.npmjs.com/package/react-refresh/v/0.18.0) | 0.18.0 | MIT |
| [react](https://www.npmjs.com/package/react/v/19.3.1) | 19.3.1 | MIT |
| [require-from-string](https://www.npmjs.com/package/require-from-string/v/2.0.2) | 2.0.2 | MIT |
| [rollup](https://www.npmjs.com/package/rollup/v/4.71.1) | 4.71.1 | MIT |
| [saxes](https://www.npmjs.com/package/saxes/v/6.0.0) | 6.0.0 | ISC |
| [scheduler](https://www.npmjs.com/package/scheduler/v/0.28.0) | 0.28.0 | MIT |
| [semver](https://www.npmjs.com/package/semver/v/6.3.2) | 6.3.2 | ISC |
| [siginfo](https://www.npmjs.com/package/siginfo/v/2.0.0) | 2.0.0 | ISC |
| [source-map-js](https://www.npmjs.com/package/source-map-js/v/1.3.0) | 1.3.0 | BSD-3-Clause |
| [stackback](https://www.npmjs.com/package/stackback/v/0.0.2) | 0.0.2 | MIT |
| [std-env](https://www.npmjs.com/package/std-env/v/4.3.0) | 4.3.0 | MIT |
| [symbol-tree](https://www.npmjs.com/package/symbol-tree/v/3.2.4) | 3.2.4 | MIT |
| [tinybench](https://www.npmjs.com/package/tinybench/v/2.9.0) | 2.9.0 | MIT |
| [tinyexec](https://www.npmjs.com/package/tinyexec/v/1.6.0) | 1.6.0 | MIT |
| [tinyglobby](https://www.npmjs.com/package/tinyglobby/v/0.2.17) | 0.2.17 | MIT |
| [tinyrainbow](https://www.npmjs.com/package/tinyrainbow/v/3.2.1) | 3.2.1 | MIT |
| [tldts-core](https://www.npmjs.com/package/tldts-core/v/7.6.10) | 7.6.10 | MIT |
| [tldts](https://www.npmjs.com/package/tldts/v/7.6.10) | 7.6.10 | MIT |
| [tough-cookie](https://www.npmjs.com/package/tough-cookie/v/6.1.1) | 6.1.1 | BSD-3-Clause |
| [tr46](https://www.npmjs.com/package/tr46/v/6.0.0) | 6.0.0 | MIT |
| [typescript](https://www.npmjs.com/package/typescript/v/5.9.3) | 5.9.3 | Apache-2.0 |
| [update-browserslist-db](https://www.npmjs.com/package/update-browserslist-db/v/1.4.0) | 1.4.0 | MIT |
| [vite](https://www.npmjs.com/package/vite/v/7.3.8) | 7.3.8 | MIT |
| [vitest](https://www.npmjs.com/package/vitest/v/4.1.12) | 4.1.12 | MIT |
| [w3c-xmlserializer](https://www.npmjs.com/package/w3c-xmlserializer/v/5.0.0) | 5.0.0 | MIT |
| [webidl-conversions](https://www.npmjs.com/package/webidl-conversions/v/8.0.1) | 8.0.1 | BSD-2-Clause |
| [whatwg-mimetype](https://www.npmjs.com/package/whatwg-mimetype/v/4.0.0) | 4.0.0 | MIT |
| [whatwg-mimetype](https://www.npmjs.com/package/whatwg-mimetype/v/5.0.0) | 5.0.0 | MIT |
| [whatwg-url](https://www.npmjs.com/package/whatwg-url/v/15.1.0) | 15.1.0 | MIT |
| [why-is-node-running](https://www.npmjs.com/package/why-is-node-running/v/2.3.0) | 2.3.0 | MIT |
| [ws](https://www.npmjs.com/package/ws/v/8.23.4) | 8.23.4 | MIT |
| [xml-name-validator](https://www.npmjs.com/package/xml-name-validator/v/5.0.0) | 5.0.0 | Apache-2.0 |
| [xmlchars](https://www.npmjs.com/package/xmlchars/v/2.2.0) | 2.2.0 | MIT |
| [yallist](https://www.npmjs.com/package/yallist/v/3.1.1) | 3.1.1 | ISC |
