import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DashboardOutlined, DatabaseOutlined, HddOutlined, SwapOutlined } from '@ant-design/icons';

import type { Status } from '@/models/status';
import { CPUFormatter, SizeFormatter } from '@/utils';
import VitalTile from './VitalTile';
import ThroughputCard from './ThroughputCard';
import ConnectionsCard from './ConnectionsCard';
import SystemStrip from './SystemStrip';
import { mean, peak } from './useOverviewHistory';
import type { OverviewHistory } from './useOverviewHistory';

interface OverviewMetricsProps {
  status: Status;
  history: OverviewHistory;
  isMobile: boolean;
}

export default function OverviewMetrics({ status, history, isMobile }: OverviewMetricsProps) {
  const { t } = useTranslation();
  const [showIp, setShowIp] = useState(false);
  const totalDisk = status.disk.total;
  const freeDisk = Math.max(0, totalDisk - status.disk.current);

  return (
    <>
      <div className="ov-vitals">
        <VitalTile
          icon={<DashboardOutlined aria-hidden />}
          label={t('pages.index.cpu')}
          available={status.metricAvailable('cpu')}
          percent={status.cpu.percent}
          statusColor={status.cpu.color}
          detail={
            status.resourceScope === 'container'
              ? `${status.logicalPro} vCPU`
              : `${CPUFormatter.cpuCoreFormat(status.cpuCores)} / ${status.logicalPro}T · ${CPUFormatter.cpuSpeedFormat(status.cpuSpeedMhz)}`
          }
          footLeft={`${t('pages.index.avg')} ${mean(history.series.cpu).toFixed(0)}%`}
          footRight={`${t('pages.index.peak')} ${peak(history.series.cpu).toFixed(0)}%`}
          data={history.series.cpu}
          isMobile={isMobile}
        />
        <VitalTile
          icon={<DatabaseOutlined aria-hidden />}
          label={t('pages.index.memory')}
          percent={status.mem.percent}
          statusColor={status.mem.color}
          detail={`${SizeFormatter.sizeFormat(status.mem.current)} / ${SizeFormatter.sizeFormat(status.mem.total)}`}
          footLeft={`${t('pages.index.avg')} ${mean(history.series.mem).toFixed(0)}%`}
          footRight={`${t('pages.index.peak')} ${peak(history.series.mem).toFixed(0)}%`}
          data={history.series.mem}
          isMobile={isMobile}
        />
        <VitalTile
          icon={<SwapOutlined aria-hidden />}
          label={t('pages.index.swap')}
          available={status.metricAvailable('swap')}
          percent={status.swap.percent}
          statusColor={status.swap.color}
          detail={`${SizeFormatter.sizeFormat(status.swap.current)} / ${SizeFormatter.sizeFormat(status.swap.total)}`}
          footLeft={`${t('pages.index.avg')} ${mean(history.series.swap).toFixed(1)}%`}
          footRight={`${t('pages.index.peak')} ${peak(history.series.swap).toFixed(0)}%`}
          data={history.series.swap}
          isMobile={isMobile}
        />
        <VitalTile
          icon={<HddOutlined aria-hidden />}
          label={t('pages.index.storage')}
          percent={status.disk.percent}
          statusColor={status.disk.color}
          detail={`${SizeFormatter.sizeFormat(status.disk.current)} / ${SizeFormatter.sizeFormat(totalDisk)}`}
          footLeft={`${t('pages.index.free')} ${SizeFormatter.sizeFormat(freeDisk)}`}
          footRight={`${t('pages.index.avg')} ${mean(history.series.diskUsage).toFixed(1)}%`}
          data={history.series.diskUsage}
          isMobile={isMobile}
        />
      </div>

      <div className="ov-mid">
        <ThroughputCard
          status={status}
          up={history.series.netUp}
          down={history.series.netDown}
          labels={history.labels}
          isMobile={isMobile}
        />
        <ConnectionsCard
          status={status}
          tcp={history.series.tcpCount}
          udp={history.series.udpCount}
          labels={history.labels}
          isMobile={isMobile}
        />
      </div>

      <SystemStrip status={status} showIp={showIp} onToggleIp={() => setShowIp((v) => !v)} />
    </>
  );
}
