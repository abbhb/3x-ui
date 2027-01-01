import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Empty, Tag } from 'antd';
import { useInboundOptions } from '@/api/queries/useInboundOptions';
import { useRawHostsQuery, type RawHost } from '@/api/queries/useRawHostsQuery';
import { entryLabel, groupEntries, type EntryLine } from '@/lib/serviceNodes';
import './ServiceEntries.css';

export function useServiceEntries() {
  const inbounds = useInboundOptions();
  const raw = useRawHostsQuery();
  const failed = inbounds.isError || !!raw.fetchError;
  const inboundData = inbounds.data;
  const { hosts, fetched } = raw;
  const groups = useMemo(
    () => (!failed && inboundData && fetched ? groupEntries(inboundData, hosts) : null),
    [failed, inboundData, fetched, hosts],
  );
  return { groups, failed };
}

export function EntrySummary({ lines }: { lines: EntryLine[] }) {
  const { t } = useTranslation();
  const count = lines.reduce((total, line) => total + line.entries.length, 0);
  const disabled = lines.reduce(
    (total, line) => total + line.entries.filter((entry) => entry.isDisabled).length,
    0,
  );
  return (
    <span className="service-entry-summary">
      <span>
        {t('menu.inbounds')} {lines.length}
      </span>
      <span>
        {t('menu.hosts')} {count}
      </span>
      {disabled > 0 && (
        <span>
          {t('pages.serviceHosts.disabled')} {disabled}
        </span>
      )}
    </span>
  );
}

type Entry = RawHost & { family?: string };

export function EntryList({
  entries,
  showAddress = false,
  inboundPort,
  serviceName,
}: {
  entries: Entry[];
  inboundPort?: number;
  serviceName?: string;
  showAddress?: boolean;
}) {
  const { t } = useTranslation();
  if (!entries.length)
    return <span className="entry-muted">{t('pages.serviceHosts.noEntry')}</span>;
  const disabled = entries.filter((entry) => entry.isDisabled);
  function item(entry: Entry) {
    const { address } = entry;
    const port = entry.port || inboundPort;
    return (
      <div className="service-entry" key={entry.id}>
        <span className="entry-id">#{entry.id}</span>
        <span title={entry.remark}>
          {entryLabel(entry.remark || '—', serviceName)}
          {entry.isHidden && <Tag>{t('pages.nodes.hiddenEntry')}</Tag>}
        </span>
        {showAddress && (
          <span className="entry-address">
            {entry.family && <Tag>{entry.family}</Tag>}
            {address
              ? address.includes(':')
                ? `[${address.replace(/^\[|\]$/g, '')}]`
                : address
              : t('pages.hosts.fields.inheritAddress')}
            {port ? `:${port}` : ''}
          </span>
        )}
      </div>
    );
  }
  return (
    <div className="service-entries">
      {entries.filter((entry) => !entry.isDisabled).map(item)}
      {disabled.length > 0 && (
        <details>
          <summary>
            {t('pages.serviceHosts.disabled')} ({disabled.length})
          </summary>
          {disabled.map(item)}
        </details>
      )}
    </div>
  );
}

export function EntryLines({
  lines,
  showAddress,
  serviceName,
}: {
  lines: EntryLine[];
  showAddress?: boolean;
  serviceName?: string;
}) {
  const { t } = useTranslation();
  if (!lines.length)
    return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={t('noData')} />;
  return (
    <div className="service-entry-lines">
      {lines.map(({ inbound, entries }) => (
        <div className="service-entry-line" key={inbound.id}>
          <div>
            <strong>{inbound.remark || inbound.tag || `#${inbound.id}`}</strong>
            {inbound.enable === false && <Tag>{t('pages.serviceHosts.disabled')}</Tag>}
            <div className="entry-muted">
              {[inbound.protocol?.toUpperCase(), inbound.network, inbound.port]
                .filter(Boolean)
                .join(' · ')}
            </div>
          </div>
          <EntryList
            entries={entries}
            serviceName={serviceName}
            inboundPort={inbound.port}
            showAddress={showAddress}
          />
        </div>
      ))}
    </div>
  );
}

export function EntryNotice({ failed }: { failed: boolean }) {
  const { t } = useTranslation();
  return failed ? (
    <Alert type="warning" showIcon title={t('pages.nodes.entriesUnavailable')} />
  ) : (
    <span>{t('loading')}</span>
  );
}
