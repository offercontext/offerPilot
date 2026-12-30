import { t } from '@/i18n';
import type { ApplicationSubmissionSnapshot } from '@/types/applicationOutcome';
import { clauses, compareEvidence } from '../personalFit/evidence';

type Archive = Pick<ApplicationSubmissionSnapshot, 'application_id' | 'id' | 'resume_id' | 'jd_version_id'
  | 'jd_version_number' | 'jd_snapshot' | 'resume_snapshot'>;
type Topic = { section: 'projects' | 'experience'; title: string; line: string };
export type PracticeObjective = 'verify_impact' | 'explain_system_design';
export type Session = { topic: Topic; jd: string; objective?: PracticeObjective };
type Kind = 'opening' | 'ownership' | 'boundary' | 'measurement' | 'reconcile' | 'impact' | 'tradeoff' | 'pressure' | 'transfer';
type Prompt = { kind: Kind; question: string; quote: string };
export type Turn = Prompt & { answer: string | null };
export const rounds = 5;
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const contact = /@|https?:\/\/|(?:^|\D)1[3-9]\d{9}(?!\d)|邮箱|手机号|联系电话|\b(?:e-?mail|tel|phone)\s*[:：]/i;

// Deliberately narrower than the archive reader. No live resume, imported text,
// contact fields, kit, notes, or unconfirmed material can become questions.
export function topics(row: Archive) {
  const result: Topic[] = [];
  if (![row.id, row.resume_id, row.application_id, row.jd_version_id, row.jd_version_number]
    .every(id => Number.isSafeInteger(id) && id > 0)) return result;
  for (const section of ['projects', 'experience'] as const) {
    const entries = row.resume_snapshot?.[section];
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      const obj: Record<string, unknown> = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : {};
      const title = [...new Set([obj.name, obj.company, obj.company_name, obj.title, obj.position, obj.role]
        .map(text).filter(value => value && !contact.test(value)))].join(' · ');
      const fields = [text(entry), obj.highlights, obj.bullets, obj.achievements, obj.responsibilities, obj.description, obj.detail];
      const lines = new Set(fields.flat().flatMap(field => text(field).split(/\r?\n/)).map(text));
      for (const line of lines) {
        if (line && !contact.test(line)) result.push({ section, title, line });
      }
    }
  }
  return result;
}

export function jobLines(row: Archive) {
  return [...new Set(clauses(text(row.jd_snapshot)).filter(line => !contact.test(line)))];
}

export function linkedRequirement(topic: Topic, lines: string[]) {
  // This isolated line is a practice topic, not proof that the entire
  // archived resume meets a counted skill group.
  const { skills } = compareEvidence(lines.join('\n'), { [topic.section]: [{ highlights: [topic.line] }] });
  const individual = skills.filter(skill => !skill.countChoice);
  const ref = individual.find(skill => !skill.optional) ?? individual[0];
  return ref ? lines.find(line => line.includes(ref.evidence[0].text)) ?? '' : '';
}

export function short(value: string, limit = 72) {
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean.length <= limit ? clean : clean.slice(0, limit).trimEnd() + '…';
}

// Units keep dates, phone numbers, product versions and "P95" out of numeric checks.
const measure = /(?<![\da-z.])\d{1,9}(?:\.\d+)?\s*(?:%|％|个百分点|毫秒|秒|分钟|小时|万元|万人|万次|万条|万单|倍|家|个客户|场|ms\b|sec(?:onds?)?\b|s\b|qps\b|tps\b|gb\b|mb\b)/gi;
export function metrics(value: string) {
  return [...new Set(value.match(measure))].slice(0, 6);
}
const normalized = (value: string) => value.toLowerCase().replace(/\s/g, '').replace('％', '%').replace('毫秒', 'ms');
const unit = (value: string) => normalized(value).replace(/^[\d.]+/, '');
function different(source: string[], reply: string[]) {
  return reply.find(number => source.some(term => unit(term) === unit(number))
    && !source.some(term => normalized(term) === normalized(number)));
}

