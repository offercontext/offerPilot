import { describe, expect, it } from 'vitest';
import type { ConfirmedMemory, MemoryCategory } from '@/services/confirmedMemory';
import type { OpportunityFitV2StageResponse } from '@/types/opportunityFitReview';
import type { ResumeContent } from '@/types/resume';
import { analyzeFit, prepare } from './analysis';
import { projectCitations } from './reviewCitations';

const now = Date.parse('2026-12-12T00:00:00Z');
const jd = '工作地点：杭州。需要熟悉 Java、Spring Boot 和 Kafka。需每月长期出差。';
const projects = [{ name: '交易平台', highlights: ['用 Java 和 Spring Boot 实现订单对账。'] }];
const memory = (content: string, category: MemoryCategory = 'preference'): ConfirmedMemory => ({
  id: content, content, state: 'active', current_version: 1, confirmed_at: '2026-12-11',
  metadata: { category, valid_until: null, evidence_status: 'user_confirmed' },
});
const goals = [memory('目标岗位是后端开发', 'goal'), memory('杭州优先')];
function analyze(text = jd, memories = goals, content: ResumeContent = { projects, skills: ['Kafka'] }) {
  return analyzeFit({ position: 'Java 后端工程师', jd: text, memories, content, now });
}

describe('personal job fit', () => {
  it('keeps the full evidence trail and distinguishes a mention from a project', () => {
    const result = analyze(jd, [...goals, memory('不接受长期出差'), memory('我精通 Kafka', 'skill')]);
    expect(result.verdict).toBe('caution');
    expect(result.nodes.goal[0].state).toBe('match');
    expect(result.nodes.preferences.map(item => item.state)).toEqual(['match', 'conflict']);
    expect(result.nodes.preferences[1].evidence.map(row => row.text)).toEqual(['不接受长期出差', '需每月长期出差']);
    expect(result.nodes.skills.map(row => row.label)).toEqual(['Java', 'Spring Boot']);
    expect(result.nodes.experience).toHaveLength(1);
    expect(result.nodes.experience[0].evidence.some(row => row.text.includes('实现订单对账'))).toBe(true);
    expect(result.nodes.gaps[0]).toMatchObject({ label: 'Kafka', state: 'check' });
    expect(result.nodes.gaps[0].evidence.map(row => row.source)).toEqual(['jd', 'skills']);
    expect(JSON.stringify(result)).not.toContain('我精通');
    expect(prepare(result, 'resume')).toContain('Kafka');
    expect(prepare(result, 'interview')).toContain('Kafka');
    const message = prepare(result, 'hr');
    expect(message).toContain('出差');
    expect(message).toContain('加班');
    expect(message).not.toMatch(/不接受|杭州|Kafka|对账/);
  });

  it('does not turn goals, raw CV text, personal assertions or negated skills into project evidence', () => {
    const fit = analyze('要求 Java、Kafka', [memory('我做过 Kafka', 'experience')], {
      career_intent: { target_roles: ['Java'] }, raw_text: '熟悉 Kafka', contact: { email: 'java@work.cn' },
      projects: [{ name: 'Java', highlights: ['尚未使用 Java'] }], experience: ['JavaScript 开发'],
    });
    expect(fit.verdict).toBe('wait');
    expect(fit.nodes.skills).toHaveLength(0);
    expect(fit.nodes.gaps.map(row => row.label)).toEqual(['Java', 'Kafka']);
    expect(JSON.stringify(fit)).not.toContain('java@work.cn');
    expect(analyze('无需掌握 Kafka。要求 Java。').nodes.gaps).toHaveLength(0);
    expect(analyze('要求 Java 或 Python，Kafka 是加分项。').verdict).toBe('advance');
    expect(analyze('要求 Java，Kafka 必须掌握。').verdict).toBe('wait');
  });

  it('excludes withdrawn, expired, unconfirmed and deleted rows even if they are cached', () => {
    const row = memory('不接受出差');
    const rows: ConfirmedMemory[] = [
      { ...row, state: 'withdrawn' }, { ...row, state: 'deleted' },
      { ...row, temporal_status: 'expired' }, { ...row, metadata: undefined },
      { ...row, metadata: { ...row.metadata!, valid_until: new Date(now).toISOString() } },
    ];
    const result = analyze('工作地点：杭州。要求 Java。必须长期出差。', [...goals, ...rows]);
    expect(result.verdict).toBe('advance');
    expect(JSON.stringify(result)).not.toContain(row.content);
  });

  it('separates firm restrictions, softer preferences, conflicting goals and unknowns', () => {
    const city = '工作地点：上海。要求 Java。';
    expect(analyze(city, [memory('只考虑杭州')]).verdict).toBe('caution');
    expect(analyze(city, [memory('杭州优先')]).nodes.preferences[0].state).toBe('check');
    expect(analyze(city, [memory('只考虑杭州'), memory('只考虑上海')]).verdict).toBe('wait');
    expect(analyze('团队服务上海客户。要求 Java。', [memory('只考虑杭州')]).nodes.preferences[0].state).toBe('check');
    expect(analyze('工作地点：上海或杭州。要求 Java。', [memory('只考虑北京')]).verdict).not.toBe('caution');
    expect(analyze('工作地点：上海，允许远程办公。要求 Java。', [memory('只考虑杭州')]).verdict).not.toBe('caution');
    expect(analyze('无需长期出差。要求 Java。', [memory('不接受长期出差')]).verdict).toBe('advance');
    expect(analyze('可接受出差者优先。要求 Java。', [memory('不接受长期出差')]).verdict).toBe('wait');
    expect(analyze('要求 Java。必须坐班。', [memory('只考虑远程办公')]).verdict).toBe('caution');
    expect(analyze('要求 Java。', [memory('不考虑后端开发', 'goal')]).nodes.goal[0].state).not.toBe('match');
  });

  it('compares non-engineering roles and keeps unrelated prose out of all drafts', () => {
    const result = analyzeFit({
      position: '产品经理', jd: '负责用户研究和数据分析。工作地点：杭州。',
      content: { experience: ['独立负责用户研究并完成数据分析'] }, now,
      memories: [memory('希望做产品经理', 'goal'), memory('不接受加班，原因是私人安排')],
    });
    expect(result.nodes.skills.map(row => row.label)).toEqual(['用户研究', '数据分析']);
    expect(result.nodes.goal[0].state).toBe('match');
    for (const action of ['resume', 'interview', 'hr'] as const) {
      expect(prepare(result, action)).not.toContain('私人安排');
    }
    expect(prepare(result, 'hr')).toContain('加班');
    expect(analyze('沟通顺畅，热爱工作。').verdict).toBe('wait');
  });

  it('keeps ambiguous job conditions open instead of manufacturing a red conflict', () => {
    expect(analyze('办公地点：北京，深圳。需要 Java', [memory('只考虑深圳')]).verdict).toBe('wait');
    expect(analyze('无需现场办公。要求 Java。', [memory('只接受远程办公')]).verdict).not.toBe('caution');
    expect(analyze('需有长期出差经验。要求 Java。', [memory('不接受长期出差')]).verdict).not.toBe('caution');
    expect(analyze('工作地点：上海。要求 Java。', [memory('只考虑杭州或上海')]).verdict).toBe('wait');
    expect(analyze('工作地点：杭州。要求 Java。', [memory('请用中文回复')]).nodes.preferences).toEqual([]);
    expect(analyze('工作地点：杭州。要求 Java。', [memory('想做后端，不接受加班', 'goal')]).nodes.goal[0].state).toBe('match');
  });

  it('does not treat skill lists or future learning as a project and can cite actual uploaded project work', () => {
    const fit = analyze('要求 Java、Kafka、Redis 和 Go', [], {
      projects: [{ highlights: ['技术栈：Kafka、Java', '打算用 Go 开发网关'] }],
      raw_text: '求职目标：Java 工程师。项目经历：使用 Redis 优化订单读取。',
    });
    expect(fit.nodes.skills.map(item => item.label)).toEqual(['Redis']);
    expect(fit.nodes.experience[0].evidence[0].source).toBe('raw_text');
    expect(analyze('Java、Go、Python 中至少掌握一种。').verdict).toBe('advance');
    expect(analyze('Java、Python、Kafka。', [], { projects: ['无 Java 项目经验', '不会 Python', '正在学习 Kafka'] }).nodes.skills).toEqual([]);
  });

  it('can use a matching JD and resume skill name outside the built-in vocabulary without quoting unrelated fields', () => {
    const result = analyze('要求熟悉 RabbitX。', [], {
      skills: ['RabbitX'], experience: [{ detail: '使用 RabbitX 实现消息处理' }], contact: { name: 'RabbitX' },
    });
    expect(result.nodes.skills.map(item => item.label)).toEqual(['RabbitX']);
    expect(result.nodes.experience[0].evidence[0].source).toBe('experience');
    expect(analyze('要求熟悉 RabbitX。', [], { skills: ['RabbitX'], experience: ['用 RabbitXPro 实现消息处理'] }).nodes.skills).toEqual([]);
  });

  it('compares common English preferences without treating ordinary verbs as technology names', () => {
    const result = analyzeFit({
      position: 'Backend Engineer', jd: 'Location: Hangzhou. We go to market in April. Frequent travel required. Experience with Java.',
      content: { projects: [{ bullets: ['Built the queue in Java'] }] }, now,
      memories: [memory('I want a backend role', 'goal'), memory('I prefer working in Hangzhou'), memory('I cannot travel')],
    });
    expect(result.nodes.goal[0].state).toBe('match');
    expect(result.nodes.preferences.map(item => item.state)).toEqual(['match', 'conflict']);
    expect(result.nodes.gaps).toEqual([]);
  });

  it('ties the review label to the cited clause even if another clause mentions the same term', () => {
    const result = analyzeFit({
      position: '后端开发', jd: '团队使用 Kafka。需要负责 Kafka 消费监控。', memories: [], now,
      content: { projects }, citations: { resumeId: 8, stage: 'deep_review', excerpts: ['负责 Kafka 消费监控'] },
    });
    expect(result.nodes.gaps[0].evidence[0]).toMatchObject({ review: 'deep_review', text: '需要负责 Kafka 消费监控' });
  });

  it('retains demonstrated work next to a negated skill and defers explicit unresolved restrictions', () => {
    const result = analyze('需要 Java，了解 Kafka 更佳。', [], { projects: ['用 Java 开发结算系统，未使用 Kafka'] });
    expect(result.nodes.skills.map(row => row.label)).toEqual(['Java']);
    expect(result.nodes.gaps[0]).toMatchObject({ label: 'Kafka', blocking: false });
    expect(result.verdict).toBe('advance');
    const restricted = analyze('需要 Java。', [memory('通勤时间必须少于 45 分钟')]);
    expect(restricted.verdict).toBe('wait');
    expect(prepare(restricted, 'hr')).toContain('办公地点');
    expect(prepare(restricted, 'hr')).not.toContain('45 分钟');
  });

  it('only highlights original JD excerpts for the current application, JD and resume', () => {
    const stage = {
      application_id: 3, resume_id: 5, jd_version_id: 7, stage_status: 'ready', stage: 'triage', confirmation_token: 'one-use',
      proposal: { stage: 'triage', risks: [{ text: '助手的判断', evidence_refs: [
        { source: 'jd', path: '/jd_text', excerpt: 'Kafka' },
        { source: 'user_assertion', path: '/0', excerpt: 'Java' },
        { source: 'jd', path: '/jd_text', excerpt: 'Spring Boot 已掌握' },
      ] }] },
    } as OpportunityFitV2StageResponse;
    const citations = projectCitations(stage, 3, 7, jd);
    expect(citations).toEqual({ resumeId: 5, stage: 'triage', excerpts: ['Kafka'] });
    for (const patch of [{ application_id: 1 }, { resume_id: null }, { jd_version_id: 6 }, { stage_status: 'source_conflict' as const }]) {
      expect(projectCitations({ ...stage, ...patch }, 3, 7, jd)).toBeUndefined();
    }
    const result = analyzeFit({ position: '后端', jd, content: { projects }, memories: [], now, citations });
    expect(result.nodes.gaps[0].evidence[0].review).toBe('triage');
    expect(result.nodes.skills.every(row => !row.evidence[0].review)).toBe(true);
    expect(JSON.stringify(result)).not.toContain('助手的判断');
  });
});
