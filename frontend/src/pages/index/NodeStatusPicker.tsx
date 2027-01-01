import { Link, useSearchParams } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Select } from 'antd';

import { serviceLabel } from '@/lib/serviceNodes';
import { useNodesQuery } from '@/api/queries/useNodesQuery';

export default function NodeStatusPicker() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const { nodes, loading } = useNodesQuery();
  const selected = params.get('node') ?? '';
  const options = nodes.filter((node) => !node.transitive && node.id > 0);

  if (!selected && options.length === 0) return null;

  return (
    <div className="ov-bar ov-node-picker">
      <Select
        aria-label={t('menu.dashboard')}
        value={selected}
        loading={loading}
        options={[
          { value: '', label: t('pages.serviceHosts.panelCore') },
          ...options.map((node) => ({
            value: String(node.id),
            label: serviceLabel(node),
            title: node.name,
          })),
        ]}
        labelRender={({ label }) => label ?? t('noData')}
        onChange={(value) => setParams(value ? { node: value } : {})}
      />
      {selected && <Link to="/nodes">{t('menu.nodes')}</Link>}
    </div>
  );
}
