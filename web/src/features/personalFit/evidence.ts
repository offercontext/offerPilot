import { t } from '@/i18n';
import type { ReviewCitations } from './reviewCitations';
import type { ResumeContent } from '@/types/resume';

export type Citation = {
  source: 'position' | 'jd' | 'experience' | 'projects' | 'skills' | 'raw_text' | 'additional_text' | 'memory';
  text: string;
  item?: number;
  line?: number;
  review?: ReviewCitations['stage'];
};
export type CountChoice = { minimum: number; matched: number; options: string[] };
export function countChoiceLabel(group: CountChoice) {
  return t('至少 {minimum} 项 · 已有 {matched} 项实践依据', { minimum: group.minimum, matched: group.matched });
}
export type Finding = {
  label: string;
  state: 'match' | 'check' | 'conflict';
  note: string;
  evidence: Citation[];
  blocking?: boolean;
  unresolved?: boolean;
  optional?: boolean;
  choice?: string;
  countChoice?: CountChoice;
  question?: string;
};

// Identify a bounded set of literal terms. Keep the spelling and the surrounding
// text from the source. A shared word alone never establishes proficiency.
const terms = /(?<![a-z0-9])(?:spring[\s-]*boot|spring[\s-]*cloud|spring|java(?:script)?|typescript|python|kotlin|swift|go(?:lang)?|rust|php|ruby|scala|c\+\+|c#|\.net|node\.?js|react(?:\.?js)?|vue(?:\.?js)?|angular|flutter|html5?|css3?|webpack|vite|mysql|postgres(?:ql)?|oracle|mongodb|redis|sql|elasticsearch|kafka|rabbitmq|rocketmq|docker|kubernetes|k8s|linux|aws|azure|git|spark|flink|hadoop|pytorch|tensorflow|llm|rag|figma|photoshop|excel|tableau|power bi|seo|sem|crm|erp|sap|cad|solidworks|matlab)(?![a-z0-9])|分布式|高并发|微服务|性能优化|数据分析|数据建模|数据可视化|机器学习|深度学习|自然语言处理|大模型|推荐系统|自动化测试|嵌入式|用户研究|用户调研|用户增长|用户运营|内容运营|活动策划|需求分析|产品设计|交互设计|视觉设计|供应链管理|客户开发|商务谈判|项目管理|财务分析|成本核算|预算管理|跨境电商|市场调研|品牌策划|短视频剪辑/gi;
const excluded = /无需|无须|不(?:会|必|需要|要求|涉及|包含|强制|熟悉|掌握|懂|擅长|使用)|未(?:曾|使用|接触|掌握|参与|负责|实操|实践)|没有|学习中|(?:正在|待|准备|计划|打算|希望|想要)(?:学|用|掌握|了解|使用|参与)|并非|无.{0,16}经验|\b(?:no|never|without|not|haven't|didn't|learning|unfamiliar|plan to|want to)\b/i;

export function clauses(text: string) {
  return text.split(/[\r\n。；;！？!?]|\.(?=\s|$)/).map(line => line.trim()).filter(Boolean);
}

export function termKey(text: string) {
  return text.toLowerCase().replace(/[\s.-]/g, '').replace(/^golang$/, 'go').replace(/^k8s$/, 'kubernetes')
    .replace(/^postgres$/, 'postgresql').replace(/^(vue|react)js$/, '$1');
}

type Term = { key: string; label: string; evidence: Citation };
// Explicit JD phrases run separately. Adding "Java 开发" must never consume
// a "Java" match and silently move an accepted edit to another line.
// Discover new literal names only from explicit, single-token JD requirements,
// never from the candidate's skill tags. Longer or ambiguous clauses still
// require a bounded grammar or an explicit original-JD selection.
function vocabulary(jd: string, selected: string[] = []) {
  const extra = new Set<string>();
  const single = /^(?:要求\s*(?:熟悉|掌握|精通|了解)?|熟悉|掌握|精通|了解|需要|必须掌握|experience with|familiar with|proficient in)\s*([a-z][\w.+#-]{2,23})$/i;
  for (const clause of clauses(jd)) for (const part of clause.split(/[，,]/)) {
    const word = single.exec(part.trim())?.[1];
    if (!word || word.match(terms) || extra.size >= 80) continue;
    extra.add(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  }
  const base = extra.size ? new RegExp(terms.source + '|(?<![a-z0-9])(?:' + [...extra].join('|') + ')(?![a-z0-9])', 'gi') : terms;
  const patterns = [base];
  for (const word of selected.slice(0, 12)) {
    if (/^[\p{L}\p{N}][\p{L}\p{N} .+#-]{1,31}$/u.test(word)) {
      const literal = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      patterns.push(new RegExp('(?<![a-z0-9])' + literal + '(?![a-z0-9])', 'gi'));
    }
  }
  return patterns;
}

function scan(text: string, source: Citation['source'], patterns: RegExp[], resumeFragment = false): Term[] {
  const found: Term[] = [];
  for (const sentence of clauses(text)) {
    // Preserve an earlier, complete claim before a negation. Do not turn
    // subsequent items in a negated list into positive evidence.
    const negation = resumeFragment ? -1 : sentence.search(excluded);
    const end = negation < 0 ? sentence.length : Math.max(sentence.lastIndexOf(',', negation), sentence.lastIndexOf('，', negation));
    if (end <= 0) continue;
    const line = sentence.slice(0, end);
    for (const pattern of patterns) for (const hit of line.matchAll(pattern)) {
      const index = hit.index!;
      const label = hit[0];
      if (/^go$/i.test(label) && (/\bgo (?:to|live|on|through|ahead|beyond|out|with)\b/i.test(line)
        || label === 'go' && !/语言|开发|编程|golang/i.test(line))) continue;
      // Even for unstructured uploads, only expose the local sentence fragment.
      const quote = line.slice(Math.max(0, index - 65), index + label.length + 65);
      found.push({ key: termKey(label), label, evidence: { source, text: quote } });
    }
  }
  return found;
}

const work = /开发|实现|维护|部署|上线|交付|完成|优化|负责|主导|使用|引入|搭建|治理|改造|排查|设计|参与|推动|策划|调研|分析|落地|实施|组织|制作|达成|增长|减少|降低|提升|管理|验证|编写|封装|\b(?:built|implemented|deployed|delivered|managed|designed|improved|reduced|launched|led|used|created|maintained|developed|optimized)\b/i;
const intention = /求职目标|求职意向|感兴趣|有兴趣|想从事|希望从事|有意学习|未来计划|学习计划|interested in|career goal|aspiring/i;

// Resume attribution differs from JD requirement scope. Keep original text,
// stop at explicitly denied or others-only clauses, and resume only at a
// separate, affirmative action (an explicit self-subject after others' work).
// A comma in a negated enumeration is not itself evidence of another action.
const resumeExclusion = new RegExp(excluded.source + String.raw`|未(?:实际|亲自|直接|独立)\s*(?:使用|接触|参与|负责|实践)`, 'gi');
function deniedResumeFragment(text: string) {
  return [...text.matchAll(resumeExclusion)].some(hit =>
    hit[0].toLowerCase() !== 'not' || !/^\s+only\b/i.test(text.slice(hit.index! + hit[0].length)));
}
const otherOwner = /^(?:同事|队友|他人|其他(?:同事|成员))\s*(?:负责|使用|用|开发|实现|编写|完成|维护)|(?:由|交给)\s*(?:同事|队友|他人|其他(?:同事|成员))\s*(?:负责|开发|实现|编写|维护|完成)|^(?:my\s+)?(?:colleagues?|teammates?)\s+(?:used|built|developed|implemented|wrote|maintained)|\b(?:by my colleagues?|by my teammates?)\b/i;
const restartPrefix = /^(?:(?:但(?:是)?|而|后来|随后|but|however|then)\s*)?(?:\d{4}\s*年\s*)?/i;
const selfSubject = /^(?:我(?:本人)?|本人|个人|I\b)/i;
const affirmativeAction = /^(?:(?:我(?:本人)?|本人|个人|I\b)\s*)?(?:(?:与|和)同事(?:一起|共同)?\s*)?(?:实际|亲自|直接|独立)?\s*(?:使用|用|采用|基于|通过|以|开发|实现|编写|构建|维护|负责|主导|参与|\b(?:used|built|developed|implemented|wrote|maintained)\b)/i;

function scanResume(text: string, source: Citation['source'], patterns: RegExp[]) {
  const found: Term[] = [];
  for (const sentence of clauses(text)) {
    const parts = sentence.split(/[，,]/).map(part => part.trim());
    // Preserve joint work and ordinary evidence context when no scoped denial
    // or attribution is present; don't split or synthesize new text needlessly.
    if (!parts.some(part => deniedResumeFragment(part) || otherOwner.test(part.replace(restartPrefix, '')))) {
      found.push(...scan(sentence, source, patterns, true));
      continue;
    }
    let blocked: 'denial' | 'other' | undefined;
    for (const part of parts) {
      const action = part.replace(restartPrefix, '');
      if (otherOwner.test(action)) { blocked = 'other'; continue; }
      if (deniedResumeFragment(part)) { if (blocked !== 'other') blocked = 'denial'; continue; }
      if (blocked) {
        if (!affirmativeAction.test(action) || (blocked === 'other' && !selfSubject.test(action))) continue;
        blocked = undefined;
      }
      found.push(...scan(part, source, patterns, true));
    }
  }
  return found;
}

function savedTerms(content: ResumeContent, skills: unknown[], pattern: RegExp[]) {
  const proof = new Map<string, Citation>();
  const mentions = new Map<string, Citation>();
  const direct = new Map<string, Citation>();
  const language = new Map<string, Citation>();
  function read(source: Citation['source'], value: unknown, item?: number, line?: number, exportable = false) {
    if (typeof value !== 'string') return;
    for (const { key, label, evidence } of scanResume(value, source, pattern)) {
      const project = source === 'experience' || source === 'projects';
      const context = evidence.text.replace(label, '').replace(pattern[0], '').replace(/技术栈|技能|语言|技术|精通|熟悉|掌握|了解|skills?|tech stack|proficient in/gi, '');
      const hasContext = context.replace(/[\s\p{P}\p{S}]/gu, '').length >= 2;
      const uploadedProject = source === 'raw_text' && /项目|实习|工作经历|project|internship/i.test(context);
      const demonstrated = project && hasContext || (source === 'additional_text' || uploadedProject) && work.test(context);
      const map = demonstrated && !intention.test(evidence.text) ? proof : mentions;
      const citation = { ...evidence, item, line };
      if (!map.has(key)) map.set(key, citation);
      // Count-specific evidence must be tied to actual use, not just a
      // contextual stack list. Preserve a later strong citation even if an
      // earlier generic proof already owns this canonical skill key.
      if (map === proof && exportable && directUse(key, citation, label) && !direct.has(key)) direct.set(key, citation);
      // Open language requirements accept actual use in descriptions and keep
      // uploaded-only evidence pending. Choose qualifying evidence before the
      // generic first-citation projection, preferring any structured source.
      if (map === proof && languageUse(key, citation)) {
        const previous = language.get(key);
        if (!previous || previous.source === 'raw_text' && citation.source !== 'raw_text') language.set(key, citation);
      }
    }
  }
  for (const source of ['projects', 'experience'] as const) {
    const entries = content[source];
    if (!Array.isArray(entries)) continue;
    for (const [item, entry] of entries.entries()) {
      if (typeof entry === 'string') read(source, entry);
      else if (entry && typeof entry === 'object') {
        for (const key of ['bullets', 'highlights', 'achievements', 'description', 'detail', 'responsibilities']) {
          const field = (entry as Record<string, unknown>)[key];
          if (Array.isArray(field)) field.forEach((value, line) => read(source, value, item, line, key === 'highlights'));
          else read(source, field);
        }
      }
    }
  }
  if (typeof content.additional_text === 'string') {
    content.additional_text.split('\n').forEach((value, line) => read('additional_text', value, undefined, line, true));
  }
  for (const value of skills) read('skills', value);
  read('raw_text', content.raw_text);
  return { proof, mentions, direct, language };
}

// An explicitly open programming-language example is one requirement, not a
// list of mandatory named skills. Only bounded language terms with existing
// experience evidence count; a bare skill tag remains a mention.
const languageExample = String.raw`[a-z][a-z0-9.+#-]{0,23}`;
const languageKeys = /^(?:java(?:script)?|typescript|python|kotlin|swift|go|rust|php|ruby|scala|c\+\+|c#)$/i;
const anyLanguageLabel = () => t('至少一门编程语言');
function languageUse(name: string, citation: Citation) {
  return languageKeys.test(name) && directUse(name, citation);
}
function directUse(name: string, citation: Citation, label = name) {
  if (!work.test(citation.text)) return false;
  const literal = name === 'go' ? 'go(?:lang)?' : label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const term = '(?<![a-z0-9])(?:' + literal + ')(?![a-z0-9])';
  return new RegExp(String.raw`(?:使用|用|采用|基于|通过|以|\b(?:used|using|in|with)\b)\s*` + term +
    '|' + term + String.raw`\s*(?:开发|实现|编写|构建|编程|维护)`, 'i').test(citation.text);
}
function addLanguageEvidence(proof: Map<string, Citation>, mentions: Map<string, Citation>, language: Map<string, Citation>, replace = false) {
  const key = termKey(anyLanguageLabel());
  if (replace) {
    proof.delete(key);
    mentions.delete(key);
  }
  const examples = [...language];
  const example = examples.find(([, citation]) => citation.source !== 'raw_text') ?? examples[0];
  if (example) proof.set(key, example[1]);
  const mention = [...mentions, ...proof].find(([name]) => languageKeys.test(name));
  if (mention) mentions.set(key, mention[1]);
}

// Match only the explicit category + example construction. A separate
// requirement before or after the examples still goes through skillClauses.
function openLanguageClauses(line: string) {
  const pattern = new RegExp(
    String.raw`(?:^|[，,])\s*((?:另需\s*)?(?:掌握|熟悉|了解|具备)?\s*至少(?:掌握|熟悉|了解)?\s*一[门种]\s*编程语言(?:的(?:基础使用|基础知识|基本用法|使用))?\s*[，,]\s*(?:例如|比如|如)\s*(?:` +
    languageExample + String.raw`)(?:\s*[、，,]\s*(?:` + languageExample +
    String.raw`))*(?:\s*等(?=\s*(?:[，,]|$))|(?=\s*(?:$|[，,]\s*(?:另需|还需|必须|要求|需要|熟悉|掌握|具备)))))`, 'gi',
  );
  // An employer can put the bounded examples before the explicit open floor.
  // Bare “语言” is accepted only when every example is a known language;
  // never treat a runtime/framework, a closed 中 list, or a separate must-have
  // as an interchangeable programming language.
  const suffix = new RegExp(
    String.raw`(?:^|[，,])\s*((?:另需\s*)?(?:熟练\s*)?(?:掌握|熟悉|精通|了解)\s*(` +
    languageExample + String.raw`(?:\s*[/／、，,]\s*` + languageExample +
    String.raw`)+)\s*等\s*至少\s*一[门种]\s*(?:编程)?语言)(?=\s*(?:[，,]|$))`, 'gi',
  );
  const suffixHits = [...line.matchAll(suffix)].filter(hit =>
    hit[2].split(/\s*[/／、，,]\s*/).every(label => languageKeys.test(termKey(label))));
  const hits = [...line.matchAll(pattern), ...suffixHits].sort((a, b) => a.index! - b.index!);
  const parts: { text: string; open: boolean }[] = [];
  let offset = 0;
  for (const hit of hits) {
    if (hit.index! < offset) continue;
    const start = hit.index!;
    if (start > offset) parts.push({ text: line.slice(offset, start), open: false });
    parts.push({ text: hit[1], open: true });
    offset = start + hit[0].length;
  }
  if (offset < line.length) parts.push({ text: line.slice(offset), open: false });
  return parts;
}

// A named example of a framework is not a framework qualification. Preserve
// explicit open framework floors and actual Agent application experience as
// separate source requirements until project scope can be verified. This
// bounded grammar does not infer framework membership or application work
// from a runtime, a technology name, or a manually selected phrase.
function opaquePracticeClauses(line: string) {
  const frameworks = new RegExp(
    String.raw`(?:^|[，,])\s*((?:另需\s*|还需\s*)?(?:熟练\s*)?(?:掌握|熟悉|精通|了解)\s*` +
    languageExample + String.raw`(?:\s*[/／、，,]\s*` + languageExample +
    String.raw`)*\s*等\s*至少\s*一[种项个]\s*(?:主流\s*)?(?:(?:AI\s*)?Agent\s*(?:开发)?|(?:前端|后端|Web)\s*(?:开发)?)?\s*框架)(?=\s*(?:[，,]|$))`, 'gi',
  );
  const application = /(?:^|[，,])\s*((?:另需\s*|还需\s*)?(?:具备|有)\s*实际(?:的)?\s*(?:AI\s*)?Agent\s*应用开发经验)(?=\s*(?:[，,]|$))/gi;
  const hits = [...line.matchAll(frameworks), ...line.matchAll(application)].sort((a, b) => a.index! - b.index!);
  const parts: { text: string; opaque: boolean }[] = [];
  let offset = 0;
  for (const hit of hits) {
    const start = hit.index!;
    if (start < offset) continue;
    if (start > offset) parts.push({ text: line.slice(offset, start), opaque: false });
    parts.push({ text: hit[1], opaque: true });
    offset = start + hit[0].length;
  }
  if (offset < line.length) parts.push({ text: line.slice(offset), opaque: false });
  return parts;
}

// Reuse the graph's negation, action and exact word rules for private, local clues.
export function clueMatcher(jd: string, selected: string[]) {
  const pattern = vocabulary(jd, selected);
  return (text: string, raw: boolean) => {
    const { proof, mentions, language } = savedTerms(raw ? { raw_text: text } : { projects: [text] }, [], pattern);
    addLanguageEvidence(proof, mentions, language);
    return proof.keys();
  };
}

const either = /或|任选|至少(?:掌握|熟悉)?一种|任意一|其中一种|\bor\b/i;
const together = /和|且|以及|同时|\band\b/i;
// Keep comma-delimited enumerations together through their final "or".
// Do not extend a choice to an independent clause such as "Kafka required".
function skillClauses(line: string, pattern: RegExp[]) {
  const parts = line.split(/[，,]/);
  if (parts.length < 2 || !either.test(line)) return parts;
  const result: string[] = [];
  const offsets = [0, ...Array.from(line.matchAll(/[，,]/g), match => match.index! + 1)];
  let end = parts.length;
  for (let i = parts.length - 1; i > 0; i--) {
    if (!either.test(parts[i]) || together.test(parts[i]) || !scan(parts[i], 'jd', pattern).length) continue;
    let start = i;
    while (start > 0) {
      const part = parts[start - 1];
      const hits = scan(part, 'jd', pattern);
      if (!hits.length || together.test(part) || either.test(part) || /加分|优先|可选|preferred|bonus/i.test(part)) break;
      const last = hits[hits.length - 1].label;
      if (!part.trimEnd().endsWith(last)) break;
      if (start === i && !/^\s*(?:或|or\b)/i.test(parts[i]) && /要求|必须|需|require/i.test(part)) break;
      // A new proficiency predicate starts its own choice list. Keep an
      // earlier explicit requirement outside it, but let a bare enumeration
      // ("另需 Java，Python，或 C++ 任意一种") stay together.
      if (start < i && /要求|必须|需|\b(?:must|required?|need)\b/i.test(part)
          && /^\s*(?:(?:至少)?(?:熟悉|掌握|精通|了解|具备)|(?:familiar with|proficient in|knowledge of)\b)/i.test(parts[start])) break;
      start--;
    }
    if (start < i) {
      result.push(...parts.slice(i + 1, end).reverse(), line.slice(offsets[start], offsets[i] + parts[i].length));
      end = start;
      i = start;
    }
  }
  return [...parts.slice(0, end), ...result.reverse()];
}

// A bounded parenthetical list with an explicit one-language floor and
// "均可" is a named alternative, not an illustrative or conjunctive list.
// Keep commas inside that list and outside requirements separate. Only
// recognize the complete, known-language list; never infer it from CV tags.
function namedLanguageChoices(line: string, pattern: RegExp[]) {
  const named = new RegExp(
    String.raw`(?:^|[，,])\s*((?:另需\s*)?(?:熟练\s*)?(?:掌握|熟悉|精通|了解|具备)?\s*至少\s*一[门种]\s*(?:后端)?编程语言\s*([（(])\s*(` +
    languageExample + String.raw`(?:\s*[/／、，,]\s*` + languageExample +
    String.raw`)+)\s*均可\s*([）)]))(?=\s*(?:[，,]|$))`, 'gi',
  );
  const parts: { part: string; choice?: Term[] }[] = [];
  const ordinary = (value: string) => parts.push(...skillClauses(value, pattern).map(part => ({ part })));
  let offset = 0;
  for (const match of line.matchAll(named)) {
    if ((match[2] === '（' ? '）' : ')') !== match[4]) continue;
    const labels = match[3].split(/\s*[/／、，,]\s*/);
    const keys = labels.map(termKey);
    if (!keys.every(key => languageKeys.test(key)) || new Set(keys).size !== keys.length) continue;
    const start = match.index!;
    if (start > offset) ordinary(line.slice(offset, start));
    const part = match[1];
    parts.push({ part, choice: labels.map((label, index) => ({
      key: keys[index], label, evidence: { source: 'jd', text: part },
    })) });
    offset = start + match[0].length;
  }
  if (offset < line.length) ordinary(line.slice(offset));
  return parts;
}

// Recognize only complete closed lists with an explicit two-language floor.
// Do not interpret open examples, mixed stacks or a separate must-have as
// members of this group. The original clause is the stable group identity.
function explicitTwoLanguageChoices(line: string) {
  const list = languageExample + String.raw`(?:\s*[/／、，,]\s*` + languageExample + String.raw`)+`;
  const named = new RegExp(String.raw`(?:^|[，,])\s*(?:\d{1,2}[、）)]\s*)?((?:熟练\s*)?(?:掌握|熟悉|精通|了解)\s*至少\s*[两二2][门种]\s*(?:后端)?编程语言\s*([（(])\s*(` +
    list + String.raw`)\s*均可\s*([）)]))(?=\s*(?:[，,]|$))`, 'gi');
  const suffix = new RegExp(String.raw`(?:^|[，,])\s*(?:\d{1,2}[、）)]\s*)?((?:熟练\s*)?(?:掌握|熟悉|精通|了解)\s*(` +
    languageExample + String.raw`(?:\s*[/／、]\s*` + languageExample +
    String.raw`)+)\s*中(?:的)?\s*至少\s*[两二2][门种](?:语言)?)(?=\s*(?:[，,]|$))`, 'gi');
  const hits = [
    ...Array.from(line.matchAll(named)).filter(hit => (hit[2] === '（' ? '）' : ')') === hit[4])
      .map(hit => ({ hit, labels: hit[3] })),
    ...Array.from(line.matchAll(suffix)).map(hit => ({ hit, labels: hit[2] })),
  ].sort((a, b) => a.hit.index! - b.hit.index!);
  const result: { part: string; options?: Term[]; minimum?: number }[] = [];
  let offset = 0;
  for (const { hit, labels } of hits) {
    if (hit.index! < offset) continue;
    const names = labels.split(/\s*[/／、，,]\s*/);
    const keys = names.map(termKey);
    if (!keys.every(key => languageKeys.test(key)) || new Set(keys).size !== keys.length) continue;
    if (hit.index! > offset) result.push({ part: line.slice(offset, hit.index!) });
    result.push({ part: hit[1], minimum: 2, options: names.map((label, i) => ({
      key: keys[i], label, evidence: { source: 'jd', text: hit[1] },
    })) });
    offset = hit.index! + hit[0].length;
  }
  if (offset < line.length) result.push({ part: line.slice(offset) });
  return result;
}

// Only explicit groups count as interchangeable stacks. Do not pool a hit
// in one stack with another hit in a different stack.
function stackChoice(part: string, pattern: RegExp[], hasExample: (term: Term) => boolean) {
  if (!/[)）]\s*(?:或(?:者)?|or)\s*[(（]/i.test(part)) return;
  const runs = part.split(/\s*(?:或者?|\bor\b)\s*/i).map(value => scan(value, 'jd', pattern));
  if (runs.some(run => !run.length)) return;
  const best = runs.find(run => run.every(hasExample)) ?? runs[0];
  return {
    keys: new Set(best.map(row => row.key)),
    choice: runs.map(run => run.map(row => row.label).join(' + ')).join(' / '),
  };
}

export function compareEvidence(jd: string, content: ResumeContent, citations?: ReviewCitations, selected: string[] = []) {
  const names = content.skills && typeof content.skills === 'object' ? Object.values(content.skills).flat() : [content.skills];
  const jdPatterns = vocabulary(jd);
  const pattern = selected.length ? vocabulary(jd, selected) : jdPatterns;
  const { proof, mentions, direct, language } = savedTerms(content, names, pattern);
  const cited = (citations?.excerpts ?? []).filter(text => jd.includes(text)).map(text => ({
    text, keys: new Set(scan(text, 'jd', pattern).map(hit => hit.key)),
  }));
  const requirements = new Map<string, Term & { optional: boolean; choice?: string; countOnly?: boolean }>();
  const counted = new Map<string, Finding>();
  function addCount(part: string, options: Term[], minimum: number) {
    const matches = options.filter(option => direct.has(option.key));
    const countChoice = { minimum, matched: matches.length, options: options.map(option => option.label) };
    const evidence: Citation = { source: 'jd', text: part };
    if (cited.some(ref => ref.text.trim() && (part.includes(ref.text) || ref.text.includes(part)))) evidence.review = citations?.stage;
    counted.set(termKey(part), { label: part, state: matches.length >= minimum ? 'match' : 'check',
      blocking: matches.length < minimum, countChoice,
      evidence: [evidence, ...matches.map(option => direct.get(option.key)!)],
      note: t('只计有明确使用依据的不同选项；未核实不等于未掌握。') });
    for (const option of options) {
      if (!requirements.has(option.key)) requirements.set(option.key, { ...option, optional: true, countOnly: true });
    }
  }
  const unparsed = new Map<string, Finding>();
  function addUnparsed(text: string) {
    const evidence: Citation = { source: 'jd', text };
    if (cited.some(ref => ref.text.trim() && (text.includes(ref.text) || ref.text.includes(text)))) evidence.review = citations?.stage;
    unparsed.set(termKey(text), { label: text, state: 'check', unresolved: true, blocking: false,
      evidence: [evidence], note: t('这项实践要求暂不能自动判断，请核对原文，不代表缺少经历。'),
      question: t('请问岗位原文中「{requirement}」具体认可哪些项目实践？', { requirement: text }) });
    // Explicit original-JD selections can still help tailor a resume,
    // but are supplementary and never satisfy this unparsed group.
    for (const hit of scan(text, 'jd', pattern.slice(1))) {
      if (hit.key !== termKey(text) && !requirements.has(hit.key)) requirements.set(hit.key, { ...hit, optional: true });
    }
  }
  const hasExample = ({ key }: Term) => proof.has(key) && proof.get(key)?.source !== 'raw_text';
  for (const line of clauses(jd)) {
    // Preserve an explicitly required practice group when a member is not a
    // known literal skill. Do not flatten the examples or count a tag as use.
    // A manually selected phrase must not silently resolve the whole clause.
    const practice = /^(?:有|具备)(.+)中(?:的)?至少[一1]项实践经验$/.exec(line);
    if (practice && /[、或]/.test(practice[1])) {
      const options = practice[1].split(/、|或者?/).map(x => x.trim());
      if (options.some(option => !scan(option, 'jd', jdPatterns).some(hit => termKey(option) === hit.key))) {
        addUnparsed(line);
        continue;
      }
      const unique = [...new Map(options.map(label => [termKey(label), { key: termKey(label), label, evidence: { source: 'jd' as const, text: line } }])).values()];
      addCount(line, unique, 1);
      continue;
    }
    for (const { part: segment, options, minimum } of explicitTwoLanguageChoices(line)) {
      if (options) { addCount(segment, options, minimum!); continue; }
      for (const { text, open } of openLanguageClauses(segment)) {
        if (open) {
          addLanguageEvidence(proof, mentions, language, true);
          const label = anyLanguageLabel();
          const key = termKey(label);
          const evidence: Citation = { source: 'jd', text };
          if (cited.some(ref => ref.text.trim() && (text.includes(ref.text) || ref.text.includes(text)))) evidence.review = citations?.stage;
          const previous = requirements.get(key);
          if (!previous || (!previous.evidence.review && evidence.review)) {
            requirements.set(key, { key, label, evidence, optional: false });
          }
          continue;
        }
        const regular: ReturnType<typeof namedLanguageChoices> = [];
        for (const part of opaquePracticeClauses(text)) {
          if (part.opaque) addUnparsed(part.text);
          else regular.push(...namedLanguageChoices(part.text, pattern));
        }
        for (const { part, choice: named } of regular) {
          const hits = named ?? scan(part, 'jd', pattern);
          const stack = named ? undefined : stackChoice(part, pattern, hasExample);
          const alternative = !!named || !stack && hits.length > 1 && either.test(part) && !together.test(part);
          const primary = alternative ? (hits.find(hasExample) ?? hits.find(hit => proof.has(hit.key) || mentions.has(hit.key)) ?? hits[0]) : null;
          const choice = primary ? [...new Set(hits.map(hit => hit.label))].join(' / ') : stack?.choice;
          for (const hit of hits) {
            const optional = !!primary && hit.key !== primary.key || !!stack && !stack.keys.has(hit.key)
              || /加分|优先|可选|更佳|preferred|bonus|nice to have/i.test(part);
            // A review badge belongs to the exact clause, not to every occurrence
            // of the same skill in the job description.
            if (cited.some(ref => ref.keys.has(hit.key)
              && (ref.text.includes(hit.evidence.text) || hit.evidence.text.includes(ref.text)))) {
              hit.evidence.review = citations?.stage;
            }
            const previous = requirements.get(hit.key);
            if (previous && !previous.optional && optional) continue;
            if (previous?.optional === optional && !previous.countOnly && (previous.evidence.review || !hit.evidence.review)) continue;
            requirements.set(hit.key, { ...hit, optional, choice: !optional ? choice : undefined });
          }
        }
      }
    }
  }
  const skills: Finding[] = [...counted.values()].filter(row => row.state === 'match');
  const gaps: Finding[] = [...unparsed.values(), ...[...counted.values()].filter(row => row.state === 'check')];
  const experience: Finding[] = [];
  const projects = new Map<string, Finding>();
  for (const { key, label, evidence, optional, choice, countOnly } of requirements.values()) {
    const example = countOnly ? direct.get(key) : proof.get(key);
    const mention = mentions.get(key) ?? (countOnly ? proof.get(key) : undefined);
    if (example) {
      const raw = example.source === 'raw_text';
      skills.push({ label, optional, choice, state: raw ? 'check' : 'match',
        note: raw ? t('仅在上传原文中找到，尚未写入可导出内容。') : t('岗位要求和简历经历均有提及'), evidence: [evidence, example] });
      const existing = projects.get(example.text);
      if (existing) {
        existing.label += ' · ' + label;
        if (!existing.evidence.some(item => item.text === evidence.text)) existing.evidence.push(evidence);
      } else {
        const finding: Finding = {
          state: raw ? 'check' : 'match', label, evidence: [example, evidence],
          note: raw ? t('仅在上传原文中找到，尚未写入可导出内容。')
            : example.source === 'additional_text' ? t('补充信息中的对应片段')
              : example.source === 'experience' ? t('工作经历中的对应片段') : t('项目经历中的对应片段'),
        };
        projects.set(example.text, finding);
        experience.push(finding);
      }
    } else {
      gaps.push({
        state: 'check', label, optional, choice, blocking: !optional, evidence: mention ? [evidence, mention] : [evidence],
        note: optional ? t('加分项或备选项，有实际经历再补充')
          : choice ? t('任选一项补充真实经历即可')
          : mention ? t('简历已提及，尚缺少具体经历') : t('简历经历中未找到对应片段'),
      });
    }
  }
  gaps.sort((a, b) => Number(b.blocking) - Number(a.blocking) || Number(!!b.evidence[0].review) - Number(!!a.evidence[0].review));
  return { skills, gaps, experience };
}
