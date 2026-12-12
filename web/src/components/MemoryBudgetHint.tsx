import { Alert } from 'antd';
import { t, useLocale } from '@/i18n';
import type { MemoryCategory } from '@/services/confirmedMemory';

// The default 4 KiB envelope includes the policy, per-item metadata and escaped JSON.
// Use a conservative warning only. The server determines the actual per-call budget.
export default function MemoryBudgetHint({ content, category, hasExpiry }: {
  content: string;
  category: MemoryCategory;
  hasExpiry: boolean;
}) {
  useLocale();
  const item = JSON.stringify({
    content: content.trim(), category, valid_until: hasExpiry ? '2000-01-01T00:00:00+00:00' : null,
  });
  if (new TextEncoder().encode(JSON.stringify(item)).length < 4096 - 640) return null;
  return <Alert type="warning" showIcon message={t('内容较长，可能超出单次回复的记忆预算。建议按主题拆成几条后保存。')} />;
}
