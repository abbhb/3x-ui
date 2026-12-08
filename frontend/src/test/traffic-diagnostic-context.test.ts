import { describe, expect, it } from 'vitest';
import {
  ConnectionArchive,
  emptyFilters,
  sampleContextArchives,
} from '@/pages/traffic-diagnostics/records';

const startedAt = '2026-05-01T08:00:10.000Z';
const failedAt = '2026-05-01T08:18:10.000Z';
const request = {
  version: 1,
  event: 'request',
  capture_id: 'a'.repeat(32),
  client_id: 7,
  identity: 'test-account',
  node: 'node-a',
  network: 'tcp',
  target: 'tcp:api.github.com:443',
  request_id: `${Date.parse(startedAt)}000000-1`,
  timestamp: startedAt,
};

describe('sample archive connection context', () => {
  it('pairs the dial and late error without adding unrelated connections', () => {
    const archive = new ConnectionArchive(true);
    archive.add(
      {
        ...request,
        timestamp: failedAt,
        event: 'outbound_error',
        outcome: 'failed',
        error_kind: 'connection_reset',
        stage: 'target_read',
        error_code: 'errno:104',
      },
      'node-a',
    );
    expect(archive.unpairedStarts()).toEqual([Date.parse(startedAt)]);
    archive.add({ ...request, request_id: 'unrelated' }, 'node-a', true);
    archive.add({ ...request, client_id: 9 }, 'node-a', true);
    archive.add(request, 'node-a', true);
    const dial = {
      ...request,
      event: 'dial',
      outcome: 'socket_opened',
      duration_us: 160_000,
      remote: '192.0.2.2:443',
    };
    archive.add(dial, 'node-a', true);
    archive.add(dial, 'node-a', true);

    expect(archive.update()).toMatchObject({ count: 1, apps: ['github'] });
    const [row] = archive.select({
      ...emptyFilters,
      app: 'github',
      start: '2026-05-01T08:18:00.000Z',
      end: '2026-05-01T08:18:30.000Z',
      outcome: 'issue',
      search: 'target_read',
    });
    expect(row).toMatchObject({
      outcome: 'opened',
      errorCount: 1,
      dialMs: 160,
      evidenceCount: 3,
      events: [
        { event: 'request' },
        { event: 'dial' },
        { event: 'outbound_error', error_code: 'errno:104' },
      ],
    });
  });

  it('locates the earlier start across more than one minute and stays within the account', () => {
    const sample = (id: string, time: string, clientId = 7) => ({
      id,
      clientId,
      closedAt: `2026-05-01T${time}:00.000Z`,
      bytes: 1,
    });
    const start = sample('start', '08:01');
    const previous = sample('previous', '08:18');
    const selected = sample('selected', '08:19');
    const next = sample('next', '08:20');
    const unrelated = sample('unrelated', '08:01', 9);
    const between = sample('between', '08:11');
    expect(
      sampleContextArchives(
        selected,
        [next, unrelated, selected, start, between, previous],
        [Date.parse(startedAt)],
      ),
    ).toEqual({ ids: ['previous', 'next', 'start'], capped: false });
  });
});
