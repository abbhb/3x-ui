import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PlusOutlined } from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  ConfigProvider,
  Flex,
  Form,
  Input,
  InputNumber,
  Layout,
  Modal,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { z } from 'zod';
import { commerceRequest as request } from '@/api/commerce';
import { HostChoiceSchema, type HostChoice } from '@/generated/zod';
import { useTheme } from '@/hooks/useTheme';
import AppSidebar from '@/layouts/AppSidebar';
import {
  NodeSchema,
  PolicySchema,
  SourceSchema,
  type Policy,
  type Source,
} from '@/schemas/subscriptionCompat';
import { useSubscriptionLabel } from './ExternalSources';
import '../commerce/Commerce.css';

const key = 'x-node-priorities';
const id = z.number().int().positive();
const ranks = z.array(
  z.strictObject({
    priority: id.max(99999),
    'host-id': id.optional(),
    'source-id': id.optional(),
    'node-id': id.optional(),
    name: z.string().optional(),
  }),
);
type Rank = z.infer<typeof ranks>[number];
type Row = Omit<Rank, 'priority'> & { priority: number | null };
const rowKey = (r: Row) => [r['host-id'], r['source-id'], r['node-id']].join('/');
const order = (a: Row, b: Row) => (a.priority ?? Infinity) - (b.priority ?? Infinity);

async function pages<T>(path: string, schema: z.ZodType<T>) {
  const all: T[] = [];
  for (let page = 1; ; page++) {
    const rows = await request(path + '?page=' + page, z.array(schema));
    all.push(...rows);
    if (rows.length < 100) return all;
  }
}
function useNodes(source?: number) {
  return useQuery({
    queryKey: ['priorityNodes', source],
    queryFn: () => pages('external-subscriptions/' + source + '/nodes', NodeSchema),
    enabled: !!source,
    staleTime: 60000,
  });
}
export default function NodePrioritiesPage() {
  const { antdThemeConfig, isDark, isUltra } = useTheme();
  return (
    <ConfigProvider theme={antdThemeConfig}>
      <Layout className={'page-layout' + (isDark ? ' dark' : '') + (isUltra ? ' ultra' : '')}>
        <AppSidebar />
        <Layout className="content-shell">
          <Layout.Content id="content-layout" className="content-area">
            <div className="commerce-page commerce-stack">
              <Priorities />
            </div>
          </Layout.Content>
        </Layout>
      </Layout>
    </ConfigProvider>
  );
}

export function Priorities() {
  const l = useSubscriptionLabel();
  const policy = useQuery({
    queryKey: ['subscriptionPolicy'],
    queryFn: () => request('subscriptions/policy', PolicySchema),
  });
  const hosts = useQuery({
    queryKey: ['commerce', 'hostOptions'],
    queryFn: () => request('subscriptions/catalog', z.array(HostChoiceSchema)),
  });
  const sources = useQuery({
    queryKey: ['prioritySources'],
    queryFn: async () =>
      (await pages('external-subscriptions', SourceSchema)).filter(
        (s) => s.owner_account_id == null,
      ),
  });
  if (policy.error || hosts.error || sources.error)
    return <Alert type="error" showIcon title={l('failed')} />;
  if (!policy.data || !hosts.data || !sources.data) return <Card loading />;
  return <Editor value={policy.data} hosts={hosts.data} sources={sources.data} />;
}

