import { t } from '@/i18n';
import type { ConfirmedMemory } from '@/services/confirmedMemory';
import type { ReviewCitations } from './reviewCitations';
import type { ResumeContent } from '@/types/resume';
import { compareEvidence, countChoiceLabel, type Finding } from './evidence';
import { comparePriorities, hoursQuestion } from './priorities';
import { assessConditions, conditionId, needsReview, type Condition, type Marks } from './qualifications';

export type Dimension = 'goal' | 'skills' | 'preferences' | 'experience' | 'gaps';
export type Preparation = 'resume' | 'interview' | 'hr';
export type Analysis = {
  nodes: Record<Dimension, Finding[]>;
  verdict: 'advance' | 'wait' | 'caution';
  reason: string;
  hoursMissing: boolean;
  conditions: Condition[];
  marks: Marks;
};
type Inputs = {
  position: string;
  jd: string;
  content: ResumeContent;
  memories: ConfirmedMemory[];
  now: number;
  citations?: ReviewCitations;
  marks?: Marks;
};

export function analyzeFit({ position, jd, content, memories, now, citations, marks = new Map() }: Inputs): Analysis {
  const { skills, gaps, experience } = compareEvidence(jd, content, citations);
  const { goal, preferences, hoursMissing } = comparePriorities(position, jd, memories, now);
  const nodes = { goal, skills, experience, gaps, preferences };
  const conditions = assessConditions(jd, content);
  const unresolved = conditions.filter(row => needsReview(row, marks.get(conditionId(row))));
  const conflict = preferences.find(row => row.state === 'conflict');
  const pending = [...preferences, ...goal].find(row => row.blocking);
  const gap = gaps.find(row => row.blocking);
  const unknown = gaps.find(row => row.unresolved);
  const matched = skills.filter(row => row.state === 'match' && !row.countChoice);
  const rawOnly = skills.find(row => row.state === 'check' && (!row.optional || !matched.length));
  const verdict = conflict ? 'caution' : unresolved.length || gap || unknown || pending || rawOnly || !matched.length ? 'wait' : 'advance';
  const reason = conflict ? t('先和 HR 确认「{topic}」是否有调整空间。', { topic: conflict.label })
    : unresolved.length ? t('先核对{topics}，再决定是否推进。', { topics: [...new Set(unresolved.map(row => row.label))].slice(0, 3).join(' / ') })
    : pending ? t('先核对「{topic}」，再决定是否推进。', { topic: pending.label })
    : unknown ? t('先核对岗位原文中的实践要求，再决定是否推进。')
    : gap?.countChoice ? countChoiceLabel(gap.countChoice) + ' · ' + t('请核对其余选项中真实做过的经历。')
    : gap?.choice ? t('从 {skills} 中任选一项核对项目经历。', { skills: gap.choice })
    : gap ? t('优先补充 {skill} 的项目证据。', { skill: gap.label })
    : rawOnly ? t('请先把 {skill} 的原文线索核对到可导出的简历中。', { skill: rawOnly.label })
    : matched.length ? t('可以围绕 {skills} 的实际经历准备沟通。', { skills: list(matched) })
    : t('暂未找到足够的经历线索，请先对照岗位原文。');
  return { nodes, verdict, reason, hoursMissing, conditions, marks };
}

function list(rows: Finding[]) {
  return rows.slice(0, 3).map(item => item.label).join(' · ');
}

export function practiceQuestion(skill: string) {
  if (/kafka|rabbitmq|rocketmq/i.test(skill)) return t('消费 {skill} 消息时处理成功却没能提交进度，重试如何避免重复处理？怎么验证？', { skill });
  if (/redis/i.test(skill)) return t('Redis 热点缓存集中失效时，如何保护数据库并验证方案？');
  if (/sql|oracle|mongodb/i.test(skill)) return t('一条 {skill} 查询突然变慢，先看哪些数据？如何判断优化有效？', { skill });
  if (/^java$|spring|python|^go(?:lang)?$|node/i.test(skill)) return t('一个 {skill} 服务的延迟翻倍，怎样区分代码、下游依赖和资源瓶颈？', { skill });
  if (/react|vue|typescript|javascript/i.test(skill)) return t('用 {skill} 开发的列表在滚动时卡顿，如何定位原因并比较改动前后的表现？', { skill });
  if (/用户|产品|运营|数据分析|需求分析|市场调研/.test(skill)) return t('新用户留存下降，如何用{skill}验证原因？你会依据什么决定下一步？', { skill });
  return t('什么时候会选择 {skill}？替代方案是什么？怎样验证效果？', { skill });
}

