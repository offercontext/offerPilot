// Only labeled, unambiguous facts become editable suggestions. The original
// text stays untouched; a URL is never fetched or copied into the JD source.
export function jobFields(text: string) {
  const lines = text.split(/\r?\n/).map(line => line.trim());
  function unique(pattern: RegExp) {
    const values = new Set(lines.flatMap(line => {
      const match = pattern.exec(line);
      return match?.[1]?.trim() ? [match[1].trim()] : [];
    }));
    if (values.size !== 1) return '';
    const [value] = values;
    return value.length <= 100 && !/[。；;]|https?:\/\/|[：:]/i.test(value) ? value : '';
  }
  const company_name = unique(/^(?:公司(?:名称)?|企业(?:名称)?|招聘单位|雇主|company(?: name)?|employer)\s*[：:]\s*(.+)$/i);
  const position_name = unique(/^(?:(?:招聘)?(?:职位|岗位)(?:名称)?|职务|job title|position|role|title)\s*[：:]\s*(.+)$/i);
  const links = new Set(lines.flatMap(line => {
    const match = /^(?:(?:岗位链接|职位链接|原文链接|job url|url)\s*[：:]\s*)?(https?:\/\/[^\s]+)$/i.exec(line);
    if (!match || /[，。；、<>]/.test(match[1])) return [];
    try {
      const url = new URL(match[1]);
      return url.username || url.password ? [] : [match[1]];
    } catch { return []; }
  }));
  return { company_name, position_name, job_url: links.size === 1 ? [...links][0] : '' };
}

export const JD_BYTES = 60_000;
