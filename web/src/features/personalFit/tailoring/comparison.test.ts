import { describe, expect, it } from 'vitest';
import type { TailoringSource } from '@/services/resumeTailoring';
import { compareEvidence } from '../evidence';
import { analyzeFit, prepare } from '../analysis';
import { compareRequirements, describeDraft, previewEdits, resolveEdits } from './comparison';

const source: TailoringSource = {
  application_id: 2, jd_version_id: 4, resume_id: 7, source_fingerprint: '0'.repeat(64), empty: false,
  company: '星河', position: '后端开发', title: '通用版',
  jd: '要求 Java、Redis、Kafka、Go、MySQL。Docker 加分。无需 Python。',
  content: {
    contact: { name: '候选人' }, projects: [{ name: '交易平台', highlights: ['维护服务', '用 Java 完成对账'] }],
    skills: ['Kafka'], raw_text: '项目经历：使用 Redis 优化订单读取。私人备注不入简历。',
  },
  hints: [
    { kind: 'story', id: 5, title: '订单查询', fingerprint: '1'.repeat(64),
      lines: ['用 MySQL 优化查询', '不熟悉 Kafka', '正在学习 Docker'] },
    { kind: 'history', id: 11, title: '旧简历', fingerprint: '2'.repeat(64),
      lines: ['用 Go 编写监控', '采用 JavaScript 制作页面'] },
  ],
};

