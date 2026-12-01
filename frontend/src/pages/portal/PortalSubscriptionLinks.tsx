import { useEffect, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { FormField, rhfZodValidate } from '@/components/form/rhf';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Collapse,
  Descriptions,
  Empty,
  Form,
  Input,
  Modal,
  Popconfirm,
  QRCode,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import { useTranslation } from 'react-i18next';
import { portalRequest, emptyResponse } from '@/api/commerce';
import {
  PortalLinkSchema,
  PortalLinkIssuedSchema,
  type PortalLinkIssued,
} from '@/schemas/commerce';
import { date } from '@/pages/commerce/commerceFormat';

export default function PortalSubscriptionLinks({
  token,
  disabled,
  regenerate,
}: {
  token: string;
  disabled: boolean;
  regenerate: () => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const l = (key: string) => t(`pages.portalLinks.${key}`);
  const c = (key: string) => t(`pages.commerce.${key}`);
  const form = useForm({ defaultValues: { name: '' } });
  const [grant, setGrant] = useState<PortalLinkIssued | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState('');
  const links = useQuery({
    queryKey: ['portal', token, 'subscription-links'],
    queryFn: () => portalRequest('subscription-links', PortalLinkSchema.array(), token),
    enabled: !disabled,
    retry: false,
    refetchInterval: 30000,
  });
  useEffect(() => {
    const hide = () => {
      if (document.hidden) setGrant(null);
    };
    const timer = setInterval(
      () =>
        setGrant((value) => (value?.expires_at && value.expires_at <= Date.now() ? null : value)),
      1000,
    );
    document.addEventListener('visibilitychange', hide);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', hide);
    };
  }, []);
  async function run(action: () => Promise<unknown>, reveal = false, success = '') {
    setGrant(null);
    setBusy(true);
    setFailed(false);
    setNotice('');
    try {
      const result = await action();
      if (reveal && !document.hidden) setGrant(result as PortalLinkIssued);
      if (success) setNotice(success);
      await links.refetch();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Space orientation="vertical" size="middle" className="commerce-full">
      <Card title={l('title')}>
        <Typography.Paragraph>{l('help')}</Typography.Paragraph>
        {(failed || links.isError) && (
          <Alert
            type="error"
            showIcon
            title={c('failed')}
            action={<Button onClick={() => void links.refetch()}>{l('refresh')}</Button>}
          />
        )}
        {notice && <Typography.Paragraph role="status">{notice}</Typography.Paragraph>}
        <FormProvider {...form}>
          <Form
            layout="inline"
            onFinish={form.handleSubmit(({ name }) =>
              run(async () => {
                const result = await portalRequest(
                  'subscription-links',
                  PortalLinkIssuedSchema,
                  token,
                  { name },
                );
                form.reset();
                return result;
              }, true),
            )}
          >
            <FormField
              name="name"
              label={l('name')}
              rules={{ validate: rhfZodValidate(PortalLinkSchema.shape.name) }}
            >
              <Input maxLength={80} disabled={disabled || busy} />
            </FormField>
            <Form.Item>
              <Space wrap>
                <Button
                  htmlType="submit"
                  type="primary"
                  loading={busy}
                  disabled={disabled || (links.data?.length ?? 0) >= 50}
                >
                  {l('create')}
                </Button>
                <Button
                  onClick={() => void links.refetch()}
                  disabled={disabled || busy}
                  loading={links.isFetching}
                >
                  {l('refresh')}
                </Button>
              </Space>
            </Form.Item>
          </Form>
        </FormProvider>
        {disabled && <Typography.Paragraph>{l('noSubscription')}</Typography.Paragraph>}
      </Card>
      {links.isPending && !disabled && <Spin />}
      {!disabled && links.data?.length === 0 && <Empty description={l('empty')} />}
      {links.data?.map((link) => (
        <Card
          key={link.id}
          title={link.legacy ? l('legacy') : link.name || `${l('link')} #${link.id}`}
        >
          <Space orientation="vertical" size="middle" className="commerce-full">
            <Space wrap>
              <Tag color={link.status === 'active' ? 'success' : 'default'}>{l(link.status)}</Tag>
              <Typography.Text>
                {l('created')}: {date(link.issued_at)}
              </Typography.Text>
              <Typography.Text>
                {l('expires')}: {link.expires_at ? date(link.expires_at) : c('permanentLink')}
              </Typography.Text>
            </Space>
            {link.legacy && <Typography.Paragraph>{l('legacyHelp')}</Typography.Paragraph>}
            <Space wrap>
              {!link.legacy && (
                <Button
                  disabled={busy || link.status !== 'active'}
                  onClick={() =>
                    void run(
                      () =>
                        portalRequest(
                          `subscription-links/${link.id}`,
                          PortalLinkIssuedSchema,
                          token,
                        ),
                      true,
                    )
                  }
                >
                  {l('show')}
                </Button>
              )}
              <Popconfirm
                title={l('deleteConfirm')}
                description={l('deleteHelp')}
                okText={c('confirm')}
                cancelText={c('cancel')}
                onConfirm={() =>
                  run(
                    () =>
                      portalRequest(
                        `subscription-links/${link.id}`,
                        emptyResponse,
                        token,
                        undefined,
                        'DELETE',
                      ),
                    false,
                    l('deleted'),
                  )
                }
              >
                <Button danger disabled={busy}>
                  {l('delete')}
                </Button>
              </Popconfirm>
            </Space>
            <Collapse
              items={[
                {
                  key: 'clients',
                  label: `${l('clients')} (${link.clients.length})`,
                  children: (
                    <Space orientation="vertical" className="commerce-full">
                      <Typography.Paragraph type="secondary">
                        {l('clientsHelp')}
                      </Typography.Paragraph>
                      {link.clients.length === 0 && (
                        <Empty description={l('noClients')} image={Empty.PRESENTED_IMAGE_SIMPLE} />
                      )}
                      {link.clients.map((client) => (
                        <Descriptions
                          key={client.id}
                          title={client.client_name || l('unknownClient')}
                          size="small"
                          column={1}
                          bordered
                          items={[
                            {
                              key: 'device',
                              label: l('device'),
                              children:
                                [client.device_os, client.os_version, client.device_model]
                                  .filter(Boolean)
                                  .join(' · ') || '—',
                            },
                            {
                              key: 'ua',
                              label: 'User-Agent',
                              children: (
                                <Typography.Text style={{ overflowWrap: 'anywhere' }}>
                                  {client.user_agent || '—'}
                                </Typography.Text>
                              ),
                            },
                            { key: 'ip', label: l('lastIP'), children: client.last_ip || '—' },
                            {
                              key: 'first',
                              label: l('firstSeen'),
                              children: date(client.first_seen_at),
                            },
                            {
                              key: 'last',
                              label: l('lastSeen'),
                              children: date(client.last_seen_at),
                            },
                            { key: 'count', label: l('requests'), children: client.request_count },
                          ]}
                        />
                      ))}
                    </Space>
                  ),
                },
              ]}
            />
          </Space>
        </Card>
      ))}
      <Card>
        <Popconfirm
          title={c('regenerateConfirm')}
          okText={c('confirm')}
          cancelText={c('cancel')}
          onConfirm={() => run(regenerate, false, l('resetDone'))}
        >
          <Button danger disabled={disabled || busy}>
            {c('regenerate')}
          </Button>
        </Popconfirm>
      </Card>
      <Modal
        title={l('link')}
        open={grant !== null}
        onCancel={() => setGrant(null)}
        footer={
          <Space wrap>
            <Button
              onClick={() =>
                void navigator.clipboard
                  .writeText(grant?.url || '')
                  .then(() => setNotice(c('copied')))
                  .catch(() => setFailed(true))
              }
            >
              {c('copy')}
            </Button>
            <Button onClick={() => setGrant(null)}>{c('hide')}</Button>
          </Space>
        }
        destroyOnHidden
      >
        {grant && (
          <Space orientation="vertical" className="commerce-full">
            <Input.TextArea
              aria-label={l('link')}
              value={grant.url}
              readOnly
              autoSize={{ minRows: 3, maxRows: 6 }}
            />
            <QRCode type="svg" aria-hidden value={grant.url} size={180} />
          </Space>
        )}
      </Modal>
    </Space>
  );
}
