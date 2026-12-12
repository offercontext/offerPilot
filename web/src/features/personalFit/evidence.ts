import { t } from '@/i18n';
import type { ReviewCitations } from './reviewCitations';
import type { ResumeContent } from '@/types/resume';

export type Citation = {
  source: 'position' | 'jd' | 'experience' | 'projects' | 'skills' | 'raw_text' | 'memory';
  text: string;
  review?: ReviewCitations['stage'];
};
export type Finding = {
  label: string;
  state: 'match' | 'check' | 'conflict';
  note: string;
  evidence: Citation[];
  blocking?: boolean;
  question?: string;
};

// Identify a bounded set of literal terms. Keep the spelling and the surrounding
// text from the source. A shared word alone never establishes proficiency.
const terms = /(?<![a-z0-9])(?:spring[\s-]*boot|spring[\s-]*cloud|spring|java(?:script)?|typescript|python|kotlin|swift|go(?:lang)?|rust|php|ruby|scala|c\+\+|c#|\.net|node\.?js|react(?:\.?js)?|vue(?:\.?js)?|angular|flutter|html5?|css3?|webpack|vite|mysql|postgres(?:ql)?|oracle|mongodb|redis|sql|elasticsearch|kafka|rabbitmq|rocketmq|docker|kubernetes|k8s|linux|aws|azure|git|spark|flink|hadoop|pytorch|tensorflow|llm|rag|figma|photoshop|excel|tableau|power bi|seo|sem|crm|erp|sap|cad|solidworks|matlab)(?![a-z0-9])|分布式|高并发|微服务|性能优化|数据分析|数据建模|数据可视化|机器学习|深度学习|自然语言处理|大模型|推荐系统|自动化测试|嵌入式|用户研究|用户调研|用户增长|用户运营|内容运营|活动策划|需求分析|产品设计|交互设计|视觉设计|供应链管理|客户开发|商务谈判|项目管理|财务分析|成本核算|预算管理|跨境电商|市场调研|品牌策划|短视频剪辑/gi;
const excluded = /无需|无须|不(?:会|必|需要|要求|涉及|包含|强制|熟悉|掌握|懂|擅长|使用)|未(?:曾|使用|接触|掌握|参与|负责|实操|实践)|没有|学习中|(?:正在|待|准备|计划|打算|希望|想要)(?:学|用|掌握|了解|使用|参与)|并非|无.{0,16}经验|\b(?:no|never|without|not|haven't|didn't|learning|unfamiliar|plan to|want to)\b/i;

export function clauses(text: string) {
  return text.split(/[\r\n。；;！？!?]|\.(?=\s|$)/).map(line => line.trim()).filter(Boolean);
}

function termKey(text: string) {
  return text.toLowerCase().replace(/[\s.-]/g, '').replace(/^golang$/, 'go').replace(/^k8s$/, 'kubernetes')
    .replace(/^postgres$/, 'postgresql').replace(/^(vue|react)js$/, '$1');
}

type Term = { key: string; label: string; evidence: Citation };
// Extend the vocabulary from concise, explicit resume skill names only.
// Require exact literals, so dots and plus signs never become regex operators.
function vocabulary(skills: unknown[]) {
  const extra = new Set<string>();
  for (const value of skills) {
    if (typeof value !== 'string') continue;
    const word = value.trim();
    if (/^(?:[a-z][\w.+#-]{2,23}|[\p{Script=Han}]{3,12})$/iu.test(word) && !word.match(terms)) {
      extra.add(word.replace(/[.*+?^$()|[\]\\]/g, '\\$&'));
      if (extra.size === 80) break;
    }
  }
  return extra.size ? new RegExp(terms.source + '|(?<![a-z0-9])(?:' + [...extra].join('|') + ')(?![a-z0-9])', 'gi') : terms;
}

function scan(text: string, source: Citation['source'], pattern: RegExp): Term[] {
  const found: Term[] = [];
  for (const sentence of clauses(text)) {
    // Preserve an earlier, complete claim before a negation. Do not turn
    // subsequent items in a negated list into positive evidence.
    const negation = sentence.search(excluded);
    const end = negation < 0 ? sentence.length : Math.max(sentence.lastIndexOf(',', negation), sentence.lastIndexOf('，', negation));
    if (end <= 0) continue;
    const line = sentence.slice(0, end);
    for (const hit of line.matchAll(pattern)) {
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

function savedTerms(content: ResumeContent, skills: unknown[], pattern: RegExp) {
  const proof = new Map<string, Citation>();
  const mentions = new Map<string, Citation>();
  function read(source: Citation['source'], value: unknown) {
    if (typeof value !== 'string') return;
    for (const { key, evidence } of scan(value, source, pattern)) {
      const project = source === 'experience' || source === 'projects';
      const context = evidence.text.replace(pattern, '').replace(/技术栈|技能|语言|技术|精通|熟悉|掌握|了解|skills?|tech stack|proficient in/gi, '');
      const hasContext = context.replace(/[\s\p{P}\p{S}]/gu, '').length >= 2;
      const uploadedProject = source === 'raw_text' && /项目|实习|工作经历|project|internship/i.test(context)
        && /开发|实现|维护|部署|上线|交付|完成|优化|负责|主导|built|implemented|deployed|delivered|managed/i.test(context);
      const map = project && hasContext || uploadedProject ? proof : mentions;
      if (!map.has(key)) map.set(key, evidence);
    }
  }
  for (const source of ['projects', 'experience'] as const) {
    const entries = content[source];
    if (!Array.isArray(entries)) continue;
    for (const entry of entries) {
      if (typeof entry === 'string') read(source, entry);
      else if (entry && typeof entry === 'object') {
        for (const key of ['bullets', 'highlights', 'achievements', 'description', 'detail', 'responsibilities']) {
          const field = (entry as Record<string, unknown>)[key];
          for (const value of Array.isArray(field) ? field : [field]) read(source, value);
        }
      }
    }
  }
  for (const value of skills) read('skills', value);
  read('raw_text', content.raw_text);
  return { proof, mentions };
}

export function compareEvidence(jd: string, content: ResumeContent, citations?: ReviewCitations) {
  const names = content.skills && typeof content.skills === 'object' ? Object.values(content.skills).flat() : [content.skills];
  const pattern = vocabulary(names);
  const { proof, mentions } = savedTerms(content, names, pattern);
  const cited = (citations?.excerpts ?? []).filter(text => jd.includes(text)).map(text => ({
    text, keys: new Set(scan(text, 'jd', pattern).map(hit => hit.key)),
  }));
  const requirements = new Map<string, Term & { optional: boolean }>();
  for (const line of clauses(jd)) {
    for (const part of line.split(/[，,]/)) {
      const hits = scan(part, 'jd', pattern);
      const alternative = /或|任选|至少(?:掌握|熟悉)?一种|任意一|\bor\b/i.test(part) && hits.some(hit => proof.has(hit.key));
      for (const hit of hits) {
        const optional = alternative && !proof.has(hit.key) || /加分|优先|可选|更佳|preferred|bonus|nice to have/i.test(part);
        // A review badge belongs to the exact clause, not to every occurrence
        // of the same skill in the job description.
        if (cited.some(ref => ref.keys.has(hit.key)
          && (ref.text.includes(hit.evidence.text) || hit.evidence.text.includes(ref.text)))) {
          hit.evidence.review = citations?.stage;
        }
        const previous = requirements.get(hit.key);
        if (previous && !previous.optional && optional) continue;
        if (previous?.optional === optional && (previous.evidence.review || !hit.evidence.review)) continue;
        requirements.set(hit.key, { ...hit, optional });
      }
    }
  }
  const skills: Finding[] = [];
  const gaps: Finding[] = [];
  const experience: Finding[] = [];
  const projects = new Map<string, Finding>();
  for (const { key, label, evidence, optional } of requirements.values()) {
    const example = proof.get(key);
    const mention = mentions.get(key);
    if (example) {
      skills.push({ label, state: 'match', note: t('岗位要求和简历经历均有提及'), evidence: [evidence, example] });
      const existing = projects.get(example.text);
      if (existing) {
        existing.label += ' · ' + label;
        if (!existing.evidence.some(item => item.text === evidence.text)) existing.evidence.push(evidence);
      } else {
        const finding: Finding = {
          state: 'match', label, evidence: [example, evidence],
          note: example.source === 'experience' ? t('工作经历中的对应片段') : t('项目经历中的对应片段'),
        };
        projects.set(example.text, finding);
        experience.push(finding);
      }
    } else {
      gaps.push({
        state: 'check', label, blocking: !optional, evidence: mention ? [evidence, mention] : [evidence],
        note: optional ? t('加分项或备选项，有实际经历再补充')
          : mention ? t('简历已提及，尚缺少具体经历') : t('简历经历中未找到对应片段'),
      });
    }
  }
  gaps.sort((a, b) => Number(b.blocking) - Number(a.blocking) || Number(!!b.evidence[0].review) - Number(!!a.evidence[0].review));
  return { skills, gaps, experience };
}
