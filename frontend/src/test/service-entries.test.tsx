import { fireEvent, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { entryLabel, groupEntries, serviceLabel } from '@/lib/serviceNodes';
import NodeList from '@/pages/nodes/NodeList';
import HostsPage from '@/pages/hosts/HostsPage';
import { HttpUtil, Msg } from '@/utils';
import { renderWithProviders } from './test-utils';

vi.mock('@/layouts/AppSidebar', () => ({ default: () => null }));
vi.mock('@/pages/hosts/HostFormModal', () => ({ default: () => null }));

const nodes = [
  { id: 4, name: 'Region 03 · A / IPv6' },
  { id: 5, name: 'Region 03 · B / direct' },
];
const inbounds = [
  { id: 10, nodeId: 4, remark: 'A', port: 443 },
  { id: 11, nodeId: 4, remark: 'B' },
  { id: 12, nodeId: 5, remark: 'C' },
  { id: 13, nodeId: null, remark: 'Local' },
];
const hosts = [
  { id: 8, inboundId: 10, remark: 'first', address: '2001:db8::1', port: 0 },
  { id: 9, inboundId: 12, remark: 'another service' },
  { id: 2, inboundId: 10, remark: 'alternate', isDisabled: true },
  { id: 3, inboundId: 13, remark: 'panel' },
  { id: 6, inboundId: 99, remark: 'unmatched' },
];

describe('admin service labels and entry bindings', () => {
  it('shortens only structured names and preserves service identity in a filtered list', () => {
    expect(nodes.map(serviceLabel)).toEqual(['Region 03 #4', 'Region 03 #5']);
    expect(serviceLabel(nodes[1])).toBe('Region 03 #5');
    expect(serviceLabel({ id: 2, name: 'a·b / IPv6' })).toBe('a·b / IPv6');
    expect(serviceLabel({ id: 0, name: 'nested · child' })).toBe('nested · child');
    expect(serviceLabel({ id: 3 })).toBe('#3');
  });

  it('keeps the full original record for editing and uses the service ID for navigation', () => {
    const onEdit = vi.fn();
    const noop = () => {};
    const original = { ...nodes[0], guid: 'node-guid', enable: true };
    renderWithProviders(
      <NodeList
        nodes={[original]}
        entries={groupEntries(inbounds, hosts).byNode}
        isMobile={false}
        selectedIds={[]}
        onSelectionChange={noop}
        onAdd={noop}
        onMtls={noop}
        onEdit={onEdit}
        onDelete={noop}
        onProbe={noop}
        onToggleEnable={noop}
        onUpdateNode={noop}
        onUpdateSelected={noop}
      />,
    );
    expect(screen.getByText('Region 03 #4').getAttribute('title')).toBe(nodes[0].name);
    expect(
      screen.getByRole('link', { name: /Subscription endpoints 2/ }).getAttribute('href'),
    ).toBe('/admin/hosts?node=4&view=nodes');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(onEdit.mock.calls[0][0]).toMatchObject({
      id: 4,
      name: nodes[0].name,
      guid: 'node-guid',
    });
  });

  it('omits only the repeated location, keeping family, alternate route and destination', () => {
    const name = 'Area 02 · direct and relay';
    expect(entryLabel('[ipv6] 🇦🇺 Area 02 · direct', name)).toBe('[ipv6] direct');
    expect(entryLabel('[backup] Area 02 · CDN · upload', name)).toBe('[backup] CDN · upload');
    const cross = 'Area 02 → Area 01 · relay';
    expect(entryLabel(cross, name)).toBe(cross);
    expect(entryLabel('Area 02 · direct')).toBe('Area 02 · direct');
  });

  it('keeps raw order, multiple inbounds, local and unmatched entries without mutating data', () => {
    const before = structuredClone({ inbounds, hosts });
    const { byNode, unassigned } = groupEntries(inbounds, hosts);
    expect(byNode.get(4)?.map((line) => line.entries.map((entry) => entry.id))).toEqual([
      [8, 2],
      [],
    ]);
    expect(byNode.get(5)?.[0].entries).toEqual([hosts[1]]);
    expect(byNode.get(0)?.[0].entries).toEqual([hosts[3]]);
    expect(unassigned).toEqual([hosts[4]]);
    expect({ inbounds, hosts }).toEqual(before);
  });

  it('opens one service, folds disabled entries and restores the full editing list without saving', async () => {
    const data: Record<string, unknown[]> = {
      'nodes/list': nodes,
      'hosts/raw': hosts,
      'inbounds/options': inbounds,
      'hosts/list': [
        {
          groupId: 'all',
          remark: 'All services',
          sortOrder: 0,
          inboundIds: [10, 12],
          hosts: ['example.org'],
        },
        {
          groupId: 'other',
          remark: 'Other service',
          sortOrder: 1,
          inboundIds: [12],
          hosts: ['example.net'],
        },
      ],
    };
    vi.spyOn(HttpUtil, 'get').mockImplementation(
      async (url) => new Msg(true, '', data[url.replace('/panel/api/', '')] ?? []),
    );
    const post = vi.spyOn(HttpUtil, 'post').mockResolvedValue(new Msg(true, '', {}));
    renderWithProviders(
      <MemoryRouter initialEntries={['/hosts?view=nodes&node=4']}>
        <HostsPage />
      </MemoryRouter>,
    );
    const active = (await screen.findByText('Region 03 #4')).closest('details');
    expect(active?.open).toBe(true);
    expect(screen.getByText(nodes[0].name).closest('details')).toBe(active);
    expect(screen.getByText('first').closest('details')).toBe(active);
    expect(screen.getByText('[2001:db8::1]:443')).toBeTruthy();
    expect(screen.getByText('alternate').closest('details')?.open).toBe(false);
    expect(screen.getByText('another service').closest('details')?.open).toBe(false);
    expect(screen.queryByRole('button', { name: /Drag to reorder/ })).toBeNull();
    expect(vi.mocked(HttpUtil.get).mock.calls.map(([url]) => url)).not.toContain(
      '/panel/api/hosts/list',
    );
    fireEvent.click(screen.getByText('Edit & reorder'));
    await screen.findByText('All services');
    expect(
      [...document.querySelectorAll('tr[data-row-key]')].map((row) =>
        row.getAttribute('data-row-key'),
      ),
    ).toEqual(['all', 'other']);
    expect(post).not.toHaveBeenCalled();
  });
});
