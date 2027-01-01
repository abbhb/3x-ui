import { useTranslation } from 'react-i18next';
import { Alert, Card, Empty } from 'antd';
import { useNodesQuery } from '@/api/queries/useNodesQuery';
import { serviceLabel } from '@/lib/serviceNodes';
import {
  EntryLines,
  EntryList,
  EntryNotice,
  EntrySummary,
  useServiceEntries,
} from '../nodes/ServiceEntries';

export default function EntriesByNode({ selected }: { selected: number | null }) {
  const { t } = useTranslation();
  const { nodes, fetched, fetchError } = useNodesQuery();
  const { groups, failed } = useServiceEntries();
  if (!groups || (!fetched && !fetchError)) return <EntryNotice failed={failed} />;
  const services = new Map(nodes.filter((n) => !n.transitive).map((n) => [n.id, n]));
  const ids = Array.from(groups.byNode.keys()).sort((a, b) => a - b);
  return (
    <Card size="small" title={t('menu.hosts')}>
      <p className="entry-muted">{t('pages.nodes.entriesHint')}</p>
      {fetchError && <Alert type="warning" showIcon title={t('pages.nodes.namesUnavailable')} />}
      {selected !== null && !groups.byNode.has(selected) && (
        <Alert type="info" showIcon title={`#${selected} · ${t('noData')}`} />
      )}
      {!ids.length && !groups.unassigned.length && <Empty />}
      {ids.map((id) => {
        const node = services.get(id);
        const lines = groups.byNode.get(id)!;
        return (
          <details
            key={id}
            className="service-node-row"
            open={id === selected || (selected === null && ids.length === 1)}
          >
            <summary>
              <strong title={node?.name}>
                {id === 0 ? t('pages.serviceHosts.panelCore') : serviceLabel(node ?? { id })}
              </strong>
              <EntrySummary lines={lines} />
            </summary>
            {node?.name && node.name !== serviceLabel(node) && (
              <div className="entry-muted">{node.name}</div>
            )}
            <EntryLines lines={lines} serviceName={node?.name} showAddress />
          </details>
        );
      })}
      {groups.unassigned.length > 0 && (
        <details className="service-node-row">
          <summary>
            {t('pages.nodes.unassignedEntries')} ({groups.unassigned.length})
          </summary>
          <EntryList entries={groups.unassigned} showAddress />
        </details>
      )}
    </Card>
  );
}
