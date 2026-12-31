import type { Member, Role } from './index.ts';

// An execution slot inherits one saved profile and all of its permissions.
// The suffix only distinguishes parallel workers in a run, never a new grant.
export function workerMember(member: Member, worker?: string): Member {
  if (!worker || !worker.startsWith(member.role)) return member;
  const suffix = worker.slice(member.role.length);
  const index = suffix ? Number(suffix) : 1;
  if (!Number.isInteger(index) || index < 1 || index > 26) return member;
  const label = ' ' + String.fromCharCode(64 + index);
  return {
    ...member,
    id: member.id + '/' + worker,
    name: member.name + label,
    position: member.position + label,
  };
}

// Used only for historical events and migrations that predate saved profiles.
export const legacyTeamNames = {
  lead: '한이든',
  pm: '고나래',
  pl: '윤태결',
  front: '정하람',
  dev: '백유찬',
  design: '채루미',
  qa: '오다빈',
  security: '신지안',
  ops: '강도원',
  skills: '문세온',
} satisfies Record<Role, string>;

// Names are editable AI aliases. Only the role defines the work and reporting line.
type Profile = Pick<Member, 'name' | 'position' | 'manager' | 'specialty' | 'responsibility'>;

export const defaultTeam = {
  lead: {
    name: '젠슨 황',
    position: '기술이사',
    manager: null,
    specialty: '기술 전략',
    responsibility: '업무를 분배하고 검증 결과를 취합해 최종 보고합니다.',
  },
  pm: {
    name: '스티브 잡스',
    position: '프로젝트 관리자',
    manager: 'lead',
    specialty: '기획·일정',
    responsibility: '요구사항과 완료 조건을 정리합니다.',
  },
  pl: {
    name: '마거릿 해밀턴',
    position: '기술 리더',
    manager: 'lead',
    specialty: '아키텍처',
    responsibility: '변경 범위와 기술 의존성을 확인합니다.',
  },
  front: {
    name: '에이다 러브레이스',
    position: '프런트엔드 개발자',
    manager: 'pl',
    specialty: '웹 애플리케이션',
    responsibility: '화면과 사용자 상호작용을 개발합니다.',
  },
  dev: {
    name: '마크 저커버그',
    position: '백엔드 개발자',
    manager: 'pl',
    specialty: 'API·데이터',
    responsibility: '서비스와 저장소를 개발합니다.',
  },
  design: {
    name: '수전 케어',
    position: '디자이너',
    manager: 'pm',
    specialty: 'UI/UX',
    responsibility: '사용 흐름과 접근성을 검토합니다.',
  },
  qa: {
    name: '그레이스 호퍼',
    position: '품질 검증',
    manager: 'lead',
    specialty: '독립 검증',
    responsibility: '완료 기준과 회귀를 확인합니다.',
  },
  security: {
    name: '휘트필드 디피',
    position: '보안 담당자',
    manager: 'lead',
    specialty: '보안',
    responsibility: '권한과 신뢰 경계를 검토합니다.',
  },
  ops: {
    name: '리누스 토르발스',
    position: '인프라·운영 담당자',
    manager: 'pl',
    specialty: '운영',
    responsibility: '배포 조건과 장애 복구 절차를 검토합니다.',
  },
  skills: {
    name: '앨런 튜링',
    position: 'AI 개발환경 담당자',
    manager: 'lead',
    specialty: 'AI 도구·스킬',
    responsibility: '프로젝트별 개발 지침과 스킬을 관리합니다.',
  },
} satisfies Record<Role, Profile>;