// Exact decimal comparison without floating-point rounding; preserve the
// original figure for display. Only seconds and milliseconds share a unit.
function focusedValue(token: string) {
  const match = /^(\d+)(?:\.(\d+))?(.+)$/.exec(normalized(token))!;
  const [, whole, fraction = '', rawUnit] = match;
  const seconds = /^(?:秒|s|secs?|seconds?)$/.test(rawUnit);
  const digits = (whole + fraction).replace(/^0+/, '');
  const coefficient = digits.replace(/0+$/, '');
  const exponent = coefficient ? (seconds ? 3 : 0) - fraction.length + digits.length - coefficient.length : 0;
  return { dimension: seconds ? 'ms' : rawUnit, number: (coefficient || '0') + 'e' + exponent };
}

// Qualifiers belong to the adjacent figure, not another value in the same
// clause (e.g. a target followed by an actual measurement).
const numericBoundary = /[，,；;。！？!?\n]|\.(?=\s|$)/;
function figurePrefix(source: string, figure: RegExpExecArray) {
  const clause = source.slice(0, figure.index).split(numericBoundary).slice(-1)[0] ?? '';
  const previous = Array.from(clause.matchAll(measure)).slice(-1)[0];
  return previous ? clause.slice(previous.index + previous[0].length) : clause;
}
function nonObservedArchiveFigure(source: string, figure: RegExpExecArray) {
  const left = figurePrefix(source, figure);
  const right = source.slice(figure.index + figure[0].length).split(numericBoundary)[0];
  const qualifiers = Array.from(left.matchAll(/目标|假设|预计|预期|计划|如能|若能|未达到|未达|实测|实际|测得|\b(?:target|expected|planned|forecast|actual|measured|observed)\b/gi));
  const last = qualifiers.slice(-1)[0]?.[0] ?? '';
  return /目标|假设|预计|预期|计划|如能|若能|未达到|未达|\b(?:target|expected|planned|forecast)\b/i.test(last)
    || !Array.from(right.matchAll(measure)).length && /^\s*(?:[（(]\s*)?(?:是目标|作为目标|目标值|目标|预计|预期|\b(?:(?:as (?:a |the )?)?target|planned|expected)\b)/i.test(right);
}

// The archive is fixed for the entire session. A stated target must never
// become a competing observation when later turns mention measured results.
function hasNonObservedFigure(source: string, figures = Array.from(source.matchAll(measure))) {
  return figures.some(figure => nonObservedArchiveFigure(source, figure));
}

// Resolve a mixed baseline/goal/observation only if one explicitly measured
// non-baseline figure remains. Otherwise retain the original conservative
// rule for two linked before/after observations, not an arbitrary value list.
function archivedOutcome(source: string, figures: RegExpExecArray[]) {
  if (hasNonObservedFigure(source, figures)) {
    const observed = figures.filter(figure => {
      const left = figurePrefix(source, figure);
      return !nonObservedArchiveFigure(source, figure)
        && /实测|实际|测得|\b(?:actual|measured|observed)\b/i.test(left)
        && !/发布前|上线前|基线|\b(?:baseline|before)\b/i.test(left)
        // Explicitly not measured or not reached is not another observed result.
        && !/(?:未(?:能)?|尚未|没(?:有|能)?|无法|不是)\s*(?:实测|实际(?:测得)?|测得|达到)|\b(?:not|never)\s+(?:actually\s+)?(?:measured|observed|actual)\b/i.test(left);
    });
    return observed.length === 1 ? observed[0][0] : undefined;
  }
  if (figures.length === 1) return figures[0][0];
  if (figures.length !== 2) return undefined;
  const [before, after] = figures;
  if (focusedValue(before[0]).dimension !== focusedValue(after[0]).dimension
      || /目标|假设|预计|预期|没能|未能|尚未|而非|不同|\b(?:target|expected|planned|not|different)\b/i.test(source)) return undefined;
  const start = source.slice(0, before.index);
  const between = source.slice(before.index + before[0].length, after.index);
  const linked = /(?:从|\bfrom)\s*$/i.test(start) && /^\s*(?:降(?:至|到)|提升(?:至|到)|升(?:至|到)|增(?:至|到)|to)\s*$/i.test(between);
  const timed = /(?:发布前|上线前)\s*(?:为|是)?\s*[:：]?\s*$/.test(start)
    && /^\s*[,，、;；]?\s*(?:发布后|上线后)\s*(?:为|是)?\s*[:：]?\s*$/.test(between);
  return linked || timed ? after[0] : undefined;
}

// The focused question explicitly asks for other numbers. Only compare a
// clearly scoped result with the cited result, not every number in its unit.
function focusedNumbers(source: string, answer: string) {
  const stated = metrics(source).map(focusedValue);
  const figures = Array.from(source.matchAll(measure));
  const expected = archivedOutcome(source, figures);
  const expectedValue = expected && focusedValue(expected);
  const values = metrics(answer);
  // Even an equal reply cannot make a planned archive figure an observed
  // result. Ask about the measurement without asserting a contradiction.
  if (!expected && hasNonObservedFigure(source, figures)
      && values.some(value => stated.some(term => focusedValue(value).dimension === term.dimension))) {
    return { unclear: true };
  }
  const matchesStated = (value: ReturnType<typeof focusedValue>) =>
    stated.some(term => term.dimension === value.dimension && term.number === value.number);
  const candidates = new Set(values.filter(token => {
    const value = focusedValue(token);
    return stated.some(term => term.dimension === value.dimension)
      && (!expectedValue || expectedValue.dimension === value.dimension && expectedValue.number !== value.number);
  }).map(normalized));
  if (!candidates.size) return {};
  const clauses = answer.split(/[，,；;。！？!?\n]|\.(?=\s|$)/);
  const percentiles = (value: string) =>
    [...new Set(value.toLowerCase().match(/\bp\d{2}(?:\.\d+)?\b/g))];
  const cited = percentiles(source);
  const sameReference = /同一口径|相同口径|\bsame (?:metric|scope)\b/i.test(answer)
    || (/简历|投递版|\bresume\b|résumé/i.test(answer) && values.some(value => matchesStated(focusedValue(value))));
  const sourceHasOutcome = /降至|降到|提升|增长|发布后|上线后|实测|实际|测得|\b(?:to|after|actual|measured|observed)\b/i.test(source);
  const differentScope = /另(?:一个|一项|一组)|不同|(?:压测|测试|预发)环境|\b(?:different|another|staging)\b/i.test(answer);
  const outcome = /发布后|上线后|实测|实际|降至|降到|提升(?:了|至)?|(?:after (?:release|deploy)|actual|\bto)\b/i;
  const baseline = /发布前|上线前|基线|从\s*$|\b(?:baseline|before|from)\b/i;
  const separate = /目标|假设|预计|预期|分配(?:了)?\s*$|\b(?:target|allocation|sample)\b/i;
  let unclear = false;
  let discrepancy: string | undefined;
  for (const clause of clauses) {
    const matches = Array.from(clause.matchAll(measure));
    for (const [index, hit] of matches.entries()) {
      const value = hit[0];
      if (!candidates.has(normalized(value))) continue;
      const left = clause.slice(index ? matches[index - 1].index + matches[index - 1][0].length : 0, hit.index);
      // Negation qualifies this figure, not the whole reply.
      if (/(?:不是|并非|不等于|\bnot)\s*(?:简历(?:里|上)?的|投递版的)?\s*$/i.test(left)) continue;
      const right = clause.slice(hit.index + value.length, matches[index + 1]?.index ?? clause.length);
      // A marker just before the next figure belongs to that figure. A suffix
      // qualifies this one only when it is directly attached to the number.
      if (outcome.test(left) && (baseline.test(left) || separate.test(left))) {
        unclear = true;
        continue;
      }
      if (baseline.test(left) || separate.test(left) || /^\s*(?:作(?:为)?基线|是基线|的流量|\b(?:as (?:a |the )?baseline|of (?:the )?traffic)\b)/i.test(right)) continue;
      // Prefer the percentile next to this figure. Inherit it only when
      // the clause prefix mentions exactly one metric.
      const local = percentiles(left);
      const scope = local.length ? local : percentiles(clause.slice(0, hit.index));
      if (expected && !differentScope && sameReference && sourceHasOutcome && outcome.test(left)
          && cited.length === 1 && scope.length === 1 && cited[0] === scope[0]) {
        discrepancy ??= value;
      } else {
        unclear = true;
      }
    }
  }
  return { discrepancy, unclear, expected };
}

const unsure = /记不清|不确定|忘了|不记得|不清楚|不知道|没做过|并非我|不是我|不归我|不由我|我没(?:有)?(?:做|参与|负责)|不方便透露|未参与|不属实|不负责|无法确认|\b(?:unsure|not sure|wasn.t me|don.t know|can.t recall|didn.t work|not my)\b/i;
const individual = /(?:^|[^我])我(?!们)|本人|独立|亲自|\b(?:i|my|personally)\b/i;
const proof = /压测|日志|监控|对照|回放|抽样|埋点|访谈|实验|统计|复测|报表|看板|样本|基线|复查|验收|调研|记录|问卷|反馈|benchmark|baseline|monitor|log[s]?\b|sample|experiment|survey|A\/B/i;
const alternative = /取舍|相比|代价|替代|方案|成本|因为|相比之下|放弃|导致|权衡|相比于|trade.?off|because|instead|alternative|cost/i;

export function labels(): Record<Kind, string> {
  return {
    opening: t('还原现场'), ownership: t('个人贡献'), boundary: t('职责边界'), measurement: t('指标口径'),
    reconcile: t('核对数字'), impact: t('验证效果'), tradeoff: t('方案取舍'), pressure: t('意外情况'), transfer: t('迁移到目标岗位'),
  };
}

// Explicit integration of another person's work is a contribution of its own.
// Do not infer ownership of the integrated component or its stack.
const integrationTopic = /(?:接入|集成)[^，,；;。！？!?]{0,30}(?:同事|队友|他人)[^，,；;。！？!?]{0,30}(?:开发|实现|编写|提供)|\b(?:integrat(?:e|ed|ing)|connect(?:ed|ing))\b[^,;.!?]{0,65}\b(?:developed|built|written|provided) by (?:a |my )?(?:teammate|colleague)\b/i;

function pressure(line: string) {
  if (integrationTopic.test(line)) return t('假设接入的组件接口发生变化或返回错误，你负责的部分如何发现问题、限制影响并确认恢复？哪些信息需要向组件维护者核实？');
  if (/缓存|redis|cache/i.test(line)) return t('如果缓存集中失效，数据库负载突然上升，你会先观察什么、怎么止损？');
  if (/sql|数据库|索引|database/i.test(line)) return t('如果同一条查询在高峰期变慢，你会怎样定位瓶颈并判断是否回退？');
  if (/kafka|消息队列|回调|queue/i.test(line)) return t('如果同一条消息被处理了两次，怎样发现重复、限制影响并验证修复？');
  if (/用户|活动|运营|访谈|调研|user|campaign/i.test(line)) return t('如果样本集中在老用户，结论可能怎样偏离？你会补哪组对照？');
  return t('如果资源减半、交付日期不变，你会保留哪个环节？什么信号会让你调整决定？');
}

// Each decision uses only the selected pair and prior replies from this run.
// A difference is an invitation to check scope, never a verdict about truth.
export function ask({ topic, jd, objective }: Session, turns: Turn[]): Prompt | null {
  if (turns.length >= rounds) return null;
  const last = turns[turns.length - 1]?.answer ?? '';
  const quote = short(last, 82);
  const prompt = (kind: Kind, question: string): Prompt => ({ kind, question, quote });
  const seen = (kind: Kind) => turns.some(turn => turn.kind === kind);
  if (!turns.length && objective === 'verify_impact') return prompt('measurement',
    t('投递版写到「{line}」。你怎么验证这项改动的效果？说说对照基线、观察了多久，以及怎样区分其他同时变化的影响。没有可核对的数据就直接说明，并说说你会查什么。', {
      line: short(topic.line, 94).replace(/[。.]$/, ''),
    }));
  // The chosen archive is still the source. A possible failure is an
  // exercise, not evidence that it occurred or that the user owned the system.
  if (!turns.length && objective === 'explain_system_design') return prompt('pressure',
    t('投递版写到「{line}」。请讲清这段经历涉及的系统关键路径、一个可能的故障，以及你会依据什么决定回退或恢复。区分实际参与和假设；不清楚的环节请说明。', {
      line: short(topic.line, 94).replace(/[。.]$/, ''),
    }));
  if (!turns.length) return prompt('opening', t('简历里写到「{line}」。当时要解决什么问题？请分开讲团队的目标和你亲手做的一步。', { line: short(topic.line, 94).replace(/[。.]$/, '') }));
  if (turns.length === rounds - 1) return prompt('transfer',
    t('这份岗位要求「{jd}」。刚才的做法哪些可以复用，哪些必须重新验证？你会先问清什么？', { jd: short(jd, 104) }));
  const uncertain = !last || unsure.test(last);
  if (uncertain && !seen('boundary') && (last || turns.length < rounds - 2)) return prompt('boundary',
    t('先放下不确定的部分。你能确认哪一步是自己参与的，哪一步要向同事核实？如果没有直接参与，请说明你实际接触到的部分。'));
  const stated = metrics(topic.line);
  const numbers = metrics(last);
  const initialFocused = objective === 'verify_impact' && turns.length === 1 && turns[0].kind === 'measurement';
  const nonObserved = hasNonObservedFigure(topic.line);
  const focused = initialFocused || nonObserved ? focusedNumbers(topic.line, last) : undefined;
  const delta = focused ? focused.discrepancy : different(stated, numbers);
  if (!uncertain && delta && !seen('reconcile')) return prompt('reconcile',
    t('投递版写的是 {source}，刚才你提到 {number}。两者的对象、时间窗口和统计口径分别是什么？不确定的部分请标出来。', { source: focused?.expected ?? stated.join(' / '), number: delta }));
  if (!uncertain && focused?.unclear && (!nonObserved || initialFocused || !seen('measurement'))) return prompt('measurement',
    t('刚提到的数字各指什么？请区分基线、目标和实际结果。不确定的话，说说你会查哪份记录。'));
  if (turns.length === rounds - 2) return prompt('pressure', pressure(topic.line));
  if (!uncertain && !individual.test(last) && !seen('ownership') && !seen('boundary')) return prompt('ownership',
    t('把团队成果拆开看，你负责了哪个决定或交付物？其他人做了什么，又是谁验收的？'));
  const data = stated.length ? stated : numbers;
  if (data.length && !seen('measurement') && !seen('reconcile') && !(numbers.length >= 2 && proof.test(last))) {
    return prompt('measurement', t('关于 {numbers}，改动前后分别怎么测？样本、时间窗口和其他同时发生的变化如何排除？', { numbers: data.join(' / ') }));
  }
  if (!data.length && !seen('impact') && !proof.test(last)) return prompt('impact', integrationTopic.test(topic.line)
    ? t('你具体接入了哪部分？怎样核对接口契约和交付结果？如果实现由他人负责，请说明你能核实的范围。')
    : t('谁能观察到这一步的效果？给出一个可以回查的交付物、反馈或前后变化，不必补造数字。'));
  if (!seen('tradeoff')) return prompt('tradeoff',
    alternative.test(last) ? t('你提到了决策理由。如果最关键的限制消失了，你还会做相同选择吗？代价会怎么变？')
      : t('当时还有哪条路可走？请说一个具体限制，以及最终选择付出的代价。'));
  return prompt('impact', t('有没有一条与预期相反的反馈或结果？你会根据什么判断原先的解释有误？'));
}

const checkpoints = (): Record<Kind, string> => ({
  opening: t('用一个具体问题开场，标清个人动作和团队成果。'),
  ownership: t('找到一份自己交付的产物，区分协作人和验收人。'),
  boundary: t('把亲历、转述和待核实的部分分开说，避免代替团队认领成果。'),
  measurement: t('准备可回查的基线、样本、时间窗口和测量方式。'),
  reconcile: t('核实不同数字对应的时间、对象和口径，不要勉强统一。'),
  impact: t('用一条可复查的反馈或交付记录说明效果。'),
  tradeoff: t('补一个放弃的方案和一项真实成本。'),
  pressure: t('讲清第一步止损措施、观察信号和恢复条件。'),
  transfer: t('对照投递时的要求，指出一个能复用的做法和一个仍需验证的假设。'),
});

export function notes(session: Session, turns: Turn[]) {
  const next = checkpoints();
  const stated = metrics(session.topic.line);
  const nonObserved = hasNonObservedFigure(session.topic.line);
  const mentioned = new Set<string>();
  return turns.map(({ answer, kind }, index) => {
    // An explicit focus belongs to this question, not to keywords in its answer.
    // Adaptive follow-ups and their own retests can still cover responsibility.
    const chosenMeasurement = index === 0 && session.objective === 'verify_impact' && kind === 'measurement';
    const focused = (chosenMeasurement || nonObserved) && answer
      ? focusedNumbers(session.topic.line, answer) : undefined;
    const clarification = nonObserved && !!focused && !!focused.unclear;
    const reported = focused ? focused.discrepancy
      : answer && different(stated, metrics(answer).filter(value => !mentioned.has(normalized(value))));
    const number = reported && !mentioned.has(normalized(reported)) ? reported : undefined;
    if (number) mentioned.add(normalized(number));
    const uncertain = !!answer && unsure.test(answer);
    const follow = turns[index + 1];
    const reply = follow?.answer;
    const revisited = reply && !unsure.test(reply);
    if (!chosenMeasurement && !clarification && answer && !uncertain && !number && revisited && follow.kind === 'ownership' && individual.test(reply)) {
      return { index, signal: t('第 {n} 问补充了个人动作', { n: index + 2 }),
        advice: t('下次开场就把团队目标和自己完成的那一步放在一起讲。'), retestKind: 'ownership' as const, revisit: false };
    }
    const advice = number && revisited && follow.kind === 'reconcile'
      ? t('对照第 {n} 问的解释，核实两组数字的来源和时间范围。', { n: index + 2 })
      : number ? next.reconcile : uncertain && !chosenMeasurement ? next.boundary
        : clarification ? next.measurement : kind === 'opening' && answer && !individual.test(answer) ? next.ownership : next[kind];
    const signal = !answer ? t('已跳过') : uncertain ? t('有待核实')
      : number ? t('数字口径待核对') : focused?.unclear ? t('有待核实')
        : kind === 'opening' && !individual.test(answer) ? t('再讲讲本人负责的部分')
          : proof.test(answer) ? t('提及验证线索') : t('已作答');
    const retestKind = number ? 'reconcile' : uncertain && !chosenMeasurement ? 'boundary' : clarification ? 'measurement' : kind;
    return { index, signal, advice, retestKind, revisit: !answer || uncertain || !!number || !!focused?.unclear };
  });
}

export function transcript(row: Archive, session: Session, turns: Turn[]) {
  const review = notes(session, turns);
  const names = labels();
  return [
    t('投递版模拟面试') + ' · ' + t('档案 #') + row.id + ' · ' + t('简历 #{id}', { id: row.resume_id }) + ' · JD v' + row.jd_version_number,
    [session.topic.title, session.topic.line].filter(Boolean).join('\n'), session.jd,
    ...turns.map((turn, i) => [
      (i + 1) + '. ' + names[turn.kind] + ' · ' + turn.question,
      turn.answer ?? t('已跳过'), review[i].signal + ' · ' + review[i].advice,
    ].join('\n')),
  ].join('\n\n');
}
