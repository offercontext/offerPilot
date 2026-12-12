import { t } from '@/i18n';
import { cities } from '@/lib/memoryInsights';
import { memoryStatus } from '@/lib/memoryOverview';
import type { ConfirmedMemory } from '@/services/confirmedMemory';
import { clauses, type Citation, type Finding } from './evidence';

const roles = [
  /后端|服务端|back[ -]?end/i, /前端|front[ -]?end/i, /全栈|full[ -]?stack/i,
  /产品经理|产品管理|product manag/i, /数据分析|data analyst/i, /算法|机器学习|machine learning/i,
  /数据工程|data engineer/i, /测试开发|软件测试|\bqa\b/i, /运维|devops|\bsre\b/i,
  /交互设计|用户体验|ux design/i, /视觉设计|ui 设计|ui design/i, /运营|operations/i,
  /人力资源|招聘|recruit/i, /财务|会计|accounting/i, /市场营销|marketing/i, /销售|sales/i,
];
const negative = /不考虑|不接受|不希望|不要|不想|拒绝|避免|谢绝|不做|不愿|不去|不再|排除|不能|无法|不支持|不允许|\b(?:no|never|avoid|cannot|can't|don't|not)\b/i;
const strict = /只(?:接受|考虑|想|能|找|在|要)|必须|仅限|仅接受|只能接受|不能|拒绝|不接受|不考虑|不允许|\b(?:only|must|cannot|never|no)\b/i;
const uncertain = /如果|除非|可能|偶尔可以|也行|视情况|可以商量|或者|均可|不限|[？?]|(?:^|\s)(?:if|unless|maybe|either)\b/i;
const travel = /出差|差旅|\btravel(?:ling)?\b/i;
const longTrip = /长期|频繁|经常|高频|frequent|extensive|long[- ]term/i;
const overtime = /加班|双休|单休|大小周|996|\bovertime\b|weekends?/i;
const remote = /远程|居家|\bremote\b/i;
const onsite = /坐班|到岗|线下办公|现场办公|驻场|on[- ]?site|in[- ]office/i;
const location = /工作地点|办公地点|工作地|办公地|工作城市|办公城市|工作地址|办公地址|工作位置|\b(?:base[d]?|location)\b/i;
const modeQuestion = () => t('团队的到岗要求和远程办公安排是怎样的？');
const cityQuestion = () => t('这个岗位的常驻办公地点在哪里，城市可以选择吗？');
const travelQuestion = () => t('这个岗位通常多久出差一次，每次大约多长时间？');
export const hoursQuestion = () => t('团队平时的工作节奏如何，周末加班多吗？');

function cityIds(text: string) {
  const value = text.normalize('NFKC').toLowerCase();
  return cities.flatMap((aliases, index) => aliases.some(alias => /[a-z]/.test(alias)
    ? new RegExp('\\b' + alias + '\\b').test(value) : value.includes(alias)) ? [index] : []);
}

function classifyGoal(text: string, position: string): Finding {
  const evidence: Citation[] = [{ source: 'memory', text }, { source: 'position', text: position }];
  const wanted = roles.filter(pattern => pattern.test(text));
  const shared = wanted.some(pattern => pattern.test(position)) || text.toLowerCase().includes(position.trim().toLowerCase()) && !!position.trim();
  const match = shared && !negative.test(text) && !uncertain.test(text);
  return {
    label: match ? t('方向一致') : t('方向待核对'), evidence,
    state: match ? 'match' : 'check', blocking: !match,
    note: match ? t('目标与岗位名称指向同一方向') : t('请对照目标，核实实际工作内容'),
  };
}

type Topic = 'city' | 'travel' | 'hours' | 'mode';
type Priority = { text: string; value: string; firm: boolean; unsure: boolean };

export function currentPriorities(rows: ConfirmedMemory[], now: number) {
  return rows.filter(row => row && row.metadata?.evidence_status === 'user_confirmed'
    && (row.metadata.category === 'goal' || row.metadata.category === 'preference')
    && typeof row.content === 'string' && row.content.trim() && memoryStatus(row, now) === 'active');
}

