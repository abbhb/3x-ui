import { useMemo, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  ConfigProvider,
  Form,
  Input,
  Space,
  Spin,
  Table,
  Tabs,
  Typography,
} from 'antd';
import type { ThemeConfig } from 'antd';
import { z } from 'zod';
import AuthLayout from '@/components/auth/AuthLayout';
import { useTheme } from '@/hooks/useTheme';
import {
  portalRequest,
  PortalRequestError,
  readPurchaseIntent,
  savePurchaseIntent,
  emptyResponse,
  type PurchaseIntent,
} from '@/api/commerce';
import {
  AccountSchema,
  PlanSchema,
  PortalConfigSchema,
  WalletSchema,
  type Account,
} from '@/schemas/commerce';
import PortalSubscriptionLinks from './PortalSubscriptionLinks';
import PortalLayout, { usePortalLocation } from './PortalLayout';
import PortalCatalog from './PortalCatalog';
import PortalOverview from './PortalOverview';
import PortalAnnouncements from './PortalAnnouncements';
import ClientSubscriptionSources from '@/pages/subscriptions/ClientSubscriptionSources';
import { money, date } from '@/pages/commerce/commerceFormat';
import '@/pages/commerce/Commerce.css';

const SESSION_KEY = 'xui.portal.session';
export default function PortalPage() {
  const { t } = useTranslation();
  const { section, announcementID } = usePortalLocation();
  const l = (key: string) => t(`pages.commerce.${key}`);
  const { antdThemeConfig, isDark, isUltra } = useTheme();
  const portalTheme = useMemo<ThemeConfig>(() => {
    const colorPrimary = isDark ? '#8ad8bd' : '#08765a';
    const colorPrimaryHover = isDark ? '#a7e7d0' : '#09654f';
    const colorPrimaryActive = isDark ? '#78c4a8' : '#07543f';
    const colorBgLayout = isDark ? (isUltra ? '#09090a' : '#121214') : '#fff';
    return {
      ...antdThemeConfig,
      cssVar: { key: 'xui-portal' },
      token: {
        ...antdThemeConfig.token,
        borderRadius: 10,
        colorPrimary,
        colorPrimaryHover,
        colorPrimaryActive,
        colorLink: colorPrimary,
        colorBgBase: colorBgLayout,
        colorBgLayout,
        colorBgContainer: isDark ? (isUltra ? '#18181a' : '#1e1f22') : '#fff',
        colorBgElevated: isDark ? '#292a2e' : '#fff',
        colorTextLightSolid: isDark ? '#102b21' : '#fff',
      },
      components: {
        ...antdThemeConfig.components,
        Button: { colorPrimary, colorPrimaryHover, colorPrimaryActive },
      },
    };
  }, [antdThemeConfig, isDark, isUltra]);
  const qc = useQueryClient();
  const [token, setToken] = useState(() => sessionStorage.getItem(SESSION_KEY) || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const config = useQuery({
    queryKey: ['portal', 'config'],
    queryFn: () => portalRequest('config', PortalConfigSchema),
    staleTime: 0,
    retry: false,
  });
  const me = useQuery({
    queryKey: ['portal', token, 'me'],
    queryFn: async () => {
      try {
        return await portalRequest('me', AccountSchema, token);
      } catch (e) {
        if (e instanceof PortalRequestError && e.status === 401) logout();
        throw e;
      }
    },
    enabled: !!token,
    retry: false,
    refetchInterval: 15000,
  });
  const plans = useQuery({
    queryKey: ['portal', token, 'plans'],
    queryFn: () => portalRequest('plans', z.array(PlanSchema), token),
    enabled: !!token,
    retry: false,
  });
  const ledger = useQuery({
    queryKey: ['portal', token, 'ledger', page],
    queryFn: () => portalRequest(`wallet/transactions?page=${page}`, z.array(WalletSchema), token),
    enabled: !!token,
    retry: false,
  });
  const pendingJSON = useSyncExternalStore(
    (notify) => {
      window.addEventListener('xui-purchase-intent', notify);
      return () => window.removeEventListener('xui-purchase-intent', notify);
    },
    () => (me.data ? sessionStorage.getItem(`xui.purchase.${me.data.id}`) : null),
  );
  const pending: PurchaseIntent | null =
    pendingJSON && me.data ? readPurchaseIntent(me.data.id) : null;
  function logout() {
    sessionStorage.removeItem(SESSION_KEY);
    setToken('');
    qc.removeQueries({ queryKey: ['portal'] });
  }
  async function auth(
    values: { username: string; password: string; invitation_code?: string },
    register = false,
  ) {
    setBusy(true);
    setError('');
    try {
      if (register) await portalRequest('register', AccountSchema, '', values);
      const result = await portalRequest('token', z.object({ access_token: z.string() }), '', {
        username: values.username,
        password: values.password,
      });
      sessionStorage.setItem(SESSION_KEY, result.access_token);
      setToken(result.access_token);
    } catch (e) {
      setError(
        e instanceof PortalRequestError && e.status === 429 ? l('throttled') : l('authFailed'),
      );
    } finally {
      setBusy(false);
    }
  }
  async function buy(account: Account, planID: number) {
    const intent = pending || { plan_id: planID, key: crypto.randomUUID() };
    if (intent.plan_id !== planID) return;
    savePurchaseIntent(account.id, intent);
    setBusy(true);
    setError('');
    try {
      await portalRequest(
        'purchase',
        AccountSchema,
        token,
        { plan_id: planID },
        'POST',
        intent.key,
      );
      savePurchaseIntent(account.id, null);
      await Promise.all([me.refetch(), ledger.refetch()]);
    } catch (e) {
      if (e instanceof PortalRequestError && [400, 401, 402, 404, 409].includes(e.status)) {
        savePurchaseIntent(account.id, null);
      }
      setError(
        e instanceof PortalRequestError && e.status === 402
          ? l('insufficient')
          : l('purchaseFailed'),
      );
    } finally {
      setBusy(false);
    }
  }
  const a = me.data;
  return (
    <ConfigProvider theme={token ? portalTheme : antdThemeConfig}>
      <div className="commerce-portal">
        {!token ? (
          <AuthLayout title={l('portalTitle')}>
            {config.isPending ? (
              <Spin />
            ) : config.error ? (
              <Alert
                type="error"
                showIcon
                title={l('failed')}
                action={<Button onClick={() => void config.refetch()}>{l('refresh')}</Button>}
              />
            ) : !config.data?.enabled ? (
              <Alert type="info" showIcon title={l('portalClosed')} />
            ) : (
              <>
                {error && <Alert type="error" showIcon title={error} />}
                <Tabs
                  items={['login', 'register'].map((kind) => ({
                    key: kind,
                    label: l(kind),
                    children: (
                      <Form
                        layout="vertical"
                        className="login-form"
                        size="large"
                        onFinish={(v) => void auth(v, kind === 'register')}
                      >
                        <Form.Item
                          label={l('username')}
                          name="username"
                          rules={[{ required: true }]}
                        >
                          <Input autoComplete="username" maxLength={32} />
                        </Form.Item>
                        <Form.Item
                          label={l('password')}
                          name="password"
                          rules={[
                            { required: true },
                            ...(kind === 'register'
                              ? [{ min: 10, message: l('passwordHelp') }]
                              : []),
                          ]}
                          extra={kind === 'register' ? l('passwordHelp') : undefined}
                        >
                          <Input.Password
                            autoComplete={kind === 'register' ? 'new-password' : 'current-password'}
                            maxLength={512}
                          />
                        </Form.Item>
                        {kind === 'register' && (
                          <Form.Item
                            label={l('invitationCode')}
                            name="invitation_code"
                            rules={[{ required: true }]}
                          >
                            <Input autoComplete="off" />
                          </Form.Item>
                        )}
                        <Button type="primary" htmlType="submit" loading={busy} block>
                          {l(kind)}
                        </Button>
                      </Form>
                    ),
                  }))}
                />
              </>
            )}
          </AuthLayout>
        ) : (
          <PortalLayout
            section={section}
            username={a?.username}
            onLogout={logout}
            onRefresh={() => {
              void config.refetch();
              void me.refetch();
              void plans.refetch();
              void ledger.refetch();
              void qc.invalidateQueries({ queryKey: ['portal', token, 'announcements'] });
            }}
          >
            {(error || me.error || plans.error || ledger.error) && (
              <Alert type="error" showIcon title={error || l('failed')} />
            )}
            {!a ? (
              <Spin />
            ) : (
              <>
                {a.runtime_pending && <Alert type="info" showIcon title={l('pendingRuntime')} />}
                {pending && (
                  <Alert
                    type="warning"
                    showIcon
                    title={l('unresolvedPurchase')}
                    action={
                      <Button
                        aria-label={l('retryPurchase')}
                        loading={busy}
                        onClick={() => void buy(a, pending.plan_id)}
                      >
                        {l('retryPurchase')}
                      </Button>
                    }
                  />
                )}
                {section === 'overview' && (
                  <PortalOverview
                    account={a}
                    token={token}
                    coverVersion={config.data?.cover_updated_at ?? 0}
                  />
                )}
                {section === 'announcements' && (
                  <PortalAnnouncements token={token} announcementID={announcementID} />
                )}
                {section === 'plans' && (
                  <PortalCatalog
                    key={token}
                    account={a}
                    plans={plans.data ?? []}
                    loading={plans.isPending}
                    locked={!!pending || busy}
                    onPurchase={(planID) => buy(a, planID)}
                  />
                )}
                {section === 'external' && <ClientSubscriptionSources key={token} token={token} />}
                {section === 'subscription' && (
                  <PortalSubscriptionLinks
                    token={token}
                    disabled={!a.client_id}
                    regenerate={async () => {
                      await portalRequest('subscription/regenerate', emptyResponse, token, {});
                      await me.refetch();
                    }}
                  />
                )}
                {section === 'wallet' && (
                  <Space orientation="vertical" className="commerce-full">
                    <Typography.Text type="secondary">{l('rechargeHelp')}</Typography.Text>
                    <Table
                      rowKey="id"
                      dataSource={ledger.data || []}
                      pagination={false}
                      scroll={{ x: 650 }}
                      columns={[
                        { title: l('created'), dataIndex: 'created_at', render: date },
                        {
                          title: l('operation'),
                          dataIndex: 'kind',
                          render: (kind: string) => l(kind),
                        },
                        { title: l('amount'), dataIndex: 'amount_minor', render: money },
                        { title: l('balance'), dataIndex: 'balance_after_minor', render: money },
                        { title: l('note'), dataIndex: 'note' },
                      ]}
                    />
                    <Space>
                      <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
                        {l('previous')}
                      </Button>
                      <span>{page}</span>
                      <Button
                        disabled={(ledger.data?.length || 0) < 100}
                        onClick={() => setPage(page + 1)}
                      >
                        {l('next')}
                      </Button>
                    </Space>
                  </Space>
                )}
                {section === 'password' && (
                  <Card>
                    <Form
                      layout="vertical"
                      onFinish={async (values) => {
                        setBusy(true);
                        try {
                          await portalRequest('password/change', emptyResponse, token, values);
                          logout();
                        } catch {
                          setError(l('failed'));
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      <Form.Item
                        label={l('currentPassword')}
                        name="current_password"
                        rules={[{ required: true }]}
                      >
                        <Input.Password autoComplete="current-password" />
                      </Form.Item>
                      <Form.Item
                        label={l('newPassword')}
                        name="new_password"
                        rules={[{ required: true }, { min: 10, message: l('passwordHelp') }]}
                        extra={l('passwordHelp')}
                      >
                        <Input.Password autoComplete="new-password" maxLength={72} />
                      </Form.Item>
                      <Button type="primary" htmlType="submit" loading={busy}>
                        {l('save')}
                      </Button>
                    </Form>
                  </Card>
                )}
              </>
            )}
          </PortalLayout>
        )}
      </div>
    </ConfigProvider>
  );
}
