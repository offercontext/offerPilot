import { describe, expect, it } from 'vitest';
import { ask, jobLines, linkedRequirement, metrics, notes, topics, transcript, type Session, type Turn } from './practice';

const line = '使用 Redis 改造商品缓存，订单查询 P95 从 240ms 降至 90ms。';
const frozen = {
  id: 7, application_id: 9, resume_id: 21, jd_version_id: 11, jd_version_number: 2,
  jd_snapshot: '参与结算。熟悉 MySQL 和 Redis。', resume_snapshot: {
    projects: [{ name: '订单平台', highlights: [line, line, '优化履约查询'], url: '私有链接', contact: '保密' }],
    experience: [{ company: '样例', responsibilities: ['设计支付回调'] }],
    raw_text: '入职其他企业', skills: ['Kafka'], contact: { email: 'private@example.com' }, additional_text: '其他备注',
  },
};
const exercise = (): Session => ({ topic: topics(frozen)[0], jd: jobLines(frozen)[1] });
const play = (...answers: (string | null)[]) => {
  const turns: Turn[] = [];
  for (const answer of answers) turns.push({ ...ask(exercise(), turns)!, answer });
  return turns;
};

describe('practice with the exact submitted version', () => {
  it('isolates archived accomplishments from contacts, raw uploads, metadata, notes and unrelated skills', () => {
    const sources = topics(frozen);
    expect(sources.map(topic => topic.line)).toEqual([line, '优化履约查询', '设计支付回调']);
    expect(sources[0].title).toContain('订单平台');
    expect(JSON.stringify(sources)).not.toMatch(/保密|私有|入职|Kafka|private|备注/);
    expect(linkedRequirement(sources[0], jobLines(frozen))).toBe('熟悉 MySQL 和 Redis');
    expect(linkedRequirement(sources[2], jobLines(frozen))).toBe('');
    expect(topics({ ...frozen, resume_snapshot: { projects: [null, { title: '名称', skills: ['Java'] }] } })).toEqual([]);
    expect(topics({ ...frozen, resume_id: -3 })).toEqual([]);
    expect(jobLines({ ...frozen, jd_snapshot: '  ' })).toEqual([]);
  });
  it('links an individual archived action to a counted JD without requiring the whole group in that topic', () => {
    const jd = '精通 Java、Go、Python 中至少两种';
    const [topic] = topics({ ...frozen, resume_snapshot: { projects: [{ highlights: ['使用 Java 开发订单服务'] }] } });
    expect(linkedRequirement(topic, [jd])).toBe(jd);
  });
  it('keeps separate projects distinct, leaving out contact lines and unrelated fields', () => {
    const rows = topics({ ...frozen, resume_snapshot: { projects: [
      { name: '东区', description: '优化履约查询\n邮箱 hi@example.com' },
      { name: '西区', description: '优化履约查询', detail: '电话 13512345678' },
    ] } });
    expect(rows.map(item => item.title)).toEqual(['东区', '西区']);
    expect(rows.every(item => item.line === '优化履约查询')).toBe(true);
  });
  it('does not quote versions, percentiles, calendar years or phone numbers as results', () => {
    expect(metrics('2025年使用 Vue 3.0 和 MySQL 8，P95 从 240ms 降至 90ms，留存提升 3.5%。')).toEqual(['240ms', '90ms', '3.5%']);
    expect(metrics('2026-07-01 P99 18500000000')).toEqual([]);
  });
  it('changes the next question for a team claim, a personal contribution and a disagreement over the metric', () => {
    const next = (a: string | null) => ask(exercise(), play(a))!;
    expect(next('我们团队做了缓存。').kind).toBe('ownership');
    expect(next('我设计了随机过期机制。').kind).toBe('measurement');
    expect(next('我上线后是 70ms。')).toMatchObject({ kind: 'reconcile', quote: '我上线后是 70ms。' });
    expect(next('我上线后是 70ms。').question).toContain('90ms');
    expect(next('我上线后是 70ms。').question).toContain('70ms');
    expect(next('这段不是我负责的').kind).toBe('boundary');
    expect(next(null).kind).toBe('boundary');
  });
  it.each([
    '我负责接入同事用 Python 开发的数据管道',
    'Integrated a pipeline developed by a teammate in Python',
  ])('probes integration and failure handling without claiming authorship: %s', (line) => {
    const [topic] = topics({ ...frozen, resume_snapshot: { projects: [{ highlights: [line] }] } });
    const session: Session = { topic, jd: '需要工程集成能力' };
    const turns: Turn[] = [{ ...ask(session, [])!, answer: '我负责调用对方提供的接口' }];
    expect(ask(session, turns)).toMatchObject({ kind: 'impact',
      question: '你具体接入了哪部分？怎样核对接口契约和交付结果？如果实现由他人负责，请说明你能核实的范围。' });
    turns.push({ ...ask(session, turns)!, answer: '我用回归日志核对响应' });
    turns.push({ ...ask(session, turns)!, answer: '我保留原接口方案' });
    expect(ask(session, turns)).toMatchObject({ kind: 'pressure',
      question: '假设接入的组件接口发生变化或返回错误，你负责的部分如何发现问题、限制影响并确认恢复？哪些信息需要向组件维护者核实？' });
  });
  it.each(['我开发了 Kafka 消息队列', '我和同事共同开发 Kafka 消息队列', '接入内部接口，和同事共同开发 Kafka 消息队列'])('preserves an ordinary or joint-authored component pressure question: %s', (line) => {
    const topic = { ...topics(frozen)[0], line };
    const session = { topic, jd: '熟悉 Kafka' };
    const turns: Turn[] = [{ ...ask(session, [])!, answer: '我负责实现' }];
    turns.push({ ...ask(session, turns)!, answer: '我用回放验证' });
    turns.push({ ...ask(session, turns)!, answer: '我保留旧方案' });
    expect(ask(session, turns)?.question).toContain('同一条消息被处理了两次');
  });
  it('asks about an alternative after a full comparison and probes a new discrepancy before moving on', () => {
    const turns = play('我实现了缓存，把查询延迟从 240ms 降到 90ms，用相同流量回放一周进行对照。');
    expect(ask(exercise(), turns)?.kind).toBe('tradeoff');
    expect(ask(exercise(), play('我们小组一起交付。', '我接手后把 p95 改善到了 45ms。'))?.kind).toBe('reconcile');
    expect(ask(exercise(), play('我开发了缓存', '只记得大概，记不清数据来源'))?.kind).toBe('boundary');
  });
  it('uses a contextual failure scenario then the exact archived requirement, and stops after five exchanges', () => {
    const turns = play('我设计了缓存。', '我用同等流量压测一周并对照基线。', '我选择这个方案是因为读多写少。', '我会用限流降级。', '我会先确认一致性要求。');
    expect(turns.map(turn => turn.kind)).toEqual(['opening', 'measurement', 'tradeoff', 'pressure', 'transfer']);
    expect(turns[3].question).toMatch(/缓存|Redis/);
    expect(turns[4].question).toContain('熟悉 MySQL 和 Redis');
    expect(ask(exercise(), turns)).toBeNull();
    expect(transcript(frozen, exercise(), turns)).toContain(line);
    expect(transcript(frozen, exercise(), turns)).toContain('#21');
    expect(transcript(frozen, exercise(), turns)).not.toMatch(/private|入职|Kafka/);
  });
  it('offers actionable review for skips and uncertainty without rating ability', () => {
    const turns = play(null, '我们团队完成了', '我只记得大概是 65ms。', null, null);
    const review = notes(exercise(), turns);
    expect(review.map(row => row.index)).toEqual([0, 1, 2, 3, 4]);
    expect(review[2].advice).toMatch(/口径|核实/);
    expect(review[0].advice).not.toBe(review[4].advice);
    expect(transcript(frozen, exercise(), turns)).not.toMatch(/技能不足|掌握度|通过率/);
  });
  it('avoids inventing metrics or technologies in a qualitative example', () => {
    const topic = topics({ ...frozen, resume_snapshot: { projects: [{ name: '社群活动', highlights: ['策划线下活动并访谈用户'] }] } })[0];
    const input = { topic, jd: '独立负责用户运营' };
    const first = ask(input, [])!;
    const next = ask(input, [{ ...first, answer: '我邀请用户并主持活动。' }])!;
    expect(next.kind).toBe('impact');
    expect(next.question).not.toMatch(/Redis|ms|百分比/);
  });
  it('does not repeat a question when the first answer already covers the measurement', () => {
    const turns = play('我做了对照，从 240ms 降至 90ms。', '我按成本取舍。', '我查看日志。', '我先回退。', null);
    expect(new Set(turns.map(turn => turn.question)).size).toBe(5);
  });
  it('links a clarification to the original reply rather than flagging the same figure twice', () => {
    const turns = play('我们一起改造缓存。', '我负责回放，P95 是 70ms。', '70 ms 来自回放，90ms 是线上监控。');
    const review = notes(exercise(), turns);
    expect(review.filter(item => item.revisit).map(item => item.index)).toEqual([1]);
    expect(review[0].signal).toContain('第 2 问');
    expect(review[1].advice).toContain('第 3 问');
    expect(review[2].signal).toContain('验证线索');
    expect(review[1].advice).not.toBe(review[2].advice);
  });
});

