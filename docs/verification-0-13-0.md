# 0.13.0 대표실과 장애 복구 검증

Windows x64와 Node 24.13.1에서 소유한 임시 SQLite·Git 저장소와 별도 브라우저 프로필을 사용했습니다. [사용 안내](owner.md) · 미공개

| 검사 | 결과 |
| --- | --- |
| 대표실, 초안, 대화, 보고, 백업·완료·실행 복구 12개 테스트 파일 | 103 통과, 실패·제외 0 |
| Rust와 네이티브 HTTP | Rust 98 통과, 실패 0, 별도 실계정·원격 3 제외. HTTP 등 7 통과 |
| 실제 임시 데모 | 대표실에서 최종 보고 이동, 보고 6개 항목과 세부 증거, 업무 지시와 댓글·답글 복원, 위치 변경과 중복 전송 방지, 목표 지시, CLI·MCP |
| Node 가상 업무 13건 | 최근 회차와 담당자, 지연, 실패, 승인, 필터·페이지, 390px 화면과 이전 위치 복귀 |
| 개발 검사 | 타입, 버전, 포맷, 웹 빌드, Rust 포맷 및 Clippy |

## 재현 방법

빌드한 뒤 다음 명령을 실행합니다. 모든 테스트는 QA 실행기의 임시 폴더에서 실행합니다.

```powershell
npm.cmd run qa -- --test tests/owner-recovery.test.ts tests/owner-drafts.test.ts tests/completion.test.ts tests/live-slots.test.ts tests/codex.test.ts tests/backup.test.ts tests/owner.test.ts tests/owner-drafts-web.test.ts tests/director-api.test.ts tests/director-model.test.ts tests/chat-intent.test.ts tests/result-data.test.ts
npm.cmd run native:check
npm.cmd run native:test
npm.cmd run qa -- scripts/inbox-ui-verify.mjs
npm.cmd run qa -- scripts/inbox-ui-verify.mjs --node
npm.cmd run qa -- scripts/draft-ui-verify.mjs
npm.cmd run qa -- scripts/goal-ui-verify.mjs
npm.cmd run qa -- scripts/agent-verify.mjs
```

## 발견하고 수정한 사례

- Rust SQLite에서 대표실의 중첩 항목이 누락되어 JSON과 순서를 명시했습니다. 지연·원격 중단과 승인 대기의 다음 동작도 구분했습니다.
- 지시 위치 이동과 응답 유실이 겹치면 다른 작성란에 과거 입력이 남을 수 있었습니다. 위치와 접수 정보를 함께 확인합니다. 같은 키의 다른 채널 접수나 보고 보완으로 초안이 지워지지 않습니다.
- SQLite WAL 기록 중 테스트 프로세스를 강제 종료했습니다. 접수된 업무 1건, 미확인 초안, 미커밋 내용의 롤백과 참조 무결성을 확인했습니다. DB 잠금은 해제 후 재시도합니다.
- 원격 푸시와 CI는 로컬 bare 저장소, 합성 응답, 저장 후 재개한 확인 단계에서 검증했습니다. 같은 커밋·이전 실행 번호·시도 횟수가 유지되며 원격 대조 전 변경을 반복하지 않습니다. 연결 유실과 권한·동시성 제한은 별도 회귀 검사로 확인했습니다.

## 한계

실제 PC 전원 차단, 외부 GitHub 푸시, 인터넷 단절과 복구, 모든 인증정보 형식 식별을 검증하지 않았습니다. 기술이사 의도 분류는 고정 응답과 계약 검사입니다. 별도 계정의 실제 모델 분류 정확도는 미측정입니다. 저장 확인 전 입력이나 첨부파일은 복구를 보장하지 않습니다.
