//! The native API and the worker share Korean diagnostics in old records.
//! Match only exact, authored diagnostics for presentation. Decisions, retries,
//! Git approvals and external API codes continue to use their original fields.
use crate::{Error, UNKNOWN};
use serde_json::{Value, json};

#[rustfmt::skip]
const MESSAGES: &[(&str, &str, &str)] = &[
    ("DEMO_CODEX_DISABLED","테스트 모드에서는 Codex 연결과 실행, 원본 반영을 사용할 수 없습니다.","Demo mode cannot connect to Codex, run live tasks or apply changes to the original."),
    ("ACCOUNT_BUSY","계정 변경, 기술이사 대화 또는 스킬 실행이 진행 중입니다.","An account change, AI Director conversation or skill run is in progress."),
    ("SHUTTING_DOWN","앱을 종료하는 중입니다. 다시 열어 주세요.","The app is shutting down. Open it again."),
    ("CONNECTION_BUSY","연결 확인이 진행 중입니다.","A connection check is already running."),
    ("PICKER_OPEN","선택 창이 이미 열려 있습니다.","The selection dialog is already open."),
    ("SETTINGS_BUSY","다른 창에서 업무를 등록하거나 AI 설정을 변경하고 있습니다.","Another window is creating a task or changing AI settings."),
    ("ITEM_MISSING","요청한 항목을 찾을 수 없습니다.","The requested item was not found."),
    ("RUNNER_REQUIRED","실제 실행에는 Codex 실행기가 필요합니다.","Live tasks require the Codex runner."),
    ("KEY_REQUIRED","요청 키가 필요합니다.","A request key is required."),
    ("KEY_CONFLICT","이 요청 키로 이미 다른 요청이 처리되었습니다.","A different request has already used this key."),
    ("KEY_USED","이미 사용한 요청 키입니다.","This request key has already been used."),
    ("ATTACHMENT_EXPIRED","첨부 자료가 만료되었거나 다른 대화에 속합니다. 다시 첨부하세요.","The attachment expired or belongs to another conversation. Attach it again."),
    ("REQUEST_STALE","이미 처리가 끝났거나 변경된 요청입니다. 대화를 확인해 주세요.","This request was already handled or changed. Check the conversation."),
    ("TASK_CHANGED","업무 상태가 변경되었거나 처리를 마치지 않았습니다. 최신 최종 보고를 확인해 주세요.","The task changed or is still running. Check the latest final report."),
    ("OWNER_REOPEN_REQUIRED","대표가 업무를 직접 재개하거나 자동 보완 설정을 확인해 주세요.","The owner must reopen the task or check the automatic revision setting."),
    ("ROUND_CHANGED","회차가 변경되었습니다. 최신 종료 보고에서 추가 지시를 시작해 주세요.","The round changed. Start a follow-up from the latest closing report."),
    ("CONVERSATION_CHANGED","대화가 변경됐습니다. 최신 메시지를 확인한 뒤 다시 보내세요.","The conversation changed. Read the latest message before sending again."),
    ("GOAL_BLOCKED","목표가 일시정지 상태이거나 추가 회차 한도에 도달했습니다. 목표를 확인하세요.","The goal is paused or has reached its round limit. Check the goal."),
    ("ROUND_CLOSED","이미 종료된 회차입니다.","This round has already ended."),
    ("LIVE_CANCEL_REQUIRED","실제 실행은 Codex 실행기에서 중단해 주세요.","Stop a live task in the Codex runner."),
    ("ROUND_ORDER_MISMATCH","회차 순번이 일치하지 않습니다.","The round numbers do not match."),
    ("ROUND_REPORT_MISMATCH","회차 종료와 보고가 일치하지 않습니다.","The report does not match the closed round."),
    ("TASK_REFERENCE_MISSING","이전 업무의 연결을 확인할 수 없습니다.","Could not verify the previous task link."),
    ("CHANNEL_REFERENCE_MISSING","기존 채널과 업무의 연결을 확인할 수 없습니다.","Could not verify the previous channel and task links."),
    ("DRAFT_INVALID","초안의 위치나 입력 내용을 확인하세요.","Check the draft location and content."),
    ("DRAFT_CHANGED","다른 창에서 초안이 변경됐습니다. 저장본을 확인하세요.","Another window changed this draft. Check the saved copy."),
    ("DRAFT_SENSITIVE","인증정보로 보이는 내용은 임시 저장하지 않습니다.","Drafts containing possible credentials cannot be saved."),
    ("DRAFT_LOCATION","초안을 작성한 위치를 확인하세요.","Check where the draft was created."),
    ("TARGET_INCOMPLETE","대상 정보가 누락되었습니다. 다시 확인하세요.","Target information is missing. Check the target again."),
    ("DEMO_REMOTE_DISABLED","체험 모드에서는 외부 저장소에 연결할 수 없습니다.","Demo mode cannot connect to external repositories."),
    ("PROJECT_INACTIVE","사용 중인 프로젝트를 선택하세요.","Choose an active project."),
    ("GITHUB_BUSY","이 프로젝트의 GitHub 반영이 진행 중입니다.","GitHub delivery is already running for this project."),
    ("CONNECTION_INVALID","연결 여부를 확인하세요.","Check the connection setting."),
    ("SETTINGS_REOPEN","설정을 다시 여세요.","Reopen settings."),
    ("TARGET_DUPLICATE","동일한 저장소와 브랜치를 여러 번 등록할 수 없습니다.","The same repository and branch cannot be added twice."),
    ("PROJECT_CHANGED","프로젝트 설정이 변경되었습니다. 다시 여세요.","Project settings changed. Reopen them."),
    ("TASK_MISSING","업무를 찾을 수 없습니다.","Task not found."),
    ("LATEST_REPORT_REQUIRED","최신 개발 보고만 승인할 수 있습니다.","Only the latest development report can be approved."),
    ("GITHUB_NOT_CONNECTED","프로젝트에서 GitHub 연결을 먼저 확인하세요.","Check the GitHub connection in project settings."),
    ("GITHUB_POLICY_REVIEW","GitHub 정책이나 워크플로 변경은 PR에서 별도로 검토하세요.","Review changes to GitHub policies or workflows separately in a pull request."),
    ("COMMIT_UNVERIFIED","커밋을 확인할 수 없습니다.","Could not verify the commit."),
    ("GITHUB_CONNECTION_CHANGED","계정·원격·워크플로가 변경되었습니다. 연결 설정을 다시 확인하세요.","The account, remote or workflow changed. Check the connection settings."),
    ("BRANCH_PROTECTED","보호된 브랜치입니다. 별도 브랜치에서 PR을 만들고 필수 검사를 완료하세요.","This branch is protected. Open a pull request from another branch and complete the required checks."),
    ("REMOTE_CHANGED","원격 커밋이 기준과 다릅니다. 최신 원격에서 변경을 다시 검증하세요.","The remote commit differs from the baseline. Revalidate your changes against the latest remote commit."),
    ("ORIGINAL_CHANGED","원본 브랜치 또는 커밋이 변경되었습니다. 검토 내용을 확인하세요.","The original branch or commit changed. Review the changes."),
    ("GITHUB_LINK_INVALID","기록된 GitHub 링크만 열 수 있습니다.","Only recorded GitHub links can be opened."),
    ("CI_PREAPPROVAL_DENIED","이 범위에서는 CI 보완 작업을 미리 승인할 수 없습니다.","CI repairs cannot be preapproved in this scope."),
    ("APPROVAL_SCOPE_CHANGED","승인 당시의 대상·권한과 다릅니다. 새로 검토하세요.","The target or permissions changed after approval. Review them again."),
    ("GITHUB_ACTION_INVALID","지원하지 않는 GitHub 작업입니다.","Unsupported GitHub action."),
    ("TARGET_MISSING","대상을 찾을 수 없습니다.","Target not found."),
    ("REQUEST_MALFORMED","요청 형식을 확인해 주세요.","Check the request format."),
    ("LOCAL_ADDRESS_REQUIRED","이 PC에서 실행한 대표실 주소로 접속해 주세요.","Connect to the office address on this PC."),
    ("OFFICE_REQUIRED","대표실에서 다시 시도해 주세요.","Try again from the office."),
    ("SESSION_EXPIRED","연결이 만료됐습니다. 대표실에 다시 연결해 주세요.","Your session expired. Reconnect to the office."),
    ("REQUEST_TIMEOUT","요청 시간이 초과되었습니다.","The request timed out."),
    ("REQUEST_SIZE","요청 크기를 확인해 주세요.","Check the request size."),
    ("REQUEST_NUMBER","요청 번호가 올바르지 않습니다.","Invalid request number."),
    ("INSTRUCTION_INVALID","기술이사에게 보낼 지시 내용을 확인해 주세요.","Check the instructions for the AI Director."),
    ("DIRECTOR_SETTINGS","기술이사 대화 설정을 확인해 주세요.","Check the AI Director conversation settings."),
    ("RUNNER_STOPPED","실행기가 중단되었습니다. 대표실을 다시 시작하고 기존 업무 상태를 확인해 주세요.","The runner stopped. Restart the office and check the existing task status."),
    ("DIRECTOR_REQUEST","기술이사에게 보낼 요청을 확인해 주세요.","Check the request for the AI Director."),
    ("REQUEST_FIELDS","요청 항목을 확인해 주세요.","Check the request fields."),
    ("INVALID_TEXT","필수 항목 또는 글자 수를 확인해 주세요.","Fill in the required field and check the character limit."),
    ("NUMBER_RANGE","숫자 범위를 확인해 주세요.","Check the allowed number range."),
    ("INVALID_MODE","업무 유형을 선택해 주세요.","Choose a task mode."),
    ("INVALID_WORKFLOW","업무 유형을 확인해 주세요.","Check the workflow type."),
    ("DEMO_LIVE_DISABLED","테스트 모드에서는 실제 업무를 실행할 수 없습니다.","Live tasks cannot run in demo mode."),
    ("CODEX_REQUIRED","프로젝트 설정에서 Codex 연결을 확인하고 업무를 다시 지시해 주세요.","Check your Codex connection in project settings before requesting the task again."),
    ("RUN_LIMIT","업무 실행 한도를 확인해 주세요.","Check the task execution limit."),
    ("OFFICE_QUERY_INVALID","대표실 조회 조건을 확인해 주세요.","Check the office filters."),
    ("ACTIVE_PROJECT_MISSING","활성 프로젝트를 찾을 수 없습니다.","Active project not found."),
    ("ITEM_NOT_FOUND","항목을 찾을 수 없습니다.","Item not found."),
    ("CONTENT_REQUIRED","필수 내용과 글자 수를 확인해 주세요.","Check the required content and character limit."),
    ("ENABLED_INVALID","사용 여부를 확인해 주세요.","Check whether this item is enabled."),
    ("ICON_REQUIRED","아이콘을 선택해 주세요.","Choose an icon."),
    ("COLOR_INVALID","색상을 확인해 주세요.","Check the color."),
    ("WORKSPACE_DISABLED","보관 또는 사용 중지된 업무 공간입니다. 설정에서 복원해 주세요.","This workspace is archived or disabled. Restore it in settings."),
    ("DIRECTOR_REQUIRED","기술이사는 활성 상태로 유지하고 상급자를 두지 않습니다.","Keep the AI Director active with no manager."),
    ("MANAGER_REQUIRED","상위 책임자를 선택해 주세요.","Choose a manager."),
    ("MANAGER_CYCLE","본인 또는 하위 직원에게 보고할 수 없습니다.","An employee cannot report to themselves or a subordinate."),
    ("SKILL_LIMIT","스킬은 20개까지 설정할 수 있습니다.","Select up to 20 skills."),
    ("MOVE_CHANNEL_REQUIRED","채널 위치는 이동 메뉴에서 변경해 주세요.","Use Move to change the channel location."),
    ("DOMAIN_REQUIRED","채널이 속할 도메인을 선택해 주세요.","Choose a domain for this channel."),
    ("DOMAIN_ARCHIVED","보관된 도메인입니다. 복원한 뒤 변경해 주세요.","Restore the archived domain before changing it."),
    ("CHANNEL_DUPLICATE","같은 이름의 채널이 있습니다. 보관된 채널도 확인해 주세요.","A channel already uses this name. Check archived channels too."),
    ("LAST_CHANNEL","사용 중인 채널을 하나 이상 남겨 주세요.","Keep at least one active channel."),
    ("CHANNEL_BUSY","진행 중인 업무가 있는 채널은 닫을 수 없습니다.","A channel with active tasks cannot be closed."),
    ("CHANNEL_ORDER","현재 프로젝트의 모든 채널을 한 번씩 선택해 주세요.","Select each channel in this project exactly once."),
    ("PROJECT_DUPLICATE","같은 이름의 프로젝트가 있습니다.","A project already uses this name."),
    ("PROJECT_FOLDER","읽을 수 있는 로컬 프로젝트 폴더를 선택해 주세요.","Choose a readable local project folder."),
    ("PRESETS_INVALID","기본 채널을 하나 이상 중복 없이 선택해 주세요.","Choose at least one default channel and remove duplicates."),
    ("PROJECT_OVERLAP","등록한 프로젝트와 폴더가 겹치거나 같은 Git 저장소를 사용합니다.","This folder overlaps an existing project or uses the same Git repository."),
    ("VERSION_REQUIRED","설정 버전이 필요합니다.","A settings version is required."),
    ("SETTINGS_CHANGED","다른 창에서 설정이 바뀌었습니다. 최신 내용을 확인해 주세요.","Another window changed the settings. Check the latest values."),
    ("ARCHIVE_REQUIRED","보관함에 있는 프로젝트만 영구 삭제할 수 있습니다.","Only archived projects can be permanently deleted."),
    ("PROJECT_CONFIRMATION","프로젝트 이름을 정확히 입력해 주세요.","Enter the exact project name."),
    ("DELETE_BUSY","진행 중인 업무가 있는 프로젝트는 삭제할 수 없습니다.","A project with active tasks cannot be deleted."),
    ("PROJECT_ARCHIVED","보관된 프로젝트입니다. 복원한 뒤 변경해 주세요.","Restore the archived project before changing it."),
    ("ARCHIVE_BUSY","진행 중인 업무가 있는 프로젝트는 보관할 수 없습니다.","A project with active tasks cannot be archived."),
    ("PROJECT_DELETED","영구 삭제된 프로젝트의 요청입니다.","The project for this request was permanently deleted."),
    ("SETTINGS_KEY_CONFLICT","같은 요청 키에 다른 설정이 전달됐습니다.","This request key was used for different settings."),
    ("PROJECT_MISSING","프로젝트를 찾지 못했습니다.","Project not found."),
    ("FILTER_STATE","목록 상태를 확인해 주세요.","Check the status filter."),
    ("FILTER_ORDER","목록 정렬을 확인해 주세요.","Check the sort order."),
    ("FILTER_SCOPE","목록 범위를 확인해 주세요.","Check the list scope."),
    ("DOMAIN_PROJECT_REQUIRED","도메인이 속한 프로젝트를 지정해 주세요.","Select the project that owns this domain."),
    ("CHANNEL_PROJECT_REQUIRED","채널이 속한 프로젝트를 지정해 주세요.","Select the project that owns this channel."),
    ("ROUND_RANGE","조회할 회차 시점을 확인해 주세요.","Check the requested round range."),
    ("ROUND_HISTORY","회차 기록을 확인할 수 없습니다.","Could not verify the round history."),
    ("OPEN_GITHUB_FAILED","기본 브라우저에서 GitHub 페이지를 열 수 없습니다.","Could not open GitHub in the default browser."),
    ("DIRECTOR_INACTIVE","업무를 배정할 기술이사를 활성화해 주세요.","Enable the AI Director to assign work."),
    ("QA_INACTIVE","독립 검토를 맡을 품질 검증 담당자를 활성화해 주세요.","Enable a QA engineer to perform independent reviews."),
    ("CREDENTIAL_MANAGER","Windows 자격 증명 관리자에 연결할 수 없습니다.","Could not connect to Windows Credential Manager."),
    ("CODEX_CONFIG_CONFLICT","Codex의 기존 설정이나 직접 변경한 파일을 보호하기 위해 중단했습니다. 경로와 등록 내용을 확인하세요.","Setup stopped to protect existing Codex settings or edited files. Check the path and registrations."),
    ("CLI_PATH","OMDC CLI 설치 경로를 확인하세요.","Check the OMDC CLI installation path."),
    ("DESKTOP_REQUIRED","데스크톱 일반 모드에서 연결해 주세요.","Connect from the desktop app in normal mode."),
    ("REQUEST_ID_INVALID","8~120자의 고유한 --request-id를 사용하세요.","Use a unique --request-id with 8 to 120 characters."),
    ("CHANNEL_MISMATCH","도메인과 채널이 일치하는지 확인하고 채널 ID를 지정하세요.","Check the domain and channel, then specify the channel ID."),
    ("INPUT_SENSITIVE","인증 정보나 로컬 절대 경로를 제외하고 다시 작성하세요.","Remove credentials and absolute local paths from the request."),
    ("REQUEST_ID_CONFLICT","이미 다른 요청에 사용한 요청 ID입니다.","Another request already used this request ID."),
    ("REQUEST_UNCERTAIN","처리 중이거나 결과를 확인할 수 없습니다. 실행을 반복하지 말고 기존 업무를 확인하세요.","This request is pending or its result is uncertain. Check the existing task before repeating any action."),
    ("REVISION_REQUIRED","최신 업무 요약을 확인하고 --revision을 지정하세요.","Read the current task brief and provide --revision."),
    ("OWNER_FOLLOWUP_REQUIRED","완료한 업무나 자동 보완이 켜진 업무는 대표가 앱에서 다음 지시를 확인해 주세요.","For completed tasks or automatic revisions, the owner must confirm the next instruction in the app."),
    ("GOAL_PAUSED","대표가 목표를 일시정지했습니다. 앱에서 재개한 뒤 지시하세요.","The owner paused the goal. Resume it in the app before sending instructions."),
    ("GOAL_LIMIT","목표 실행 한도에 도달했습니다. 대표가 앱에서 결과를 검토해 주세요.","The goal reached its run limit. The owner must review the result in the app."),
    ("DOMAIN_ID_INVALID","해당 프로젝트의 도메인 ID를 확인하세요.","Check the domain ID for this project."),
    ("TURNS_LIMIT","프로젝트의 자동 실행 한도를 확인하세요. --turns를 생략하면 설정된 한도를 사용합니다.","Check the project's automatic run limit. Omit --turns to use the configured limit."),
    ("OUTPUT_REDACTED","민감한 내용이 포함될 수 있어 결과를 숨겼습니다. 실행을 반복하지 말고 앱에서 확인하세요.","The result may contain sensitive information. Check it in the app without repeating the operation."),
    ("DEMO_DIRECTOR_DISABLED","테스트 모드에서는 AI 기술이사에게 전송할 수 없습니다.","Demo mode cannot send messages to the AI Director."),
    ("DIRECTOR_CANCELLED","기술이사와의 대화를 취소했습니다.","The AI Director conversation was cancelled."),
    ("APP_CLOSING","앱을 종료하는 중입니다.","The app is closing."),
    ("DIRECTOR_TIMEOUT","응답 시간이 길어 기술이사 요청을 중단했습니다.","The AI Director request stopped after waiting too long."),
    ("ACTIONS_INCOMPLETE","Actions 실행 목록이 불완전합니다.","The Actions run list is incomplete."),
    ("CHECK_TARGET_MISMATCH","실행과 검사 대상이 일치하지 않습니다.","The run does not match the check target."),
    ("PUSH_TIMEOUT","푸시 시간 초과","Push timed out."),
    ("CI_TIMEOUT","CI 시간 초과","CI timed out."),
    ("APPROVAL_CHANGED","승인 대상이 변경되었습니다. 최신 보고를 확인하세요.","The approval target changed. Review the latest report."),
    ("DELIVERY_COMPLETED","이미 완료한 반영입니다.","This delivery has already completed."),
    ("DELIVERY_LIMIT","반영 재시도 한도에 도달했습니다. 새 업무에서 다시 검토하세요.","The delivery retry limit was reached. Review the changes in a new task."),
    ("RECONCILIATION_STARTED","이미 원격 대조를 시작했거나 상태가 변경되었습니다.","Remote reconciliation already started or the status changed."),
    ("DELIVERY_CHANGED","승인 후 프로젝트 설정이나 업무가 변경되었습니다. 최신 보고를 다시 검토하세요.","Project settings or the task changed after approval. Review the latest report."),
    ("DELIVERY_CLAIMED","다른 처리기가 먼저 진행했습니다.","Another worker already claimed this delivery."),
    ("PREVIOUS_TARGET_CHANGED","앞서 검증한 원격 브랜치가 변경되어 다음 대상 반영을 중단했습니다.","A previously verified remote branch changed. Delivery to the next target stopped."),
    ("APPROVED_COMMIT_MISMATCH","승인한 원본 또는 커밋과 일치하지 않습니다.","The original or commit differs from the approved one."),
    ("APPROVED_REMOTE_CHANGED","계정, 원격 커밋 또는 대상이 승인 후 변경되었습니다.","The account, remote commit or target changed after approval."),
    ("SOURCE_CHANGED","원본 브랜치나 커밋이 변경되었습니다.","The original branch or commit changed."),
    ("SOURCE_APPROVAL","원본 승인을 확인하세요.","Check approval to apply changes to the original."),
    ("POST_APPLY_CHANGED","원본 반영 후 대상이 변경되었습니다. GitHub 반영을 중단합니다.","The target changed after applying the local changes. GitHub delivery stopped."),
    ("SOURCE_VERIFY","원본 반영 결과를 재확인하세요.","Recheck the result of applying changes to the original."),
    ("REMOTE_UNSAFE","인증 정보가 없는 github.com 원격만 연결할 수 있습니다.","Use a github.com remote URL without embedded credentials."),
    ("REPOSITORY_NAME","GitHub 저장소 이름을 확인하세요.","Check the GitHub repository name."),
    ("TARGET_COUNT","반영할 대상을 1~4개 지정하세요.","Select one to four delivery targets."),
    ("TARGET_INVALID","원격 이름, 대상 브랜치, 워크플로 파일과 배포 설정을 확인하세요.","Check the remote name, branch, workflow file and deployment settings."),
    ("CHECK_NAME_INVALID","필수 검사 이름을 확인하세요.","Check the required check names."),
    ("CHECK_LIMIT","필수 검사는 Actions 작업 이름으로 24개까지 지정하세요.","Specify up to 24 required checks by Actions job name."),
    ("GITHUB_TOOLS","Git과 GitHub CLI(gh)를 설치하고 GitHub에 로그인하세요.","Install Git and GitHub CLI (gh), then sign in to GitHub."),
    ("GITHUB_TIMEOUT","GitHub 응답이 지연됩니다. 연결과 원격 커밋을 확인하세요.","GitHub is slow to respond. Check the connection and remote commit."),
    ("LOCAL_GH_DISABLED","로컬 검증에서는 gh를 사용할 수 없습니다.","Local validation cannot use gh."),
    ("GITHUB_UNAVAILABLE","GitHub 응답을 확인할 수 없습니다.","Could not verify the GitHub response."),
    ("GIT_FOLDER","일반 로컬 Git 프로젝트에서만 반영할 수 있습니다.","Delivery requires a regular local Git project."),
    ("REMOTE_URL_INVALID","원격 주소 형식을 확인하세요.","Check the remote URL format."),
    ("REMOTE_NAME_INVALID","Git 원격 이름을 확인하세요.","Check the Git remote name."),
    ("REMOTE_CONFIG_UNSAFE","별도 푸시 주소, URL 재작성 또는 외부 Git 설정이 있는 프로젝트는 직접 확인하세요.","Review the separate push URL, URL rewrites or external Git settings manually."),
    ("WORKTREE_DIRTY","변경 파일이 없는 로컬 브랜치에서만 반영할 수 있습니다.","Delivery requires a local branch with no uncommitted changes."),
    ("REPOSITORY_PERMISSION","해당 GitHub 저장소의 쓰기 권한과 소유자를 확인하세요.","Check write access and ownership for this GitHub repository."),
    ("WORKFLOW_INACTIVE","대상 브랜치와 활성화된 Actions 워크플로를 확인하세요.","Check the target branch and enabled Actions workflow."),
    ("REMOTE_RECHECK","원격 브랜치 상태를 다시 확인하세요.","Check the remote branch status again."),
    ("REMOTE_MISMATCH","승인한 GitHub 대상과 일치하지 않습니다.","The GitHub target differs from the approved one."),
    ("PUSH_SCOPE","푸시 범위를 확인하세요.","Check the push range."),
    ("UNAPPROVED_COMMIT","승인되지 않은 커밋이 포함되어 있습니다.","This push contains an unapproved commit."),
    ("GOAL_FORMAT","첫 줄에 목표, 다음 줄에 완료 기준을 하나씩 1~6개 적으세요. 한도는 1~5회입니다.","Write the goal on the first line, followed by 1–6 acceptance criteria, one per line. Set a budget of 1–5 rounds."),
    ("REMOTE_TRANSIENT","일시적인 원격 조회 실패","Temporary remote lookup failure."),
    ("COMMAND_INVALID","명령과 옵션을 확인하세요.","Check the command and its options."),
    ("ACCESS_DENIED","해당 프로젝트 또는 작업에 대한 접근 권한이 없습니다.","No access to this project or action."),
    ("ACCESS_STALE","업무 또는 설정이 변경되었습니다. 최신 상태를 확인하세요.","The task or settings changed. Check the current state."),
    ("ACCESS_REQUIRED","전역 설정에서 외부 AI 연결과 접근 키를 확인하세요.","Check the external AI connection and access key in global settings."),
    ("QUERY_INVALID","조회 대상, 회차 또는 페이지 범위를 확인해 주세요.","Check the target, round or page range."),
    ("SCOPE_NOT_FOUND","허용된 범위에서 대상을 찾을 수 없습니다.","Target not found within the allowed scope."),
    ("REVISION_STALE","현재 버전과 맞지 않습니다. 업무 요약에서 회차와 순번을 확인하세요.","The revision is stale. Check the round and sequence in the task brief."),
    ("TARGET_AMBIGUOUS","대상이 여러 개입니다. 프로젝트와 정확한 ID를 지정하세요.","Multiple matches. Specify the project and exact ID."),
    ("READ_UNSUPPORTED","지원하지 않는 조회 명령입니다.","Unsupported read operation."),
    ("REQUEST_HANDLED","이미 처리한 요청입니다. 업무 상태와 오류를 확인하세요.","This request has been processed. Check the task status and any errors."),
    ("DAILY_LIMIT_LOW","일일 팀 호출 한도에서 독립 QA까지 필요한 3회가 부족합니다. 앱에서 남은 한도와 진행 중인 업무를 확인하세요.","Fewer than three team calls remain for today's work including independent QA. Check usage and active tasks in the app."),
    ("DAILY_LIMIT_REDUCED","일일 팀 호출 잔량으로 이번 업무의 호출 한도가 줄어들 수 있습니다. 앱에서 남은 한도를 확인하세요.","The daily team budget may reduce this task's call limit. Check the remaining allowance in the app."),
    ("DAILY_LIMIT_WARNING","일일 팀 호출 한도의 80% 이상을 사용했습니다. 한국 시간 0시에 초기화합니다.","At least 80% of the daily team budget is used. It resets at midnight in Korea."),
    ("PLAN_REVIEW","의논 결과를 확인하세요.","Review the discussion result."),
    ("REQUEST_INVALID","요청을 확인해 주세요.","Check the request."),
];

