import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Button, ConfigProvider, Layout, Result, Spin, Tag } from 'antd';

import AppSidebar from '@/layouts/AppSidebar';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useTheme } from '@/hooks/useTheme';
import { Status } from '@/models/status';
import { StatusSchema } from '@/schemas/status';
import { HttpUtil } from '@/utils';
import NodeStatusPicker from './NodeStatusPicker';
import OverviewMetrics from './OverviewMetrics';
import { XRAY_STATE_KEYS } from './OverviewActionBar';
import { useOverviewHistory } from './useOverviewHistory';

const emptyStatus = new Status();
const nodeStatusRefreshMs = 10_000;

async function fetchNodeStatus(id: number) {
  const response = await HttpUtil.get(`/panel/api/nodes/systemStatus/${id}`, undefined, {
    silent: true,
  });
  if (!response?.success) throw new Error(response?.msg);
  return new Status(StatusSchema.parse(response.obj));
}

export default function NodeSystemStatus({ node }: { node: string }) {
  const { t } = useTranslation();
  const { isDark, isUltra, antdThemeConfig } = useTheme();
  const { isMobile } = useMediaQuery();
  const id = Number(node);
  const valid = Number.isSafeInteger(id) && id > 0 && String(id) === node;
  const query = useQuery({
    queryKey: ['nodes', 'systemStatus', id],
    queryFn: () => fetchNodeStatus(id),
    enabled: valid,
    refetchInterval: nodeStatusRefreshMs,
    retry: false,
  });
  const status = query.data;
  const history = useOverviewHistory(status ?? emptyStatus, !!status && !query.isError, {
    seedLocalHistory: false,
  });

  return (
    <ConfigProvider theme={antdThemeConfig}>
      <Layout
        className={`index-page ${isDark ? 'is-dark' : ''} ${isUltra ? 'is-ultra' : ''}`.trim()}
      >
        <AppSidebar />
        <Layout className="content-shell">
          <Layout.Content className="content-area">
            <NodeStatusPicker />
            {valid && query.isPending ? (
              <Spin aria-live="off" description={t('loading')}>
                <div className="loading-spacer" />
              </Spin>
            ) : query.isError || !status ? (
              <Result
                status="warning"
                title={t(valid ? 'pages.serviceHosts.serviceUnavailable' : 'noData')}
                subTitle={query.error?.message}
                extra={
                  valid && <Button onClick={() => void query.refetch()}>{t('refresh')}</Button>
                }
              />
            ) : (
              <div className="ov-page">
                <div className="ov-bar">
                  <Tag color={status.xray.color}>
                    {t('pages.index.xrayStatus')} ·{' '}
                    {t(XRAY_STATE_KEYS[status.xray.state] ?? 'pages.index.xrayStatusUnknown')}{' '}
                    {status.xray.version}
                  </Tag>
                  {status.xray.errorMsg && <span>{status.xray.errorMsg}</span>}
                </div>
                <OverviewMetrics status={status} history={history} isMobile={isMobile} />
              </div>
            )}
          </Layout.Content>
        </Layout>
      </Layout>
    </ConfigProvider>
  );
}