type Catalog = { hosts: HostChoice[]; sources: Source[] };
function readPolicy(value: Policy) {
  try {
    const doc = z.record(z.string(), z.unknown()).parse(JSON.parse(value.document));
    if ('x-client-fallbacks' in doc) return;
    return { doc, rows: ranks.parse(doc[key] ?? []).sort(order) };
  } catch {
    return;
  }
}
function Editor({ value, hosts, sources }: Catalog & { value: Policy }) {
  const l = useSubscriptionLabel();
  const cache = useQueryClient();
  const [base, setBase] = useState(value);
  const [rows, setRows] = useState<Row[]>(() => readPolicy(value)?.rows ?? []);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<'saved' | 'policySaveFailed'>();
  const parsed = readPolicy(base);
  if (!parsed) return <Alert type="error" showIcon title={l('priorityMigration')} />;
  const { doc } = parsed;
  const active = rows.filter((r): r is Rank => r.priority !== null).sort(order);
  const conflict = active.some(
    (r, i) =>
      r.priority === active[i - 1]?.priority ||
      !Number.isInteger(r.priority) ||
      r.priority < 1 ||
      r.priority > 99999,
  );
  const dirty =
    JSON.stringify(parsed.rows) !== JSON.stringify(active) || rows.length !== active.length;
  const stale = value.revision !== base.revision;
  function reset(v: Policy) {
    setBase(v);
    setRows(readPolicy(v)?.rows ?? []);
    setResult(undefined);
  }
  function edit(next: Row[]) {
    setRows(next);
    setResult(undefined);
  }
  async function save() {
    setBusy(true);
    try {
      const updated = await request(
        'subscriptions/policy',
        PolicySchema,
        { ...base, document: JSON.stringify({ ...doc, [key]: active }) },
        'PUT',
      );
      cache.setQueryData(['subscriptionPolicy'], updated);
      reset(updated);
      setResult('saved');
    } catch {
      setResult('policySaveFailed');
      void cache.invalidateQueries({ queryKey: ['subscriptionPolicy'] });
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Flex justify="space-between" align="center" wrap gap="middle">
        <div>
          <Typography.Title level={1} style={{ marginTop: 0 }}>
            {l('nodePriorities')}
          </Typography.Title>
          <Typography.Text type="secondary">{l('priorityHelp')}</Typography.Text>
        </div>
        <Space wrap>
          <Button disabled={busy || (!dirty && !stale)} onClick={() => reset(value)}>
            {l('resetDraft')}
          </Button>
          <Button
            type="primary"
            loading={busy}
            disabled={!dirty || conflict || stale}
            onClick={save}
          >
            {l('save')}
          </Button>
        </Space>
      </Flex>
      {!base.enabled && <Alert type="warning" showIcon title={l('inactivePolicy')} />}
      {conflict && <Alert type="error" showIcon title={l('rankConflict')} />}
      {(result || stale) && (
        <Alert
          type={!stale && result === 'saved' ? 'success' : 'warning'}
          showIcon
          title={l(stale ? 'policySaveFailed' : (result ?? 'saved'))}
        />
      )}
      <Card
        title={
          <Space>
            {l('fallbackOrder')}
            <Tag color="blue">{active.length}</Tag>
          </Space>
        }
        extra={
          <Button
            onClick={() => setAdding(true)}
            icon={<PlusOutlined aria-hidden />}
            disabled={busy}
          >
            {l('addRank')}
          </Button>
        }
      >
        <Table<Row>
          rowKey={rowKey}
          dataSource={rows}
          scroll={{ x: 640 }}
          pagination={rows.length > 30 ? { pageSize: 30 } : false}
          locale={{ emptyText: l('priorityEmpty') }}
          columns={[
            {
              title: l('priority'),
              width: 135,
              render: (_, r) => (
                <InputNumber
                  disabled={busy}
                  min={1}
                  max={99999}
                  aria-label={l('priority') + ' ' + rowKey(r)}
                  value={r.priority}
                  onChange={(priority) => edit(rows.map((x) => (x === r ? { ...x, priority } : x)))}
                />
              ),
            },
            {
              title: l('nodes'),
              render: (_, r) => <NodeLabel row={r} hosts={hosts} sources={sources} />,
            },
            {
              title: '',
              width: 100,
              render: (_, r) => (
                <Button
                  disabled={busy}
                  type="text"
                  danger
                  onClick={() => edit(rows.filter((x) => x !== r))}
                >
                  {l('remove')}
                </Button>
              ),
            },
          ]}
        />
      </Card>
      {adding && (
        <AddRank
          rows={rows}
          hosts={hosts}
          sources={sources}
          close={() => setAdding(false)}
          add={(row) => {
            edit([...rows, row].sort(order));
            setAdding(false);
          }}
        />
      )}
    </>
  );
}

function NodeLabel({ row, hosts, sources }: Catalog & { row: Row }) {
  const l = useSubscriptionLabel();
  const host = hosts.find((h) => h.host_id === row['host-id']);
  const source = sources.find((s) => s.id === row['source-id']);
  const nodes = useNodes(source?.id);
  const node = nodes.data?.find((n) => n.id === row['node-id']);
  const missing =
    (row['host-id'] && (!host || host.disabled)) ||
    (row['source-id'] && (!source || (!nodes.isLoading && !node?.is_active)));
  const native = host?.name || host?.address || '#' + row['host-id'];
  const entry =
    (source?.name ?? '#' + row['source-id']) + ' / ' + (node?.name ?? '#' + row['node-id']);
  return (
    <div>
      <Space wrap>
        {row.name ?? (row['source-id'] ? entry : native)}
        {missing ? <Tag color="warning">{l('rankUnavailable')}</Tag> : null}
      </Space>
      <div>
        <Typography.Text type="secondary">
          {row.name
            ? entry + ' → ' + native
            : row['source-id']
              ? '#' + row['node-id']
              : '#' + row['host-id']}
        </Typography.Text>
      </div>
    </div>
  );
}

type Draft = { host?: number; source?: number; node?: number; name?: string; priority: number };
function AddRank({
  rows,
  hosts,
  sources,
  close,
  add,
}: Catalog & { rows: Row[]; close: () => void; add: (r: Rank) => void }) {
  const l = useSubscriptionLabel();
  const [form] = Form.useForm<Draft>();
  const [type, setType] = useState('native');
  const source = Form.useWatch('source', form);
  const nodes = useNodes(source);
  const [duplicate, setDuplicate] = useState(false);
  const required = [{ required: true }];
  function submit(v: Draft) {
    const row: Rank = { priority: v.priority };
    if (type !== 'external') row['host-id'] = v.host;
    if (type !== 'native') {
      row['source-id'] = v.source;
      row['node-id'] = v.node;
    }
    if (type === 'relay') row.name = v.name?.trim();
    if (
      rows.some(
        (r) =>
          rowKey(r) === rowKey(row) ||
          r.priority === row.priority ||
          (row.name && r.name === row.name),
      )
    ) {
      setDuplicate(true);
      return;
    }
    add(row);
  }
  const next = Math.max(0, ...rows.map((r) => r.priority ?? 0)) + 1;
  return (
    <Modal title={l('addRank')} open onCancel={close} onOk={() => form.submit()}>
      <Form
        form={form}
        layout="vertical"
        initialValues={{ priority: Math.min(next, 99999) }}
        onFinish={submit}
        onValuesChange={() => setDuplicate(false)}
      >
        <Form.Item label={l('nodes')} htmlFor="priority-node-kind">
          <Select
            id="priority-node-kind"
            value={type}
            onChange={(t) => {
              setType(t);
              setDuplicate(false);
            }}
            options={[
              { value: 'native', label: l('rankNative') },
              { value: 'external', label: l('rankExternal') },
              { value: 'relay', label: l('rankRelay') },
            ]}
          />
        </Form.Item>
        {type !== 'native' && (
          <>
            <Form.Item name="source" label={l('sources')} rules={required}>
              <Select
                showSearch
                optionFilterProp="label"
                onChange={() => form.setFieldValue('node', undefined)}
                options={sources.map((s) => ({ value: s.id, label: s.name + ' · #' + s.id }))}
              />
            </Form.Item>
            <Form.Item name="node" label={l('rankExternal')} rules={required}>
              <Select
                showSearch
                optionFilterProp="label"
                loading={nodes.isFetching}
                disabled={!source}
                options={nodes.data
                  ?.filter((n) => n.is_active)
                  .map((n) => ({ value: n.id, label: n.name + ' · #' + n.id }))}
              />
            </Form.Item>
            {nodes.error && <Alert type="error" title={l('failed')} />}
          </>
        )}
        {type !== 'external' && (
          <Form.Item
            name="host"
            label={type === 'relay' ? l('landingHost') : l('rankNative')}
            rules={required}
          >
            <Select
              showSearch
              optionFilterProp="label"
              options={hosts
                .filter((h) => !h.disabled)
                .map((h) => ({
                  value: h.host_id,
                  label: (h.name || h.address) + ' · #' + h.host_id,
                }))}
            />
          </Form.Item>
        )}
        {type === 'relay' && (
          <Form.Item name="name" label={l('name')} rules={[{ required: true, whitespace: true }]}>
            <Input maxLength={256} />
          </Form.Item>
        )}
        <Form.Item
          name="priority"
          label={l('priority')}
          rules={[{ required: true, type: 'integer', min: 1, max: 99999 }]}
        >
          <InputNumber min={1} max={99999} />
        </Form.Item>
        {duplicate && <Alert showIcon type="error" title={l('rankDuplicate')} />}
      </Form>
    </Modal>
  );
}