impl Error {
    pub(crate) fn with_params(mut self, params: Value) -> Self {
        self.params = Some(Box::new(params));
        self
    }

    // 5xx must never return SQLite details, paths, tokens or worker output,
    // even through the optional original diagnostic or parameter fields.
    pub(crate) fn payload(&self, language: &str) -> Value {
        if !(400..500).contains(&self.status) {
            let message = if language == "en" {
                "The result is unknown. Check the existing request before trying again."
            } else {
                UNKNOWN
            };
            let code = if self.status == 503 {
                "SERVICE_BUSY"
            } else {
                "RESULT_UNKNOWN"
            };
            return json!({"code":code,"params":{},"message":message,"diagnostic":UNKNOWN});
        }
        let original = self.message.as_str();
        let (id,english)=MESSAGES.iter().find(|(_,ko,_)| *ko==original)
            .map(|&(code,_,en)|(code,en))
            .unwrap_or_else(||match self.status {
                400=>("HTTP_400","Check the request format."),
                401=>("HTTP_401","Reconnect to the office and try again."),
                403=>("HTTP_403","This action is not allowed. Check your permissions."),
                404=>("HTTP_404","The requested item was not found."),
                409=>("HTTP_409","The request could not be completed. Review the latest state before trying again."),
                413=>("HTTP_413","Reduce the request size or use --limit, --fields or --max-bytes to narrow the output."),
                422=>("HTTP_422","Check the request fields and try again."),
                _=>("REQUEST_FAILED","Could not complete the request."),
            });
        let params = self.params.as_deref().cloned().unwrap_or_else(|| json!({}));
        let message = if language == "en" {
            match id {
                "NUMBER_RANGE" if params["min"].is_i64() && params["max"].is_i64() => format!(
                    "Enter a number from {} to {}.",
                    params["min"], params["max"]
                ),
                "INVALID_TEXT" if params["max"].is_u64() => format!(
                    "Fill in this field using up to {} characters.",
                    params["max"]
                ),
                _ if id.starts_with("HTTP_")
                    && !original.chars().any(|c| ('가'..='힣').contains(&c)) =>
                {
                    original.to_owned()
                }
                _ => english.to_owned(),
            }
        } else {
            original.to_owned()
        };
        json!({"code":id, "params":params,"message":message,"diagnostic":original})
    }