describe('job tailoring', () => {
  it('distinguishes exportable lines from clues, unsubstantiated mentions and optional gaps', () => {
    const rows = compareRequirements(source);
    const byName = (label: string) => rows.find(row => row.label === label)!;
    expect(rows).toHaveLength(6);
    expect(byName('Java')).toMatchObject({ state: 'covered', current: { text: '用 Java 完成对账', item: 0, line: 1 } });
    expect(byName('Redis')).toMatchObject({ state: 'clue', clues: [{ kind: 'raw' }] });
    expect(byName('Redis').clues[0].text).not.toContain('私人备注');
    expect(byName('MySQL').clues[0].kind).toBe('story');
    expect(byName('Go').clues[0].kind).toBe('history');
    expect(byName('Kafka').state).toBe('mention');
    expect(byName('Docker')).toMatchObject({ state: 'missing', optional: true, clues: [] });
    expect(describeDraft(byName('Docker')).text).toBe('');
  });

  it('rechecks the preview without saving old uploads, private hints, or duplicating shared targets', () => {
    const rows = compareRequirements(source);
    const redis = rows.find(row => row.label === 'Redis')!;
    const java = rows.find(row => row.label === 'Java')!;
    const mysql = rows.find(row => row.label === 'MySQL')!;
    const edits = [describeDraft(redis), describeDraft(java), describeDraft(mysql)];
    expect(resolveEdits(edits)).toBeNull();
    expect(edits[2].reference).toEqual({ kind: 'story', id: 5, fingerprint: '1'.repeat(64) });
    expect(resolveEdits([...edits, { ...edits[1], text: '其他表述' }])).toBe('duplicate');
    expect(resolveEdits([edits[0], edits[0]])).toBe('duplicate');
    const next = previewEdits(source.content, edits);
    expect(next).not.toHaveProperty('raw_text');
    expect(next.projects).toEqual([{ name: '交易平台', highlights: ['用 Java 完成对账', '维护服务'] }]);
    expect(source.content.projects).not.toEqual(next.projects);
    expect(JSON.stringify(next)).not.toMatch(/私人备注|订单查询|监控/);
    const after = compareRequirements({ ...source, content: next });
    expect(after.filter(row => row.state === 'covered').map(row => row.label).sort()).toEqual(['Java', 'MySQL', 'Redis']);
    expect(compareEvidence(source.jd, next).skills).toHaveLength(3);
  });

  it('keeps mandatory requirements ahead of optional roles and avoids treating negation as practice', () => {
    const result = compareRequirements({ ...source, jd: 'Docker 加分。需要 Redis 和 Java。',
      content: { additional_text: '不会 Redis。技术栈：Docker。用 Java 实现交易网关。' } });
    expect(result.find(row => row.label === 'Redis')?.state).toBe('missing');
    expect(result.find(row => row.label === 'Docker')?.state).not.toBe('covered');
    expect(result.find(row => row.label === 'Java')?.state).toBe('covered');
    const raw = analyzeFit({ jd: '需要 Redis。', position: '', content: source.content, memories: [], now: 1 });
    expect(raw.verdict).toBe('wait');
  });

  it.each([
    '熟悉 Java 或 Python 任意一种',
    '熟悉 Java，或 Python 任意一种',
    'Experience with Java or Python',
    'Experience with Java, or Python',
  ])('keeps a fulfilled alternative from becoming a required résumé edit: %s', jd => {
    const rows = compareRequirements({ ...source, jd });
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'Java', state: 'covered' }),
      expect.objectContaining({ label: 'Python', state: 'missing', optional: true }),
    ]));
  });

  it.each([
    '熟悉 Java，或 Python 任意一种。另需 Python',
    'Experience with Java, or Python. Python is required',
    '熟悉 Java，Python',
    'Experience with Java, Python',
    'Experience with Java, Oracle',
  ])('does not drop an independent requirement: %s', jd => {
    const uncovered = compareRequirements({ ...source, jd }).filter(row => row.state === 'missing');
    expect(uncovered).toHaveLength(1);
    expect(uncovered[0]).toMatchObject({ label: jd.includes('Oracle') ? 'Oracle' : 'Python', optional: false });
  });

  it('keeps unsupported job terms visible via explicit selections from the JD', () => {
    const special = { ...source, jd: '负责跨境选品。', content: { additional_text: '负责跨境选品，落地供应商评估。' } };
    expect(compareRequirements(special, ['跨境选品'])).toMatchObject([{ label: '跨境选品', state: 'covered' }]);
    expect(compareRequirements(special, ['不在岗位里的能力'])).toHaveLength(0);
  });

  it('keeps raw-only clues out of reordering and copyable examples, including alternatives', () => {
    const inputs = { position: '后端', content: source.content, memories: [], now: 1 };
    const alone = analyzeFit({ ...inputs, jd: '需要 Redis。' });
    expect(prepare(alone, 'resume')).not.toMatch(/前移|优化订单读取/);
    expect(prepare(alone, 'resume')).toContain('Redis');
    expect(prepare(alone, 'interview')).not.toContain('Redis 的真实案例');
    const either = analyzeFit({ ...inputs, jd: '需要 Redis 或 Java。' });
    expect(either.verdict).toBe('advance');
    expect(prepare(either, 'resume')).toContain('Java 的经历前移');
    expect(prepare(either, 'resume')).not.toContain('优化订单读取');
  });

  it('does not upgrade interests or a list in other information to work already done', () => {
    const content = { additional_text: '求职目标：Java 开发。正在学习 Redis。感兴趣的工具：Kafka。' };
    expect(compareRequirements({ ...source, content, hints: [] }).some(row => row.state === 'covered')).toBe(false);
    const [first] = compareRequirements({ ...source, jd: '要求 Redis。', hints: [{
      kind: 'story', id: 12, title: '线上优化', fingerprint: '0'.repeat(64), lines: ['负责 Redis 查询优化'],
    }] });
    expect(first.clues.map(item => item.kind)).toEqual(['story', 'raw']);
  });

  it('never hides or changes the addressing of an accepted requirement when adding a longer phrase', () => {
    const base = { ...source, jd: 'Java 开发。熟悉 Java。',
      content: { projects: [{ highlights: ['用 Java 开发对账功能', '用 Java 修改脚本'] }] } };
    const before = compareRequirements(base);
    const after = compareRequirements(base, ['Java 开发']);
    expect(after.find(item => item.label === 'Java')).toEqual(before[0]);
  });
});
