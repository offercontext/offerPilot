import { describe, expect, it } from 'vitest';
import { analyzeFit, prepare } from './analysis';
import { compareRequirements } from './tailoring/comparison';
import { reviewRows } from '../submissionPlan/review';
import type { Candidate } from '@/services/submissionPlan';
import type { ResumeContent } from '@/types/resume';

const cv: ResumeContent = {
  education: [{ school: '示例学院', degree: '本科', major: '软件工程' }],
  experience: [{ start_date: '2024-07', end_date: '2026-07', highlights: ['使用 Java 实现支付交易对账'] }],
  skills: ['Kafka'],
};
const analyze = (jd: string, content = cv) => analyzeFit({ jd, content, position: '后端开发', memories: [], now: 0 });
describe('role requirements beyond skill hits', () => {
  it('separates years from language evidence and never treats missing credentials as a rejection', () => {
    const result = analyze('至少 5 年 Java 开发经验，硕士及以上学历。必须持有基金从业资格证。');
    expect(result.verdict).toBe('wait');
    expect(result.conditions.map(row => row.kind)).toEqual(['years', 'degree', 'certificate']);
    expect(result.conditions.every(row => !row.supported && !row.optional)).toBe(true);
    expect(result.conditions[0].evidence.join(' ')).toContain('2024-07');
    expect(result.conditions[1].evidence.join(' ')).toContain('本科');
    expect(prepare(result, 'hr')).toContain('学历');
    expect(prepare(result, 'hr')).not.toContain('2024-07');
  });
  it.each(['Java。必须有3年及以上游戏相关工作经验。', 'Java。只招2027届毕业生。',
    'Java. Must hold a master’s degree.', 'Java。要求计算机相关专业。', 'Java。须有物流行业经验。',
    'Java。至少 5 年开发经验或硕士毕业 2 年以上。', 'Java. 5+ years of relevant experience.'])('%s', jd => {
    expect(analyze(jd).verdict).toBe('wait');
  });
  it('keeps a nontechnical industry requirement separate from transferable skills', () => {
    expect(analyze('本科及以上学历，3年及以上游戏相关工作经验，有游戏研发经验优先。良好的数据分析能力。',
      { ...cv, experience: [{ highlights: ['负责物流时效数据分析'] }] }).verdict).toBe('wait');
  });
  it('honors optional, negated and equivalent wording without inferring qualifications', () => {
    expect(analyze('要求 Java。本科及以上学历。硕士优先。不要求证书。工作年限不限。').verdict).toBe('advance');
    expect(analyze('Java。硕士或同等实践经验。').conditions).toMatchObject([{ kind: 'alternative', supported: false }]);
    expect(analyze('Java。至少 5 年开发经验。', { ...cv, experience: [
      { start_date: '2020', end_date: '2024', highlights: ['使用 Java 开发项目'] },
      { start_date: '2021', end_date: '2024', highlights: ['使用 Java 开发项目'] },
    ] }).verdict).toBe('wait');
    expect(analyze('Java。硕士学历。', { ...cv, education: [], raw_text: '硕士', contact: { notes: '硕士' } }).verdict).toBe('wait');
  });
  it.each([
    ['要求 Java。', '加分项：', '3 年游戏行业经验', '3 年游戏行业经验者优先'],
    ['Experience with Java.', 'Preferred qualifications:', '3 years of leadership experience', '3 years of leadership experience preferred'],
  ])('treats a standalone preferred heading like an inline preference: %s', (base, heading, requirement, inline) => {
    const standalone = analyze([base, heading, '', '- ' + requirement].join('\n'));
    expect(standalone.conditions).toMatchObject([{ kind: 'years', source: requirement, supported: false, optional: true }]);
    expect(standalone.verdict).toBe('advance');
    expect(analyze(base + ' ' + inline + '。').conditions[0].optional).toBe(true);
  });
  it('keeps explicit requirements blocking inside or after a preferred section', () => {
    const result = analyze('Java\n### Preferred qualifications\n- PMP certification\n- Must hold a master’s degree\n' +
      '### Minimum qualifications\n- 3 years of leadership experience');
    expect(result.conditions.map(row => [row.kind, row.optional])).toEqual([
      ['certificate', true], ['degree', false], ['years', false],
    ]);
    expect(result.verdict).toBe('wait');
  });
  it('retains a repeated requirement when it is also stated as a minimum', () => {
    const result = analyze('Java\nPreferred qualifications\n- 3 years of leadership experience\nMinimum qualifications\n- 3 years of leadership experience');
    expect(result.conditions).toMatchObject([{ kind: 'years', optional: false, supported: false }]);
    expect(result.verdict).toBe('wait');
  });
  it('does not make skills under a preferred heading into missing minimum skills', () => {
    const jd = '**任职要求：**\n- Java\n**优先条件：**\n- Redis\n- 必须掌握 Python\n基本要求：\n- Docker';
    const rows = compareRequirements({ title: '示例', content: cv, hints: [], jd });
    expect(rows.find(x => x.label === 'Redis')?.optional).toBe(true);
    expect(analyze(jd).nodes.gaps.find(x => x.label === 'Redis')?.blocking).toBe(false);
    for (const name of ['Java', 'Python', 'Docker']) expect(rows.find(x => x.label === name)?.optional).toBe(false);
    expect(reviewRows({ content: cv, jd_text: jd } as Candidate)).toEqual(rows);
  });
  it.each(['至少掌握 Java，C++，Python，C# 或 Go 中的一种。','至少掌握 Java、C++、Python、C# 或 Go 中的一种。',
    'Experience programming in Java, C++, Python, C# or Go.'])('treats alternatives consistently across surfaces %s', jd => {
    const result = analyze(jd);
    expect(result.verdict).toBe('advance');
    expect(result.nodes.gaps.some(x => x.blocking)).toBe(false);
    const tailored = compareRequirements({ title: '示例', content: cv, hints: [], jd });
    expect(tailored.filter(x => !x.optional).map(x => x.label)).toEqual(['Java']);
    expect(reviewRows({ content: cv, jd_text: jd } as Candidate)).toEqual(tailored);
  });
  it('keeps independent requirements and compound alternatives distinct', () => {
    expect(analyze('Java 或 Python，Kafka 必须掌握。').verdict).toBe('wait');
    expect(analyze('必须熟悉 Java 和 Kafka 或同时具备 Python 和 Redis 经验。').verdict).toBe('wait');
    expect(analyze('需要 Kafka 或 Redis。').reason).toContain('任选');
    expect(analyze('Java。五年以上 Java 开发经验，Kafka 加分。').verdict).toBe('wait');
    expect(analyze('要求 Java，Kafka 优先。').verdict).toBe('advance');
  });
  it('accepts a complete stack but not pieces of two different stacks', () => {
    const jd = '掌握（Java 和 Kafka）或（Python 和 Redis）。';
    const work = (line: string) => analyze(jd, { projects: [{ highlights: [line] }] });
    expect(work('使用 Java 和 Kafka 实现消息服务。').verdict).toBe('advance');
    expect(work('使用 Python 和 Redis 实现消息服务。').verdict).toBe('advance');
    expect(work('使用 Java 和 Redis 实现消息服务。').verdict).toBe('wait');
  });
  it('preserves mixed punctuation and does not recommend unused alternatives as gaps', () => {
    const jd = '熟悉 Java, C++，Python 或 Go。';
    const result = analyze(jd);
    expect(jd).toContain(result.nodes.skills[0].evidence[0].text);
    expect(prepare(result, 'resume')).not.toContain('C++');
    expect(analyze('Java 开发。Scrum Master。').conditions).toHaveLength(0);
    expect(analyze('Java 开发。要求英语六级。').verdict).toBe('wait');
  });
});