export function comparePriorities(position: string, jd: string, rows: ConfirmedMemory[], now: number) {
  const goal: Finding[] = [];
  const preferences: Finding[] = [];
  const grouped = new Map<Topic, Priority[]>();
  const seen = new Set<string>();
  for (const row of currentPriorities(rows, now)) {
    const text = row.content.trim();
    if (seen.has(text)) continue;
    seen.add(text);
    const isGoal = row.metadata?.category === 'goal';
    let recognized = false;
    const parts = clauses(text).flatMap(line => line.split(/[,，]/)).map(part => part.trim());
    for (const part of parts) {
      const firm = strict.test(part);
      const no = negative.test(part);
      const add = (topic: Topic, value: string, unsure = false) => {
        recognized = true;
        const list = grouped.get(topic) ?? [];
        list.push({ text, value, firm, unsure: unsure || uncertain.test(text) });
        grouped.set(topic, list);
      };
      const ids = cityIds(part);
      if (ids.length && /希望|工作|求职|优先|考虑|目标|偏好|地点|定居|留在|倾向|只在|prefer|only|work in|based in/i.test(part)) {
        add('city', String(ids[0]), no || ids.length > 1);
      }
      if (travel.test(part)) add('travel', longTrip.test(part) ? 'long' : 'any', !no);
      if (overtime.test(part)) add('hours', /双休|单休|大小周|周末|weekend/i.test(part) ? 'weekend' : 'hours',
        !no && !/双休/.test(part) || no && /双休/.test(part));
      if (remote.test(part) || onsite.test(part)) {
        add('mode', remote.test(part) !== no ? 'remote' : 'onsite', remote.test(part) && onsite.test(part));
      }
    }
    const direction = parts.find(part => roles.some(pattern => pattern.test(part)));
    if (isGoal && (direction || !recognized)) goal.push(classifyGoal(direction ?? text, position));
    else if (!recognized && /薪|通勤|福利|公司|团队|岗位|职业|工作|调休|假期|年假|行业|salary|benefits|commute|team|schedule/i.test(text)) preferences.push({
      label: t('其他偏好'), state: 'check', blocking: strict.test(text), note: t('请与岗位原文对照，当前无法可靠判断'),
      question: /通勤|commute/i.test(text) ? cityQuestion() : undefined,
      evidence: [{ source: 'memory', text }],
    });
  }

  const sentences = clauses(jd);
  const lines = sentences.flatMap(line => line.split(/[，,]/)).map(value => value.trim());
  const conditions = {
    city: { label: t('办公地点'), question: cityQuestion(), test: (line: string) => location.test(line) || /(?:在|于).{2,5}(?:办公|工作)$/.test(line) },
    travel: { label: t('出差安排'), question: travelQuestion(), test: (line: string) => travel.test(line) },
    hours: { label: t('工作节奏'), question: hoursQuestion(), test: (line: string) => overtime.test(line) },
    mode: { label: t('办公方式'), question: modeQuestion(), test: (line: string) => remote.test(line) || onsite.test(line) },
  };

  for (const [topic, list] of grouped) {
    const { label, test, question } = conditions[topic];
    // Keep comma-separated location options together. A list of possible
    // offices does not establish a mandatory relocation.
    const relevant = (topic === 'city' ? sentences : lines).filter(test);
    const evidence: Citation[] = [...new Set(list.map(priority => priority.text))].map(text => ({ source: 'memory', text }));
    for (const text of relevant.slice(0, 3)) evidence.push({ source: 'jd', text });
    const firm = list.some(item => item.firm);
    const value = list[0].value;
    const ambiguous = list.some(item => item.unsure || item.value !== value);
    const line = relevant[0] ?? '';
    let same = false;
    let opposite = false;
    if (!ambiguous && relevant.length === 1 && !uncertain.test(line)) {
      if (topic === 'city') {
        const ids = cityIds(line);
        same = ids.length === 1 && String(ids[0]) === value && !negative.test(line);
        opposite = ids.length === 1 && !same && !negative.test(line) && !remote.test(jd) && !/可选|全国|多地/.test(jd);
      } else if (topic === 'travel') {
        const none = /(?:无需|无须|不要求|不需要|不涉及|不用|无|不)(?:长期|频繁|经常)?出差|no (?:business )?travel/i.test(line);
        same = none && (value === 'long' || !longTrip.test(line));
        opposite = !none && (value !== 'long' || longTrip.test(line))
          && /(?:需要|需|必须|要求|每月|定期|经常|长期|频繁|mandatory|required|must)/i.test(line)
          && !/优先|可选|偶尔|较少|经验|经历|不|无|optional|not required/i.test(line);
      } else if (topic === 'hours') {
        same = value === 'weekend' ? /双休|weekends off/i.test(line) && !/不|无|大小周/.test(line)
          : /(?:无需|无须|不需要|不用|不|无)加班|no overtime/i.test(line);
        opposite = !/不|无|偶尔|可选|自愿|optional/i.test(line)
          && (value === 'weekend' ? /单休|大小周|996/.test(line) : /996|必须加班|需经常加班|required overtime/i.test(line));
      } else {
        const onsiteOnly = /不(?:接受|允许|支持)远程|不可远程|no remote/i.test(line)
          || onsite.test(line) && !remote.test(line) && !/不|无|optional|not required|no /i.test(line)
            && /必须|要求|需|只|仅|全职|每天|only|required/i.test(line);
        const remoteOnly = remote.test(line) && !onsite.test(line) && !negative.test(line)
          && /完全|全职|纯|全程|仅|只|fully|only|100%/i.test(line);
        same = value === 'remote' ? remoteOnly : onsiteOnly;
        opposite = value === 'remote' ? onsiteOnly : remoteOnly;
      }
    }
    const state = same ? 'match' : firm && opposite ? 'conflict' : 'check';
    preferences.push({
      label, state, evidence, blocking: state === 'check' && (firm || ambiguous),
      note: same ? t('与已确认的偏好一致') : state === 'conflict' ? t('岗位条件与你的明确限制冲突')
        : ambiguous ? t('偏好有多个条件，请先核对') : !line ? t('岗位描述未明确说明，建议问 HR')
          : t('需要向 HR 确认实际安排'),
      question: same ? undefined : topic === 'travel' && state === 'conflict'
        ? t('想了解出差的频率和单次时长。团队是否可以灵活安排或远程协作？') : question,
    });
  }
  const hoursMissing = !grouped.has('hours') && !overtime.test(jd);
  return { goal, preferences, hoursMissing };
}
