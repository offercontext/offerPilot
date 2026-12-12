import { t } from '@/i18n';
import type { ConfirmedMemory, MemoryCategory } from '@/services/confirmedMemory';
import { compareTerms, reviewTerms } from './memoryInsights';

export const groups = ['目标', '经历', '技能', '偏好', '近期准备', '未分类'] as const;
export const categories: MemoryCategory[] = ['goal', 'experience', 'skill', 'preference', 'preparation', 'unclassified'];

export function memoryGroup(item: ConfirmedMemory): number {
  const index = categories.indexOf(item.metadata?.category ?? 'unclassified');
  return index < 0 ? 5 : index;
}

export function memoryBranches(items: ConfirmedMemory[], includeEmpty: boolean) {
  return [0, 2, 1, 3, 4, 5].map(index => ({
    index, name: t(groups[index]), rows: items.filter(item => memoryGroup(item) === index),
  })).filter(branch => branch.rows.length || (includeEmpty && branch.index !== 5));
}

export const reviewWindow = 7 * 86400_000;

export function memoryStatus(item: ConfirmedMemory, now: number) {
  if (item.state !== 'active') return item.state;
  if (item.temporal_status === 'expired') return 'expired';
  const until = item.metadata?.valid_until;
  return !until || Date.parse(until) > now ? 'active' : 'expired';
}

export type Review = {
  key: string;
  kind: 'expired' | 'soon' | 'conflict' | 'similar';
  rows: ConfirmedMemory[];
};

// Review is a read-only view. Snoozing never changes recall, and a new version
// or expiry transition gets its own key without caching any personal text.
export function reviewSuggestions(items: ConfirmedMemory[], now: number): Review[] {
  const reviews: Review[] = [];
  const available: ConfirmedMemory[] = [];
  function add(kind: Review['kind'], ...rows: ConfirmedMemory[]) {
    const key = kind + rows.map(row => '/' + row.id + '@' + row.current_version).sort().join('');
    reviews.push({ key, rows, kind });
  }
  for (const row of items) {
    if (row.state !== 'active') continue;
    if (memoryStatus(row, now) === 'expired') {
      add('expired', row);
      continue;
    }
    const until = row.metadata?.valid_until;
    if (until && Date.parse(until) <= now + reviewWindow) add('soon', row);
    available.push(row);
  }
  // Compare with one representative per duplicate cluster, rather than
  // producing a quadratic pile of cards when the user has repeated a goal.
  const terms = available.map(row => reviewTerms(row.content));
  for (let i = 1; i < available.length; i++) {
    const row = available[i];
    let match: ConfirmedMemory | undefined;
    for (let j = 0; j < i; j++) {
      const other = available[j];
      const reason = compareTerms(terms[i], terms[j]);
      if (reason === 'similar') {
        add(reason, other, row);
        match = undefined;
        break;
      }
      if (reason === 'conflict' && !match) match = other;
    }
    if (match) add('conflict', match, row);
  }
  return reviews;
}

const skip = new Set('about after also and are based can career company experience for from have job like looking more need only our prefer role skills that the their this want was will with work would years your'.split(' '));
const topics = /[\p{Script=Latin}][\p{Script=Latin}\d]*(?:[.-][a-z\d]+)*(?:\+\+|#)?|高并发|分布式|微服务|支付|交易|电商|数据库|缓存|性能优化|消息队列|后端|前端|全栈|客户端|数据分析|机器学习|大模型|用户研究|用户增长|视觉设计|产品设计|产品经理|供应链|跨境|运营|财务|会计|销售|风控|测试开发|运维|嵌入式|推荐系统|搜索引擎|自然语言处理/giu;

function keywords(text: string) {
  const words = new Map<string, string>();
  for (const token of text.normalize('NFKC').match(topics) ?? []) {
    const key = token.toLowerCase();
    if (!skip.has(key) && (key.length > 2 || /[\p{Script=Han}]/u.test(key) || /^(go|ai|ui|ux|hr|bi|c#|c\+\+)$/i.test(key))) words.set(key, token);
  }
  return words;
}

// Expose the actual matching terms. They say nothing about proficiency or
// whether a personal statement is supported by external evidence.
export function relatedMemories(item: ConfirmedMemory | undefined, items: ConfirmedMemory[], now: number) {
  if (!item || memoryStatus(item, now) !== 'active') return [];
  const terms = keywords(item.content);
  return items.flatMap(row => {
    if (row.id === item.id || memoryStatus(row, now) !== 'active') return [];
    const common = [...keywords(row.content)].filter(([word]) => terms.has(word)).map(([, label]) => label);
    return common.length ? [{ row, common }] : [];
  }).sort((a, b) => b.common.length - a.common.length);
}
