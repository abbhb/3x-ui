import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { commerceRequest } from '@/api/commerce';
import { Priorities } from '@/pages/subscriptions/NodePrioritiesPage';
import { renderWithProviders } from './test-utils';

vi.mock('@/api/commerce', async (original) => ({
  ...(await original<typeof import('@/api/commerce')>()),
  commerceRequest: vi.fn(),
}));
afterEach(() => vi.resetAllMocks());
const policy = {
  enabled: true,
  secure_dns: true,
  revision: 5,
  primary_group: 'Primary',
  group_order: ['Primary'],
  document: JSON.stringify({
    rules: ['MATCH,Primary'],
    'x-node-priorities': [
      { priority: 2, 'host-id': 23 },
      { priority: 1, 'host-id': 21 },
    ],
  }),
};
function setup(conflict = false) {
  vi.mocked(commerceRequest).mockImplementation(async (path, _schema, body, method) => {
    if (method === 'PUT') {
      if (conflict) throw new Error('conflict');
      return { ...(body as typeof policy), revision: 6 };
    }
    if (path === 'subscriptions/policy') return policy;
    if (path === 'subscriptions/catalog')
      return [
        { host_id: 21, name: 'US' },
        { host_id: 23, name: 'HK' },
        { host_id: 24, name: 'Manual' },
      ];
    return [];
  });
  renderWithProviders(<Priorities />);
}
it('sorts, blocks duplicates and clears one rank while preserving the shared policy', async () => {
  setup();
  await screen.findByText('US');
  expect(screen.queryByText('Manual')).toBeNull();
  const inputs = screen.getAllByRole('spinbutton') as HTMLInputElement[];
  expect(inputs.map((i) => i.value)).toEqual(['1', '2']);
  const save = screen.getByRole('button', { name: 'Save' });
  fireEvent.change(inputs[0], { target: { value: '2' } });
  expect(await screen.findByText(/different whole number/)).toBeTruthy();
  expect((save as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(inputs[0], { target: { value: '' } });
  fireEvent.click(save);
  await waitFor(() =>
    expect(vi.mocked(commerceRequest).mock.calls.filter((c) => c[3] === 'PUT')).toHaveLength(1),
  );
  const data = vi
    .mocked(commerceRequest)
    .mock.calls.find((c) => c[3] === 'PUT')?.[2] as typeof policy;
  expect(data).toMatchObject({
    revision: 5,
    secure_dns: true,
    primary_group: 'Primary',
    group_order: ['Primary'],
  });
  expect(JSON.parse(data.document)).toEqual({
    rules: ['MATCH,Primary'],
    'x-node-priorities': [{ priority: 2, 'host-id': 23 }],
  });
  await waitFor(() => expect(screen.queryByText('US')).toBeNull());
});
it('retains unsaved priorities on revision conflict', async () => {
  setup(true);
  await screen.findByText('US');
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText(/Save failed/);
  expect(screen.queryByText('US')).toBeNull();
  expect(screen.getByText('HK')).toBeTruthy();
});

it('lets the administrator opt a manual host into the global order', async () => {
  setup();
  await screen.findByText('US');
  fireEvent.click(screen.getByRole('button', { name: 'Add node' }));
  const selector = await screen.findByLabelText('Local node');
  fireEvent.mouseDown(selector);
  fireEvent.click(await screen.findByText('Manual · #24'));
  fireEvent.click(screen.getByRole('button', { name: 'OK' }));
  await screen.findByText('Manual');
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(vi.mocked(commerceRequest).mock.calls.some((c) => c[3] === 'PUT')).toBe(true),
  );
  const data = vi
    .mocked(commerceRequest)
    .mock.calls.find((c) => c[3] === 'PUT')?.[2] as typeof policy;
  expect(JSON.parse(data.document)['x-node-priorities']).toContainEqual({
    priority: 3,
    'host-id': 24,
  });
});
