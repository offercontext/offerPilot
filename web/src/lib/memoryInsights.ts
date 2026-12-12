/** Local review hints. These rules never update a memory or infer a user's skills. */
export type MemoryComparison = 'similar' | 'conflict';

function normalized(value: string): string {
  return value.normalize('NFKC').toLowerCase().trim().replace(/[。.!！]+$/u, '').replace(/\s+/gu, '');
}

// Keep location recognition deliberately bounded. Unknown places stay unknown.
export const cities = [
  ['上海', 'shanghai'], ['杭州', 'hangzhou'], ['北京', 'beijing'], ['深圳', 'shenzhen'],
  ['广州', 'guangzhou'], ['成都', 'chengdu'], ['南京', 'nanjing'], ['苏州', 'suzhou'],
  ['武汉', 'wuhan'], ['西安', "xi'an", 'xian'], ['长沙', 'changsha'], ['重庆', 'chongqing'],
  ['天津', 'tianjin'], ['厦门', 'xiamen'], ['香港', 'hong kong'], ['新加坡', 'singapore'],
] as const;

const cityMatchers = cities.map(names => names.map(name => {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return {
    zh: new RegExp(`^(?:我)?(?:现在|目前|最近|接下来|以后)?(?:的(?:求职)?目标(?:是|为)|(?:希望|想要|想|打算|决定)(?:去|在|留在|留)?|优先考虑|只考虑|倾向于?)(?:在)?${escaped}(?:工作|的(?:工作|岗位|职位)|求职|发展|就业|定居)?$`),
    en: new RegExp(`^(?:i (?:now |currently )?(?:(?:want|plan|hope) to (?:work|stay|live)(?: and work)? in|(?:am )?looking for (?:a )?(?:job|work|roles?) in|(?:prefer|only consider) (?:jobs?|work|roles?) in)|my (?:career |job )?goal is(?: to work in)?) ${escaped}$`),
  };
}));

function desiredCity(text: string): number | undefined {
  const value = text.normalize('NFKC').toLowerCase().trim().replace(/[。.!！]+$/, '');
  // Match an entire, single location preference. Qualifications and alternatives
  // belong in the reviewer's hands and must not become automatic conflict hints.
  for (let index = 0; index < cityMatchers.length; index++) {
    for (const { zh, en } of cityMatchers[index]) {
      if ((zh.test(value) && (!/(?:希望|想|打算)/.test(value) || /工作|留在|定居|求职|岗位|目标/.test(value))) || en.test(value)) return index;
    }
  }
  return undefined;
}

function workMode(text: string): 'remote' | 'onsite' | 'no-remote' | undefined {
  const value = text.normalize('NFKC').toLowerCase().trim().replace(/[。.!！]+$/, '');
  if (/^(?:我)?(?:现在|目前|最近)?(?:不接受|不考虑|不想要?|不再考虑|不再想要?)(?:全职)?远程(?:办公|工作|岗位|职位)$/.test(value)
    || /^i (?:do not|don't|no longer) (?:want|consider|accept|prefer) (?:fully )?remote (?:work|jobs?|roles?)$/.test(value)) return 'no-remote';
  if (/^(?:我)?(?:现在|目前|最近)?(?:更喜欢|希望|想要?|偏好|只考虑|优先考虑)(?:全职)?远程(?:办公|工作|岗位|职位)$/.test(value)
    || /^i (?:now |currently )?(?:prefer|want|only consider|am looking for) (?:fully )?remote (?:work|jobs?|roles?)$/.test(value)) return 'remote';
  if (/^(?:我)?(?:现在|目前|最近)?(?:更喜欢|希望|想要?|偏好|只考虑|优先考虑)(?:现场办公|线下办公|到岗工作|坐班工作)$/.test(value)
    || /^i (?:now |currently )?(?:prefer|want|only consider|am looking for) (?:on[- ]?site|in[- ]office) (?:work|jobs?|roles?)$/.test(value)) return 'onsite';
  return undefined;
}

// Extract once per row for a whole profile comparison. Never persist a derived hint.
export function reviewTerms(text: string) {
  if (!text.trim() || text.length > 2000 || /```|[?？]|^\s*>/m.test(text)) return;
  return { phrase: normalized(text), city: desiredCity(text), mode: workMode(text) };
}

type Terms = ReturnType<typeof reviewTerms>;
export function compareTerms(a: Terms, b: Terms): MemoryComparison | undefined {
  if (!a?.phrase || !b?.phrase) return;
  if (a.phrase === b.phrase) return 'similar';
  if (a.city !== undefined && b.city !== undefined) return a.city === b.city ? 'similar' : 'conflict';
  if (a.mode && b.mode) {
    if (a.mode === b.mode) return 'similar';
    if (a.mode === 'remote' || b.mode === 'remote') return 'conflict';
  }
}

export function compareMemories(a: string, b: string): MemoryComparison | undefined {
  return compareTerms(reviewTerms(a), reviewTerms(b));
}
