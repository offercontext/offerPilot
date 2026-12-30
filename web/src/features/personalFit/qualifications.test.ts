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
    ['硕士或以上学历', '博士优先'],
    ['硕士及以上学历', '博士优先'],
    ['硕士或者以上学位', '博士优先'],
    ["Master's degree or higher", 'PhD preferred'],
    ["Master’s degree or above", 'PhD preferred'],
  ])('recognizes %s as a lower bound, not a replacement route', (source, preference) => {
    const jd = source + '，' + preference + '。需要 Java。';
    const evaluate = (education: { degree: string }[], supported: boolean) => {
      const result = analyze(jd, { ...cv, education });
      expect(result.conditions).toMatchObject([
        { kind: 'degree', source, supported, optional: false, evidence: education.map(row => row.degree) },
        { kind: 'degree', source: preference, optional: true },
      ]);
      expect(result.verdict).toBe(supported ? 'advance' : 'wait');
      expect(prepare(result, 'hr')).not.toContain('这几项要求可以怎样互相替代');
      if (supported) expect(prepare(result, 'hr')).not.toContain('学历要求是否');
    };
    evaluate([{ degree: '本科' }], false);
    evaluate([{ degree: '硕士' }], true);
    evaluate([{ degree: '博士' }], true);
    evaluate([{ degree: '本科' }, { degree: '硕士在读' }], false);
  });
  it.each([
    ['硕士及以上学历（博士优先）', '硕士及以上学历', '博士优先'],
    ['硕士或以上学历(博士优先)', '硕士或以上学历', '博士优先'],
    ['1）硕士及以上学历（博士优先）', '硕士及以上学历', '博士优先'],
    ['- 硕士及以上学历（博士优先）', '硕士及以上学历', '博士优先'],
    ["Master’s degree or higher (PhD preferred)", "Master’s degree or higher", 'PhD preferred'],
  ])('preserves the required degree before a parenthetical preference: %s', (jd, source, preference) => {
    for (const [degree, supported] of [['本科', false], ['硕士', true], ['博士', true], ['硕士在读', false]] as const) {
      const result = analyze(jd + '。需要 Java。', { ...cv, education: [{ degree }] });
      expect(result.conditions).toMatchObject([
        { kind: 'degree', source, supported, optional: false },
        { kind: 'degree', source: preference, optional: true },
      ]);
      expect(result.verdict).toBe(supported ? 'advance' : 'wait');
    }
  });
  it.each(['、', '，', ', '])('keeps intake and degree even with an optional major list delimited by %s', delimiter => {
    const base = '2027届硕士研究生';
    const preference = ['计算机', '软件工程', '人工智能', '金融科技等相关专业优先'].join(delimiter);
    const jd = base + '（' + preference + '），需要 Java。';
    const result = analyze(jd);
    expect(result.conditions).toMatchObject([
      { kind: 'degree', source: base, supported: false, optional: false },
      { kind: 'intake', source: base, supported: false, optional: false },
      { kind: 'major', source: preference, optional: true },
    ]);
    expect(result.verdict).toBe('wait');
    expect(analyze(jd, { ...cv, education: [{ degree: '硕士', major: '软件工程' }] }).conditions)
      .toMatchObject([{ kind: 'degree', supported: true }, { kind: 'intake', optional: false }, { kind: 'major', optional: true }]);
  });
  it('does not split a real exception or constrained education into a preference', () => {
    const content = { ...cv, education: [{ degree: '硕士' }] };
    expect(analyze('硕士及以上学历（或特别优秀的本科生优先）。Java。', content).conditions)
      .toMatchObject([{ kind: 'alternative', source: '硕士及以上学历（或特别优秀的本科生优先）', supported: false }]);
    expect(analyze('硕士及以上学历（仅限985高校或QS世界排名前100院校）。Java。', content).conditions)
      .toMatchObject([{ kind: 'alternative', supported: false, optional: false }]);
    expect(analyze('硕士及以上学历（必须持有PMP证书，博士优先）。Java。', content).conditions.some(row => !row.optional && !row.supported)).toBe(true);
  });
  it('keeps true exceptions, restricted degrees and independent tenure unresolved', () => {
    const content = { ...cv, education: [{ degree: '硕士' }] };
    expect(analyze('硕士或以上学历（或特别优秀的本科生）。Java。', content).conditions)
      .toMatchObject([{ kind: 'alternative', supported: false, optional: false }]);
    expect(analyze("Master's degree or higher professional qualification. Java.", content).conditions)
      .toMatchObject([{ kind: 'alternative', supported: false, optional: false }]);
    expect(analyze('硕士或以上学历（仅限985高校）。Java。', content).conditions)
      .toMatchObject([{ kind: 'degree', supported: false, optional: false }]);
    const result = analyze('硕士或以上学历，至少5年工作经验。Java。', content);
    expect(result.conditions).toMatchObject([
      { kind: 'degree', supported: true }, { kind: 'years', supported: false },
    ]);
    expect(result.verdict).toBe('wait');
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
  it.each([
    '另需 Kafka，熟悉 Java，或 Python 任意一种。',
    '另需 Kafka, 熟悉 Java, 或 Python 任意一种。',
    '另需 Kafka，熟悉 Java，C++，或 Python 任意一种。',
    '另需 Kafka；熟悉 Java，或 Python 任意一种。',
  ])('does not absorb an independent requirement into a new choice list: %s', jd => {
    const check = (projects: string[], verdict: string, requiredMissing: string[]) => {
      const content: ResumeContent = { projects: [{ highlights: projects }] };
      const result = analyze(jd, content);
      expect(result.verdict).toBe(verdict);
      expect(result.nodes.gaps.filter(x => x.blocking).map(x => x.label)).toEqual(requiredMissing);
      const tailored = compareRequirements({ title: '示例', content, hints: [], jd });
      expect(tailored.filter(x => !x.optional && x.state !== 'covered').map(x => x.label)).toEqual(requiredMissing);
      expect(reviewRows({ content, jd_text: jd } as Candidate)).toEqual(tailored);
      expect([...result.nodes.skills, ...result.nodes.gaps].every(x => jd.includes(x.evidence[0].text))).toBe(true);
    };
    check(['用 Java 开发订单服务'], 'wait', ['Kafka']);
    check(['用 Python 开发订单服务'], 'wait', ['Kafka']);
    check(['用 Kafka 实现消息投递'], 'wait', ['Java']);
    check(['用 Kafka 实现消息投递', '用 Java 开发订单服务'], 'advance', []);
  });
  it.each([
    '另需 Java，Python，或 C++ 任意一种。',
    '另需熟悉 Java，Python，或 C++ 任意一种。',
    '另需掌握包括但不限于 Java，Python，或 C++ 任意一种。',
  ])('does not split a single choice introduced by 另需: %s', jd => {
    const content: ResumeContent = { projects: [{ highlights: ['用 Python 开发订单服务'] }] };
    const result = analyze(jd, content);
    expect(result.verdict).toBe('advance');
    expect(result.nodes.gaps.some(x => x.blocking)).toBe(false);
    const tailored = compareRequirements({ title: '示例', content, hints: [], jd });
    expect(tailored.filter(x => !x.optional).map(x => x.label)).toEqual(['Python']);
    expect(reviewRows({ content, jd_text: jd } as Candidate)).toEqual(tailored);
  });
  it.each([
    '掌握至少一门编程语言的基础使用，如 Python、JavaScript、Java 等。',
    '熟悉至少一种编程语言，例如 Python，JavaScript，Java 等。',
    '掌握至少一门编程语言，如 Python、Lua、Java 等。',
  ])('keeps illustrative languages open across all three surfaces: %s', jd => {
    const check = (content: ResumeContent, verdict: string, state: string) => {
      const result = analyze(jd, content);
      expect(result.verdict).toBe(verdict);
      const findings = [...result.nodes.skills, ...result.nodes.gaps];
      expect(findings).toHaveLength(1);
      expect(findings[0].label).toBe('至少一门编程语言');
      expect(jd).toContain(findings[0].evidence[0].text);
      expect(findings[0].evidence[0].text).toContain('Python');
      const tailored = compareRequirements({ title: '示例', content, hints: [], jd });
      expect(tailored).toMatchObject([{ label: '至少一门编程语言', state, optional: false }]);
      expect(reviewRows({ content, jd_text: jd } as Candidate)).toEqual(tailored);
    };
    check({ projects: [{ highlights: ['用 Java 开发订单服务'] }] }, 'advance', 'covered');
    check({ projects: [{ highlights: ['用 Kotlin 开发订单服务'] }] }, 'advance', 'covered');
    check({ projects: [{ highlights: ['用 Kafka 实现消息投递'] }] }, 'wait', 'missing');
    check({ skills: ['Java'] }, 'wait', 'mention');
    check({ projects: [{ highlights: ['技术栈：Java，负责团队管理'] }] }, 'wait', 'mention');
    check({ projects: [{ highlights: ['Built an API in Kotlin'] }] }, 'advance', 'covered');
    check({ projects: [{ highlights: ['用 Lua 开发订单服务'] }] }, 'wait', 'missing');
    check({ projects: [{ highlights: ['正在学习 Java'] }] }, 'wait', 'missing');
    check({}, 'wait', 'missing');
  });
  it.each([
    '掌握至少一门编程语言，例如 Java、Python 等；另需 Kafka',
    '熟悉Go/Python/Java/JavaScript/TypeScript等至少一门语言；另需 Kafka',
    '另需 Kafka，熟悉 Go、Python、Java、JavaScript、TypeScript 等至少一种编程语言',
    '熟悉 Go/Python/Java/JavaScript/TypeScript 等至少一门语言，Kafka 必须掌握',
  ])('preserves open language evidence independent of order, source and Kafka: %s', jd => {
    const stack = '技术栈：Python（内部工具已上线）';
    const action = '使用 Python 实现文件对账';
    const check = (content: ResumeContent, state: string, evidence?: string) => {
      const result = analyze(jd, content);
      const findings = [...result.nodes.skills, ...result.nodes.gaps];
      const language = findings.find(row => row.label === '至少一门编程语言');
      expect(findings.map(row => row.label).sort()).toEqual(['Kafka', '至少一门编程语言'].sort());
      expect(language?.optional).toBe(false);
      if (evidence) {
        expect(language?.evidence[1]?.text).toBe(evidence);
        expect(jd).toContain(language?.evidence[0]?.text);
      }
      expect(result.nodes.gaps.find(row => row.label === 'Kafka')?.blocking).toBe(true);
      const tailored = compareRequirements({ title: '示例', content, hints: [], jd });
      expect(tailored.find(row => row.label === '至少一门编程语言')?.state).toBe(state);
      expect(reviewRows({ content, jd_text: jd } as Candidate)).toEqual(tailored);
    };
    check({ projects: [{ highlights: [stack, action] }] }, 'covered', action);
    check({ projects: [{ highlights: [action, stack] }] }, 'covered', action);
    check({ projects: [{ highlights: [stack], description: action }] }, 'mention', action);
    check({ projects: [{ highlights: [stack] }] }, 'mention');
    check({ skills: ['Python'] }, 'mention');
    check({ projects: [{ highlights: ['用 Rust 开发订单服务'] }] }, 'covered', '用 Rust 开发订单服务');
    const raw = '项目经历：使用 Python 实现文件对账';
    const rawContent = { raw_text: raw };
    const rawLanguage = analyze(jd, rawContent).nodes.skills.find(row => row.label === '至少一门编程语言');
    expect(rawLanguage).toMatchObject({ state: 'check', evidence: [{ source: 'jd' }, { source: 'raw_text', text: raw }] });
    expect(compareRequirements({ title: '示例', content: rawContent, hints: [], jd }).find(x => x.label === '至少一门编程语言')?.state).not.toBe('covered');
    expect(analyze(jd, { projects: [{ highlights: [stack, action, '用 Kafka 实现消息投递'] }] }).nodes.gaps.filter(x => x.blocking)).toEqual([]);
    expect(analyze('熟悉 Go、Python、Java、JavaScript、TypeScript 中至少一种语言', { projects: [{ highlights: ['用 Rust 开发订单服务'] }] }).verdict).toBe('wait');
  });
  it('keeps an explicit named requirement outside an illustrative list and preserves closed choices', () => {
    const content: ResumeContent = { projects: [{ highlights: ['用 Kotlin 开发订单服务'] }] };
    const jd = '另需 Kafka，掌握至少一门编程语言的基础使用，如 Python、JavaScript、Java 等。';
    expect(analyze(jd, content).nodes.gaps.filter(x => x.blocking).map(x => x.label)).toEqual(['Kafka']);
    const tailored = compareRequirements({ title: '示例', content, hints: [], jd });
    expect(tailored.filter(x => x.state !== 'covered' && !x.optional).map(x => x.label)).toEqual(['Kafka']);
    expect(reviewRows({ content, jd_text: jd } as Candidate)).toEqual(tailored);
    expect(analyze('掌握至少一门编程语言，如 Python、JavaScript、Java 等，Kafka 必须掌握。', content).nodes.gaps.filter(x => x.blocking).map(x => x.label)).toEqual(['Kafka']);
    expect(analyze('掌握 Python、JavaScript、Java 中任意一种。', content).verdict).toBe('wait');
    expect(analyze('掌握 Python、JavaScript、Java 中任意一种。', cv).verdict).toBe('advance');
  });
  it.each([
    '熟练掌握至少一门后端编程语言（java/rust/c++/c#/golang 均可）。',
    '熟练掌握至少一种后端编程语言(java、rust、c++、c#、golang 均可)。',
    '掌握至少一门后端编程语言（java，rust，c++，c#，golang 均可）。',
  ])('accepts one explicitly listed language without inventing extra requirements: %s', jd => {
    const check = (content: ResumeContent, expected: string, state: string, verdict: string) => {
      const result = analyze(jd, content);
      expect(result.verdict).toBe(verdict);
      const findings = [...result.nodes.skills, ...result.nodes.gaps];
      expect(findings.filter(row => !row.optional)).toMatchObject([{ label: expected, choice: 'java / rust / c++ / c# / golang' }]);
      expect(findings.every(row => jd.includes(row.evidence[0].text) && row.evidence[0].text.includes('均可'))).toBe(true);
      const tailored = compareRequirements({ title: '示例', content, hints: [], jd });
      expect(tailored.filter(row => !row.optional)).toMatchObject([{ label: expected, state }]);
      expect(reviewRows({ content, jd_text: jd } as Candidate)).toEqual(tailored);
    };
    for (const [used, label] of [['Java', 'java'], ['Rust', 'rust'], ['C++', 'c++'], ['C#', 'c#'], ['Go', 'golang']]) {
      check({ projects: [{ highlights: ['用 ' + used + ' 开发订单服务'] }] }, label, 'covered', 'advance');
    }
    check({ projects: [{ highlights: ['用 Python 开发订单服务'] }] }, 'java', 'missing', 'wait');
    check({ skills: ['Rust'] }, 'rust', 'mention', 'wait');
    check({}, 'java', 'missing', 'wait');
  });
  it.each([
    '另需 Kafka，熟练掌握至少一门后端编程语言（java/rust/c++/c#/golang 均可）。',
    '熟练掌握至少一门后端编程语言（java，rust，c++，c#，golang 均可），Kafka 必须掌握。',
  ])('does not absorb independent skills into the parenthetical choice: %s', jd => {
    const check = (highlights: string[], missing: string[]) => {
      const content = { projects: [{ highlights }] };
      const result = analyze(jd, content);
      expect(result.nodes.gaps.filter(x => x.blocking).map(x => x.label)).toEqual(missing);
      const tailored = compareRequirements({ title: '示例', content, hints: [], jd });
      expect(tailored.filter(x => !x.optional && x.state !== 'covered').map(x => x.label)).toEqual(missing);
      expect(reviewRows({ content, jd_text: jd } as Candidate)).toEqual(tailored);
    };
    check(['用 Rust 开发订单服务'], ['Kafka']);
    check(['用 Kafka 实现消息投递'], ['java']);
    check(['用 Rust 开发订单服务', '用 Kafka 实现消息投递'], []);
  });
  it('does not treat an ambiguous list, a two-language floor or a compound stack as choose one', () => {
    const content = { projects: [{ highlights: ['用 Java 开发订单服务'] }] };
    for (const jd of [
      '熟悉后端编程语言（Java/Rust/C++）。',
      '熟练掌握至少两门后端编程语言（Java/Rust/C++ 均可）。',
      '熟练掌握至少一门后端编程语言（Java 和 Kafka / Python 和 Redis 均可）。',
    ]) expect(analyze(jd, content).verdict).toBe('wait');
  });
  it('keeps prior language evidence as an unconfirmed tailoring clue', () => {
    const jd = '掌握至少一门编程语言的基础使用，如 Python、JavaScript、Java 等。';
    expect(compareRequirements({ title: '示例', content: {}, jd, hints: [{
      kind: 'story', id: 1, title: '示例', fingerprint: '1'.repeat(64), lines: ['用 Kotlin 开发订单服务'],
    }] })).toMatchObject([{ label: '至少一门编程语言', state: 'clue', optional: false }]);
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

describe('job skill requirements independent of resume tags', () => {
  const practice = '有断点恢复、沙箱执行或运行链路追踪中的至少一项实践经验';
  const jd = '精通 Python。' + practice + '。';
  it('keeps the unparsed mandatory practice clause visible rather than adding or dropping hard keywords', () => {
    for (const skills of [[], ['断点恢复'], ['断点恢复', '沙箱执行', '运行链路追踪']]) {
      for (const highlights of [['用 Python 开发服务'], ['用 Python 开发服务', '实现断点恢复']]) {
        const content: ResumeContent = { skills, projects: [{ highlights }] };
        const result = analyze(jd, content);
        expect(result.verdict).toBe('wait');
        expect(result.nodes.skills.map(x => x.label)).toEqual(['Python']);
        expect(result.nodes.gaps).toMatchObject([{ unresolved: true, blocking: false, evidence: [{ source: 'jd', text: practice }] }]);
        expect(result.nodes.gaps).toHaveLength(1);
        const tailored = compareRequirements({ title: '示例', content, hints: [], jd });
        expect(tailored.find(x => x.jd === practice)).toMatchObject({ state: 'review', optional: false, clues: [] });
        expect(tailored).toHaveLength(2);
        expect(reviewRows({ content, jd_text: jd } as Candidate)).toEqual(tailored);
      }
    }
  });
  it('allows an explicit supplemental phrase but does not resolve the group or swallow a separate must-have', () => {
    const text = jd + 'Kafka 必须掌握。';
    const content = { projects: [{ highlights: ['用 Python 开发服务', '实现断点恢复'] }] };
    const rows = compareRequirements({ title: '示例', content, hints: [], jd: text }, ['断点恢复']);
    expect(rows.find(x => x.jd === practice && x.state === 'review')).toBeDefined();
    expect(rows.find(x => x.label === '断点恢复')).toMatchObject({ state: 'covered', optional: true });
    expect(rows.find(x => x.label === 'Kafka')).toMatchObject({ state: 'missing', optional: false });
    expect(analyze(text, content).verdict).toBe('wait');
    expect(analyze('熟悉 Java 或 Python。', content).verdict).toBe('advance');
  });
  it('keeps the actual open Agent framework and application experience separate from a satisfied open language requirement', () => {
    const framework = '熟悉 LangChain/AutoGen 等至少一种主流 Agent 开发框架';
    const application = '具备实际的 Agent 应用开发经验';
    const jd = '精通 Python/TypeScript等至少一种编程语言，' + framework + '，' + application;
    for (const [skills, highlights] of [
      [[], ['使用 TypeScript 开发订单服务']],
      [['LangChain', 'AutoGen'], ['使用 TypeScript 开发订单服务']],
      [[], ['使用 TypeScript 开发订单服务', '使用 LangChain 开发 Agent 应用']],
      [[], ['使用 Rust 开发订单服务', '使用 LangGraph 开发 Agent 应用']],
    ]) {
      const content: ResumeContent = { skills, projects: [{ highlights }] };
      const result = analyze(jd, content);
      expect(result.verdict).toBe('wait');
      expect(result.nodes.skills.map(row => row.label)).toEqual(['至少一门编程语言']);
      expect(result.nodes.gaps).toMatchObject([framework, application].map(text => ({
        label: text, state: 'check', unresolved: true, blocking: false, evidence: [{ source: 'jd', text }],
      })));
      expect(result.nodes.gaps).toHaveLength(2);
      const tailored = compareRequirements({ title: '示例', content, hints: [], jd });
      expect(tailored.filter(row => row.state === 'review')).toMatchObject([framework, application].map(text => ({
        label: text, jd: text, optional: false, clues: [],
      })));
      expect(tailored).toHaveLength(3);
      expect(reviewRows({ content, jd_text: jd } as Candidate)).toEqual(tailored);
      expect(prepare(result, 'hr')).toContain(framework);
      expect(prepare(result, 'hr')).toContain(application);
    }
  });

  it.each(['/', '、', '，', ', '])('retains the open framework group with %s and an independent Kafka requirement', separator => {
    const framework = '熟悉 ' + ['LangChain', 'AutoGen'].join(separator) + ' 等至少一种主流 Agent 开发框架';
    const jd = '需要 Kafka，' + framework + '，精通 Python/TypeScript等至少一种编程语言';
    const content: ResumeContent = { projects: [{ highlights: ['使用 TypeScript 开发服务', '使用 LangChain 开发 Agent 应用'] }] };
    const result = analyze(jd, content);
    expect(result.nodes.gaps).toMatchObject([
      { label: 'Kafka', blocking: true },
      { label: framework, unresolved: true, blocking: false, evidence: [{ source: 'jd', text: framework }] },
    ]);
    expect(result.nodes.gaps).toHaveLength(2);
    const selected = compareRequirements({ title: '示例', content, hints: [], jd }, ['LangChain']);
    expect(selected.find(row => row.label === framework)?.state).toBe('review');
    expect(selected.find(row => row.label === 'LangChain')).toMatchObject({ state: 'covered', optional: true });
    expect(selected.find(row => row.label === 'Kafka')).toMatchObject({ state: 'missing', optional: false });
    expect(analyze(jd, { projects: [{ highlights: ['使用 TypeScript 开发服务', '使用 Kafka 开发消息队列'] }] }).nodes.gaps)
      .toMatchObject([{ label: framework, unresolved: true, blocking: false }]);
    expect(analyze('熟悉 React 或 Vue。', { projects: [{ highlights: ['使用 React 开发组件'] }] }).verdict).toBe('advance');
  });

  it('preserves an explicitly open framework group even when its examples are known literal skills', () => {
    const framework = '熟悉 React/Vue 等至少一种主流前端开发框架';
    const jd = '需要 Java；' + framework + '；另需 Kafka';
    const content: ResumeContent = { projects: [{ highlights: ['使用 Java 开发服务', '使用 React 开发组件'] }] };
    const result = analyze(jd, content);
    expect(result.nodes.skills.map(row => row.label)).toEqual(['Java']);
    expect(result.nodes.gaps).toMatchObject([
      { label: 'Kafka', blocking: true },
      { label: framework, unresolved: true, blocking: false, evidence: [{ source: 'jd', text: framework }] },
    ]);
    expect(result.nodes.gaps).toHaveLength(2);
  });

  it('does not create extra JD rows from tags in a descriptive clause, but supports a literal explicit requirement without tags', () => {
    const jd = '需要 Java。团队使用 RabbitX。要求熟悉 AcmeQL。';
    const input = (skills: string[]) => ({ skills, projects: [{ highlights: ['使用 Java 开发订单服务', '使用 AcmeQL 开发查询'] }] });
    const rows = (skills: string[]) => compareRequirements({ title: '示例', content: input(skills), jd, hints: [] });
    expect(rows([])).toEqual(rows(['RabbitX', 'AcmeQL']));
    expect(rows([]).map(x => [x.label, x.state])).toEqual([['Java', 'covered'], ['AcmeQL', 'covered']]);
    const tagsOnly = compareRequirements({ title: '示例', content: { skills: ['AcmeQL'] }, jd, hints: [] });
    expect(tagsOnly.find(x => x.label === 'AcmeQL')?.state).toBe('mention');
  });
});

describe('explicit counted choices from the original JD', () => {
  const two = '精通 Java、Go、Python 中至少两种';
  const bracket = '熟练掌握至少两门后端编程语言（Java/Rust/C++ 均可）';
  const count = (jd: string, content: ResumeContent) => {
    const result = analyze(jd, content);
    const group = [...result.nodes.skills, ...result.nodes.gaps].find(row => row.countChoice);
    const tailored = compareRequirements({ title: '示例', content, jd, hints: [] });
    expect(reviewRows({ content, jd_text: jd, resume_title: '示例' } as Candidate)).toEqual(tailored);
    expect(tailored.find(row => row.countChoice)?.countChoice).toEqual(group?.countChoice);
    return { group, result, tailored };
  };
  it.each([two, bracket])('counts two distinct practical languages without an invented third requirement: %s', jd => {
    const options = jd === two ? ['Java', 'Go', 'Python'] : ['Java', 'Rust', 'C++'];
    for (const pair of [[0, 1], [0, 2], [1, 2]]) {
      const content = { projects: [{ highlights: pair.map(i => '使用 ' + options[i] + ' 开发订单服务') }] };
      const { group, result, tailored } = count(jd, content);
      expect(group).toMatchObject({ label: jd, state: 'match', countChoice: { minimum: 2, matched: 2 } });
      expect(result.nodes.gaps.filter(row => row.blocking)).toHaveLength(0);
      expect(result.verdict).toBe('advance');
      expect(tailored.filter(row => !row.optional)).toMatchObject([{ label: jd, state: 'covered' }]);
    }
    for (const highlights of [[], ['使用 Java 开发订单服务']]) {
      const { group, result } = count(jd, { projects: [{ highlights }] });
      expect(group).toMatchObject({ label: jd, state: 'check', blocking: true, countChoice: { minimum: 2, matched: highlights.length } });
      expect(result.nodes.gaps.filter(row => row.blocking)).toEqual([group]);
      expect(result.verdict).toBe('wait');
    }
  });
  it('keeps strong evidence regardless of bullet order, and distinguishes aliases, tags and raw text', () => {
    const stack = '技术栈：Java、Python（已上线）';
    const java = '使用 Java 实现任务队列，技术栈另列 Python';
    const python = '使用 Python 编写回归脚本';
    const run = (highlights: string[], skills: string[] = [], raw_text?: string) =>
      count(two, { projects: [{ highlights }], skills, raw_text });
    expect(run([stack]).group?.countChoice?.matched).toBe(0);
    expect(run([java], ['Python'], '项目经历：使用 Python 编写脚本').group?.countChoice?.matched).toBe(1);
    expect(run([stack, java, python]).group?.countChoice?.matched).toBe(2);
    expect(run([python, java, stack]).group?.countChoice?.matched).toBe(2);
    expect(run(['使用 Go 开发服务', '使用 Golang 编写服务'], ['Python']).group?.countChoice?.matched).toBe(1);
    expect(count(two, { projects: [{ highlights: ['使用 Java 开发订单', '使用 Go 构建网关'] }],
      additional_text: '使用 Python 编写回归脚本' }).group?.countChoice?.matched).toBe(3);
    const unknown = '有 Kafka、断点恢复中至少一项实践经验';
    expect(analyze(unknown, { projects: [{ highlights: ['使用 Kafka 开发服务'] }] }).nodes.gaps)
      .toMatchObject([{ label: unknown, unresolved: true, blocking: false }]);
  });
  it.each([
    ['使用 Java 实现任务队列，未实际使用 Python', ['Java']],
    ['未使用Python，使用Java实现任务队列', ['Java']],
    ['未使用Python；使用Java实现任务队列', ['Java']],
    ['使用Java实现任务队列，未使用Python', ['Java']],
    ['使用 Java 实现任务队列，Python 开发由同事负责', ['Java']],
    ['同事用Python写数据管道，我使用Java实现任务队列', ['Java']],
    ['同事负责Python开发；我使用Java实现任务队列', ['Java']],
    ['使用Java实现任务队列，但同事使用Python开发数据管道', ['Java']],
    ['同事用Python开发数据管道，使用Java实现任务队列', []],
    ['同事用Python开发数据管道，我与同事一起使用Java实现任务队列', ['Java']],
    ['My colleague used Python to build the pipeline, but I used Java to build the queue', ['Java']],
    ['我与同事一起使用Python开发数据管道，使用Java实现任务队列', ['Java', 'Python']],
    ['未使用Java、Python', []],
    ['未使用Java，Python，Go', []],
    ['项目没有上线，但用Python编写了回归脚本', ['Python']],
    ['2024年未使用Python，2025年用Python编写回归脚本', ['Python']],
    ['I not only used Java to build the job queue, but also used Python to write regression tests', ['Java', 'Python']],
    ['I did not use Java to build the job queue, but I used Python to write regression tests', ['Python']],
    ['I used Java, not Python or Go', ['Java']],
  ] as const)('keeps attributed practice separate from denied or others-only work: %s', (highlight, expected) => {
    const content = { projects: [{ highlights: [highlight] }] };
    const { group, result, tailored } = count(two, content);
    expect(group?.countChoice?.matched).toBe(expected.length);
    expect(result.nodes.skills.filter(row => !row.countChoice).map(row => row.label).sort()).toEqual([...expected].sort());
    expect(group?.state).toBe(expected.length >= 2 ? 'match' : 'check');
    expect(tailored.find(row => row.countChoice)?.state).toBe(expected.length >= 2 ? 'covered' : 'review');
    expect(analyze('要求 Java、Python 和 Go。', content).nodes.skills.map(row => row.label).sort()).toEqual([...expected].sort());
  });
  it('keeps separate JD requirements after a denied requirement', () => {
    for (const jd of ['不要求Python，但必须熟悉Kafka', '不要求Python；必须熟悉Kafka', 'Python is not required, but Kafka is required']) {
      expect(analyze(jd).nodes.gaps.filter(row => row.blocking).map(row => row.label)).toEqual(['Kafka']);
    }
    expect(analyze('无需Python，也不要求Kafka').nodes.gaps.filter(row => row.blocking)).toEqual([]);
  });
  it('preserves a separately required skill and keeps true conjunctions', () => {
    const content = { projects: [{ highlights: ['使用 Java 开发订单', '使用 Python 编写脚本'] }] };
    for (const jd of [two + '。另需 Kafka。', two + '，Kafka 必须掌握。', '2）' + two + '，Kafka 必须掌握。', two + '。' + two + '。必须掌握 Kafka。']) {
      const { result, group, tailored } = count(jd, content);
      expect(group?.state).toBe('match');
      expect(tailored.filter(row => row.countChoice)).toHaveLength(1);
      expect(result.nodes.gaps.filter(row => row.blocking).map(row => row.label)).toEqual(['Kafka']);
      expect(tailored.find(row => row.label === 'Kafka')?.optional).toBe(false);
    }
    expect(analyze('掌握 Java、Go 和 Python。', content).nodes.gaps.filter(row => row.blocking).map(row => row.label)).toEqual(['Go']);
  });
  it.each(['有 Kafka、Redis 中的至少一项实践经验', '有 Kafka 或 Redis 中的至少一项实践经验', '有 Kafka、Redis 中至少一项实践经验'])('honors the explicit practice minimum regardless of separator: %s', jd => {
    const { group, result } = count(jd, { projects: [{ highlights: ['使用 Kafka 实现消息队列'] }] });
    expect(group).toMatchObject({ label: jd, state: 'match', countChoice: { minimum: 1, matched: 1 } });
    expect(result.nodes.gaps.filter(row => row.blocking)).toHaveLength(0);
    expect(result.verdict).toBe('advance');
    expect(count(jd, { skills: ['Kafka'] }).group?.state).toBe('check');
    expect(count(jd + '。必须掌握 Redis。', { projects: [{ highlights: ['使用 Kafka 实现消息队列'] }] }).result.nodes.gaps.filter(row => row.blocking).map(row => row.label)).toEqual(['Redis']);
  });
});
