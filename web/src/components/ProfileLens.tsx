import { memo, useId } from 'react';
import styles from './ProfileLens.module.css';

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

export const ProfileLens = memo(function ProfileLens() {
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
