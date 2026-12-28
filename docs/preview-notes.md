# Oh My Dev Company v0.6.0-alpha.4

**Windows x64 · 한국어 화면 · MIT**

[English](#english) · [설치 방법](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.4/README.ko.md#windows에서-실행하기) · [화면 둘러보기](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.4/docs/tour.md) · [변경 이력](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.4/CHANGELOG.md)

## 한국어

**최종 보고를 받은 뒤에도 같은 대화에서 질문하고 결과를 추가할 수 있습니다.** 이번 공개판에는 v0.6.0-alpha.2 이후의 업무 검토와 기술이사 대화 개선이 함께 들어 있습니다.

### 달라진 점

- **기술이사와 대화하기** — 프로젝트에서 기술이사 대화를 켜면 Enter로 질문하거나 결과를 공유할 수 있습니다. 이전 대화와 보고를 참고해 답하며, “프롬프트 주세요”라고 하면 검토하고 수정할 수 있는 지시문을 제안합니다. 실제 업무는 확인 후 시작합니다.
- **응답 확인하기** — 메시지를 먼저 저장하고 답변이 작성되는 과정을 보여 줍니다. 다른 업무를 보다가 돌아와도 상태를 확인할 수 있습니다. 응답을 중단하거나 실패한 요청을 직접 다시 시도할 수 있습니다.
- **댓글 선택해서 공유하기** — 이 PC에만 기록하려면 **전송 옵션 → 댓글로만 남기기**를 사용하세요. 이전 댓글은 자동 전송하지 않습니다. **기술이사에게 전달**로 선택한 본문을 공유할 수 있으며 기존 첨부 이미지는 제외됩니다.
- **보고서에 근거 추가하기** — 직접 확인한 결과를 알려 주고 **최종 보고 보완**을 누르세요. 보완안을 검토한 뒤 v2로 저장하면 이전 보고와 변경 근거가 남습니다.
- **업무 완료 결정하기** — 필요한 승인과 검사가 끝나면 보고가 **검토 대기**에 나타납니다. 대표가 **업무 완료**를 누르면 완료 목록으로 이동합니다. 완료 후에도 질문할 수 있고 **완료 취소**로 다시 검토할 수 있습니다.

[가상 설문 프로젝트의 기술이사 답변](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.4/docs/images/director-chat.jpg) · [보완된 보고서 v2](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.4/docs/images/report-v2.jpg)

### 설치와 업데이트

1. 기존 앱을 닫고 ZIP 버전의 데이터 폴더 `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`를 백업하세요. 기존에 보고만 받은 업무는 **검토 대기**에서 확인하세요.
2. **Assets**에서 **OMDC-0.6.0-alpha.4-windows-x64.zip**과 `.sha256`을 받고 체크섬을 확인하세요. ZIP 전체를 새 폴더에 풀고 **omdc.exe**를 실행하세요. 코드 서명이 없어 Windows 경고가 표시될 수 있습니다.
3. 로그인 없이 체험하려면 압축을 푼 폴더에서 `.\omdc.exe --demo`를 실행하세요. 실제 AI 대화는 지원되는 Codex 앱과 로그인이 필요하며 메시지와 관련 업무 맥락을 OpenAI에 보냅니다. 재시도를 포함해 계정 사용량이 발생할 수 있습니다. [전송 정보와 권한](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.4/SECURITY.md#know-what-leaves-the-pc)

## English

**Keep the conversation going after a final report.** This Windows x64 release combines the review and chat changes since v0.6.0-alpha.2. The interface is in Korean.

- **Talk to the director.** Enable AI conversation for a project and press Enter to ask about earlier work. Ask for a prompt to turn the discussion into an editable task draft. You decide when to start it.
- **Follow the reply.** OMDC saves the message first and shows progress as the director responds. Switch tasks, return to the conversation, cancel a reply or retry a failed request.
- **Choose which notes to share.** Use **전송 옵션 → 댓글로만 남기기** to keep a comment local. Existing notes stay private. Choose **기술이사에게 전달** to share one note's text without its previous attachments.
- **Keep the evidence.** Share results you verified yourself, select **최종 보고 보완** and review the proposal. Saving v2 preserves the original report alongside the new evidence.
- **Close tasks yourself.** After required approvals and checks, reports await your decision in **검토 대기**. Choose **업무 완료** to finish or **완료 취소** to reopen. You can still ask questions after closing the task.

### Install or upgrade

1. Close the previous app. If upgrading a ZIP installation, back up `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`. Look for previously reported tasks under **검토 대기**.
2. Download **OMDC-0.6.0-alpha.4-windows-x64.zip** and the matching `.sha256` file from **Assets**. Verify the checksum, extract the entire ZIP to a new folder and run **omdc.exe**. The executable is unsigned and Windows may display a warning.
3. Run `.\omdc.exe --demo` from the extracted folder to try a sample without signing in. Live conversations require a supported Codex installation and sign-in. Messages and relevant task context go to OpenAI. Requests and retries can count toward account usage. [Review data sharing](https://github.com/YoungsikMoon/oh-my-dev-company/blob/v0.6.0-alpha.4/SECURITY.md#know-what-leaves-the-pc).
