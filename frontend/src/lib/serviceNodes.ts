import type { RawHost } from '@/api/queries/useRawHostsQuery';
import type { InboundOption } from '@/schemas/client';

// Only the admin UI abbreviates "location · description". A secondary service can
// share a location, even if a picker filters out its sibling. Never use a display
// label in an API payload, a subscription name, or a routing decision.
export function serviceLabel({ id, name }: { id: number; name?: string }) {
  const full = name?.trim() || `#${id}`;
  const split = full.search(/\s+·\s+/);
  return id > 0 && split > 0 ? `${full.slice(0, split)} #${id}` : full;
}

// Only omit a repeated location inside its own node. Keep address-family
// prefixes and cross-region paths that identify the actual route.
export function entryLabel(remark: string, serviceName?: string) {
  const location = serviceName?.split(/\s+·\s+/, 1)[0]?.trim();
  const match = remark.match(
    /^(\[[^\]]+\]\s*)?(?:\p{Regional_Indicator}{2}\s*)?(.+?)\s+·\s+(.+)$/u,
  );
  if (!match || !location || match[2] !== location) return remark;
  return (match[1] || '') + match[3];
}

export interface EntryLine {
  inbound: InboundOption;
  entries: RawHost[];
}

// hosts/list contains editing groups, possibly spanning inbounds. Only raw
// bindings identify the actual endpoint belonging to each inbound.
export function groupEntries(inbounds: InboundOption[], hosts: RawHost[]) {
  const byNode = new Map<number, EntryLine[]>();
  const byInbound = new Map<number, EntryLine>();
  const unassigned: RawHost[] = [];
  for (const inbound of inbounds) {
    const nodeId = inbound.nodeId ?? 0;
    const line: EntryLine = { inbound, entries: [] };
    const lines = byNode.get(nodeId) ?? [];
    lines.push(line);
    byNode.set(nodeId, lines);
    byInbound.set(inbound.id, line);
  }
  for (const host of hosts) {
    const line = host.inboundId == null ? undefined : byInbound.get(host.inboundId);
    if (line) line.entries.push(host);
    else unassigned.push(host);
  }
  return { byNode, unassigned };
}
