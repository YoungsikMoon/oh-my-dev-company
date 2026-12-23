import type { CatalogItem } from '../../packages/contracts/ai.ts';
import { skillKey } from '../../packages/contracts/skillAvailability.ts';
import { skillRequirement } from '../../packages/contracts/skillRequirements.ts';

// These hints rank skills already allowed for this employee. They never select
// a tool, grant access or authorize another call. Compute them once per task.
export function taskIntent(raw: string, available: ReadonlyMap<string, string>) {
  const task = raw.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');
  const names = new Set(task.match(/[a-z0-9]+(?:[-_][a-z0-9]+)+/g));
  const named = new Set<string>();
  for (const match of task.matchAll(
    /(?:\$|스킬 *[:=] *|skill *[:=] *)([a-z0-9_-]+)|([a-z0-9_-]{1,128}) *(?:스킬|skill\b)/g,
  ))
    named.add(match[1] ?? match[2]);
  const avoid = new Set(
    [
      ...task.matchAll(
        /([a-z0-9_-]{1,128})(?: *스킬)?(?:은|는|을|를)? *(?:제외|말고|없이|빼고|(?:사용|선택|적용)?하지 *[마말]|쓰지 *[마말])/g,
      ),
    ].map((m) => m[1]),
  );
  const cues = new Map<string, number>();
  function prefer(...skills: string[]) {
    const name = skills.find((key) => available.has(key) && !avoid.has(key));
    if (name) cues.set(name, 200);
  }

  const noSearch =
    /(?:검색|조사|웹|인터넷)(?:은|는|을|를)? *(?:없이|금지|제외|말고|하지 *[마말않]|필요 *없)|\b(?:no|without) (?:web )?search\b/.test(
      task,
    );
  const docs =
    /(?:공식|api|라이브러리|프레임워크) *(?:개발자 *)?(?:문서|가이드|레퍼런스)|\b(?:official docs?|documentation)\b/.test(
      task,
    );
  const research =
    /(?:공개 *검색어|public query) *:|(?:웹|인터넷|공개 자료|온라인).{0,18}(?:검색|조사|찾아|찾고)(?! *(?:기능|버튼|창|오류))|(?:최신|최근).{0,15}(?:동향|뉴스|정책|버전|자료|기술).{0,12}(?:조사|검색|찾아|확인|비교|알려)|(?:심층|시장|경쟁사(?: *서비스| *제품)?) *조사|(?:검색|조사).{0,15}(?:링크|출처)|\b(?:web search|deep research)\b/.test(
      task,
    );
  if (!noSearch) {
    if (/pubmed|펍메드/.test(task)) prefer('scientific-db-pubmed-database');
    else if (/openai|오픈 *ai|챗gpt|chatgpt|codex|코덱스/.test(task) && (docs || research))
      prefer('openai-docs', 'documentation-lookup', 'deep-research', 'research-ops');
    else if (
      docs &&
      (research || /참조|참고|기준|따라|확인|찾|조회|검색|근거|출처|최신/.test(task))
    )
      prefer('documentation-lookup', 'deep-research', 'research-ops');
    else if (research) prefer('deep-research', 'research-ops');
  }
  if (
    /시장 *조사|시장 *동향|경쟁사(?: *서비스| *제품)? *(?:분석|조사)/.test(task) &&
    available.has('market-research')
  )
    cues.set('market-research', 160);

  const prepare =
    /만들|만드|작성|정리|초안|저장|내보내|제작|생성|편집|변환|산출물|출력|보고서|발표 *자료/.test(
      task,
    );
  if (
    prepare &&
    !/(?:문서|파일|보고서|작성|저장|생성).{0,12}(?:금지|필요 *없|없이|하지 *[마말않])/.test(task)
  ) {
    if (/\bpdf\b/.test(task)) prefer('pdf');
    else if (/엑셀|예산표|스프레드 *시트|\b(?:xlsx|excel|spreadsheet)\b/.test(task)) {
      const template = /예산|지출|재무/.test(task)
        ? 'financial-budget'
        : /영업|매출|수주/.test(task)
          ? 'sales-pipeline'
          : /달력|캘린더/.test(task)
            ? 'operating-calendar'
            : /대시보드/.test(task)
              ? 'analytics-dashboard'
              : 'project-tracker';
      prefer('spreadsheets', 'artifact-template-' + template, 'documents');
    } else if (
      /파워포인트|슬라이드|발표 *자료|프레젠테이션|\b(?:pptx?|powerpoint|slides)\b/.test(task) &&
      !/(?:피그마|figma)/.test(task)
    ) {
      const template = /시장|동향/.test(task)
        ? 'market-trends-report'
        : /착수|킥오프/.test(task)
          ? 'project-kickoff'
          : /실적|성과/.test(task)
            ? 'business-review'
            : /다크|어두운/.test(task)
              ? 'simple-dark-mode'
              : 'simple-light-mode';
      prefer('presentations', 'artifact-template-' + template, 'frontend-slides');
    } else if (
      /보고서|회의록|제안서|기획서|설계서|공문|마크다운|(?:^| )워드(?:로| *문서)|\b(?:docx|word|markdown)\b/.test(
        task,
      ) ||
      (!docs && /문서(?:를|로|화| *초안| *작성)/.test(task))
    ) {
      if (/디자인 *보고서/.test(task)) prefer('artifact-template-design-report', 'documents');
      else if (/시스템 *설계서/.test(task)) prefer('artifact-template-system-design', 'documents');
      else prefer('documents');
    }
  }
  if (/(?:영상|비디오|\bvideo\b)(?! *(?:재생|업로드|다운로드|버튼|오류))/.test(task)) {
    if (/편집|잘라|자르|이어 *붙|잘라내/.test(task)) prefer('video-editing');
    else if (/장면|프레임|자막|분석|요약|검토|내용|대화록|확인|(?:오류|문제).{0,6}찾/.test(task))
      prefer('video-understanding');
  }
  if (
    /(?:이미지|사진|그림|일러스트)(?:을|를)? *(?:생성|그려|만들|편집|수정|제작)(?! *(?:api|기능|오류|버튼))/.test(
      task,
    )
  )
    prefer('imagegen');
  if (/피그마|\bfigma\b/.test(task)) {
    if (/다이어그램|흐름도/.test(task)) prefer('figma-generate-diagram');
    else if (/슬라이드/.test(task)) prefer('figma-use-slides');
    else if (/구현|코드|코딩|react|리액트/.test(task)) prefer('figma-design-to-code', 'figma-spec');
    else prefer('figma-spec');
  } else if (
    /(?:화면|브라우저|스크린샷|캡처).{0,16}(?:사용성|불편|테스트|점검|검토|qa|오류|분석)/.test(task)
  )
    prefer('browser-qa');
  if (
    /(?:여러|다른|다양한|두|세) *(?:관점|시각)|(?:여러|두|세) *(?:명|직원|에이전트).{0,12}(?:검토|리뷰|의견)|교차 *검[토증]|독립(?:적(?:으로)?)? *검토|다각도|찬반 *토론|\b(?:second opinion|cross[- ]check)\b/.test(
      task,
    )
  )
    prefer('council');
  if (/브레인스토밍|아이디어.{0,10}(?:발산|제안|도출)/.test(task)) prefer('brainstorming');
  if (/깃허브|\bgithub\b/.test(task)) {
    if (/\bci\b|빌드 *실패/.test(task)) prefer('gh-fix-ci', 'github-ops');
    else if (/리뷰 *의견|댓글|코멘트/.test(task)) prefer('gh-address-comments', 'github-ops');
    else prefer('github-ops', 'github');
  } else if (/\bgit\b|깃 *변경|커밋|풀 *리퀘스트|\bpr\b/.test(task))
    prefer('git-workflow', 'github-ops');
  if (/(?:이메일|메일).{0,12}(?:초안|답장|작성|회신|발송)/.test(task)) prefer('email-ops');
  if (/보안.{0,8}(?:점검|감사|검토|검사|취약)/.test(task)) prefer('security-scan');
  if (/한국어|한글/.test(task) && /자연|다듬|문체|말투/.test(task)) prefer('humanize-korean');
  if (/(?:테스트|검사).{0,8}(?:설계|코드|케이스|작성|추가)|단위 *테스트/.test(task)) {
    if (/리액트|\breact\b/.test(task)) prefer('react-testing', 'test-driven-development');
    else if (/코틀린|\bkotlin\b/.test(task)) prefer('kotlin-testing', 'test-driven-development');
    else if (/파이썬|\bpython\b/.test(task)) prefer('python-testing', 'test-driven-development');
    else if (/러스트|\brust\b/.test(task)) prefer('rust-testing', 'test-driven-development');
    else prefer('test-driven-development');
  }
  return (item: CatalogItem) => {
    const name = skillKey(item);
    if (avoid.has(name) || (noSearch && skillRequirement(item, name) === 'web')) return -1;
    if (task === name || named.has(name) || names.has(name)) return 1000;
    return cues.get(name) ?? 0;
  };
}

// Once an explicit request has a match, don't pad it with weak keyword hits.
// A second alias for the same purpose should not displace another request.
export function assistedPicks(ranked: { item: CatalogItem; score: number }[]) {
  const selected: CatalogItem[] = [];
  const seen = new Set<string>();
  for (const { item, score } of ranked) {
    if (selected.length === 2 || (ranked[0].score >= 150 && score < 100)) break;
    const group = skillRequirement(item, skillKey(item));
    if (score < 1000 && seen.has(group)) continue;
    if (['web', 'agents', 'documents', 'figma', 'browser', 'git', 'video', 'media'].includes(group))
      seen.add(group);
    selected.push(item);
  }
  return selected;
}
