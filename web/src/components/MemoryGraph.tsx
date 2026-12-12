import { memo, useId, useRef, type CSSProperties, type ReactNode } from 'react';
import {
  AimOutlined, ArrowLeftOutlined, BookOutlined, CalendarOutlined,
  CodeOutlined, FolderOpenOutlined, HeartOutlined, PlusOutlined, RightOutlined,
} from '@ant-design/icons';
import type { ConfirmedMemory } from '@/services/confirmedMemory';
import { t } from '@/i18n';
import styles from './MemoryGraph.module.css';

const icons = [AimOutlined, BookOutlined, CodeOutlined, HeartOutlined, CalendarOutlined, FolderOpenOutlined];
type Group = { index: number; name: string; rows: ConfirmedMemory[] };
type GraphProps = {
  groups: Group[];
  busy: boolean;
  filtered: boolean;
  focused?: number;
  onFocusGroup: (index?: number) => void;
  onAdd?: (index: number) => void;
  onSummary?: () => void;
  highlights?: Set<string>;
  reviewIds?: Set<string>;
  renderItem: (item: ConfirmedMemory, compact?: boolean) => ReactNode;
};

// Each thread is a closed curve. Generate once, independent of personal data,
// and animate the SVG as a single layer rather than redrawing on every frame.
const threads = Array.from({ length: 34 }, (_, line) => {
  const offset = line / 33;
  const phase = offset * Math.PI * 2;
  return Array.from({ length: 145 }, (_, step) => {
    const angle = step * Math.PI / 72;
    const wave = 9 * Math.sin(3 * angle + phase) + 5 * Math.sin(2 * angle - phase);
    const r = 77 + offset * 12 + wave;
    return (step ? 'L' : 'M') + (110 + r * Math.cos(angle)).toFixed(1) + ' ' + (110 + r * Math.sin(angle)).toFixed(1);
  }).join('') + 'Z';
});

const Lens = memo(function Lens() {
  const id = useId();
  return <svg className={styles.lens} viewBox="0 0 220 220" aria-hidden="true">
    <defs>
      <linearGradient id={id} x1="0" y1="0" x2="1" y2=".7">
        <stop stopColor="var(--wave-start)" />
        <stop offset=".3" stopColor="var(--wave-cyan)" />
        <stop offset=".58" stopColor="var(--wave-blue)" />
        <stop offset=".84" stopColor="var(--wave-indigo)" />
        <stop offset="1" stopColor="var(--wave-end)" />
      </linearGradient>
    </defs>
    <g fill="none" stroke={`url(#${id})`}>
      {threads.map((path, i) => <path key={i} d={path} strokeWidth=".8" opacity={.38 + .25 * Math.cos(i / 4)} />)}
      <circle cx="110" cy="110" r="63" opacity=".45" strokeWidth=".7" />
      <circle cx="110" cy="110" r="103" opacity=".6" strokeDasharray="1 5" />
    </g>
  </svg>;
});

// The connectors and their endpoints share the same coordinate system. When a
// sixth (unclassified) branch is needed, use two banks of three instead.
type Slot = { x: number; y: number };
function layout(size: number): Slot[] {
  if (size === 1) return [{ x: 50, y: 50 }];
  if (size === 6) return [17, 50, 83].flatMap(y => [{ x: 30, y }, { x: 70, y }]);
  if (size === 2) return [{ x: 30, y: 50 }, { x: 70, y: 50 }];
  const top = size === 3 ? 34 : 24;
  return [
    { x: 30, y: top }, { x: 70, y: top },
    ...(size >= 4 ? [{ x: 30, y: 70 }, { x: 70, y: 70 }] : []),
    ...(size % 2 ? [{ x: 50, y: 81 }] : []),
  ];
}

