import { fireEvent, screen } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';

import IndexPage from '@/pages/index/IndexPage';
import { HttpUtil, Msg } from '@/utils';
import { renderWithProviders } from './test-utils';

vi.mock('@/layouts/AppSidebar', () => ({ default: () => null }));
vi.mock('@/components/viz', () => ({ Sparkline: () => null }));

afterEach(() => vi.restoreAllMocks());

it('shows the selected node socket counts and never fetches local status for a node', async () => {
  const get = vi.spyOn(HttpUtil, 'get').mockImplementation(async (url: string) => {
    if (url.endsWith('/nodes/list')) {
      return new Msg(true, '', [
        { id: 3, name: 'US East', enable: true },
        { id: 4, name: 'Tokyo', enable: true },
      ]);
    }
    if (url.endsWith('/systemStatus/3')) {
      return new Msg(true, '', { tcpCount: 47, udpCount: 15, xray: { version: '26.11.9' } });
    }
    if (url.endsWith('/systemStatus/4')) {
      return new Msg(true, '', { tcpCount: 23, unavailableMetrics: ['udpCount'] });
    }
    throw new Error(url);
  });
  renderWithProviders(
    <MemoryRouter basename="/custom/admin" initialEntries={['/custom/admin/?node=3']}>
      <Link to="/?node=4">Tokyo details</Link>
      <Routes>
        <Route path="/" element={<IndexPage />} />
      </Routes>
    </MemoryRouter>,
  );

  await screen.findByText('62');
  expect(screen.getByText('47')).toBeTruthy();
  expect(screen.getByText('15')).toBeTruthy();

  fireEvent.click(screen.getByRole('link', { name: 'Tokyo details' }));
  await screen.findByText('23');
  expect(screen.queryByText('62')).toBeNull();
  expect(screen.queryByText('47')).toBeNull();
  expect(get.mock.calls.some(([path]) => path.includes('/api/server/'))).toBe(false);
});
