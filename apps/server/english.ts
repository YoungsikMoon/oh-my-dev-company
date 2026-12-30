// Only built-in organization defaults and synthetic fixtures use these aliases.
// Never run translations over user profiles, instructions, or historical records.
export const english: Record<string, string> = {
  기본: 'General',
  '일반 업무': 'General tasks',
  '기능 개발': 'Feature development',
  '결함 관리': 'Bug tracking',
  '결함 수정': 'Bug fixes',
  '정적 분석': 'Static analysis',
  아이디어: 'Ideas',
  '기술이사 배정 → 담당자 수행 → 검토와 보고': 'Assignment → Work → Review and report',
  '기획·설계 → 개발 → 품질 검증 → 보고': 'Planning and design → Development → QA → Report',
  '원인 분석 → 수정 → 회귀 검증 → 보고': 'Diagnosis → Fix → Regression tests → Report',
  '개발·보안 병렬 분석 → 독립 검토 → 보고':
    'Parallel code and security analysis → Independent review → Report',
  '디자인 → 프런트엔드 → 사용성 검토 → 보고': 'Design → Frontend → Usability review → Report',
  '기획 → 기술 타당성 검토 → 제안': 'Planning → Feasibility review → Proposal',
  '젠슨 황': 'Jensen Huang',
  기술이사: 'AI Director',
  '기술 전략': 'Technical strategy',
  '업무를 분배하고 검증 결과를 취합해 최종 보고합니다.':
    'Assigns work, gathers verification results and delivers the final report.',
  '스티브 잡스': 'Steve Jobs',
  '프로젝트 관리자': 'Project Manager',
  '기획·일정': 'Planning and scheduling',
  '요구사항과 완료 조건을 정리합니다.': 'Defines requirements and acceptance criteria.',
  '마거릿 해밀턴': 'Margaret Hamilton',
  '기술 리더': 'Tech Lead',
  아키텍처: 'Architecture',
  '변경 범위와 기술 의존성을 확인합니다.':
    'Checks the scope of changes and technical dependencies.',
  '에이다 러브레이스': 'Ada Lovelace',
  '프런트엔드 개발자': 'Frontend Developer',
  '웹 애플리케이션': 'Web applications',
  '화면과 사용자 상호작용을 개발합니다.': 'Builds screens and user interactions.',
  '마크 저커버그': 'Mark Zuckerberg',
  '백엔드 개발자': 'Backend Developer',
  'API·데이터': 'APIs and data',
  '서비스와 저장소를 개발합니다.': 'Builds services and data storage.',
  '수전 케어': 'Susan Kare',
  디자이너: 'Designer',
  '사용 흐름과 접근성을 검토합니다.': 'Reviews user flows and accessibility.',
  '그레이스 호퍼': 'Grace Hopper',
  '품질 검증': 'QA Engineer',
  '독립 검증': 'Independent QA',
  '완료 기준과 회귀를 확인합니다.': 'Checks acceptance criteria and regressions.',
  '휘트필드 디피': 'Whitfield Diffie',
  '보안 담당자': 'Security Engineer',
  보안: 'Security',
  '권한과 신뢰 경계를 검토합니다.': 'Reviews permissions and trust boundaries.',
  '리누스 토르발스': 'Linus Torvalds',
  '인프라·운영 담당자': 'Operations Engineer',
  운영: 'Operations',
  '배포 조건과 장애 복구 절차를 검토합니다.':
    'Reviews deployment requirements and recovery procedures.',
  '앨런 튜링': 'Alan Turing',
  'AI 개발환경 담당자': 'AI Tools Engineer',
  'AI 도구·스킬': 'AI tools and skills',
  '프로젝트별 개발 지침과 스킬을 관리합니다.':
    'Manages development guidelines and skills for each project.',
  '요청 사항 정리': 'Outline the request',
  '요청 내용을 실행 항목과 확인이 필요한 사항으로 구분했습니다.':
    'I separated action items from questions to clarify.',
  '대표 지시에서 해야 할 일과 확인할 내용을 구분해 주세요.':
    'Identify action items and questions to clarify in the request.',
  '누락 항목 검토': 'Check for omissions',
  '각 요청에 대응하는 실행 항목이 있는지 대조합니다.':
    'Check that every request has a corresponding action.',
  '요구 사항 설계': 'Define requirements',
  '기본 흐름과 예외 상황별 완료 기준을 정리했습니다.':
    'I defined acceptance criteria for normal and exceptional cases.',
  '기능 변경안 작성': 'Draft the feature change',
  '기본 흐름의 변경안과 확인 절차를 작성했습니다.':
    'I drafted the main flow and verification steps.',
  '사용자가 중간에 작업을 취소하는 경우도 설계에 포함해 주세요.':
    'Include the case where the user cancels midway.',
  '기능 검증': 'Verify the feature',
  '취소 시 이전 상태를 유지하는 절차가 빠져 보완을 요청합니다.':
    'Changes requested. Explain how cancellation preserves the previous state.',
  '원인과 재현 조건': 'Identify the cause and reproduction steps',
  '발생 조건과 정상 동작의 차이를 기록했습니다.':
    'I documented how the failure differs from normal behavior.',
  '결함 수정안 작성': 'Propose a fix',
  '재현 조건을 기준으로 원인 가설과 수정안을 연결했습니다.':
    'I linked the proposed fix to the suspected cause and reproduction steps.',
  '재현 조건에서 수정 전과 후를 비교할 수 있도록 회귀 검사를 정리해 주세요.':
    'Use the same reproduction steps to compare behavior before and after the fix.',
  '회귀 검증': 'Check for regressions',
  '같은 조건에서 기존 동작과 수정 결과를 비교할 수 있는지 검토합니다.':
    'Check that the comparison uses the same conditions.',
  '보안 경계 점검': 'Review security boundaries',
  '접근 권한과 데이터 노출 여부를 점검할 지점을 정리했습니다.':
    'I identified where to check permissions and possible data exposure.',
  '코드 영향 분석': 'Analyze code impact',
  '검토할 호출 경로와 영향 범위를 분류했습니다.':
    'I outlined the call paths and affected areas to review.',
  '호출 경로에서 권한이 달라지는 지점을 함께 확인해 주세요.':
    'Check where permissions change along the call path.',
  '분석 근거 검토': 'Review the evidence',
  '영향 범위와 권한 경계의 근거, 미확인 항목을 대조합니다.':
    'Check the evidence for scope, permission boundaries and remaining unknowns.',
  '화면 동선 설계': 'Design the user flow',
  '기본·빈 화면·오류 상태별 사용자 동선을 정리했습니다.':
    'I mapped the main flow, empty states and error states.',
  '화면 구현 검토': 'Review UI behavior',
  '화면 상태별 입력 동작과 키보드 이동 순서를 정리했습니다.':
    'I documented input behavior and focus order for each screen state.',
  '오류가 발생했을 때 키보드만으로 다시 시도할 수 있는지 확인해 주세요.':
    'Check that keyboard users can retry after an error.',
  '사용성 검토': 'Review usability',
  '오류 상태의 복구 동선과 키보드 조작 절차를 검토합니다.':
    'Review error recovery and keyboard navigation.',
  '아이디어 구체화': 'Refine the idea',
  '대상 사용자와 해결할 문제, 기대 효과를 정리했습니다.':
    'I identified the audience, the problem and the expected benefits.',
  '기술 타당성 검토': 'Assess technical feasibility',
  '필요한 기술과 제약을 구분해 작은 검증 실험을 제안했습니다.':
    'I listed requirements and constraints and proposed a small experiment.',
  '핵심 가정을 적은 비용으로 확인할 방법을 제안해 주세요.':
    'Propose an inexpensive way to test the key assumption.',
  '제안 검토': 'Review the proposal',
  '제안한 검증 방법으로 기대 효과를 판단할 수 있는지 검토합니다.':
    'Check whether the proposed test can measure the expected benefits.',
  '주문 관리': 'Orders',
  '근태 관리': 'Attendance',
  '사내 도구': 'Internal tools',
  '주문 목록 검색 조건 유지': 'Keep order filters when returning to the list',
  '주문 목록의 검색 조건과 페이지를 복원하고 검증해 주세요.':
    'Restore and verify the order filters and page number.',
  '업무 지시': 'Task request',
  '최종 보고': 'Final report',
  '업무 분담': 'Assign work',
  '복귀 동선 점검': 'Review return navigation',
  '검색 조건 복원': 'Restore search filters',
  '새로고침도 점검표에 넣어 주세요.': 'Include page refresh in the checklist.',
  '쪽 번호 초기화 수정': 'Fix the page reset',
  '수정본 재검증': 'Verify the fix',
  '검색 조건과 쪽 번호 복원. 재검수 통과. 원본 미반영.':
    'Restored filters and page number. Recheck passed. The original is unchanged.',
  '검색 조건·쪽 번호 유지, 타 계정 검색어 제거':
    'Keep filters and page number. Clear searches from other accounts.',
  '뒤로 가기, 목록 버튼, 새로고침, 계정 전환':
    'Back, return to list, refresh and account switching',
  '1차 개발 트리': 'Initial development tree',
  '뒤로 가기와 목록 버튼 통과': 'Back and return to list passed',
  '새로고침하면 3쪽이 1쪽으로 돌아감': 'Refreshing page 3 resets it to page 1',
  '재작업 후 검증 기준 트리': 'Tree used to verify the revision',
  '쪽 번호 초기화 회귀 검사 통과': 'Page reset regression test passed',
  'tree-2에서 4개 시나리오 통과': 'All four scenarios passed on tree-2',
};
