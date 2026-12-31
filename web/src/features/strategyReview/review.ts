import { t } from '@/i18n';
import { STAGE_LABELS } from '@/lib/applicationCommunicationDraft';
import { strategyReviewUtcMicros } from '@/lib/strategyReviewTime';
import type { Application } from '@/types/application';
import type { ApplicationFeedbackTag, ApplicationOutcomeStage } from '@/types/applicationOutcome';
import type { RecordedOutcome, ReviewArchive, ReviewData, ReviewInterview } from '@/services/strategyReview';

import type { PracticeObjective } from '../submissionPractice/practice';

type Owner = Pick<Application, 'id' | 'company_name' | 'position_name' | 'status' | 'job_url'>;
type Submission = { kind: 'submission'; app: Owner; archive: ReviewArchive };
type Interview = { kind: 'interview'; app: Owner; event: ReviewInterview };
type Outcome = { kind: 'outcome'; app: Owner; archive: ReviewArchive; result: RecordedOutcome };
export type Fact = Submission | Interview | Outcome;
export type Step = {
  kind: 'theme' | 'stage' | 'inspect' | 'progress' | 'missing' | 'follow' | 'notes';
  title: string; basis: string; action: string; check: string; facts: Fact[]; objective?: PracticeObjective;
};
export const tagNames = (): Record<ApplicationFeedbackTag, string> => ({
  communication: t('沟通表达'), technical_depth: t('技术深度'), system_design: t('系统设计'),
  domain_experience: t('领域经验'), leadership: t('领导力'), collaboration: t('协作'), other: t('其他'),
});

const practiceObjectives: Partial<Record<ApplicationFeedbackTag, PracticeObjective>> = {
  technical_depth: 'verify_impact', system_design: 'explain_system_design',
};

function actionFor(tag: ApplicationFeedbackTag) {
  return {
    technical_depth: t('选一条投递版经历，练习解释用什么做对照、观察了多久、怎么区分其他变化。没有数据就说明还能查什么。'),
    communication: t('选一个项目，先用一句话讲结果，再用一分钟说明你的动作和依据。'),
    system_design: t('用投递版的一个系统画出关键路径，准备一个故障场景和回退条件。'),
    domain_experience: t('把岗位的行业要求和你做过的相似流程并排，标清能迁移和需要补课的部分。'),
    leadership: t('选一次你负责的决策，区分个人判断、团队分工和最终验收。'),
    collaboration: t('用一次跨团队分歧练习说明各方约束、你的协调动作和结果。'),
    other: t('先对照原始反馈，挑一个具体问题复查。'),
  }[tag];
}