describe('retesting the chosen verification objective', () => {
  const session = { ...exercise(), objective: 'verify_impact' as const };
  it.each([
    ['我没有可核对的数据。我会查发布前后的日志。', '提及验证线索'],
    ['我不确定是否保留了可核对的数据。我会查发布前后的日志。', '有待核实'],
    ["I'm not sure we retained a baseline. I'd check the same workload before and after the release.", '有待核实'],
  ])('retains the measurement question when evidence is missing: %s', (answer, signal) => {
    const first = { ...ask(session, [])!, answer };
    expect(first.kind).toBe('measurement');
    expect(notes(session, [first])[0]).toMatchObject({ signal, retestKind: 'measurement' });
  });

  it('retests a separately selected responsibility question without changing the verification question', () => {
    const first = { ...ask(session, [])!, answer: '这部分不是我负责的。' };
    const boundary = { ...ask(session, [first])!, answer: '我只负责记录交付时间。' };
    expect(boundary.kind).toBe('boundary');
    expect(notes(session, [first, boundary]).map(q => q.retestKind)).toEqual(['measurement', 'boundary']);
    const general = exercise();
    const opening = { ...ask(general, [])!, answer: '这部分不是我负责的。' };
    expect(opening.kind).toBe('opening');
    expect(notes(general, [opening])[0].retestKind).toBe('boundary');
  });

  it('does not let later ownership evidence or a changed number replace the explicitly chosen measurement target', () => {
    const first = { ...ask(session, [])!, answer: '团队做了缓存。' };
    const later: Turn = { kind: 'ownership', quote: '', question: '你做了什么？', answer: '我实现了随机过期策略。' };
    expect(notes(session, [first, later])[0].retestKind).toBe('measurement');
    expect(notes(session, [{ ...first, answer: '我记得是 70ms。' }])[0]).toMatchObject({ signal: '有待核实', retestKind: 'measurement' });
  });
  it.each([
    ['订单查询 P95 延迟降至 80ms', '我用发布前 120ms 作基线，采用相同流量；发布后 P95 是 80ms，连续观察两周。'],
    ['订单查询 P95 延迟降至 80ms', '我核对了日志，P95 从 120ms 降至 80ms。'],
    ['转化率提升 10%', '我用 5% 的流量做实验，转化率提升了 10%。'],
    ['订单查询 P95 延迟降至 80ms', 'I used logs: baseline was 120 ms; P95 after release was 80 ms.'],
    ['订单查询 P95 延迟降至 80ms', '我的目标是 70ms，日志里发布后 P95 是 80ms。'],
    ['订单查询 P95 延迟降至 80ms', '我在日志里看到简历对应的发布后 P95 是 80.0ms。'],
    ['订单查询 P95 延迟降至 80ms', '我在日志里看到简历对应的发布后 P95 是 0.08 秒。'],
  ])('keeps explicitly distinct figures as measurement evidence: %s / %s', (line, answer) => {
    const input = { ...session, topic: { ...session.topic, line } };
    const first = { ...ask(input, [])!, answer };
    expect(ask(input, [first])?.kind).toBe('tradeoff');
    expect(notes(input, [first])[0]).toMatchObject({ signal: '提及验证线索', retestKind: 'measurement', revisit: false });
  });

  it.each(['90ms', '0.09 秒'])('clarifies a corrected result even when the candidate quotes the old result: %s', number => {
    const input = { ...session, topic: { ...session.topic, line: '订单查询 P95 延迟降至 80ms。' } };
    const first = { ...ask(input, [])!, answer: `简历写的是 80ms，发布后 P95 实测是 ${number}。` };
    expect(ask(input, [first])).toMatchObject({ kind: 'reconcile' });
    expect(ask(input, [first])?.question).toContain(number);
    expect(notes(input, [first])[0]).toMatchObject({ signal: '数字口径待核对', revisit: true });
  });

  it.each(['，', ''])('does not flag a number the candidate denies%j', comma => {
    const input = { ...session, topic: { ...session.topic, line: '订单查询 P95 延迟降至 80ms。' } };
    const answer = '我核对了日志。同一口径，发布后订单查询 P95 实际不是 90ms' + comma + '而是 80ms。';
    const first = { ...ask(input, [])!, answer };
    expect(ask(input, [first])?.kind).toBe('tradeoff');
    expect(notes(input, [first])[0]).toMatchObject({ signal: '提及验证线索', retestKind: 'measurement', revisit: false });
  });

  it('still reconciles the asserted correction if the old value is denied', () => {
    const input = { ...session, topic: { ...session.topic, line: '订单查询 P95 延迟降至 80ms。' } };
    const first = { ...ask(input, [])!, answer: '同一口径，发布后订单查询 P95 实际是 90ms，而不是投递版的 80ms。' };
    expect(ask(input, [first])).toMatchObject({ kind: 'reconcile' });
    expect(ask(input, [first])?.question).toContain('90ms');
    expect(notes(input, [first])[0].signal).toBe('数字口径待核对');
  });

  it.each(['，', ''])('does not compare a later P99 result with P95%j', comma => {
    const input = { ...session, topic: { ...session.topic, line: '订单查询 P95 延迟降至 80ms。' } };
    const first = { ...ask(input, [])!, answer: '同一口径，发布后订单查询 P95 为 80ms' + comma + '而 P99 实际为 130ms。' };
    expect(ask(input, [first])?.kind).toBe('measurement');
    expect(notes(input, [first])[0]).toMatchObject({ signal: '有待核实', retestKind: 'measurement' });
  });

  it.each(['我只记得 90ms。', '简历是 80ms，发布后 P95.5 实测是 90ms。', '另一个接口的发布后 P95 实测是 90ms。', '我用相同流量回放，环境不明的 P95 为 90ms。'])(
    'asks neutrally when scope is unclear: %s', answer => {
      const input = { ...session, topic: { ...session.topic, line: '订单查询 P95 延迟降至 80ms。' } };
      const first = { ...ask(input, [])!, answer };
      expect(ask(input, [first])?.kind).toBe('measurement');
      expect(notes(input, [first])[0]).toMatchObject({ signal: '有待核实', retestKind: 'measurement', revisit: true });
    },
  );

  it.each([
    ['订单查询 P95 从 240ms 降至 90ms。', '240ms', '90ms'],
    ['订单查询 P95 从 240ms 降至 90ms。', '0.24 秒', '90ms'],
    ['订单查询 P95 发布前 240ms，发布后 90ms。', '240ms', '90ms'],
    ['Reduced order-query P95 from 0.24 seconds to 90 ms.', '240ms', '90 ms'],
  ])('compares the revised outcome only against the archived outcome: %s / %s', (line, actual, archived) => {
    const input = { ...session, topic: { ...session.topic, line } };
    const first = { ...ask(input, [])!, answer: '我重新核对日志，同一口径发布后的订单查询 P95 实测为 ' + actual + '。' };
    const next = ask(input, [first])!;
    expect(next.kind).toBe('reconcile');
    expect(next.question).toContain('投递版写的是 ' + archived + '，');
    expect(next.question).toContain('刚才你提到 ' + actual);
    expect(notes(input, [first])[0]).toMatchObject({ signal: '数字口径待核对', retestKind: 'reconcile', revisit: true });
  });

  it.each(['我看了日志，发布前是 240ms，发布后 P95 是 0.09 秒。', '我看了日志，发布前 240ms 是基线。'])(
    'keeps a correct restatement or baseline-only reply out of conflict review: %s', answer => {
      const input = { ...session, topic: { ...session.topic, line: '订单查询 P95 从 240ms 降至 90ms。' } };
      const first = { ...ask(input, [])!, answer };
      expect(ask(input, [first])?.kind).toBe('tradeoff');
      expect(notes(input, [first])[0]).toMatchObject({ signal: '提及验证线索', retestKind: 'measurement', revisit: false });
    },
  );

  it.each([
    ['上线后目标 P95 为90ms。', '95ms'],
    ['上线后目标 P95 为90ms。', '90ms'],
    ['After release, target P95 was 90ms.', '95ms'],
    ['After release, P95 was 90ms as a target.', '90ms'],
    ['上线后 P95 预计为90ms。', '95ms'],
    ['上线后 P95 如能降至90ms，则扩大灰度。', '95ms'],
    ['上线后 P95 未达到90ms。', '95ms'],
  ])('treats a single planned figure as a measurement question, not a conflicting observation: %s / %s', (line, measured) => {
    const input = { ...session, topic: { ...session.topic, line } };
    const first = { ...ask(input, [])!, answer: `我核对了日志，同一口径上线后 P95 实测为 ${measured}。` };
    expect(ask(input, [first])?.kind).toBe('measurement');
    expect(ask(input, [first])?.question).toContain('目标和实际结果');
    expect(notes(input, [first])[0]).toMatchObject({ signal: '有待核实', retestKind: 'measurement', revisit: true });
  });

  it.each([undefined, 'verify_impact'] as const)('does not change a clarified target to reconciliation: %s', objective => {
    const input = { ...session, objective, topic: { ...session.topic, line: '上线后目标 P95 为90ms。' } };
    const first = { ...ask(input, [])!, answer: '同一口径上线后 P95 实测为95ms。' };
    const second = { ...ask(input, [first])!, answer: '目标是90ms；同一口径上线后日志实测为95ms。' };
    expect(second.kind).toBe('measurement');
    expect(ask(input, [first, second])?.kind).not.toBe('reconcile');
    expect(notes(input, [first, second]).map(row => row.retestKind)).toEqual(['measurement', 'measurement']);
    expect(notes(input, [first, second]).some(row => row.signal === '数字口径待核对')).toBe(false);
  });

  it.each([undefined, 'verify_impact'] as const)('treats a baseline plus target as measurement, not a conflicting observation: %s', objective => {
    const input = { ...session, objective, topic: { ...session.topic, line: '订单服务基线 P95 为120ms；上线后目标 P95 为80ms。' } };
    const answer = '我查了发布后的监控，P95 实测是95ms，尚未达到目标。';
    const first = { ...ask(input, [])!, answer };
    expect(ask(input, [first])).toMatchObject({ kind: 'measurement' });
    expect(ask(input, [first])?.question).toContain('基线、目标和实际结果');
    expect(notes(input, [first])[0]).toMatchObject({ signal: '有待核实', retestKind: 'measurement', revisit: true });
    const second = { ...ask(input, [first])!, answer: '我查了日志：发布前120ms 是基线，80ms 是目标；发布后 P95 实测为95ms。' };
    expect(ask(input, [first, second])?.kind).not.toBe('reconcile');
    expect(notes(input, [first, second]).map(row => row.retestKind)).toEqual(['measurement', 'measurement']);
    expect(notes(input, [first, second]).some(row => row.signal === '数字口径待核对')).toBe(false);
  });

  it.each([undefined, 'verify_impact'] as const)('checks the explicit observation separately from a planned figure, including a later turn: %s', objective => {
    const input = { ...session, objective, topic: { ...session.topic, line: '订单服务基线 P95 为120ms；上线后目标 P95 为80ms；上线后实测 P95 为90ms。' } };
    const corrected = '我查了日志，同一口径上线后 P95 实测为95ms。';
    const first = { ...ask(input, [])!, answer: corrected };
    expect(ask(input, [first])?.kind).toBe('reconcile');
    expect(ask(input, [first])?.question).toContain('投递版写的是 90ms，');
    expect(notes(input, [first])[0]).toMatchObject({ signal: '数字口径待核对', retestKind: 'reconcile', revisit: true });
    const ordinary = { ...ask(input, [])!, answer: '我负责核对订单服务。' };
    const later = { ...ask(input, [ordinary])!, answer: corrected };
    expect(ask(input, [ordinary, later])?.kind).toBe('reconcile');
    expect(notes(input, [ordinary, later])[1]).toMatchObject({ signal: '数字口径待核对', retestKind: 'reconcile' });
    const matching = { ...first, answer: '我查了日志，发布前120ms 是基线，80ms 是目标；同一口径上线后 P95 实测为90ms。' };
    expect(ask(input, [matching])?.kind).not.toBe('reconcile');
    expect(notes(input, [matching])[0].signal).not.toBe('数字口径待核对');
  });

  it.each([
    '上线后目标 P95 为80ms；上线后未实测 P95 是否达到90ms。',
    '上线后目标 P95 为80ms；上线后实际没能达到 P95 90ms。',
    'After release target P95 was 80ms; P95 was not measured at 90ms.',
  ])('does not treat a negated measurement as an archived observation: %s', line => {
    for (const objective of [undefined, 'verify_impact'] as const) {
      const input = { ...session, objective, topic: { ...session.topic, line } };
      const first = { ...ask(input, [])!, answer: '我查了日志，同一口径上线后 P95 实测为95ms。' };
      expect(ask(input, [first])?.kind).toBe('measurement');
      expect(notes(input, [first])[0]).toMatchObject({ signal: '有待核实', retestKind: 'measurement' });
    }
  });

  it('preserves a comparable observed before/after claim', () => {
    const input = { ...exercise(), topic: { ...session.topic, line: '订单服务 P95 从120ms降至80ms。' } };
    const first = { ...ask(input, [])!, answer: '我查了日志，同一口径上线后 P95 实测为95ms。' };
    expect(ask(input, [first])?.kind).toBe('reconcile');
    expect(notes(input, [first])[0]).toMatchObject({ signal: '数字口径待核对', retestKind: 'reconcile', revisit: true });
  });

  it.each([undefined, 'verify_impact'] as const)('still reconciles a stated observation: %s', objective => {
    const input = { ...session, objective, topic: { ...session.topic, line: '上线后实际 P95 为90ms。' } };
    const first = { ...ask(input, [])!, answer: '同一口径上线后 P95 实测为95ms。' };
    expect(ask(input, [first])?.kind).toBe('reconcile');
    expect(notes(input, [first])[0]).toMatchObject({ signal: '数字口径待核对', retestKind: 'reconcile' });
  });

  it.each([
    '上线后实际 P95 为90ms。',
    '优化目标接口；上线后实际 P95 为90ms。',
    '优化目标接口，发布后实测 P95 为90ms。',
    'The target endpoint was optimized. After release, actual P95 was 90ms.',
  ])('still checks a distinct observed result even when the target describes the endpoint: %s', line => {
    const input = { ...session, topic: { ...session.topic, line } };
    const first = { ...ask(input, [])!, answer: '同一口径上线后 P95 实测为 95ms。' };
    expect(ask(input, [first])?.kind).toBe('reconcile');
    expect(notes(input, [first])[0]).toMatchObject({ signal: '数字口径待核对', retestKind: 'reconcile', revisit: true });
  });

  it.each([
    '订单查询 P95：240ms / 90ms。',
    '订单查询 P95 预计从 240ms 降至 90ms。',
    '订单查询 P95 从 240ms 降至 90ms，另一窗口 100ms。',
    '订单查询 P95 在两个地区分别降至 240ms、90ms。',
  ])('does not guess which archived figure was the observed result: %s', line => {
    const input = { ...session, topic: { ...session.topic, line } };
    const first = { ...ask(input, [])!, answer: '我查了日志，同一口径发布后订单查询 P95 实测 240ms。' };
    expect(ask(input, [first])?.kind).toBe('measurement');
    expect(notes(input, [first])[0]).toMatchObject({ signal: '有待核实', retestKind: 'measurement', revisit: true });
  });

});
