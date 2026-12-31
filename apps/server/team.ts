import { runAutomatic } from './autoTeam.ts';
import { choose, digest } from './analysisPolicy.ts';
import { domainContext } from './domainContext.ts';
import { planTools } from './teamSkillTools.ts';
import { assertRepairBase } from './developmentGit.ts';
import { reject } from './projects.ts';
import { prepareTeam, type Ticket, type Dependencies } from './teamSession.ts';
import { executeTurn } from './teamAttempt.ts';
import { parallelGuard, workerKey } from './teamPlan.ts';
import { workerMember } from '../../packages/contracts/team.ts';
import { inRunLanguage, runText as tr } from './responseLanguage.ts';
import { checkText } from './checkStatus.ts';
import { reportBrief, reportLines } from './reportBrief.ts';

export type { Runner, Tick, Ticket } from './teamSession.ts';

export async function analyze(ticket: Ticket, deps: Dependencies) {
  return inRunLanguage(ticket.settings.responseLanguage, () => executeTeam(ticket, deps));
}

async function executeTeam(ticket: Ticket, deps: Dependencies) {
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
    scopeNote.push(
      tr(
        '기술이사가 파일 배정을 한 번 보완하고 공유 범위를 다시 확인했습니다.',
        'The AI Director corrected file assignments once and rechecked the sharing scope.',
      ),
    );
  }
  if (session.qaFirst) {
    const acceptance = await execute(
      'qa',
      qa,
      'A0',
      tr('구현 전 독립 인수 검사 설계', 'Independent checks before implementation'),
      { [leadNode]: plan.summary },
    );
    if (acceptance.status !== 'done')
      reject('사전 QA가 완료되지 않아 개발을 시작하지 않았습니다.', 409);
    leadNode = 'A0';
  }
  const analyst = actor(plan.role);
  // Allocate optional calls only after the lead has assigned the workers.
  // Every worker and the independent QA keep their mandatory turn.
  if (auto && automation) {
    const primaryRoute = plan.assignments!.find((job) => workerKey(job) === analyst.role)?.route;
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
    const { checkPlan, fail, settle } = parallelGuard();
    const participate = (...args: Parameters<typeof execute>) =>
      executeTurn({ ...session, checkPlan }, ...args).catch(fail);
    const main = () =>
      participate('analyst', analyst, 'D', dev ? '격리 개발 및 테스트' : '소스 분석', {
        L:
          live.turns === 6 && support && plan.support
            ? plan.summary + '\n질문 대상 · ' + support.position + ' · ' + plan.support.task
            : plan.summary,
      });
    async function assignments() {
      const primary = main();
      if (support && plan.support) {
        const side = participate('analyst', support, 'X', '병렬 분석 · 원본 검토', {
          L: plan.support.task,
        });
        await settle([primary, side]);
      }
      return primary;
    }
    let findings = await assignments();
    const extra = support
      ? [tr('원본 분석 · ', 'Source review · ') + support.name + ' · ' + evidence.X]
      : [];
    const asked = findings.status === 'needs_help';
    let transfers: Record<string, string> = { D: evidence.D, ...(support ? { X: extra[0] } : {}) };
    if (asked) {
      // Two spare turns pay for an answer and a resumed submission instead of QA rework.
      if (!support || live.turns !== 6) reject('질문할 병렬 담당자를 확인할 수 없습니다.', 409);
      const question = tr('질문 · ', 'Question · ') + evidence.D;
      await execute('analyst', support, 'H', '질문 답변 · 원본 확인', { D: question, X: extra[0] });
      const answer = tr('답변 · ', 'Answer · ') + evidence.H;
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
        holdRepairs:
          session.autonomy?.repair === false || !!settings.manualGoal || (!!settings.goal && !loop),
        parallel: session.autonomy?.parallel,
        plan,
        assistants: session.assistants,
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
    for (const participant of participants) {
      const { role, route } = participant;
      const employee = workerMember(
        actor(role),
        'worker' in participant ? participant.worker : undefined,
      );
      const channel = findChannel(route);
      if (!channel) continue;
      const context = domainContext(channel.scope, '');
      activity.push(
        context.name +
          ' / ' +
          context.channel +
          ' · ' +
          employee.name +
          ' (' +
          employee.position +
          ')',
      );
    }
    if (routing.truncated)
      scopeNote.push(
        tr(
          '채널 수가 많아 최초 채널을 포함해 ' +
            routing.options.length +
            '개만 배정 후보로 검토했습니다.',
          'Considered only ' +
            routing.options.length +
            ' channels, including the original one, due to the channel limit.',
        ),
      );
  }
  if (auto)
    activity.unshift(
      tr(
        '자동 배정 · 담당 ' +
          plan.assignments!.length +
          (qaRan ? '명 · 기술이사와 QA 포함 ' : '명 · 기술이사 포함, QA 보류 ') +
          count +
          '/' +
          live.turns +
          '회 실행',
        'Auto-assigned contributors · ' +
          plan.assignments!.length +
          (qaRan
            ? ' · Calls including AI Director and QA · '
            : ' · QA deferred · Calls including AI Director · ') +
          count +
          '/' +
          live.turns,
      ),
    );
  const brief = reportBrief(findings, review, dev, { noFiles, omitted, qaManifest });
  const ok = brief.review === 'passed';
  if (automation) {
    if (extras)
      activity.push(
        tr(
          '스킬 추가 호출 ' + extras + '회 · 전체 호출 한도에 포함',
          'Additional skill calls included in the limit · ' + extras,
        ),
      );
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
      if (path) scopeNote.push(tr('결과 파일 · ', 'Output file · ') + path);
      else
        brief.risks.unshift(
          tr(
            '파일을 저장하지 못했습니다. 보고 내용과 데이터 폴더를 확인하세요.',
            'Could not save the file. Check the report and data folder.',
          ),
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
      ? totals.reduce((a, b) => a + b, 0).toLocaleString(tr('ko-KR', 'en-US')) +
        tr(' 토큰', ' tokens')
      : tr('사용량 미확인', 'Token count unavailable');
  const seconds = Math.ceil((Date.now() - started) / 1000);
  // The assignment already lives in the lead's workflow evidence. Keep the
  // outcome and any failed review ahead of the supporting records, even in CLI excerpts.
  const outcome = [
    ...reportLines(brief),
    ...(loop ? [loop.conclusion, tr('목표 · ', 'Goal · ') + settings.goal!.objective, ''] : []),
    ...(review.goalReview
      ? [
          '',
          tr('### 목표 점검', '### Goal review'),
          ...review.goalReview.checks.map(
            (item, i) =>
              tr('- 기준 ', '- Criterion ') +
              (i + 1) +
              ' · ' +
              {
                verified: tr('QA 확인', 'Verified by QA'),
                missing: tr('보완 필요', 'Needs work'),
                unknown: tr('미확인', 'Unverified'),
              }[item.verdict] +
              ' — ' +
              item.reason +
              (item.source ? ' (' + item.source + ')' : ''),
          ),
        ]
      : []),
    '',
    tr('### 검증 범위', '### Verification scope'),
    ...scopeNote,
    ...brief.references,
  ];
  const records = [
    ...(findings.summary === brief.conclusion || findings.summary === brief.deliverable
      ? []
      : ['', tr('담당자 제출 내용 · ', 'Contributor submission · ') + findings.summary]),
    ...(extra.length && !loop ? ['', tr('### 추가 검토', '### Additional review'), ...extra] : []),
    ...(review !== findings && review.summary !== brief.next && review.summary !== findings.summary
      ? ['', qa.name + ' · ' + review.summary]
      : []),
    '',
    tr('### 실행 기록', '### Execution record'),
    tr('담당 · ', 'Assignee · ') + analyst.name,
    ...(loop ? extra : []),
    ...activity,
    (dev
      ? ''
      : (noFiles
          ? tr('업무 지시 기반 분석', 'Instructions only')
          : tr(
              '선택한 소스 ' + sources.length + '개 정적 분석',
              'Static analysis of selected files · ' + sources.length,
            )) + ' · ') +
      count +
      tr('턴 · ', count === 1 ? ' turn · ' : ' turns · ') +
      usage,
    tr(
      '총 작업 시간 ' + seconds + '초 · AI 요금은 계정별 과금 정보가 없어 산정하지 않았습니다.',
      'Elapsed time · ' +
        seconds +
        ' s · AI costs are unknown because account pricing is unavailable.',
    ),
  ];
  if (dev) {
    check();
    if (loop) assertRepairBase(root, paths, dev.base, dev.branch);
    const delivery = ok ? dev.finish() : undefined;
    if (delivery && deps.allowRepair && !dev.added.length && !dev.removed.length)
      delivery.sourceDigest = digest([dev.sources, []]);
    const changedFiles = delivery ? dev.changedFiles : undefined;
    const summary = [
      tr('[Codex 격리 개발 · ', '[Codex isolated development · ') +
        (delivery ? tr('검토 완료', 'Reviewed') : tr('보완 필요', 'Needs work')) +
        '] ' +
        title,
      ...outcome,
      ...(changedFiles || loop
        ? [tr('변경 파일 · ', 'Changed files · ') + dev.changedFiles.join(' · ')]
        : []),
      ...(qaManifest && review !== findings
        ? [
            tr(
              '독립 QA는 직접 연결이 확인되지 않은 읽기 전용 파일 ' +
                qaManifest +
                '개의 경로만 받았습니다. 해당 본문은 검토 범위에서 제외했습니다.',
              'Independent QA received only paths for ' +
                qaManifest +
                ' read-only files without a direct link. Their contents were out of scope.',
            ),
          ]
        : []),
      ...(dev.added.length ? [tr('추가 파일 · ', 'Added files · ') + dev.added.join(' · ')] : []),
      ...(dev.removed.length
        ? [tr('삭제 파일 · ', 'Deleted files · ') + dev.removed.join(' · ')]
        : []),
      ...dev.moved.map(({ from, to }) => tr('이동 · ', 'Moved · ') + from + ' → ' + to),
      ...dev.checks.map(checkText),
      ...(review === findings
        ? [tr('검사 미통과로 QA 보류', 'QA deferred because checks did not pass.')]
        : []),
      ...(mcpCalls
        ? [tr('외부 MCP 조회 ' + mcpCalls + '회', 'External MCP queries · ' + mcpCalls)]
        : []),
      ...(omitted
        ? [
            tr(
              '일부 선택 항목 제외 · 업무 흐름에서 사유 확인',
              'Some selections were excluded. See the workflow for details.',
            ),
          ]
        : []),
      data.project.localChecks || data.project.languageChecks || data.project.browserChecks
        ? tr(
            '프로젝트 검사 범위와 실행 여부는 위 검사 결과를 확인하세요. 전체 빌드와 배포는 실행하지 않았습니다.',
            'See the checks above for what ran. No full build or deployment was performed.',
          )
        : tr(
            '선택 파일 기준 격리 검사 · 프로젝트 전체 빌드와 통합 테스트는 실행하지 않았습니다.',
            'Isolated checks on selected files only. No full build or project-wide integration tests were run.',
          ),
      delivery
        ? live.applyLocal
          ? tr(
              '격리 작업본 커밋 ' + delivery.commit + ' · 원본 반영 상태는 반영 결과에서 확인',
              'Isolated workspace commit ' +
                delivery.commit +
                ' · Check the application result for the status of the original files.',
            )
          : tr(
              '작업본 커밋 ' + delivery.commit + ' · 대표 승인 전까지 원본 변경 없음',
              'Workspace commit ' +
                delivery.commit +
                ' · Original unchanged pending owner approval',
            )
        : dev.commit
          ? tr(
              'QA 미통과 · 작업본 커밋은 반영할 수 없습니다. 원본 변경 없음',
              'QA did not pass. The workspace commit cannot be applied. Original unchanged.',
            )
          : tr('커밋 및 원본 변경 없음', 'No commit or changes to the original.'),
      ...records,
    ].join('\n');
    return { ok, summary, brief, ids, delivery, changedFiles, goalReview: review.goalReview };
  }
  const summary = [
    tr('[Codex 읽기 전용 · ', '[Codex read-only · ') +
      (ok ? tr('검토 완료', 'Reviewed') : tr('보완 필요', 'Needs work')) +
      '] ' +
      title,
    ...outcome,
    ...(omitted
      ? [
          tr(
            '일부 선택 항목 제외 · 업무 흐름의 직원별 실행 기록에서 사유 확인',
            'Some selections were excluded. See each contributor’s activity for details.',
          ),
        ]
      : []),
    mcpCalls
      ? tr(
          '실행 테스트·원본 수정 없음 · 외부 MCP 조회 ' + mcpCalls + '회',
          'No runtime tests or changes to the original. External MCP queries · ' + mcpCalls,
        )
      : automation
        ? tr('실행 테스트·원본 수정 없음', 'No runtime tests or changes to the original.')
        : tr(
            '실행 테스트·원본 수정·외부 도구 사용 없음',
            'No runtime tests, changes to the original, or external tools.',
          ),
    ...records,
  ].join('\n');
  return { ok, summary, brief, ids, delivery: undefined, goalReview: review.goalReview };
}