// Only an exact saved HTTP(S) link within the same employer and role reduces
// evidence independence. Do not infer identity from titles or rewrite URLs;
// each application and its archives remain independently selectable.
function recurrenceKey(app: Owner) {
  const url = app.job_url?.trim();
  if (!url || !/^https?:\/\//i.test(url)) return 'app:' + app.id;
  try {
    const parsed = new URL(url);
    if (parsed.username || parsed.password || (parsed.pathname === '/' && !parsed.search)) return 'app:' + app.id;
  } catch {
    return 'app:' + app.id;
  }
  return 'posting:' + JSON.stringify([app.company_name.trim(), app.position_name.trim(), url]);
}
const jobCount = (facts: Fact[]) => new Set(facts.map(fact => recurrenceKey(fact.app))).size;
const byNewest = (a: Outcome, b: Outcome) => strategyReviewUtcMicros(b.result.occurred_at)
  - strategyReviewUtcMicros(a.result.occurred_at) || b.result.id - a.result.id;
const stages: ApplicationOutcomeStage[] = ['screening', 'written_test', 'interview'];

// Distinct owned interview events let a prior advance and later rejection
// coexist, but only within one exact submission. Never infer a round from dates.
function isPriorInterviewProgress(earlier: Outcome, later: Outcome) {
  const first = earlier.result.interview_event_id;
  const next = later.result.interview_event_id;
  return earlier.result.result === 'advanced' && earlier.result.stage === 'interview'
    && later.result.stage === 'interview' && earlier.app.id === later.app.id
    && earlier.archive.id === later.archive.id
    && typeof first === 'number' && Number.isSafeInteger(first) && first > 0
    && typeof next === 'number' && Number.isSafeInteger(next) && next > 0 && next !== first
    && strategyReviewUtcMicros(earlier.result.occurred_at) < strategyReviewUtcMicros(later.result.occurred_at);
}

// A tag belongs to a user-entered record, not necessarily to a particular
// sentence of feedback. A repeated tag is a prompt to inspect, never a cause.
function recurring(outcomes: Outcome[]): Step | undefined {
  const names = tagNames();
  const groups: { stage: ApplicationOutcomeStage; tag?: ApplicationFeedbackTag; facts: Outcome[]; jobs: number }[] = [];
  for (const stage of stages) {
    const rows = outcomes.filter(row => row.result.stage === stage);
    const otherOutcomes = new Map<string, Outcome[]>();
    for (const row of rows) {
      if (['rejected', 'no_response'].includes(row.result.result)) continue;
      const key = recurrenceKey(row.app);
      const samePosting = otherOutcomes.get(key) ?? [];
      samePosting.push(row);
      otherOutcomes.set(key, samePosting);
    }
    const rejected = rows.filter(row => row.result.result === 'rejected'
      && !(otherOutcomes.get(recurrenceKey(row.app)) ?? []).some(other => !isPriorInterviewProgress(other, row)));
    const jobs = jobCount(rejected);
    if (jobs < 2) continue;
    groups.push({ stage, facts: rejected, jobs });
    for (const tag of Object.keys(names) as ApplicationFeedbackTag[]) {
      if (tag === 'other') continue;
      const facts = rejected.filter(row => row.result.has_external_feedback && row.result.feedback_tags.includes(tag));
      const count = jobCount(facts);
      if (count >= 2) groups.push({ stage, tag, facts, jobs: count });
    }
  }
  // Filtering preserves the newest-first outcome order. Break ties with
  // actual feedback time, so widening the period doesn't favor older stages.
  const best = groups.sort((a, b) => Number(!!b.tag) - Number(!!a.tag)
    || b.jobs - a.jobs || byNewest(a.facts[0], b.facts[0]))[0];
  if (!best) return;
  const { tag, stage, facts, jobs } = best;
  const name = STAGE_LABELS[stage];
  const check = t('下一次只改这一处。记录同一阶段的反馈，再判断是否保留这个改法。');
  if (tag) return {
    kind: 'theme', facts, check,
    title: t('先核对「{tag}」相关反馈', { tag: names[tag] }),
    basis: t('{jobs} 个岗位在{stage}阶段的未通过记录中，都有反馈原文和这个标签。标签不代表未通过的原因。', { jobs, stage: name }),
    action: actionFor(tag),
    // Only interview-stage, recurring themes already supported by the selected
    // records may suggest a focus; it is not a diagnosis or a required test.
    objective: stage === 'interview' ? practiceObjectives[tag] : undefined,
  };
  return {
    kind: 'stage', facts, check,
    title: t('对照两次{stage}的记录', { stage: name }),
    basis: t('{jobs} 个岗位记过{stage}未通过。仅凭相同阶段，无法判断原因是否相同。', { jobs, stage: name }),
    action: stage === 'screening' ? t('对照两份投递版的主要要求和经历，只改一条最缺依据的表述。可在历史记录里选择「把改法带到下一次投递」。')
      : stage === 'written_test' ? t('先回忆一道笔试题并练习；如果记录了原时间限制，可以按该限制再做。两次题目都有依据时，再比较。')
        : t('选一份投递档案，按当时的简历练一个项目的职责、取舍和结果。两次追问都有记录时，再对照。'),
  };
}

function mayStillBeWaiting({ app, result }: Outcome) {
  if (result.result !== 'no_response' || ['offer', 'closed'].includes(app.status)) return false;
  if (app.status === 'interview' && result.stage === 'written_test') return false;
  return !(['written_test', 'interview'].includes(app.status) && ['applied', 'screening'].includes(result.stage));
}

function suggest(outcomes: Outcome[], interviews: Interview[], submissions: Submission[], missing: Submission[]): Step | undefined {
  const focus = recurring(outcomes);
  if (focus) return focus;
  const notes = interviews.filter(row => !row.event.has_note);
  if (notes.length) return {
    kind: 'notes', facts: notes, title: t('先补一场面试的关键追问'),
    basis: t('有 {n} 场已完成面试没有关联笔记。', { n: notes.length }),
    action: t('从最近一场开始，记下一个原问题、当时的回答和对方接下来的追问。'),
    check: t('下次遇到同类问题后，对照两次追问，看看还需要讲清哪一步。'),
  };
  const rejected = outcomes.filter(row => row.result.result === 'rejected');
  if (rejected.length) return {
    kind: 'inspect', facts: rejected, title: t('逐条核实未通过记录'),
    basis: t('有 {n} 条未通过记录，当前依据不足以归纳共同问题。', { n: rejected.length }),
    action: t('先读对应档案；有原始反馈时再核对，把对方明确说过的内容和自己的推测分开。没有反馈时，先记下一个想核实的问题。'),
    check: t('在下一条同阶段记录里确认这个问题是否再次出现。'),
  };
  // A historical "no response" remains visible. Only recommend following up
  // when no subsequent result, interview or newer submission supersedes it.
  const activity = new Map<number, number>();
  const track = (id: number, at: string) => activity.set(id, Math.max(activity.get(id) ?? -Infinity, strategyReviewUtcMicros(at)));
  for (const row of outcomes) if (row.result.result !== 'no_response') track(row.app.id, row.result.occurred_at);
  for (const row of interviews) track(row.app.id, row.event.scheduled_at);
  const submitted = new Map<number, number>();
  for (const row of submissions) submitted.set(row.app.id, Math.max(submitted.get(row.app.id) ?? -Infinity, strategyReviewUtcMicros(row.archive.submitted_at)));
  // A later explicit wait for this same archive and stage replaces only
  // the action's evidence, not the earlier recorded outcomes. A different
  // stage, a different application or a different interview event may
  // represent an independent wait. Unknown interview identity proves nothing.
  const latestWait = new Map<string, Outcome>();
  const waitKey = (row: Outcome) => JSON.stringify([row.app.id, row.archive.id, row.result.stage,
    row.result.stage === 'interview' ? row.result.interview_event_id ?? 'record:' + row.result.id : null]);
  for (const row of outcomes) {
    if (row.result.result !== 'no_response') continue;
    const key = waitKey(row);
    const previous = latestWait.get(key);
    // Equal recorded times have no known event order. Choose one stable
    // representative by the existing display order without erasing history.
    if (!previous || byNewest(row, previous) < 0) latestWait.set(key, row);
  }
  const waiting = outcomes.filter(row => mayStillBeWaiting(row)
    && (activity.get(row.app.id) ?? -Infinity) < strategyReviewUtcMicros(row.result.occurred_at)
    && (submitted.get(row.app.id) ?? -Infinity) <= strategyReviewUtcMicros(row.result.occurred_at)
    && row === latestWait.get(waitKey(row)));
  if (waiting.length) return {
    kind: 'follow', facts: waiting, title: t('核对历史等待记录'),
    basis: t('{n} 个岗位有明确的「暂无回复」记录，请核实最新状态。', { n: jobCount(waiting) }),
    action: t('核实约定的回复时间和最近的沟通，再决定是否需要跟进。'),
    check: t('收到答复后把新结果记在对应档案下，保留原来的等待记录。'),
  };
  if (missing.length) return {
    kind: 'missing', facts: missing, title: t('核对投递档案的后续进展'),
    basis: t('本期有 {n} 份投递档案未关联结果。没有结果记录不等于对方没有回复。', { n: missing.length }),
    action: t('对照邮件或沟通记录，只给有明确进展的那份档案补记结果。'),
    check: t('还在等待的投递可以留空，等有新事实再回来。'),
  };
  const progressed = outcomes.filter(row => ['advanced', 'offer_received'].includes(row.result.result));
  if (progressed.length) return {
    kind: 'progress', facts: progressed, title: t('留下一条可以复用的做法'),
    basis: t('{n} 个岗位记录过推进或收到 Offer。仅凭结果无法确定哪项准备起了作用。', { n: jobCount(progressed) }),
    action: t('从推进的投递版里挑一个项目，记下对方具体问了什么、你展示了什么依据。'),
    check: t('下次遇到相似岗位，观察同一案例是否仍能回答对方的问题。'),
  };
  if (outcomes.length || interviews.length) return {
    kind: 'inspect', facts: [...outcomes, ...interviews], title: t('从一条记录开始回看'),
    basis: t('现有记录没有显示重复出现的待核对事项。'),
    action: t('选一次面试或结果，写下一条希望保留的做法和一件下次想确认的事。'),
    check: t('等有相近岗位的记录后再比较，不急着改变方向。'),
  };
}

// This is a navigation choice, not a diagnosis or an automatic practice
// source. Only recommendations supported by recorded interview-stage outcomes qualify.
export function rehearsalSources(step: Step | undefined): Fact[] {
  if (!step || !['theme', 'stage'].includes(step.kind) || jobCount(step.facts) < 2
    || !step.facts.every(fact => fact.kind === 'outcome' && fact.result.stage === 'interview')) return [];
  const archives = new Map<string, Fact>();
  for (const fact of step.facts) {
    if (fact.kind !== 'outcome') continue;
    const key = fact.app.id + '/' + fact.archive.id;
    if (!archives.has(key)) archives.set(key, { kind: 'submission', app: fact.app, archive: fact.archive });
  }
  return [...archives.values()];
}

function owners(apps: Application[]) {
  return new Map(apps.filter(app => !app.deleted_at).map(app => [app.id, app]));
}

export function directions(data: ReviewData, apps: Application[]) {
  const available = owners(apps);
  const names = [...data.archives, ...data.interviews].map(item => available.get(item.application_id)?.position_name.trim());
  return [...new Set(names.filter((name): name is string => !!name))].sort();
}

export function deriveReview(data: ReviewData, apps: Application[], direction: string) {
  const available = owners(apps);
  const submissions: Submission[] = [];
  const interviews: Interview[] = [];
  const outcomes: Outcome[] = [];
  for (const archive of data.archives) {
    const app = available.get(archive.application_id);
    if (!app || (direction && app.position_name.trim() !== direction)) continue;
    if (archive.in_period) submissions.push({ kind: 'submission', app, archive });
    for (const result of archive.outcomes) outcomes.push({ kind: 'outcome', app, archive, result });
  }
  for (const event of data.interviews) {
    const app = available.get(event.application_id);
    if (app && (!direction || app.position_name.trim() === direction)) interviews.push({ kind: 'interview', app, event });
  }
  outcomes.sort(byNewest);
  const missing = submissions.filter(item => !item.archive.outcomes.length);
  const earlier = outcomes.filter(row => !row.archive.in_period).length;
  const jobs = jobCount(submissions);
  return { submissions, interviews, outcomes, missing, earlier, jobs, step: suggest(outcomes, interviews, submissions, missing) };
}
