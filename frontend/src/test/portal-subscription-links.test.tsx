import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import PortalSubscriptionLinks from '@/pages/portal/PortalSubscriptionLinks';
import { makeTestQueryClient, renderWithProviders } from './test-utils';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const link = (id: number, name: string) => ({
  id,
  name,
  issued_at: Date.now(),
  expires_at: 0,
  ttl_seconds: 0,
  status: 'active',
  legacy: false,
  clients: [],
});

it('creates multiple named links, keeps secrets out of the query cache, shows their clients, and deletes only the selected link', async () => {
  let rows: ReturnType<typeof link>[] = [];
  const deleted: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options: RequestInit) => {
      let data: unknown = rows;
      if (options.method === 'POST') {
        const next = link(rows.length + 1, JSON.parse(options.body as string).name);
        rows = [...rows, next];
        data = { ...next, url: `https://example.test/sub/native/?token=secret-${next.id}` };
      } else if (options.method === 'DELETE') {
        deleted.push(url);
        rows = rows.filter((row) => !url.endsWith(`/${row.id}`));
        data = null;
      }
      return new Response(JSON.stringify(data), {
        headers: { 'Content-Type': 'application/json' },
      });
    }),
  );
  const queryClient = makeTestQueryClient();
  renderWithProviders(
    <PortalSubscriptionLinks
      token="synthetic-session"
      disabled={false}
      regenerate={async () => {}}
    />,
    { queryClient },
  );
  await screen.findByText('No subscription links yet');
  for (const name of ['Phone', 'Laptop']) {
    fireEvent.change(screen.getByLabelText('Name (optional)'), { target: { value: name } });
    fireEvent.click(screen.getByRole('button', { name: 'Create link' }));
    await screen.findByRole('textbox', { name: 'Subscription link' });
    fireEvent.click(screen.getByRole('button', { name: 'Hide and clear' }));
    await screen.findByText(name);
  }
  expect(
    JSON.stringify(queryClient.getQueryData(['portal', 'synthetic-session', 'subscription-links'])),
  ).not.toContain('secret-');
  fireEvent.click(screen.getAllByRole('button', { name: 'Delete link' })[0]);
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
  await screen.findByText('Link deleted and revoked.');
  await waitFor(() => expect(screen.queryByText('Phone')).toBeNull());
  expect(screen.getByText('Laptop')).toBeTruthy();
  expect(deleted).toEqual(['/api/portal/subscription-links/1']);
});

it('shows client metadata under its own link and preserves a link when deletion fails', async () => {
  const row = {
    ...link(4, 'Phone'),
    clients: [
      {
        id: 1,
        client_name: 'Shadowrocket',
        user_agent: 'Shadowrocket/2.2.65',
        device_os: 'iOS',
        os_version: '18.5',
        device_model: 'iPhone',
        format: '',
        last_ip: '192.0.2.8',
        first_seen_at: Date.now(),
        last_seen_at: Date.now(),
        request_count: 2,
      },
    ],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (_url: string, options: RequestInit) =>
        new Response(
          JSON.stringify(options.method === 'DELETE' ? { detail: 'unavailable' } : [row]),
          {
            status: options.method === 'DELETE' ? 503 : 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
    ),
  );
  renderWithProviders(
    <PortalSubscriptionLinks
      token="synthetic-session"
      disabled={false}
      regenerate={async () => {}}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Client requests (1)' }));
  expect(await screen.findByText('Shadowrocket/2.2.65')).toBeTruthy();
  expect(screen.getByText('192.0.2.8')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Delete link' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm' }));
  await screen.findByRole('alert');
  expect(screen.getByText('Phone')).toBeTruthy();
});
