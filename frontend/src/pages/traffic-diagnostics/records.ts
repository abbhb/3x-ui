import {
  TrafficEventSchema,
  type SampleArchive,
  type TrafficEvent,
} from '@/schemas/traffic-diagnostics';
export type { TrafficEvent } from '@/schemas/traffic-diagnostics';

// Specific service domains precede shared provider domains. A numeric IP
// cannot identify the client process, even when a provider owns the address.
const appDomains = [
  ['qq', ['im.qq.com', 'qun.qq.com', 'msfwifi.3g.qq.com']],
  ['wechat', ['weixin.qq.com', 'wx.qq.com', 'wechat.com', 'servicewechat.com']],
  ['qqMusic', ['y.qq.com', 'music.qq.com']],
  ['qqVideo', ['v.qq.com', 'video.qq.com']],
  ['tencent', ['qq.com', 'tencent.com']],
  ['douyin', ['douyin.com']],
  ['bilibili', ['bilibili.com', 'bilivideo.com', 'biliapi.net']],
  ['telegram', ['telegram.org', 't.me', 'telegram.me']],
  ['youtube', ['youtube.com', 'youtu.be', 'googlevideo.com']],
  ['steam', ['steampowered.com', 'steamcommunity.com', 'steamstatic.com']],
  [
    'github',
    ['github.com', 'githubassets.com', 'githubusercontent.com', 'githubcopilot.com', 'ghcr.io'],
  ],
] as const;

export type AppId = (typeof appDomains)[number][0] | 'unknown';
export type AppHint = { app: AppId; domain: string };

export function appHint(endpoint = ''): AppHint | undefined {
  const match = /^(?:tcp:|udp:)?([a-z0-9.-]+):\d+$/i.exec(endpoint);
  const domain = match?.[1].toLowerCase().replace(/\.$/, '');
  if (!domain) return;
  for (const [app, domains] of appDomains) {
    if (domains.some((suffix) => domain === suffix || domain.endsWith(`.${suffix}`)))
      return { app, domain };
  }
}

export const outcomes = ['reply', 'sent', 'opened', 'requested', 'issue'] as const;
export type Outcome = (typeof outcomes)[number];
export const sorts = ['newest', 'oldest', 'slowest', 'fastest', 'target'] as const;
export const PAGE_SIZE = 30;
export type Filters = {
  app: string;
  network: string;
  outcome: string;
  search: string;
  start: string;
  end: string;
  sort: (typeof sorts)[number];
};

export const emptyFilters: Filters = {
  app: '',
  network: '',
  outcome: '',
  search: '',
  start: '',
  end: '',
  sort: 'newest',
};

export type ConnectionRow = {
  key: string;
  primary: TrafficEvent;
  apps: AppHint[];
  outcome: Outcome;
  errorCount: number;
  dialMs?: number;
  evidenceCount: number;
};

export type Connection = ConnectionRow & { events: TrafficEvent[] };
export type DatasetSummary = {
  count: number;
  apps: AppId[];
  interrupted: number;
};

type Capture = { finished?: string; resumed: boolean };

const endpointFields = [
  'target',
  'route_target',
  'dial_target',
  'source',
  'remote',
  'local',
  'rule',
  'outbound',
  'stage',
  'error_kind',
  'error_code',
] as const;
const byTime = (left: TrafficEvent, right: TrafficEvent) =>
  left.timestamp.localeCompare(right.timestamp);
export const hasIssue = (event: TrafficEvent) =>
  ['failed', 'blocked', 'no_outbound'].includes(event.outcome || '');

function summarize(key: string, rows: Map<string, TrafficEvent>): Connection {
  const events = Array.from(rows.values()).sort(byTime);
  const primary = events.find((event) => event.event === 'request') || events[0];
  let errorCount = 0;
  let dialMs: number | undefined;
  let reply = false,
    sent = false,
    opened = false;
  const apps = new Map<AppId, AppHint>();
  for (const event of events) {
    if (hasIssue(event)) errorCount += 1;
    if (event.event === 'udp_reply' && event.outcome === 'received') reply = true;
    if (event.event === 'udp_send' && event.outcome === 'sent') sent = true;
    if (event.event === 'dial' && event.outcome === 'socket_opened') opened = true;
    if (event.event === 'dial' && event.duration_us !== undefined) {
      dialMs = Math.max(dialMs ?? 0, event.duration_us / 1000);
    }
    for (const endpoint of [event.target, event.route_target]) {
      const hint = appHint(endpoint);
      if (hint && !apps.has(hint.app)) apps.set(hint.app, hint);
    }
  }
  const outcome = reply
    ? 'reply'
    : sent
      ? 'sent'
      : opened
        ? 'opened'
        : errorCount
          ? 'issue'
          : 'requested';
  return {
    key,
    primary,
    apps: [...apps.values()],
    outcome,
    errorCount,
    dialMs,
    events,
    evidenceCount: events.length,
  };
}

export class ConnectionArchive {
  private groups = new Map<string, Map<string, TrafficEvent>>();
  private captures = new Map<string, Capture>();
  private connections = new Map<string, Connection>();
  private changed = new Set<string>();

  constructor(private readonly filterByEventTime = false) {}