function Branches({ slots, groups, center, highlights }: { slots: Slot[]; groups: Group[]; center: number; highlights?: Set<string> }) {
  return <svg className={styles.branches} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    {slots.map(({ x, y }, i) => {
      const index = groups[i].index;
      const path = x === 50 ? `M50 ${center} V${y}`
        : `M50 ${center} C${(50 + x) / 2} ${center} ${(50 + x) / 2} ${y} ${x} ${y}`;
      return <g key={index} data-group={index} data-linked={highlights && groups[i].rows.some(row => highlights.has(row.id))}>
        <path d={path} vectorEffect="non-scaling-stroke" />
        <path d={path} className={styles.pulse} pathLength="100" />
      </g>;
    })}
  </svg>;
}

export default function MemoryGraph({ groups, busy, filtered, focused, onFocusGroup, onAdd, onSummary, highlights, reviewIds, renderItem }: GraphProps) {
  const graph = useRef<HTMLDivElement>(null);
  const count = groups.reduce((n, group) => n + group.rows.length, 0);
  const expanded = groups.length === 1;
  const slots = layout(groups.length);
  const center = groups.length % 2 ? 34 : 50;
  const Hub = onSummary ? 'button' : 'div';
  const countLabel = filtered ? t('共 {count} 条匹配', { count }) : t('共 {count} 条记忆', { count });

  function focusGroup(index?: number) {
    onFocusGroup(index);
    graph.current?.focus({ preventScroll: true });
    if (graph.current && graph.current.getBoundingClientRect().top < 0) {
      graph.current.scrollIntoView({ block: 'start' });
    }
  }

  return <div ref={graph} tabIndex={-1} role="group" aria-label={expanded ? groups[0].name : t('图谱')}
    className={expanded ? styles.expanded : styles.map}
    data-size={groups.length} style={{ '--center': center + '%' } as CSSProperties}>
    {focused !== undefined && <button type="button" className={styles.back} onClick={() => focusGroup()}>
      <ArrowLeftOutlined aria-hidden /> {t('返回全部分组')}
    </button>}
    {!expanded && <>
      <Branches slots={slots} groups={groups} center={center} highlights={highlights} />
      <Hub className={styles.hub} type={onSummary ? 'button' : undefined} onClick={onSummary}
        role={onSummary ? undefined : 'img'} aria-label={countLabel} title={onSummary ? t('查看画像摘要') : undefined}>
        <Lens />
        <strong>{count}</strong>
        <span>{filtered ? t('匹配结果') : t('记忆总数')}</span>
        {onSummary && <small>{t('画像摘要')} <RightOutlined aria-hidden /></small>}
      </Hub>
    </>}
    {groups.map(({ name, index, rows }, i) => {
      const Icon = icons[index];
      const slot = slots[i];
      const pending = rows.some(row => reviewIds?.has(row.id));
      const label = <><span className={styles.symbol}><Icon aria-hidden /></span>{name}<small>{rows.length}</small>
        {pending && <i className={styles.pending} role="img" aria-label={t('有待整理的记忆')} title={t('有待整理的记忆')} />}</>;
      return <section key={index} data-group={index} className={styles.cluster}
        data-linked={highlights && rows.some(row => highlights.has(row.id))}
        data-side={slot.x === 50 ? 'middle' : slot.x === 30 ? 'left' : 'right'}
        style={{ '--anchor': slot.y + '%' } as CSSProperties}>
        <h2>{expanded || !rows.length ? label :
          <button type="button" aria-label={t('查看{group}分组的全部 {count} 条记忆', { group: name, count: rows.length })}
            onClick={() => focusGroup(index)}>
            {label}
            <span className={styles.more}>{rows.length > 2 && t('查看全部')}<RightOutlined aria-hidden /></span>
          </button>}
        </h2>
        {index === 5 && expanded && <p>{t('旧记录不会自动推断分类，可编辑后明确选择。')}</p>}
        {rows.length ? <div className={styles.rows}>
          {(expanded ? rows : rows.slice(0, 2)).map(item => renderItem(item, !expanded))}
        </div> : onAdd ? <button type="button" disabled={busy} className={styles.add} onClick={() => onAdd(index)}>
          <PlusOutlined aria-hidden /> {t('添加{group}记忆', { group: name })}
        </button> : <p className={styles.absent}>{t('暂无可展示的引用')}</p>}
      </section>;
    })}
  </div>;
}
