// Only these labels are persisted. Never use an exception, page URL, text,
// element ID, login value or a DevTools error message as a diagnostic.
const allowed = new Set([
  '허용되지 않은 요청',
  '네트워크 오류',
  '콘솔 오류',
  '스크립트 오류',
  '팝업·대화상자',
  '검사 한도 초과',
  '브라우저 실행 환경 확인 필요',
  '페이지 이동 실패',
  '검사 화면 확인 불가',
  '조작 대상 확인 불가',
  '입력 실패',
  '키보드 초점 이동 실패',
  '선택 실패',
  '표시 내용 불일치',
  '동작 전부터 결과 표시',
  '동작 전후 상태 불일치',
  'API 요청·응답 확인 실패',
  'API 응답과 표시 불일치',
  '가로 넘침',
  '접근성 이름 누락',
  '키보드 접근 불가',
  '화면 내용 없음',
  '검사 대상 수 초과',
  '보호된 캡처 실패',
]);
export function isBrowserIssue(value: unknown): value is string {
  return (
    typeof value === 'string' && allowed.has(value.replace(/^(?:[1-9]|1\d|2[0-4])단계 · /, ''))
  );
}
