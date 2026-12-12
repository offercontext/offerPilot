import { t, useLocale } from '@/i18n';
import { SafetyOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Input, Skeleton, Space, Typography } from 'antd';
import { type ReactNode, useState } from 'react';
import { getAuthStatus } from '@/services/auth';
import { setStoredAuthToken } from '@/services/authToken';
import { shouldPromptForAuth } from './model';

interface Props {
  children: ReactNode;
}

export default function AuthGate({ children }: Props) {
  useLocale();
  const [token, setToken] = useState('');
  const [invalid, setInvalid] = useState(false);
  const statusQuery = useQuery({
    queryKey: ['auth-status'],
    queryFn: getAuthStatus,
    retry: false,
  });

  if (statusQuery.isLoading) {
    return (
      <main style={shellStyle}>
        <section style={panelStyle}>
          <Skeleton active paragraph={{ rows: 3 }} />
        </section>
      </main>
    );
  }

  if (!shouldPromptForAuth(statusQuery.data)) {
    return children;
  }

  async function submitToken() {
    setStoredAuthToken(token);
    const result = await statusQuery.refetch();
    setInvalid(Boolean(result.data?.auth_enabled && !result.data.authenticated));
  }

  return (
    <main style={shellStyle}>
      <section style={panelStyle}>
        <Space align="start" size={12}>
          <img src="/offerpilot.svg" width={46} height={46} alt="" />
          <div>
            <Typography.Title level={3} style={{ margin: 0, color: 'var(--op-ink)' }}>
              OfferPilot
            </Typography.Title>
            <Typography.Text style={{ color: 'var(--op-muted)' }}>
              {t('请输入此工作区的本地访问令牌。')}
            </Typography.Text>
          </div>
        </Space>
        {invalid ? <Alert type="error" showIcon message={t('访问令牌无效')} /> : null}
        <Input.Password
          aria-label={t('访问令牌')}
          size="large"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          onPressEnter={submitToken}
          placeholder={t('访问令牌')}
          autoFocus
        />
        <Button type="primary" size="large" onClick={submitToken} loading={statusQuery.isFetching} block>
          {t('继续')}
        </Button>
        <Typography.Text type="secondary"><SafetyOutlined /> {t("令牌用于访问当前工作区，请妥善保管，切勿转发。")}</Typography.Text>
      </section>
    </main>
  );
}

const shellStyle = {
  minHeight: '100vh',
  display: 'grid',
  placeItems: 'center',
  padding: 24,
  background: 'var(--op-layout-bg)',
} as const;

const panelStyle = {
  width: 'min(420px, 100%)',
  display: 'grid',
  gap: 16,
  padding: 'clamp(20px, 5vw, 36px)',
  background: 'var(--op-surface)',
  border: '1px solid var(--op-border)',
  borderRadius: 18,
  boxShadow: 'var(--op-shadow-sm)',
} as const;
