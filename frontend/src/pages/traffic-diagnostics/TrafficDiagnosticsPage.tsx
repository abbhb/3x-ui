import { useDeferredValue, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  Card,
  ConfigProvider,
  DatePicker,
  Descriptions,
  Drawer,
  Flex,
  Form,
  Input,
  InputNumber,
  Layout,
  Segmented,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { DownloadOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import { z } from 'zod';

import { serviceLabel } from '@/lib/serviceNodes';
import AppSidebar from '@/layouts/AppSidebar';
import { useTheme } from '@/hooks/useTheme';
import { withBasePath } from '@/api/http-init';
import { useNodesQuery } from '@/api/queries/useNodesQuery';
import {
  DiagnosticCatalogSchema,
  DiagnosticClientsSchema,
  SamplingStateSchema,
  SampleArchiveBodySchema,
  SampleArchivesSchema,
  sampleGzipBytes,
  type DiagnosticArchive,
  type SampleArchive,
} from '@/schemas/traffic-diagnostics';
import { HttpUtil } from '@/utils';
import {
  emptyFilters,
  hasIssue,
  outcomes,
  PAGE_SIZE,
  sorts,
  type AppId,
  type Connection,
  type ConnectionRow,
  type DatasetSummary,
  type Filters,
  type Outcome,
} from './records';
import type { WorkerCommands, WorkerResults } from './archive.worker';
import { useTrafficWorker } from './useTrafficWorker';

const api = '/panel/api/xray/trafficDiagnostics';
type CaptureMode = 'manual' | 'sampling';
const stateColor: Record<string, string> = {
  recording: 'processing',
  pending: 'processing',
  size_limit: 'warning',
  interrupted: 'error',
  write_error: 'error',
};
const outcomeColor: Record<Outcome, string> = {
  reply: 'success',
  sent: 'warning',
  opened: 'processing',
  requested: 'default',
  issue: 'error',
};
const initialResults: WorkerResults['query'] = { rows: [], total: 0, page: 0 };
const formatTime = (date: string) => dayjs(date).format('YYYY-MM-DD HH:mm:ss');

async function read<T>(path: string, schema: z.ZodType<T>, params: object, signal: AbortSignal) {
  const response = await HttpUtil.get(`${api}${path}`, params, { signal, silent: true });
  if (!response.success) throw new Error(response.msg);
  return schema.parse(response.obj);
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function TrafficDiagnosticsPage() {
  const { isDark, isUltra, antdThemeConfig } = useTheme();
  const [params, setParams] = useSearchParams();
  const rawNode = params.get('nodeId')?.trim();
  const selectedNode = Number(rawNode);
  const nodeId =
    rawNode && Number.isSafeInteger(selectedNode) && selectedNode >= 0 ? selectedNode : null;
  return (
    <ConfigProvider theme={antdThemeConfig}>
      <Layout className={`hosts-page${isDark ? ' is-dark' : ''}${isUltra ? ' is-ultra' : ''}`}>
        <AppSidebar />
        <Layout className="content-shell">
          <Layout.Content id="content-layout" className="content-area">
            <ServiceDiagnostics
              key={nodeId}
              nodeId={nodeId}
              onNode={(id) => setParams({ nodeId: String(id) })}
            />
          </Layout.Content>
        </Layout>
      </Layout>
    </ConfigProvider>
  );
}

function ServiceDiagnostics({
  nodeId,
  onNode,
}: {
  nodeId: number | null;
  onNode: (id: number) => void;
}) {
  const { t, i18n } = useTranslation();
  const label = (key: string) => t(`pages.trafficDiagnostics.${key}`);
  const { nodes } = useNodesQuery();
  const nodeName =
    nodeId === 0
      ? label('local')
      : nodes.find((node) => node.id === nodeId)?.name || String(nodeId);
  const [mode, setMode] = useState<CaptureMode>('manual');
  const [search, setSearch] = useState('');
  const [clientId, setClientId] = useState<number>();
  const [minutes, setMinutes] = useState(30);
  const [selectedArchive, setSelectedArchive] = useState<DiagnosticArchive>();
  const [summary, setSummary] = useState<DatasetSummary>();
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [page, setPage] = useState(0);
  const [view, setView] = useState<{
    result: WorkerResults['query'];
    applied?: [DatasetSummary, Filters, number];
  }>({ result: initialResults });
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [gap, setGap] = useState(false);
  const [failure, setFailure] = useState('');
  const [details, setDetails] = useState<Connection>();
  const opened = details?.events.find(
    (row) => row.event === 'dial' && row.outcome === 'socket_opened',
  );
  const problem = details?.events.find(hasIssue);
  const errorDelay =
    opened && problem ? (Date.parse(problem.timestamp) - Date.parse(opened.timestamp)) / 1000 : -1;
  const stageLabel = (stage?: string) =>
    stage ? t(`pages.trafficDiagnostics.stages.${stage}`, { defaultValue: stage }) : '—';
  const deferredSearch = useDeferredValue(search.trim());
  const deferredFilters = useDeferredValue(filters);
  const { result, applied } = view;
  const querying = Boolean(
    summary &&
    (applied?.[0] !== summary || applied?.[1] !== deferredFilters || applied?.[2] !== page),
  );
  const call = useTrafficWorker();

  const catalog = useQuery({
    queryKey: ['trafficDiagnostics', 'captures', nodeId],
    queryFn: ({ signal }) => read('/captures', DiagnosticCatalogSchema, { nodeId }, signal),
    enabled: nodeId !== null && mode === 'manual',
    refetchInterval: (query) =>
      query.state.data?.archives.some((row) => row.state === 'pending' || row.state === 'recording')
        ? 2000
        : false,
  });
  const clients = useQuery({
    queryKey: ['trafficDiagnostics', 'clients', nodeId, deferredSearch],
    queryFn: ({ signal }) =>
      read('/clients', DiagnosticClientsSchema, { nodeId, search: deferredSearch }, signal),
    enabled: nodeId !== null && (mode === 'sampling' || catalog.data?.ready === true),
  });
  const operation = useMutation({
    mutationFn: async (action: { path: string; body?: object }) => {
      const res = await HttpUtil.post(`${api}${action.path}?nodeId=${nodeId}`, action.body, {
        headers: { 'Content-Type': 'application/json' },
        silent: true,
      });
      if (!res.success) throw new Error(res.msg);
    },
    onSuccess: () => catalog.refetch(),
    onError: (error) => setFailure(error.message || label('failed')),
  });

  useEffect(() => {
    if (!summary) return;
    let current = true;
    const applied: [DatasetSummary, Filters, number] = [summary, deferredFilters, page];
    void call('query', { filters: deferredFilters, page })
      .then((data) => {
        if (current) setView({ result: data, applied });
      })
      .catch(() => {
        if (current) {
          setView({ result: initialResults, applied });
          setFailure(t('pages.trafficDiagnostics.failed'));
        }
      });
    return () => {
      current = false;
    };
  }, [call, summary, deferredFilters, page, t]);

  function filter<K extends keyof Filters>(key: K, value: Filters[K]) {
    setFilters((previous) => ({ ...previous, [key]: value }));
    setPage(0);
  }

  async function open(archive: DiagnosticArchive, sample?: WorkerCommands['load']['sample']) {
    setLoading(true);
    setFailure('');
    setSummary(undefined);
    setDetails(undefined);
    setSelectedArchive(archive);
    setView({ result: initialResults });
    setPage(0);
    try {
      const data = await call('load', {
        url: withBasePath(
          sample
            ? `${api}/sampling/archives/${archive.id}?nodeId=${nodeId}`
            : `${api}/captures/${archive.clientId}/${archive.id}?nodeId=${nodeId}`,
        ),
        node: nodeName,
        bytes: archive.bytes,
        sample,
      });
      setGap(data.gap || data.summary.interrupted > 0);
      setSummary(data.summary);
    } catch {
      setFailure(label('failed'));
    } finally {
      setLoading(false);
    }
  }

  async function exportMatches() {
    setExporting(true);
    setFailure('');
    try {
      const blob = await call('export', {
        filters,
        labels: {
          requests: label('summary'),
          evidence: label('evidence'),
          columns: z
            .record(z.string(), z.string())
            .parse(
              i18n.getResource(
                i18n.resolvedLanguage ?? 'en-US',
                'translation',
                'pages.trafficDiagnostics.columns',
              ),
            ),
          apps: Object.fromEntries(
            [...(summary?.apps ?? []), 'unknown'].map((app) => [app, label(`apps.${app}`)]),
          ) as Record<AppId, string>,
          outcomes: Object.fromEntries(
            outcomes.map((outcome) => [outcome, label(`outcomes.${outcome}`)]),
          ) as Record<Outcome, string>,
        },
      });
      download(
        blob,
        `3x-ui-traffic-${selectedArchive?.clientId ?? ''}-${dayjs().format('YYYY-MM-DD')}.xlsx`,
      );
    } catch {
      setFailure(label('exportFailed'));
    } finally {
      setExporting(false);
    }
  }

  async function showDetails(key: string) {
    try {
      setDetails(await call('detail', { key }));
    } catch {
      setFailure(label('failed'));
    }
  }

  const busy = loading || exporting || operation.isPending;
  const archiveRows = catalog.data?.archives ?? [];
  const sourceOptions = [
    { value: 0, label: label('local') },
    ...nodes
      .filter((node) => !node.transitive && node.enable)
      .map((node) => ({ value: node.id, label: serviceLabel(node), title: node.name })),
  ];

  return (
    <Flex vertical gap="middle">
      {failure && (
        <Alert type="error" showIcon title={failure} closable={{ onClose: () => setFailure('') }} />
      )}
      <Card
        title={label('title')}
        extra={
          <Button
            aria-label={label('refresh')}
            icon={<ReloadOutlined aria-hidden />}
            disabled={nodeId === null || mode === 'sampling'}
            style={mode === 'sampling' ? { display: 'none' } : undefined}
            loading={catalog.isFetching}
            onClick={() => void catalog.refetch()}
          />
        }
      >
        <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
          <Form layout="vertical">
            <Flex gap="middle" wrap align="end">
              <Form.Item label={label('service')} style={{ minWidth: 180 }}>
                <Select
                  aria-label={label('service')}
                  value={nodeId ?? undefined}
                  placeholder={label('selectService')}
                  options={sourceOptions}
                  disabled={busy}
                  onChange={onNode}
                />
              </Form.Item>
              <Form.Item>
                <Segmented<CaptureMode>
                  aria-label={label('mode')}
                  value={mode}
                  disabled={busy}
                  options={[
                    { value: 'manual', label: label('manualCapture') },
                    { value: 'sampling', label: label('sampling.title') },
                  ]}
                  onChange={(value) => {
                    setMode(value);
                    setSelectedArchive(undefined);
                    setSummary(undefined);
                    setFailure('');
                  }}
                />
              </Form.Item>
              {mode === 'manual' && (
                <>
                  <Form.Item label={label('client')} style={{ minWidth: 218 }}>
                    <Select
                      aria-label={label('client')}
                      value={clientId}
                      placeholder={label('searchClient')}
                      disabled={busy || !catalog.data?.ready}
                      showSearch={{ filterOption: false, onSearch: setSearch }}
                      loading={clients.isFetching}
                      options={clients.data?.map((client) => ({
                        value: client.id,
                        label: client.email,
                      }))}
                      onChange={setClientId}
                    />
                  </Form.Item>
                  <Form.Item label={label('duration')} style={{ minWidth: 132 }}>
                    <Select
                      aria-label={label('duration')}
                      value={minutes}
                      onChange={setMinutes}
                      disabled={busy}
                      options={[10, 15, 30, 60].map((value) => ({
                        value,
                        label: t('pages.trafficDiagnostics.minutes', { value }),
                      }))}
                    />
                  </Form.Item>
                  <Form.Item>
                    <Button
                      type="primary"
                      disabled={busy || !clientId || !catalog.data?.ready}
                      onClick={() => {
                        setFailure('');
                        operation.mutate({ path: '/captures/start', body: { clientId, minutes } });
                      }}
                    >
                      {label('start')}
                    </Button>
                  </Form.Item>
                </>
              )}
            </Flex>
          </Form>
          {mode === 'sampling' && nodeId !== null && (
            <SamplingArchives
              nodeId={nodeId}
              busy={busy}
              names={new Map(clients.data?.map(({ id, email }) => [id, email]))}
              onOpen={(row, email, archiveCatalog) =>
                void open(
                  {
                    id: row.id,
                    clientId: row.clientId,
                    email,
                    node: nodeName,
                    startedAt: row.closedAt,
                    state: 'archived',
                    bytes: row.bytes,
                  },
                  { selected: row, catalog: archiveCatalog },
                )
              }
            />
          )}
          {nodeId === null && <Alert type="info" showIcon title={label('selectServiceHint')} />}
          {mode === 'manual' && catalog.error && (
            <Alert
              type="error"
              showIcon
              title={label('serviceUnavailable')}
              description={catalog.error.message}
            />
          )}
          {mode === 'manual' && catalog.data && !catalog.data.ready && (
            <Alert type="warning" showIcon title={label('coreNeeded')} />
          )}
          {mode === 'manual' && nodeId !== null && (
            <Table<DiagnosticArchive>
              size="small"
              rowKey="id"
              dataSource={archiveRows}
              loading={catalog.isLoading}
              scroll={{ x: 'max-content' }}
              pagination={{ pageSize: 6, hideOnSinglePage: true }}
              columns={[
                { title: label('client'), dataIndex: 'email' },
                { title: label('localTime'), render: (_, row) => formatTime(row.startedAt) },
                {
                  title: label('status'),
                  render: (_, row) => (
                    <Tag color={stateColor[row.state]}>{label(`states.${row.state}`)}</Tag>
                  ),
                },
                {
                  title: label('archive'),
                  render: (_, row) => (
                    <Typography.Text type="secondary">
                      {(row.bytes / 1024).toFixed(1)} KiB
                    </Typography.Text>
                  ),
                },
                {
                  title: label('action'),
                  render: (_, row) => (
                    <Space>
                      <Button
                        size="small"
                        disabled={busy || row.bytes === 0}
                        onClick={() => void open(row)}
                      >
                        {label('open')}
                      </Button>
                      {['recording', 'pending'].includes(row.state) && (
                        <Button
                          size="small"
                          disabled={busy}
                          onClick={() =>
                            operation.mutate({ path: `/captures/${row.clientId}/${row.id}/stop` })
                          }
                        >
                          {label('stop')}
                        </Button>
                      )}
                    </Space>
                  ),
                },
              ]}
            />
          )}
        </Space>
      </Card>
      {selectedArchive && (
        <Card
          title={`${selectedArchive.email} · ${nodeName}`}
          loading={loading}
          extra={
            <Button
              type="primary"
              icon={<DownloadOutlined aria-hidden />}
              loading={exporting}
              disabled={!result.total || querying || filters !== deferredFilters}
              onClick={() => void exportMatches()}
            >
              {label('export')}
            </Button>
          }
        >
          <Flex vertical gap="middle">
            {gap && <Alert type="warning" showIcon title={label('gap')} />}
            <Typography.Text type="secondary">{label('appHint')}</Typography.Text>
            <Form layout="vertical">
              <Flex wrap gap="middle">
                <Form.Item label={label('columns.application')}>
                  <Select
                    aria-label={label('columns.application')}
                    style={{ minWidth: 138 }}
                    allowClear
                    value={filters.app || undefined}
                    options={summary?.apps.map((value) => ({
                      value,
                      label: label(`apps.${value}`),
                    }))}
                    onChange={(value) => filter('app', value ?? '')}
                  />
                </Form.Item>
                <Form.Item label={label('columns.network')}>
                  <Select
                    aria-label={label('columns.network')}
                    style={{ minWidth: 105 }}
                    allowClear
                    value={filters.network || undefined}
                    options={['tcp', 'udp'].map((value) => ({ value, label: value.toUpperCase() }))}
                    onChange={(value) => filter('network', value ?? '')}
                  />
                </Form.Item>
                <Form.Item label={label('columns.outcome')}>
                  <Select
                    aria-label={label('columns.outcome')}
                    style={{ minWidth: 165 }}
                    allowClear
                    value={filters.outcome || undefined}
                    options={outcomes.map((value) => ({
                      value,
                      label: label(`outcomes.${value}`),
                    }))}
                    onChange={(value) => filter('outcome', value ?? '')}
                  />
                </Form.Item>
                <Form.Item label={label('columns.target')}>
                  <Input
                    aria-label={label('columns.target')}
                    placeholder="im.qq.com / 443"
                    allowClear
                    value={filters.search}
                    onChange={(event) => filter('search', event.target.value)}
                  />
                </Form.Item>
                <Form.Item label={label('range')} htmlFor="traffic-start-time">
                  <DatePicker.RangePicker
                    id={{ start: 'traffic-start-time', end: 'traffic-end-time' }}
                    showTime
                    value={[
                      filters.start ? dayjs(filters.start) : null,
                      filters.end ? dayjs(filters.end) : null,
                    ]}
                    onChange={(values) => {
                      setFilters((previous) => ({
                        ...previous,
                        start: values?.[0]?.toISOString() ?? '',
                        end: values?.[1]?.toISOString() ?? '',
                      }));
                      setPage(0);
                    }}
                  />
                </Form.Item>
                <Form.Item label={label('sort')}>
                  <Select
                    aria-label={label('sort')}
                    style={{ minWidth: 158 }}
                    value={filters.sort}
                    options={sorts.map((value) => ({ value, label: label(`sorts.${value}`) }))}
                    onChange={(value) => filter('sort', value)}
                  />
                </Form.Item>
              </Flex>
            </Form>
            <Typography.Text type="secondary" role="status">
              {t('pages.trafficDiagnostics.matches', {
                shown: result.total,
                total: summary?.count ?? 0,
              })}
            </Typography.Text>
            <Table<ConnectionRow>
              size="small"
              rowKey="key"
              dataSource={result.rows}
              loading={querying}
              scroll={{ x: 'max-content' }}
              pagination={{
                total: result.total,
                current: result.page + 1,
                pageSize: PAGE_SIZE,
                showSizeChanger: false,
                onChange: (value) => setPage(value - 1),
              }}
              columns={[
                {
                  title: label('localTime'),
                  render: (_, row) => formatTime(row.primary.timestamp),
                },
                {
                  title: label('columns.target'),
                  render: (_, row) => (
                    <Typography.Text code>{row.primary.target || '—'}</Typography.Text>
                  ),
                },
                {
                  title: label('columns.application'),
                  render: (_, row) =>
                    row.apps.length ? (
                      row.apps.map(({ app, domain }) => (
                        <Tag key={app} color="purple" title={domain}>
                          {label(`apps.${app}`)}
                        </Tag>
                      ))
                    ) : (
                      <Tag>{label('apps.unknown')}</Tag>
                    ),
                },
                {
                  title: label('columns.network'),
                  render: (_, row) => row.primary.network?.toUpperCase(),
                },
                {
                  title: label('columns.outcome'),
                  render: (_, row) => (
                    <Space>
                      <Tag color={outcomeColor[row.outcome]}>
                        {label(`outcomes.${row.outcome}`)}
                      </Tag>
                      {row.errorCount > 0 && row.outcome !== 'issue' && (
                        <Tag color="error">{label('outcomes.issue')}</Tag>
                      )}
                    </Space>
                  ),
                },
                {
                  title: label('columns.dialMs'),
                  render: (_, row) =>
                    row.dialMs === undefined ? '—' : Number(row.dialMs.toFixed(2)),
                },
                {
                  title: label('action'),
                  render: (_, row) => (
                    <Button size="small" onClick={() => void showDetails(row.key)}>
                      {label('details')}
                    </Button>
                  ),
                },
              ]}
            />
          </Flex>
        </Card>
      )}
      <Drawer
        title={label('details')}
        open={Boolean(details)}
        onClose={() => setDetails(undefined)}
        size="large"
      >
        {details && (
          <Space orientation="vertical" size="large" style={{ width: '100%' }}>
            <Descriptions
              bordered
              size="small"
              column={1}
              items={[
                { key: 'target', label: label('columns.target'), children: details.primary.target },
                ...(opened?.remote
                  ? [
                      {
                        key: 'remote',
                        label: label('columns.remote'),
                        children: [opened.remote, opened.remote_family].filter(Boolean).join(' · '),
                      },
                    ]
                  : []),
                ...(problem
                  ? [
                      {
                        key: 'error',
                        label: label('columns.error'),
                        children:
                          [
                            problem.stage && stageLabel(problem.stage),
                            problem.error_kind,
                            problem.error_code,
                          ]
                            .filter(Boolean)
                            .join(' · ') || label('outcomes.issue'),
                      },
                    ]
                  : []),
                ...(errorDelay >= 0
                  ? [
                      {
                        key: 'errorDelay',
                        label: label('afterDial'),
                        children: `${errorDelay.toFixed(3)} s`,
                      },
                    ]
                  : []),
                {
                  key: 'basis',
                  label: label('columns.basis'),
                  children: details.apps.map((app) => app.domain).join(', ') || '—',
                },
                { key: 'source', label: label('columns.source'), children: details.primary.source },
                ...(details.primary.route_target
                  ? [
                      {
                        key: 'routeTarget',
                        label: label('columns.routeTarget'),
                        children: details.primary.route_target,
                      },
                    ]
                  : []),
                {
                  key: 'route',
                  label: label('route'),
                  children: `${details.primary.inbound || '—'} → ${details.primary.outbound || '—'}`,
                },
                {
                  key: 'rule',
                  label: label('columns.rule'),
                  children: details.primary.rule || '—',
                },
              ]}
            />
            <Table
              size="small"
              rowKey={(event) => `${event.timestamp}-${event.event}-${event.remote || ''}`}
              dataSource={details.events}
              scroll={{ x: 'max-content' }}
              pagination={{ pageSize: 25, hideOnSinglePage: true }}
              columns={[
                {
                  title: label('localTime'),
                  render: (_, event) => dayjs(event.timestamp).format('YYYY-MM-DD HH:mm:ss.SSS'),
                },
                {
                  title: label('columns.event'),
                  render: (_, event) => label(`events.${event.event}`),
                },
                { title: label('columns.target'), dataIndex: 'target' },
                { title: label('columns.dialTarget'), dataIndex: 'dial_target' },
                { title: label('columns.remote'), dataIndex: 'remote' },
                { title: label('columns.local'), dataIndex: 'local' },
                {
                  title: label('columns.stage'),
                  render: (_, event) => stageLabel(event.stage),
                },
                {
                  title: label('columns.outcome'),
                  render: (_, event) =>
                    [event.outcome, event.error_kind, event.error_code].filter(Boolean).join(' · '),
                },
                { title: label('columns.duration'), dataIndex: 'duration_us' },
                { title: label('columns.datagram'), dataIndex: 'datagram_bytes' },
              ]}
            />
          </Space>
        )}
      </Drawer>
    </Flex>
  );
}

function SamplingArchives({
  nodeId,
  busy,
  names,
  onOpen,
}: {
  nodeId: number;
  busy: boolean;
  names: Map<number, string>;
  onOpen: (archive: SampleArchive, email: string, catalog: SampleArchive[]) => void;
}) {
  const { t } = useTranslation();
  const label = (key: string) => t(`pages.trafficDiagnostics.sampling.${key}`);
  const common = (key: string) => t(`pages.trafficDiagnostics.${key}`);
  const [inputRate, setInputRate] = useState<number>();
  const [client, setClient] = useState<number>();
  const [archiveDays, setArchiveDays] = useState<[Dayjs | null, Dayjs | null] | null>(null);
  const [error, setError] = useState('');
  const [downloading, setDownloading] = useState<string>();
  const state = useQuery({
    queryKey: ['trafficDiagnostics', 'sampling', nodeId],
    queryFn: ({ signal }) => read('/sampling/', SamplingStateSchema, { nodeId }, signal),
    refetchInterval: 5000,
  });
  const catalog = useQuery({
    queryKey: ['trafficDiagnostics', 'sampling-archives', nodeId],
    queryFn: ({ signal }) => read('/sampling/archives', SampleArchivesSchema, { nodeId }, signal),
    refetchInterval: 15000,
  });
  const update = useMutation({
    mutationFn: async (rate: number) => {
      const reply = await HttpUtil.post(
        `${api}/sampling/?nodeId=${nodeId}`,
        { rate },
        {
          headers: { 'Content-Type': 'application/json' },
          silent: true,
        },
      );
      if (!reply.success) throw new Error(reply.msg);
    },
    onSuccess: () => {
      setInputRate(undefined);
      void state.refetch();
    },
  });
  const clientName = (id: number) => names.get(id) || `#${id}`;
  const archives = catalog.data || [];
  const from = archiveDays?.[0]?.startOf('day');
  const to = archiveDays?.[1]?.endOf('day');
  const rate = inputRate ?? (state.data?.rate || 100);
  const configured = Boolean(state.data?.rate);
  const applying = state.data?.runtime ? state.data.runtime.rate !== state.data.rate : configured;
  const running = configured && !applying;
  const stateText = applying ? 'pending' : running ? 'running' : 'disabled';

  async function downloadSample(row: SampleArchive) {
    setError('');
    setDownloading(row.id);
    try {
      const reply = await read(
        `/sampling/archives/${row.id}`,
        SampleArchiveBodySchema,
        { nodeId },
        new AbortController().signal,
      );
      download(
        new Blob([sampleGzipBytes(reply.gzip)], { type: 'application/gzip' }),
        `3x-ui-traffic-${row.id}.ndjson.gz`,
      );
    } catch {
      setError(label('downloadFailed'));
    } finally {
      setDownloading(undefined);
    }
  }

  return (
    <Flex vertical gap="middle">
      {[state.error, catalog.error, update.error].find(Boolean) && (
        <Alert
          type="error"
          showIcon
          title={label('unavailable')}
          description={(state.error || catalog.error || update.error)?.message}
        />
      )}
      {error && <Alert type="error" showIcon title={error} />}
      {state.data && (
        <Flex gap="small" align="center" wrap>
          <Tag color={running ? 'success' : configured ? 'processing' : 'default'}>
            {label(stateText)}
          </Tag>
          <Typography.Text>
            {label('coverage')} {state.data.clients}
          </Typography.Text>
          <Typography.Text>{label('rate')}</Typography.Text>
          <InputNumber
            aria-label={label('rate')}
            min={1}
            max={100}
            precision={0}
            value={rate}
            suffix="%"
            disabled={busy || update.isPending}
            onChange={(value) => setInputRate(value ?? undefined)}
          />
          <Button
            type="primary"
            loading={update.isPending}
            disabled={busy || !state.data.runtime}
            onClick={() => update.mutate(rate)}
          >
            {label(configured ? 'save' : 'enable')}
          </Button>
          {configured && (
            <Button disabled={busy || update.isPending} onClick={() => update.mutate(0)}>
              {label('pause')}
            </Button>
          )}
        </Flex>
      )}
      {state.data && !state.data.runtime && (
        <Alert showIcon type="warning" title={label('coreNeeded')} />
      )}
      {state.data?.runtime?.error && (
        <Alert showIcon type="warning" title={label('archiveError')} />
      )}
      {state.data && (
        <Typography.Text type="secondary">
          {t('pages.trafficDiagnostics.sampling.retention', {
            days: state.data.retentionDays,
            mib: state.data.diskBytes / 1024 ** 2,
            files: state.data.archiveLimit,
          })}
          {Boolean(state.data.runtime?.dropped) &&
            ` · ${label('dropped')} ${state.data.runtime?.dropped}`}
        </Typography.Text>
      )}
      <Flex gap="small" align="center" wrap>
        <Select<number>
          allowClear
          showSearch
          optionFilterProp="label"
          aria-label={common('client')}
          placeholder={label('allClients')}
          value={client}
          onChange={setClient}
          style={{ minWidth: 200 }}
          options={[...new Set(archives.map((row) => row.clientId))].map((id) => ({
            value: id,
            label: clientName(id),
          }))}
        />
        <DatePicker.RangePicker
          aria-label={common('range')}
          value={archiveDays}
          onChange={setArchiveDays}
        />
        <Button
          aria-label={common('refresh')}
          icon={<ReloadOutlined aria-hidden />}
          loading={catalog.isFetching}
          onClick={() => void catalog.refetch()}
        />
      </Flex>
      <Table<SampleArchive>
        size="small"
        rowKey="id"
        dataSource={archives.filter((row) => {
          const closed = dayjs(row.closedAt);
          return (
            (!client || row.clientId === client) &&
            (!from || !closed.isBefore(from)) &&
            (!to || !closed.isAfter(to))
          );
        })}
        loading={catalog.isLoading}
        scroll={{ x: 'max-content' }}
        pagination={{ pageSize: 8, hideOnSinglePage: true }}
        columns={[
          { title: common('client'), render: (_, row) => clientName(row.clientId) },
          { title: label('closedAt'), render: (_, row) => formatTime(row.closedAt) },
          { title: common('archive'), render: (_, row) => `${(row.bytes / 1024).toFixed(1)} KiB` },
          {
            title: common('action'),
            render: (_, row) => (
              <Space>
                <Button
                  size="small"
                  disabled={busy}
                  onClick={() => onOpen(row, clientName(row.clientId), archives)}
                >
                  {common('open')}
                </Button>
                <Button
                  size="small"
                  loading={downloading === row.id}
                  disabled={Boolean(downloading)}
                  onClick={() => void downloadSample(row)}
                >
                  {label('download')}
                </Button>
              </Space>
            ),
          },
        ]}
      />
    </Flex>
  );
}
