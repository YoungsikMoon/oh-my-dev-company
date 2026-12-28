// Offline provider for scripts/verify-self.mjs --rehearse. Only model replies
// are scripted; routing, planning validation, Git, acceptance checks and QA
// evidence validation run against the archived project in the QA directory.
import assert from 'node:assert/strict';

const path = 'apps/web/src/executionLog.ts';
const original = 'return { sentAt, calls };';
const partial =
  "return { sentAt, calls, sentCount: events.filter(e => e.kind === 'context.sent').length };";
const fixed = partial.replace('e.kind ===', 'e.activity?.node === node && e.kind ===');
const invoke = (events) =>
  'load(' + JSON.stringify(path) + ').executionLog(' + JSON.stringify(events) + ', "D")';
const sent = (node, createdAt) => ({ kind: 'context.sent', activity: { node }, createdAt });
const two = [sent('D', '1'), sent('D', '2')];
const mixed = invoke([...two, sent('W', '3'), { kind: 'other', activity: { node: 'D' } }]);
const reason = '다른 노드의 전송을 제외하는 조건이 없습니다.';

export function rehearsal() {
  let step = 0;
  return {
    connect: async () => ({
      version: 'offline',
      ready: true,
      checkedAt: new Date().toISOString(),
      login: 'chatgpt',
      message: '격리된 모의 응답',
      models: [
        {
          id: 'offline',
          name: '모의',
          efforts: ['medium', 'high'],
          defaultEffort: 'medium',
          isDefault: true,
        },
      ],
    }),
    runner: async ({ model, effort, prompt, schema, onEvent }) => {
      assert.equal(model, 'offline');
      const expected = ['assignments', 'edits', 'checks', 'change', 'edits', 'checks'][step++];
      assert.ok(expected && expected in schema.properties, '예상하지 못한 추가 실행');
      onEvent({ kind: 'thread', id: 'offline-' + step });
      const reply = (summary, fields) => ({
        model,
        effort,
        text: JSON.stringify({ status: 'done', role: '', citations: [], summary, ...fields }),
      });
      if (step === 1) {
        const { channels } = JSON.parse(prompt.split('\n').find((line) => line.startsWith('{')));
        const channel = (domain) => channels.find((c) => c.domain === domain).ref;
        return reply('전송 횟수와 빈 목록을 검사하고 독립 검토합니다.', {
          role: 'front',
          assignments: [
            {
              role: 'front',
              channel: channel('업무 흐름'),
              task: '전송 횟수 계산과 기존 반환값 유지',
              files: [path],
              readFiles: [],
              after: [],
            },
          ],
          qaChannel: channel('품질 검증'),
          integrationChannel: channel('품질 검증'),
          deliveryChannel: '',
          ciChannel: '',
        });
      }
      if (step === 4) {
        assert.ok(prompt.includes(reason));
        return reply('대상 노드별로 다시 계산합니다.', {
          role: 'front',
          files: [path],
          cause: reason,
          change: '이벤트 유형과 activity.node 일치를 함께 확인',
          verification: '다른 노드와 다른 종류의 이벤트를 섞어 기존 시각과 횟수 대조',
        });
      }
      const repair = step > 4;
      const candidate = repair ? fixed : partial;
      const cite = (quote) => {
        assert.ok(prompt.includes('21 |   ' + quote));
        return [{ path, line: 21, quote }];
      };
      if (expected === 'edits') {
        const before = repair ? partial : original;
        if (repair) assert.ok(prompt.includes('activity.node 일치'));
        return reply('전송 횟수 집계와 인수 검사를 추가합니다.', {
          citations: cite(before),
          edits: [{ path, before, after: candidate }],
          tests: repair
            ? [
                {
                  name: '다른 노드와 이벤트 제외',
                  expression: mixed + '.sentCount===2 && ' + mixed + '.sentAt==="2"',
                },
              ]
            : [
                { name: '빈 목록', expression: invoke([]) + '.sentCount===0' },
                { name: '두 번 전송', expression: invoke(two) + '.sentCount===2' },
              ],
        });
      }
      assert.ok(prompt.includes('통과 · 빈 목록') && prompt.includes('통과 · 두 번 전송'));
      if (repair) assert.ok(prompt.includes('통과 · 다른 노드와 이벤트 제외'));
      return reply(repair ? '대상 노드와 전송 유형을 모두 대조했습니다.' : reason, {
        status: repair ? 'done' : 'needs_changes',
        citations: cite(candidate),
        checks: [
          repair
            ? { verdict: 'verified', reason: '빈 목록과 타 노드가 섞인 검사 통과', citation: 1 }
            : { verdict: 'missing', reason, citation: 0 },
        ],
        next: repair ? '' : '대상 노드 일치 조건 추가',
      });
    },
  };
}
