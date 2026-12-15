import { useId, useState } from 'react';
import { Button } from 'antd';
import { t } from '@/i18n';
import type { Retest } from './retest';
import css from './Practice.module.css';

function steps(focus: Retest['focus']) {
  return {
    contribution: [
      t('找一件个人交付物：用两句话说清我完成了什么，以及谁验收了它。'),
      t('把团队成果与个人动作各写一句，圈出还需要向同事核实的部分。'),
    ],
    measurement: [
      t('把指标、基线和观察窗口各写一行，并标出能查证的记录。'),
      t('列一个可能干扰结果的因素，再写出一组可以用来对照的样本。'),
    ],
    tradeoff: [
      t('把选用和放弃的方案并排写下，各列一项真实代价。'),
      t('写出一条会让我改变决定的证据，说明去哪儿核实。'),
    ],
    transfer: [
      t('写一条可以直接复用的做法，再说明哪些前提在新场景里可能不成立。'),
      t('挑一个待验证的假设，设计一次小范围试点并写出继续或停止的条件。'),
    ],
  }[focus];
}

// Guidance is a menu, not an automatic assessment of either saved answer.
export default function RetestNextStep({ focus }: { focus: Retest['focus'] }) {
  const group = useId();
  const [selected, setSelected] = useState<number>();
  const [copy, setCopy] = useState<'pending' | 'done' | 'failed'>();
  const options = steps(focus);
  const chosen = selected === undefined ? undefined : options[selected];

  async function copyChoice() {
    if (!chosen || copy === 'pending') return;
    setCopy('pending');
    try {
      await navigator.clipboard.writeText(chosen);
      setCopy('done');
    } catch {
      setCopy('failed');
    }
  }

  return <fieldset className={css.retestNextStep} disabled={copy === 'pending'}>
    <legend>{t('选一个下次要补的点')}</legend>
    <p>{t('对照完两次原答，再选一项自己想练的事。复制只包含这条练习动作。')}</p>
    {options.map((step, index) => <label key={index}>
      <input type="radio" name={group} checked={selected === index}
        onChange={() => { setSelected(index); setCopy(undefined); }} />
      <span>{step}</span>
    </label>)}
    <div className={css.bottom}>
      <Button disabled={!chosen || copy === 'pending'} onClick={() => void copyChoice()}>{t('复制下次练习动作')}</Button>
    </div>
    {copy === 'done' && <p role="status">{t('已复制练习动作。')}</p>}
    {copy === 'failed' && <p role="alert">{t('未能复制。可以重试，也可以手动选中这条动作。')}</p>}
  </fieldset>;
}
