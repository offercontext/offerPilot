import { t } from '@/i18n';
import type { ApplicationSubmissionSnapshot } from '@/types/applicationOutcome';
import type { Resume, ResumeContent } from '@/types/resume';
import { compareEvidence, termKey } from '../personalFit/evidence';
import css from './SubmissionComparison.module.css';

export interface ComparisonInputs {
  current?: Pick<Resume, 'id'> & Partial<Pick<Resume, 'title' | 'content_json'>>;
  currentJd?: { id?: number; text?: string };
}

const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const list = (value: unknown) => (Array.isArray(value) ? value : [value]).map(text).filter(Boolean);
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

// Compare claims by section and project, so a bullet promoted to the top of
// the same project is not described as a new claim. Ignore contacts, upload
// text, import notes and arbitrary metadata in older archives.
function claims(content: ResumeContent) {
  const result = new Set<string>();
  for (const key of ['experience', 'projects'] as const) {
    const items = content[key];
    if (!Array.isArray(items)) continue;
    for (const entry of items) {
      const prefix = key === 'projects' ? t('项目经历') : t('工作经历');
      if (typeof entry === 'string' && entry.trim()) result.add(prefix + ' · ' + entry.trim());
      if (!object(entry)) continue;
      const title = [entry.company, entry.name, entry.title, entry.position, entry.role, entry.start_date, entry.end_date]
        .map(text).filter(Boolean).join(' · ');
      const lines = [entry.highlights, entry.description, entry.technologies, entry.bullets, entry.achievements,
        entry.responsibilities].flatMap(list);
      for (const line of lines.length ? lines : title ? [''] : []) {
        result.add([prefix, title, line].filter(Boolean).join(' · '));
      }
    }
  }
  const skills = object(content.skills) ? Object.values(content.skills).flatMap(list) : list(content.skills);
  for (const skill of skills) result.add(t('技能') + ' · ' + skill);
  for (const line of text(content.additional_text).split('\n').map(text).filter(Boolean)) {
    result.add(t('简历补充内容') + ' · ' + line);
  }
  return result;
}

function coverage(jd: string, content: ResumeContent) {
  const { projects, experience, skills, additional_text } = content;
  return compareEvidence(jd, { projects, experience, skills, additional_text }).skills.filter(row => row.state === 'match' && !row.countChoice);
}

function Column({ title, lines }: { title: string; lines: string[] }) {
  return <div>
    <strong>{title} · {lines.length}</strong>
    {lines.length > 0 && <ul>{lines.slice(0, 3).map(line => <li key={line}>{line}</li>)}</ul>}
    {lines.length > 3 && <details><summary>{t('另有 {count} 条', { count: lines.length - 3 })}</summary>
      <ul>{lines.slice(3).map(line => <li key={line}>{line}</li>)}</ul></details>}
  </div>;
}

export default function SubmissionComparison({ row, current, currentJd }: ComparisonInputs & { row: ApplicationSubmissionSnapshot }) {
  if (!current?.content_json) return <p>{t('选好本次准备的简历后，可与投递版对照经历和技能。')}</p>;
  const past = row.resume_snapshot;
  const live = current.content_json;
  if (!object(past) || !object(live)) return null;
  const before = claims(past);
  const after = claims(live);
  if (!before.size || !after.size) return <p>{t('其中一份简历缺少可对照的经历和技能，请直接查看投递原文。')}</p>;
  const removed = [...before].filter(line => !after.has(line));
  const added = [...after].filter(line => !before.has(line));
  const jd = text(row.jd_snapshot);
  const skills = new Set(coverage(jd, live).map(item => termKey(item.label)));
  const lost = coverage(jd, past).filter(item => !skills.has(termKey(item.label))).map(item => item.label);
  const changed = currentJd && (currentJd.id !== row.jd_version_id || text(currentJd.text) !== jd);
  return <section className={css.comparison} data-testid="submission-comparison">
    <h4>{t('面试前对照')}</h4>
    <p>{t('投递版')} #{row.resume_id} · {t('本次准备')} #{current.id} {current.title}</p>
    {changed && <p className={css.warning}>{t('岗位描述已更新，以下提醒按投递时的岗位要求生成。')}</p>}
    {lost.length > 0 && <p className={css.prompt}>
      {t('重点准备 {terms}。投递版有相关经历，请回顾你的具体职责、做法和结果。', { terms: lost.join(' / ') })}
    </p>}
    {!removed.length && !added.length ? <p className={css.prompt}>{t('经历和技能表述一致')}</p>
      : <>
        {!lost.length && <p className={css.prompt}>{removed.length
          ? t('回顾投递版中的具体承诺，准备解释职责、时间和数据的变化。')
          : t('介绍新增经历时，说明哪些进展发生在投递之后。')}</p>}
        <div className={css.columns}>
          {removed.length > 0 && <Column title={t('仅投递版有')} lines={removed} />}
          {added.length > 0 && <Column title={t('仅本次准备版有')} lines={added} />}
        </div>
      </>}
  </section>;
}
