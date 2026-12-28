import type { ResumeContent } from '@/types/resume';
import type { Reference, ResumeEdit, TailoringSource } from '@/services/resumeTailoring';
import { clauses, clueMatcher, compareEvidence, termKey, type CountChoice } from '../evidence';

export type Destination = Pick<ResumeEdit, 'section' | 'item'>;
export type Clue = { kind: 'story' | 'history' | 'raw'; title: string; text: string; reference: Reference | null };
export interface Requirement {
  key: string;
  label: string;
  state: 'covered' | 'clue' | 'mention' | 'missing' | 'review';
  jd: string;
  current?: Destination & { line: number; text: string };
  mention?: string;
  clues: Clue[];
  optional: boolean;
  choice?: string;
  countChoice?: CountChoice;
}

export function sections(content: ResumeContent) {
  const groups: (Destination & { name: string; lines: string[] })[] = [];
  for (const section of ['projects', 'experience'] as const) {
    content[section]?.forEach((entry, item) => {
      const row = entry as { name?: string; company?: string; highlights?: string[] };
      groups.push({ section, item, name: row.name || row.company || '', lines: row.highlights ?? [] });
    });
  }
  groups.push({
    section: 'additional_text', item: null, name: '',
    lines: typeof content.additional_text === 'string' && content.additional_text ? content.additional_text.split('\n') : [],
  });
  return groups;
}

// Hints never count towards coverage. Only the exact saved/export fields enter
// the comparison. Keep each traceable clue separate, with no model inference.
export function compareRequirements(source: Pick<TailoringSource, 'title' | 'content' | 'jd' | 'hints'>, selected: string[] = []): Requirement[] {
  const { raw_text: raw, ...content } = source.content;
  const { skills, gaps } = compareEvidence(source.jd, content, undefined, selected);
  const groups = sections(content);
  const lookup = new Map<string, Clue[]>();
  const match = clueMatcher(source.jd, selected);
  const known = new Set(gaps.filter(row => !row.unresolved).map(row => termKey(row.label)));
  function add(clue: Clue) {
    if (!clue.text || Array.from(clue.text).length > 400 || /[\r\n]|\S+@\S+|1[3-9]\d{9}/.test(clue.text)) return;
    for (const key of match(clue.text, clue.kind === 'raw')) {
      if (!known.has(key)) continue;
      const list = lookup.get(key) ?? [];
      if (list.length >= 6 || list.some(item => item.text === clue.text)) continue;
      list.push(clue);
      lookup.set(key, list);
    }
  }
  // Prefer a currently confirmed story to less structured upload text.
  const hints = [...source.hints].sort((a, b) => Number(b.kind === 'story') - Number(a.kind === 'story'));
  for (const { kind, id, fingerprint, title, lines } of hints) {
    for (const text of lines) add({ kind, title, text, reference: { kind, id, fingerprint } });
  }
  if (typeof raw === 'string') {
    for (const text of clauses(raw)) add({ kind: 'raw', title: source.title, text, reference: null });
  }
  const result: Requirement[] = [];
  for (const requirement of [...gaps, ...skills]) {
    const key = termKey(requirement.label);
    const [jd, example] = requirement.evidence;
    // A counted group is a read-only summary. Its individual option rows
    // remain editable at their actual source lines; the group has no edit slot.
    if (requirement.countChoice) {
      result.push({ key, label: requirement.label, jd: jd.text, optional: false,
        countChoice: requirement.countChoice, state: requirement.state === 'match' ? 'covered' : 'review', clues: [] });
      continue;
    }
    const group = example && groups.find(row => row.section === example.source && row.item === (example.item ?? null));
    const line = example?.line;
    const current = requirement.state === 'match' && group && line != null
      ? { section: group.section, item: group.item, line, text: group.lines[line] } : undefined;
    const clues = lookup.get(key) ?? [];
    result.push({
      key, label: requirement.label, jd: jd.text, optional: !!requirement.optional, choice: requirement.choice,
      state: requirement.unresolved ? 'review' : current ? 'covered' : clues.length ? 'clue' : example ? 'mention' : 'missing',
      current, clues, mention: !current ? example?.text : undefined,
    });
  }
  const priority = { review: -1, clue: 0, mention: 1, missing: 2, covered: 3 };
  return result.sort((a, b) => Number(a.optional) - Number(b.optional) || priority[a.state] - priority[b.state]);
}

export function describeDraft(row: Requirement, clue: Clue | null = row.clues[0]): ResumeEdit {
  if (row.current) return {
    ...row.current, promote: row.current.section !== 'additional_text' && row.current.line > 0, reference: null,
  };
  return {
    section: 'additional_text', item: null, line: null, promote: false,
    text: clue?.text || '', reference: clue?.reference ?? null,
  };
}

export function resolveEdits(edits: ResumeEdit[]) {
  if (edits.length > 32) return 'limit';
  const slots = new Set<string>();
  const texts = new Set<string>();
  for (const edit of edits) {
    const slot = [edit.section, edit.item, edit.line].join('/');
    if (edit.line !== null && slots.has(slot) || texts.has(edit.text)) return 'duplicate';
    slots.add(slot);
    texts.add(edit.text);
  }
  return null;
}

export function previewEdits(original: ResumeContent, edits: ResumeEdit[]): ResumeContent {
  // Label changes are computed from the accepted set only. Addresses refer to
  // pre-move rows, not to indexes shifted by an earlier accepted suggestion.
  const { raw_text: _raw, import_review: _review, ...content } = original;
  for (const group of sections(original)) {
    const changes = edits.filter(edit => edit.section === group.section && edit.item === group.item);
    if (!changes.length) continue;
    const next = group.lines.slice();
    const moved = new Set<number>();
    for (const change of changes) {
      if (change.line === null) next.push(change.text);
      else {
        next[change.line] = change.text;
        if (change.promote) moved.add(change.line);
      }
    }
    if (group.section === 'additional_text') content.additional_text = next.join('\n');
    else {
      const highlights = [...next.filter((_, i) => moved.has(i)), ...next.filter((_, i) => !moved.has(i))];
      content[group.section] = content[group.section]?.map((entry, i) =>
        i === group.item ? { ...entry as object, highlights } : entry);
    }
  }
  return content;
}
