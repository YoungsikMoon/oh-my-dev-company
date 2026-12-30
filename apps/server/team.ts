import { runAutomatic } from './autoTeam.ts';
import { choose, digest } from './analysisPolicy.ts';
import { domainContext } from './domainContext.ts';
import { planTools } from './teamSkillTools.ts';
import { assertRepairBase } from './developmentGit.ts';
import { reject } from './projects.ts';
import { prepareTeam, type Ticket, type Dependencies } from './teamSession.ts';
import { executeTurn } from './teamAttempt.ts';

export type { Runner, Tick, Ticket } from './teamSession.ts';

export async function analyze(ticket: Ticket, deps: Dependencies) {
  const session = prepareTeam(ticket, deps);
  const {
    started,
    loop,
    auto,
    lead,
    qa,
    actor,
    task,
    ownerTask,
    toolTitle,
    automation,
    findChannel,
    skillHints,
    sources,
    noFiles,
    dev,
    routing,
    paths,
    budget,
  } = session;
  const { settings, title, instruction, live, restrictions } = session.request;
  const { check, data, publish, root } = session.runtime;
  const { evidence, activity, scopeNote } = session.report;
  const execute = executeTurn.bind(null, session);
  let plan = await execute('lead', lead, 'L', '업무 배정', { S: '' });
  let leadNode = 'L';
  // A lead submission cannot request changes itself. Only local file validation
  // can return this state. Release its slot before attempting the correction.
  if (auto && plan.status === 'needs_changes') {
    budget.teamTurns--;
    leadNode = 'L2';
    plan = await execute('lead', lead, leadNode, '파일 배정 보완', { L: evidence.L });
    scopeNote.push('기술이사가 파일 배정을 한 번 보완하고 공유 범위를 다시 확인했습니다.');
  }
  const analyst = actor(plan.role);
  // Allocate optional calls only after the lead has assigned the workers.
  // Every worker and the independent QA keep their mandatory turn.
  if (auto && automation) {
    const primaryRoute = plan.assignments!.find((job) => job.role === analyst.role)?.route;
    const primary = choose(
      data,
      analyst,
      task,
      false,
      ownerTask,
      findChannel(primaryRoute)?.scope.domain.skills ?? skillHints,
    );
    budget.reserved = planTools(
      automation,
      primary.skills,
      toolTitle,
      instruction,
      restrictions ?? '',
      budget.teamTurns - 2 - plan.assignments!.length,
    ).reserved;
  }
  async function fixedTeam() {
    const support = plan.support && actor(plan.support.role);
    const main = () =>
      execute('analyst', analyst, 'D', dev ? '격리 개발 및 테스트' : '소스 분석', {
        L:
          live.turns === 6 && support && plan.support
            ? plan.summary + '\n질문 대상 · ' + support.position + ' · ' + plan.support.task
            : plan.summary,
      });
    async function assignments() {
      if (!support || !plan.support) return main();
      // Wait for both branches. An uncertain dispatch takes precedence over a normal failure.
      const results = await Promise.allSettled([
        main(),
        execute('analyst', support, 'X', '병렬 분석 · 원본 검토', { L: plan.support.task }),
      ]);
      for (const result of results)
        if (result.status === 'rejected' && result.reason?.unknown) throw result.reason;
      const [primary, side] = results;
      if (primary.status === 'rejected') throw primary.reason;
      if (side.status === 'rejected') throw side.reason;
      return primary.value;
    }
    let findings = await assignments();
    const extra = support ? ['원본 분석 · ' + support.name + ' · ' + evidence.X] : [];
    const asked = findings.status === 'needs_help';
    let transfers: Record<string, string> = { D: evidence.D, ...(support ? { X: extra[0] } : {}) };
    if (asked) {
      // Two spare turns pay for an answer and a resumed submission instead of QA rework.
      if (!support || live.turns !== 6) reject('질문할 병렬 담당자를 확인할 수 없습니다.', 409);
      const question = '질문 · ' + evidence.D;
      await execute('analyst', support, 'H', '질문 답변 · 원본 확인', { D: question, X: extra[0] });
      const answer = '답변 · ' + evidence.H;
      extra.push(question, answer);
      findings = await execute(
        'analyst',
        analyst,
        'D2',
        dev ? '답변 후 개발 재개' : '답변 후 분석 재개',
        {
          H: [answer, question, '최초 배정 · ' + plan.summary].join('\n'),
        },
      );
      transfers = { D2: [evidence.D2, ...extra].join('\n') };
    }
    let review =
      findings.status === 'needs_changes'
        ? findings
        : await execute('qa', qa, 'Q', '독립 검토', transfers);
    if (
      !settings.goal &&
      !settings.manualGoal &&
      !asked &&
      review.status === 'needs_changes' &&
      live.turns >= 5
    ) {
      findings = await execute(
        'analyst',
        analyst,
        'D2',
        dev ? '개발 보완 및 재검사' : '분석 보완',
        evidence.Q
          ? { Q: [...Object.values(transfers), evidence.Q].join('\n') }
          : { ...transfers, D: evidence.D + '\n실패한 검사를 보완하세요.' },
        true,
      );
      review =
        findings.status === 'needs_changes'
          ? findings
          : await execute(
              'qa',
              qa,
              'Q2',
              '재검토',
              { D2: [evidence.D2, ...extra].join('\n') },
              true,
            );
    }
    const ids = (asked ? ['L', 'D', 'X', 'H', 'D2', 'Q'] : ['L', 'D', 'X', 'Q', 'D2', 'Q2']).filter(
      (id) => id in evidence,
    );
    return { findings, review, extra, ids };
  }
  const { findings, review, extra, ids } = auto
    ? await runAutomatic({
        goal: loop,
        holdRepairs: !!settings.manualGoal || (!!settings.goal && !loop),
        plan,
        leadNode,
        actor,
        execute,
        publish,
        check,
        evidence,
        turns: budget.teamTurns - budget.reserved,
        sources,
        integrationRoute: session.stages.integration ?? settings.route,
        instructionOnly: noFiles,
        dev,
        title,
      })
    : await fixedTeam();

  const { count, totals, extras } = budget;
  const { qaManifest, mcpCalls, omitted } = session.report;
  const { toolNotes, documentFormat } = session.tools;
  const qaRan = ids.some((id) => /^Q\d*$/.test(id));
  if (routing && plan.assignments) {
    const participants = [
      { role: lead.role, route: settings.route },
      ...plan.assignments,
      ...(qaRan ? [{ role: qa.role, route: session.stages.qa }] : []),
    ];
    for (const { role, route } of participants) {
      const channel = findChannel(route);
      if (!channel) continue;
      const context = domainContext(channel.scope, '');
      activity.push(
        context.name +
          ' / ' +
          context.channel +
          ' · ' +
          actor(role).name +
          ' (' +
          actor(role).position +
          ')',
      );
    }
    if (routing.truncated)
      scopeNote.push(
        '채널 수가 많아 최초 채널을 포함해 ' +
          routing.options.length +
          '개만 배정 후보로 검토했습니다.',
      );
  }
  if (auto)
    activity.unshift(
      '자동 배정 · 담당 ' +
        plan.assignments!.length +
        (qaRan ? '명 · 기술이사와 QA 포함 ' : '명 · 기술이사 포함, QA 보류 ') +
        count +
        '/' +
        live.turns +
        '회 실행',
    );
  const ok = review.status === 'done';
  if (automation) {
    if (extras) activity.push('스킬 추가 호출 ' + extras + '회 · 전체 호출 한도에 포함');
    if (toolNotes.length) scopeNote.push(...toolNotes);
    if (documentFormat && ok && deps.saveDocument) {
      check();
      let path: string | undefined;
      try {
        const file = await deps.saveDocument({
          title,
          format: documentFormat,
          text: findings.summary,
        });
        path = file.path;
      } catch {
        check();
      }
      scopeNote.push(
        path
          ? '결과 파일 · ' + path
          : '파일을 저장하지 못했습니다. 보고 내용과 데이터 폴더를 확인하세요.',
      );
      publish({
        kind: 'tool.observed',
        activity: {
          node: 'D',
          state: path ? '호출 완료' : '호출 실패',
          names: ['결과 파일 저장 · ' + documentFormat],
        },
      });
    }
  }
  const usage =
    totals.length === count
      ? totals.reduce((a, b) => a + b, 0).toLocaleString('ko-KR') + ' 토큰'
      : '사용량 미확인';
  // The assignment already lives in the lead's workflow evidence. Keep the
  // outcome and any failed review ahead of the supporting records, even in CLI excerpts.
  const outcome = [
    ...(loop ? [loop.conclusion, '목표 · ' + settings.goal!.objective, ''] : []),
    findings.summary,
    ...findings.references,
    ...(review.goalReview
      ? [
          '',
          '### 목표 점검',
          ...review.goalReview.checks.map(
            (item, i) =>
              '- 기준 ' +
              (i + 1) +
              ' · ' +
              { verified: 'QA 확인', missing: '보완 필요', unknown: '미확인' }[item.verdict] +
              ' — ' +
              item.reason +
              (item.source ? ' (' + item.source + ')' : ''),
          ),
          ...(review.goalReview.next && !loop ? ['다음 제안 · ' + review.goalReview.next] : []),
        ]
      : []),
    ...(loop || ok || review === findings
      ? []
      : ['', qa.name + ' · ' + review.summary, ...review.references]),
    '',
    '### 검증 범위',
    ...scopeNote,
  ];
  const records = [
    ...(extra.length && !loop ? ['', '### 추가 검토', ...extra] : []),
    ...(!loop && ok && review !== findings
      ? ['', qa.name + ' · ' + review.summary, ...review.references]
      : []),
    '',
    '### 실행 기록',
    '담당 · ' + analyst.name,
    ...(loop ? [...extra, ...review.references] : []),
    ...activity,
    (dev
      ? ''
      : (noFiles ? '업무 지시 기반 분석' : '선택한 소스 ' + sources.length + '개 정적 분석') +
        ' · ') +
      count +
      '턴 · ' +
      usage,
    '총 작업 시간 ' +
      Math.ceil((Date.now() - started) / 1000) +
      '초 · AI 요금은 계정별 과금 정보가 없어 산정하지 않았습니다.',
  ];
  if (dev) {
    check();
    if (loop) assertRepairBase(root, paths, dev.base, dev.branch);
    const delivery = ok ? dev.finish() : undefined;
    if (delivery && deps.allowRepair && !dev.added.length && !dev.removed.length)
      delivery.sourceDigest = digest([dev.sources, []]);
    const changedFiles = delivery ? dev.changedFiles : undefined;
    const summary = [
      '[Codex 격리 개발 · ' + (delivery ? '검토 완료' : '보완 필요') + '] ' + title,
      ...outcome,
      ...(changedFiles || loop ? ['변경 파일 · ' + dev.changedFiles.join(' · ')] : []),
      ...(qaManifest && review !== findings
        ? [
            '독립 QA는 직접 연결이 확인되지 않은 읽기 전용 파일 ' +
              qaManifest +
              '개의 경로만 받았습니다. 해당 본문은 검토 범위에서 제외했습니다.',
          ]
        : []),
      ...(dev.added.length ? ['추가 파일 · ' + dev.added.join(' · ')] : []),
      ...(dev.removed.length ? ['삭제 파일 · ' + dev.removed.join(' · ')] : []),
      ...dev.moved.map(({ from, to }) => '이동 · ' + from + ' → ' + to),
      ...dev.checks,
      ...(review === findings ? ['검사 미통과로 QA 보류'] : []),
      ...(mcpCalls ? ['외부 MCP 조회 ' + mcpCalls + '회'] : []),
      ...(omitted ? ['일부 선택 항목 제외 · 업무 흐름에서 사유 확인'] : []),
      data.project.localChecks || data.project.languageChecks || data.project.browserChecks
        ? '프로젝트 검사 범위와 실행 여부는 위 검사 결과를 확인하세요. 전체 빌드와 배포는 실행하지 않았습니다.'
        : '선택 파일 기준 격리 검사 · 프로젝트 전체 빌드와 통합 테스트는 실행하지 않았습니다.',
      delivery
        ? '작업본 커밋 ' + delivery.commit + ' · 대표 승인 전까지 원본 변경 없음'
        : dev.commit
          ? 'QA 미통과 · 작업본 커밋은 반영할 수 없습니다. 원본 변경 없음'
          : '커밋 및 원본 변경 없음',
      ...records,
    ].join('\n');
    return { ok, summary, ids, delivery, changedFiles, goalReview: review.goalReview };
  }
  const summary = [
    '[Codex 읽기 전용 · ' + (ok ? '검토 완료' : '보완 필요') + '] ' + title,
    ...outcome,
    ...(omitted ? ['일부 선택 항목 제외 · 업무 흐름의 직원별 실행 기록에서 사유 확인'] : []),
    mcpCalls
      ? '실행 테스트·원본 수정 없음 · 외부 MCP 조회 ' + mcpCalls + '회'
      : automation
        ? '실행 테스트·원본 수정 없음'
        : '실행 테스트·원본 수정·외부 도구 사용 없음',
    ...records,
  ].join('\n');
  return { ok, summary, ids, delivery: undefined, goalReview: review.goalReview };
}