    pub(crate) fn public_message(&self, language: &str) -> String {
        self.payload(language)["message"]
            .as_str()
            .unwrap_or(UNKNOWN)
            .to_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    #[test]
    fn codes_and_diagnostics_are_distinct_and_language_independent() {
        let mut ids = HashSet::new();
        let mut messages = HashSet::new();
        for &(code, ko, en) in MESSAGES {
            assert!(ids.insert(code) && messages.insert(ko), "{code}");
            assert!(
                !en.is_empty() && !en.chars().any(|c| ('가'..='힣').contains(&c)),
                "{code}"
            );
            let error = Error::new(409, ko);
            assert_eq!(error.payload("ko")["code"], code);
            assert_eq!(error.payload("en")["code"], code);
            assert_eq!(error.payload("en")["message"], en);
        }
        let error = crate::input::number(&json!(50), 1, 6).unwrap_err();
        assert_eq!(
            error.payload("en"),
            json!({
                "code":"NUMBER_RANGE","message":"Enter a number from 1 to 6.",
                "params":{"min":1,"max":6},"diagnostic":"숫자 범위를 확인해 주세요."
            })
        );
        let unknown = Error::new(422, "입력값 오류").payload("en");
        assert_eq!(unknown["code"], "HTTP_422");
        assert_eq!(unknown["diagnostic"], "입력값 오류");
        for status in [500, 503] {
            let err = Error::new(status, "private").with_params(json!({"secret":"private"}));
            for language in ["en", "ko"] {
                assert!(!err.payload(language).to_string().contains("private"));
            }
        }
    }
}