describe('contrasted job requirements', () => {
  it.each([
    ['专业不限', '但', '必须持有基金从业资格证'],
    ['No degree required', ' but ', 'a valid teaching license is mandatory'],
  ])('keeps a separate certificate mandatory after %s with or without a comma', (waiver, join, required) => {
    for (const clause of [waiver + join + required, waiver + '，' + join + required, required + join + waiver]) {
      const result = analyze('熟悉 Java。' + clause + '。');
      expect(result.verdict).toBe('wait');
      expect(result.conditions).toMatchObject([{ kind: 'certificate', source: required, optional: false, supported: false }]);
    }
  });

  it.each([
    ['无需掌握 Redis', ' 但', '必须掌握 Python'],
    ['Redis is not required', ' but ', 'Python is mandatory'],
  ])('keeps a separate skill mandatory after %s across all skill surfaces', (waiver, join, required) => {
    const content: ResumeContent = { ...cv, projects: [{ highlights: ['未使用 Python'] }] };
    for (const clause of [waiver + join + required, waiver + '，' + join + required, required + join + waiver]) {
      const jd = '熟悉 Java。' + clause + '。';
      const result = analyze(jd, content);
      expect(result.verdict).toBe('wait');
      expect(result.nodes.gaps).toMatchObject([{ label: 'Python', blocking: true, evidence: [{ source: 'jd', text: required }] }]);
      const rows = compareRequirements({ title: '示例', content, hints: [], jd });
      expect(rows.find(row => row.label === 'Python')).toMatchObject({ jd: required, state: 'missing', optional: false });
      expect(rows.some(row => row.label === 'Redis')).toBe(false);
      expect(reviewRows({ content, jd_text: jd } as Candidate)).toEqual(rows);
    }
  });

  it('keeps minimum education and tenure while a section preference applies only to optional lines', () => {
    const result = analyze('熟悉 Java。\n加分项：\n- 专业不限但必须具备硕士学位\n- 学历不限但是至少 3 年销售行业经验');
    expect(result.conditions).toMatchObject([
      { kind: 'degree', source: '必须具备硕士学位', optional: false, supported: false },
      { kind: 'years', source: '至少 3 年销售行业经验', optional: false, supported: false },
    ]);
    expect(result.verdict).toBe('wait');
  });

  it('keeps the review badge on the exact mandatory fragment, without citing the waived skill', () => {
    const requirement = '无需掌握 Redis 但必须掌握 Python';
    const result = analyzeFit({ jd: '熟悉 Java。' + requirement, position: '开发',
      content: cv, memories: [], now: 0, citations: { resumeId: 1, excerpts: [requirement], stage: 'triage' } });
    expect(result.nodes.gaps).toMatchObject([{ label: 'Python',
      evidence: [{ source: 'jd', text: '必须掌握 Python', review: 'triage' }] }]);
  });

  it('does not turn a waiver, a negated must, or an alternative into a second requirement', () => {
    const cases = ['无须持有基金从业资格证。', 'No degree required but a valid teaching license is not mandatory.',
      'No degree required but you must not hold a suspended license.'];
    for (const clause of cases) expect(analyze('熟悉 Java。' + clause).conditions).toEqual([]);
    expect(analyze('熟悉 Java。本科或同等实践经验。').conditions).toMatchObject([
      { kind: 'alternative', source: '本科或同等实践经验', supported: false },
    ]);
  });
});