  add(input: unknown, node: string, relatedOnly = false) {
    const parsed = TrafficEventSchema.safeParse(input);
    if (!parsed.success) return false;
    const event = { ...parsed.data, node };
    const captureKey = JSON.stringify([
      event.client_id,
      event.identity,
      event.node,
      event.capture_id,
    ]);
    if (!relatedOnly) {
      const capture = this.captures.get(captureKey) || { resumed: false };
      this.captures.set(captureKey, capture);
      if (event.event === 'capture_finished') capture.finished = event.outcome || 'unknown';
      if (event.event === 'capture_resumed') capture.resumed = true;
    }
    if (event.event.startsWith('capture_')) return true;

    const eventKey = JSON.stringify([
      event.timestamp,
      event.event,
      event.target,
      event.remote,
      event.dial_target,
      event.outcome,
      event.error_kind,
      event.stage,
      event.error_code,
      event.duration_us,
    ]);
    const key = JSON.stringify([captureKey, event.request_id || eventKey]);
    const existing = this.groups.get(key);
    if (relatedOnly && !existing) return true;
    const group = existing ?? new Map<string, TrafficEvent>();
    if (!group.has(eventKey)) {
      group.set(eventKey, event);
      this.groups.set(key, group);
      this.changed.add(key);
    }
    return true;
  }

  unpairedStarts() {
    const starts = new Set<number>();
    for (const group of this.groups.values()) {
      const rows = [...group.values()];
      if (rows.some((row) => row.event === 'request')) continue;
      // Xray prefixes the request ID with the Unix nanoseconds at route lookup.
      const millis = /^(\d{13})\d{6}-\d+$/.exec(rows[0]?.request_id ?? '')?.[1];
      if (millis) starts.add(Number(millis));
    }
    return [...starts];
  }

  update(): DatasetSummary {
    for (const key of this.changed)
      this.connections.set(key, summarize(key, this.groups.get(key)!));
    this.changed.clear();
    const apps = new Set<AppId>();
    for (const row of this.connections.values()) {
      if (!row.apps.length) apps.add('unknown');
      row.apps.forEach((hint) => apps.add(hint.app));
    }
    let interrupted = 0;
    for (const capture of this.captures.values()) {
      if (
        capture.resumed ||
        ['write_error', 'record_too_large', 'control_removed'].includes(capture.finished || '')
      )
        interrupted += 1;
    }
    return {
      count: this.connections.size,
      apps: [...apps].sort(),
      interrupted,
    };
  }

  detail(key: string) {
    return this.connections.get(key);
  }

  select(filters: Filters) {
    const search = filters.search.trim().toLowerCase();
    const from = filters.start ? Date.parse(filters.start) : -Infinity;
    const to = filters.end ? Date.parse(filters.end) : Infinity;
    const rows = Array.from(this.connections.values()).filter((row) => {
      const { primary, apps, events } = row;
      if (filters.network && filters.network !== primary.network) return false;
      if (
        filters.outcome &&
        (filters.outcome === 'issue' ? !row.errorCount : row.outcome !== filters.outcome)
      )
        return false;
      if (
        filters.app &&
        (filters.app === 'unknown' ? apps.length : !apps.some((hint) => hint.app === filters.app))
      )
        return false;
      if (filters.start || filters.end) {
        const timed = this.filterByEventTime ? events : [primary];
        if (
          !timed.some((event) => {
            const time = Date.parse(event.timestamp);
            return time >= from && time <= to;
          })
        )
          return false;
      }
      return (
        !search ||
        events.some((event) =>
          endpointFields.some((field) => event[field]?.toLowerCase().includes(search)),
        )
      );
    });
    return rows.sort((a, b) => {
      const newest = () => byTime(b.primary, a.primary);
      switch (filters.sort) {
        case 'oldest':
          return byTime(a.primary, b.primary);
        case 'slowest':
          return (b.dialMs ?? -1) - (a.dialMs ?? -1) || newest();
        case 'fastest':
          return (a.dialMs ?? Infinity) - (b.dialMs ?? Infinity) || newest();
        case 'target':
          return (a.primary.target || '').localeCompare(b.primary.target || '') || newest();
        default:
          return newest();
      }
    });
  }
}

// Keep the selected archive's connection list. Adjacent segments provide
// context, and an orphan's request ID locates starts beyond those segments.
export function sampleContextArchives(
  selected: SampleArchive,
  catalog: SampleArchive[],
  starts: number[],
) {
  const archives = catalog
    .filter((row) => row.clientId === selected.clientId)
    .map((row) => ({ id: row.id, time: Date.parse(row.closedAt) }))
    .sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
  const current = archives.findIndex((row) => row.id === selected.id);
  const context = new Set<string>();
  const add = (index: number) => {
    const row = archives[index];
    if (row && row.id !== selected.id) context.add(row.id);
  };
  if (current >= 0) {
    add(current - 1);
    add(current + 1);
  }
  for (const start of starts) {
    let low = 0;
    let high = archives.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (archives[mid].time < start) low = mid + 1;
      else high = mid;
    }
    for (const index of [low, low + 1]) {
      if (archives[index] && archives[index].time - start <= 120_000) add(index);
    }
  }
  // Bound the aggregate 256 KiB decompression budget of each segment read.
  const limit = 12;
  return { ids: [...context].slice(0, limit), capped: context.size > limit };
}
