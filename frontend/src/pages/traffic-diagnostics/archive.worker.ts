/// <reference lib="webworker" />

import { z } from 'zod';
import {
  DiagnosticPageSchema,
  SampleArchiveBodySchema,
  sampleGzipBytes,
  type SampleArchive,
} from '@/schemas/traffic-diagnostics';
import { ConnectionArchive, PAGE_SIZE, sampleContextArchives } from './records';
import type { Connection, ConnectionRow, DatasetSummary, Filters } from './records';
import { writeTrafficWorkbook } from './workbook';
import type { WorkbookText } from './workbook';

export type WorkerCommands = {
  load: {
    url: string;
    node: string;
    bytes: number;
    sample?: { selected: SampleArchive; catalog: SampleArchive[] };
  };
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

const sampleEnvelope = z.object({ success: z.literal(true), obj: SampleArchiveBodySchema });

async function readArchive(target: URL, signal: AbortSignal) {
  const response = await fetch(target, {
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    headers: { 'X-Requested-With': 'XMLHttpRequest' },
  });
  if (!response.ok) throw new Error('Could not read capture');
  return response.json();
}

async function addSampleArchive(
  loaded: ConnectionArchive,
  url: URL,
  node: string,
  signal: AbortSignal,
  relatedOnly = false,
) {
  const { obj } = sampleEnvelope.parse(await readArchive(url, signal));
  const stream = new Blob([sampleGzipBytes(obj.gzip)]).stream();
  const reader = stream.pipeThrough(new DecompressionStream('gzip')).getReader();
  const output = new TextDecoder();
  let text = '';
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 256 * 1024 || signal.aborted) throw new Error('Invalid sampling segment');
      text += output.decode(value, { stream: true });
    }
    text += output.decode();
    if (!text.endsWith('\n')) throw new Error('Incomplete sampling segment');
    let gap = false;
    for (const line of text.trimEnd().split('\n')) {
      if (!loaded.add(JSON.parse(line), node, relatedOnly)) gap = true;
    }
    return gap;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function load({ url, node, bytes, sample }: WorkerCommands['load']) {
  loader?.abort();
  const request = new AbortController();
  loader = request;
  const loaded = new ConnectionArchive(Boolean(sample));
  let gap = false;
  let offset = 0;
  const target = new URL(url, scope.location.origin);
  if (sample) {
    gap = await addSampleArchive(loaded, target, node, request.signal);
    const context = sampleContextArchives(sample.selected, sample.catalog, loaded.unpairedStarts());
    const related = await Promise.allSettled(
      context.ids.map((id) => {
        const segment = new URL(target);
        segment.pathname = target.pathname.replace(/[^/]+$/, id);
        return addSampleArchive(loaded, segment, node, request.signal, true);
      }),
    );
    gap ||=
      context.capped || related.some((result) => result.status === 'rejected' || result.value);
    offset = bytes;
  }
  while (offset < bytes) {
    target.searchParams.set('offset', String(offset));
    target.searchParams.set('end', String(bytes));
    const { obj: page } = envelope.parse(await readArchive(target, request.signal));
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
