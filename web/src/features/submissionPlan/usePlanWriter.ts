import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { t } from '@/i18n';
import { PlanError, writePlan, type Intent } from '@/services/submissionPlan';
import { readPending, storePending } from './review';

export function planMessage(error: unknown) {
  return {
    changed: t('资料或选用版本已变化，请刷新后重新核对。'),
    unexportable: t('这份简历暂时无法导出。请在简历库补全正文，检查字段和字符后重试。'),
    invalid: t('请检查实际投递时间和所选版本。'),
    offline: t('暂时无法读取投递材料，请稍后重试。'),
    unknown: t('操作结果待确认。用原请求重试可避免重复归档。'),
  }[error instanceof PlanError ? error.kind : 'offline'];
}

export function usePlanWriter(appId: number) {
  const client = useQueryClient();
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(() => readPending(appId));

  async function write(intent: Intent) {
    const existing = readPending(appId);
    if (inFlight.current || (existing && existing.body.idempotency_key !== intent.body.idempotency_key)) {
      setPending(existing);
      throw new PlanError('unknown');
    }
    inFlight.current = true;
    setBusy(true);
    storePending(appId, intent);
    try {
      const receipt = await writePlan(appId, intent);
      storePending(appId);
      setPending(undefined);
      return receipt;
    } catch (error) {
      if (error instanceof PlanError && error.kind === 'changed') {
        for (const queryKey of [['application-jd-current', appId], ['application-material-kit', appId], ['resumes'], ['applications']]) {
          void client.invalidateQueries({ queryKey });
        }
      }
      const uncertain = !(error instanceof PlanError) || error.kind === 'unknown';
      storePending(appId, uncertain ? intent : undefined);
      setPending(uncertain ? intent : undefined);
      throw uncertain ? new PlanError('unknown') : error;
    } finally {
      inFlight.current = false;
      setBusy(false);
      void client.invalidateQueries({ queryKey: ['submission-plan', appId] });
      if (intent.action === 'confirm') {
        for (const queryKey of [['applications'], ['events'], ['calendar'], ['application-submission-snapshots', appId],
          ['application-outcome-summary', appId]]) void client.invalidateQueries({ queryKey });
      }
    }
  }
  return { busy, pending, write };
}
