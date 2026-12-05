/// <reference lib="webworker" />

import { z } from 'zod';
import { DiagnosticPageSchema } from '@/schemas/traffic-diagnostics';
import { ConnectionArchive, PAGE_SIZE } from './records';
import type { Connection, ConnectionRow, DatasetSummary, Filters } from './records';
import { writeTrafficWorkbook } from './workbook';
import type { WorkbookText } from './workbook';

export type WorkerCommands = {
  load: { url: string; node: string; bytes: number };
  query: { filters: Filters; page: number };
  detail: { key: string };
  export: { filters: Filters; labels: WorkbookText };
};

export type WorkerResults = {
  load: { summary: DatasetSummary; gap: boolean };
  query: { rows: ConnectionRow[]; total: number; page: number };
  detail: Connection | undefined;
  export: Blob;
};

type Request = {
  [K in keyof WorkerCommands]: { id: number; type: K; data: WorkerCommands[K] };
}[keyof WorkerCommands];
const scope = self as unknown as DedicatedWorkerGlobalScope;
const envelope = z.object({ success: z.literal(true), obj: DiagnosticPageSchema });
let archive = new ConnectionArchive();
let loader: AbortController | undefined;

async function load({ url, node, bytes }: WorkerCommands['load']) {
  loader?.abort();
  const request = new AbortController();
  loader = request;
  const loaded = new ConnectionArchive();
  let gap = false;
  let offset = 0;
  const target = new URL(url, scope.location.origin);
  while (offset < bytes) {
    target.searchParams.set('offset', String(offset));
    target.searchParams.set('end', String(bytes));
    const response = await fetch(target, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal: request.signal,
      headers: { 'X-Requested-With': 'XMLHttpRequest' },
    });
    if (!response.ok) throw new Error('Could not read capture');
    const { obj: page } = envelope.parse(await response.json());
    if (page.next <= offset || page.next > bytes || page.end !== bytes)
      throw new Error('Invalid capture cursor');
    gap ||= page.gap;
    for (const row of page.rows) {
      if (!loaded.add(row, node)) gap = true;
    }
    offset = page.next;
  }
  if (request.signal.aborted) throw new Error('Archive load cancelled');
  archive = loaded;
  return { summary: archive.update(), gap };
}

async function run({ type, data }: Request) {
  switch (type) {
    case 'load':
      return load(data);
    case 'query': {
      const rows = archive.select(data.filters);
      const page = Math.min(data.page, Math.max(0, Math.ceil(rows.length / PAGE_SIZE) - 1));
      return {
        rows: rows
          .slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
          .map(({ events: _events, ...row }) => row),
        total: rows.length,
        page,
      };
    }
    case 'detail':
      return archive.detail(data.key);
    case 'export':
      return writeTrafficWorkbook(archive.select(data.filters), data.labels);
  }
}

scope.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    scope.postMessage({ id: data.id, result: await run(data) });
  } catch {
    scope.postMessage({ id: data.id, error: true });
  }
};