export function prepare(result: Analysis, action: Preparation): string {
  const { skills: findings, preferences, experience } = result.nodes;
  const unknown = result.nodes.gaps.filter(row => row.unresolved);
  const gaps = result.nodes.gaps.filter(row => !row.optional && !row.unresolved && !row.countChoice);
  if (action === 'hr') {
    const questions = new Set<string>();
    for (const row of result.conditions) {
      const mark = result.marks.get(conditionId(row));
      if (mark !== 'prepare' && needsReview(row, mark)) questions.add(row.question);
    }
    for (const row of unknown) if (row.question) questions.add(row.question);
    for (const row of [...preferences].sort((a, b) => Number(b.state === 'conflict') - Number(a.state === 'conflict'))) {
      if (row.question) questions.add(row.question);
    }
    if (result.hoursMissing) questions.add(hoursQuestion());
    if (!questions.size) questions.add(t('能否介绍一下入职前三个月最重要的交付目标？'));
    return [t('您好，感谢您介绍这个岗位！想再请教几个细节。'),
      ...[...questions].map((question, index) => (index + 1) + '. ' + question), t('谢谢您！')].join('\n');
  }
  // An upload can supply a lead, but the editable and copyable suggestions
  // must never quote its raw text as an existing line of the saved resume.
  const skills = findings.filter(row => row.state === 'match' && !row.countChoice);
  const toCheck = result.conditions.filter(row => result.marks.get(conditionId(row)) === 'prepare');
  const reminder = [toCheck.length ? t('需准备') + ' · ' + toCheck.map(row => row.label).join(' / ') : '',
    unknown.length ? t('先核对岗位原文中的实践要求，再决定是否推进。') + '\n' + list(unknown) : '',
    ...result.nodes.gaps.filter(row => row.countChoice).map(row => countChoiceLabel(row.countChoice!) + ' · ' + row.label)].filter(Boolean).join('\n');
  const clues = findings.filter(row => row.state === 'check');
  if (action === 'resume') {
    const example = experience.find(row => row.state === 'match')?.evidence[0]?.text;
    return [
      reminder,
      clues.length ? t('仅在上传原文中找到 {skills} 的经历线索，核对后可补入新版本。', { skills: list(clues) }) : '',
      skills.length ? t('把涉及 {skills} 的经历前移，先写自己完成的工作，再写验证结果。', { skills: list(skills) })
        : t('从岗位职责里挑一项你实际做过的工作，用一段经历回应它。'),
      example ? t('可改写的原句 · {example}', { example }) : '',
      skills.length ? t('改写模板 · 在 [业务场景] 中，使用 {skill} 完成 [具体任务]，通过 [验证方式] 确认 [实际结果]。', { skill: skills[0].label })
        : t('改写模板 · 为解决 [具体问题]，我负责 [实际工作]，结果是 [可核实的变化]。'),
      gaps.length ? t('核对 {skills}。有实际经验就补上场景和贡献，没有做过的内容留作面试准备。', { skills: list(gaps) }) : '',
    ].filter(Boolean).join('\n\n');
  }
  const practice = gaps.length ? gaps : findings.filter(row => !row.countChoice);
  const focus = practice[0]?.label;
  return [
    reminder,
    focus ? t('10 分钟 · 对照岗位原文，梳理 {skills} 的关键概念和适用场景。', { skills: list(practice) })
      : t('10 分钟 · 从岗位原文选出最重要的一项职责，列出自己的相关经历。'),
    focus ? t('15 分钟 · 模拟追问') + '\n' + practiceQuestion(focus)
      : t('15 分钟 · 练习回答你解决过的一个难题，解释取舍和验证方式。'),
    skills.length ? t('5 分钟 · 用 {skill} 的真实案例练习两分钟回答，复听并补齐个人贡献。', { skill: skills[0].label })
      : t('5 分钟 · 复盘回答，区分做过的实践和待验证的设想。'),
  ].filter(Boolean).join('\n\n');
}
