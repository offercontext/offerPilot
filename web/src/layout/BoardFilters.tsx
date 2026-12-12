import { useState } from 'react';
import { Button, Input, Select } from 'antd';
import { FilterOutlined, SearchOutlined } from '@ant-design/icons';
import { KANBAN_COLUMNS, STATUS_LABELS } from '@/types/application';
import { t, useLocale } from '@/i18n';
import type { ApplicationViewState } from '@/components/KanbanBoard/applicationLifecycle';

interface Props {
  value: ApplicationViewState;
  onChange: (next: ApplicationViewState) => void;
}

export default function BoardFilters({ value, onChange }: Props) {
  useLocale();
  const [expanded, setExpanded] = useState(false);
  const show = expanded || Boolean(value.keyword) || value.status !== 'all';
  return (
    <div className="op-board-filters" data-expanded={show}>
      <Button className="op-filter-toggle" icon={<FilterOutlined />} aria-expanded={show} onClick={() => {
        if (show) onChange({ ...value, status: 'all', keyword: '' });
        setExpanded(!show);
      }}>{show ? t('清除筛选') : t('筛选')}</Button>
      <Input allowClear prefix={<SearchOutlined />} value={value.keyword}
        aria-label={t('搜索公司、岗位、备注')} placeholder={t('搜索公司、岗位、备注')}
        onChange={e => onChange({ ...value, keyword: e.target.value })} />
      <Select<ApplicationViewState['status']>
        aria-label={t('状态')} value={value.status} onChange={status => onChange({ ...value, status })}
        options={[{ value: 'all', label: t('全部状态') }, ...KANBAN_COLUMNS.map(status => ({ value: status, label: STATUS_LABELS[status] }))]}
      />
    </div>
  );
}
