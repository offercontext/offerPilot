import { t } from '@/i18n';
import type { ResumeContent } from '@/types/resume';
import { clauses } from './evidence';

type Kind = 'years' | 'degree' | 'major' | 'industry' | 'certificate' | 'intake' | 'alternative';
export type Condition = {
  kind: Kind;
  label: string;
  source: string;
  evidence: string[];
  supported: boolean;
  optional: boolean;
  question: string;
};
export type Mark = 'verified' | 'prepare' | 'ask';
export type Marks = ReadonlyMap<string, Mark>;
export const conditionId = (row: Condition) => row.kind + '/' + row.source;

const year = /(?:\d{1,2}|[一二三四五六七八九十两]{1,3})\s*(?:[-~–至到]\s*\d{1,2})?\s*\+?\s*(?:年(?!度|薪|假|终|龄|一度|内毕业)|years?\b)/i;
const tenure = /经验|经历|年限|从业|工作|研发|开发|实战|实操|任职|管理|相关|experience|\byears?\s+of\b/i;
const graduate = /(?:20\d{2}|\d{2})\s*届|应届(?:生|毕业生)|校招限定|(?:class of|graduat(?:e|ing|ion) in)\s+20\d{2}/i;
const credential = /资格证|执业证|从业证|证书|持证|持有.{1,14}证|(?:通过|取得|具备|持有).{0,12}(?:认证|[四六]级)|\b(?:PMP|CPA|CFA|CET[- ]?[46]|certified|certification|license|licence)\b/i;
const major = /(?:[\p{Script=Han}]{2,14}类?|相关)专业(?:背景|毕业|优先|出身|学位|$|[，,、（）() ])|major(?:ing)? in\b|degree in\b/iu;
const domain = /(?:游戏|金融|银行|电商|物流|支付|医疗|教育|制造|零售|保险|汽车|证券|互联网|跨境|行业|领域).{0,14}(?:经验|经历|背景)|(?:industry|domain) experience/i;
const optional = /优先|加分|更佳|可选|preferred|nice[- ]to[- ]have|a plus|bonus|optional/i;
const required = /必须|至少|不得少于|硬性|务必|强制|仅限|只招|\b(?:must|required|mandatory|minimum)\b/i;
const alternatives = /或(?:者)?|等效|同等(?:经验|实践|能力|学力)|可放宽|亦可|也可|\b(?:or|equivalent|alternatively)\b/i;
const degrees = [
  /大专|专科|associate['’]?s? degree/i,
  /本科|学士|bachelor/i,
  /硕士|\bmaster(?:['’]?s\b| degree)/i,
  /博士|ph[. ]?d\b|doctorate/i,
];

// "Master's or above" sets the same lower bound as "master's and above".
// Ignore only that connector when identifying alternative routes. Keep the
// original clause, other alternatives, and additional restrictions intact.
function hasAlternative(source: string) {
  const withoutLowerBound = source
    .replace(/((?:大专|专科|本科|学士|硕士|博士)(?:研究生|学历|学位)?)\s*或(?:者)?\s*以上(?=\s*(?:学历|学位|研究生|[（(]|$))/g, '$1及以上')
    .replace(/(\b(?:associate|bachelor|master|doctorate|ph[. ]?d)(?:['’]s)?(?:\s+degree)?)\s+or\s+(?:above|higher)(?:\s+degree)?(?=\s*(?:[（(]|$))/gi, '$1');
  return alternatives.test(withoutLowerBound);
}

const listMarker = /^\s*(?:[-*•]|\d{1,2}[、)）.])\s*/;

// Split only an unambiguous trailing preference from a plain degree floor.
// A comma inside that preference may separate majors, not conditions. Other
// parentheses (especially exceptions and restrictions) retain legacy parsing.
function qualificationPieces(clause: string): string[] {
  clause = clause.replace(listMarker, '');
  const pieces: string[] = [];
  const brackets: string[] = [];
  let start = 0;
  for (let index = 0; index < clause.length; index++) {
    const char = clause[index];
    if (char === '(' || char === '（') brackets.push(char === '(' ? ')' : '）');
    else if (char === ')' || char === '）') {
      if (brackets.pop() !== char) return clause.split(/[,，]/);
    } else if (!brackets.length && /[,，]/.test(char)) {
      pieces.push(clause.slice(start, index));
      start = index + 1;
    }
  }
  if (brackets.length) return clause.split(/[,，]/);
  pieces.push(clause.slice(start));

  return pieces.flatMap(piece => {
    const match = piece.trim().match(/^([^（()）]+?)\s*(?:（([^（()）]+)）|\(([^（()）]+)\))$/);
    if (match) {
      const base = match[1].trim();
      const preference = (match[2] ?? match[3]).trim();
      const plainFloor = /^(?:要求|必须|至少|只招)?\s*(?:(?:20\d{2}|\d{2})\s*届\s*)?(?:大专|专科|本科|学士|硕士|博士)(?:研究生|学历|学位)?\s*(?:(?:及|或(?:者)?)以上)?\s*(?:研究生|学历|学位)?$/.test(base)
        || /^(?:must hold\s+(?:a\s+)?|minimum\s+)?(?:associate|bachelor|master|doctorate|phd)(?:['’]s)?(?:\s+degree)?(?:\s+(?:or (?:higher|above)|and above))?$/i.test(base);
      const degreePreference = /^(?:大专|专科|本科|学士|硕士|博士)(?:研究生|学历|学位)?\s*(?:优先|加分|更佳)$/.test(preference)
        || /^(?:associate|bachelor|master|doctorate|phd)(?:['’]s)?(?:\s+degree)?\s+(?:preferred|a plus|optional)$/i.test(preference);
      const majorPreference = /^[\p{Script=Han}]+(?:[、，,]\s*[\p{Script=Han}]+)*专业\s*(?:优先|加分|更佳)$/u.test(preference)
        && major.test(preference) && !required.test(preference) && !hasAlternative(preference)
        && !/要求|须有|另需|还需|仅|只|不|部分|方向|同时|证书|经验|经历|毕业|学位/.test(preference)
        && rank(preference) < 0;
      if (plainFloor && rank(base) >= 0 && (degreePreference || majorPreference)) {
        return [base, preference];
      }
    }
    return piece.split(/[,，]/);
  });
}

function rank(value: string) {
  return degrees.findIndex(test => test.test(value));
}
function rows(raw: unknown): Record<string, unknown>[] {
  return Array.isArray(raw) ? raw.filter(item => item && typeof item === 'object' && !Array.isArray(item)) : [];
}
const field = (raw: unknown) => typeof raw === 'string' ? raw.trim() : '';

function messages(): Record<Kind, [string, string]> {
  return {
    degree: [t('学历要求'), t('这个岗位的学历要求是否可以用相关工作经验替代？')],
    years: [t('经验年限'), t('相关工作年限如何计算，有相近项目经验能否放宽？')],
    major: [t('专业背景'), t('对所学专业有明确限制吗？相关项目经验是否也可以？')],
    industry: [t('行业经历'), t('是否接受其他行业的相近业务经验？')],
    certificate: [t('资质证书'), t('相关证书在应聘时就需要具备，还是可以入职后补齐？')],
    intake: [t('毕业届别'), t('这次招聘接受哪些毕业时间范围？')],
    alternative: [t('可替代条件'), t('这几项要求可以怎样互相替代？')],
  };
}

// Keep one source clause per condition. A work period is context for the user,
// never proof of total tenure or of time spent with a particular technology.
export function assessConditions(jd: string, content: ResumeContent): Condition[] {
  const education = rows(content.education);
  const degreesListed = education.map(row => field(row.degree)).filter(Boolean);
  const dates = rows(content.experience).map(row => [field(row.start_date), field(row.end_date)]
    .filter(Boolean).join(' – ')).filter(Boolean);
  const evidence: Record<Kind, string[]> = {
    years: dates, degree: degreesListed, industry: [], certificate: [],
    major: education.map(row => field(row.major)).filter(Boolean),
    intake: education.map(row => field(row.end_date)).filter(Boolean), alternative: [],
  };
  const copy = messages();
  const results: Condition[] = [];
  const seen = new Set<string>();
  function add(kind: Kind, source: string, preferred: boolean, supported = false) {
    const key = kind + '/' + source;
    if (seen.has(key)) return;
    seen.add(key);
    const [label, question] = copy[kind];
    results.push({ kind, label, source, optional: preferred, supported, question,
      evidence: [...new Set(evidence[kind])].slice(0, 4) });
  }
  for (const clause of clauses(jd)) {
    const pieces = qualificationPieces(clause).map(v => v.trim()).filter(Boolean);
    for (const piece of pieces) {
      const source = piece.replace(listMarker, '').trim();
      if (!source || /不要求|不限(?:学历|专业|经验|年限)|(?:学历|专业|年限|经验)不限|无须|无需|不强制|not required|no .{0,40} required/i.test(source)) continue;
      const level = rank(source);
      const needsYears = year.test(source.replace(/(?:19|20)\d{2}\s*年/g, '')) && tenure.test(source);
      const intake = graduate.test(source);
      const cert = credential.test(source) || /英语[四六]级/.test(source);
      const fieldOfStudy = major.test(source) && !/专业(?:知识|能力|技能|素养|服务)/.test(source);
      const industry = !needsYears && domain.test(source);
      if (!needsYears && !intake && !cert && !fieldOfStudy && !industry && level < 0) continue;
      const preferred = optional.test(source) && !required.test(source);
      // Alternative credentials and relaxed entry routes require interpretation.
      // A language list such as "5 years of Java or Python" still has one tenure condition.
      if (hasAlternative(source) && (level >= 0 || cert || intake || /放宽|亦可|也可|equivalent/i.test(source))) {
        add('alternative', source, preferred);
        continue;
      }
      if (needsYears) add('years', source, preferred);
      if (level >= 0) {
        const supported = degreesListed.some(value => rank(value) >= level &&
          !/在读|未完成|肄业|非学位|预计|攻读|预科|candidate|pursuing|expected|in progress/i.test(value));
        add('degree', source, preferred, supported && !/全日制|统招|仅限|仅接受|双一流|985|211|full[- ]time/i.test(source));
      }
      if (fieldOfStudy) add('major', source, preferred);
      if (cert) add('certificate', source, preferred);
      if (intake) add('intake', source, preferred);
      if (industry) add('industry', source, preferred);
    }
  }
  return results;
}

export function needsReview(row: Condition, mark?: Mark) {
  if (mark) return mark !== 'verified';
  return !row.optional && !row.supported;
}
