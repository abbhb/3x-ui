import { z } from 'zod';

export const DiagnosticClientsSchema = z.array(
  z.object({
    id: z.number().int().positive(),
    email: z.string(),
  }),
);

export const DiagnosticArchiveSchema = z.object({
  id: z.string().regex(/^[0-9a-f]{32}$/),
  clientId: z.number().int().positive(),
  email: z.string(),
  node: z.string(),
  startedAt: z.iso.datetime(),
  state: z.string(),
  bytes: z.number().int().nonnegative(),
});
export type DiagnosticArchive = z.infer<typeof DiagnosticArchiveSchema>;

export const DiagnosticCatalogSchema = z.object({
  ready: z.boolean(),
  archives: z.array(DiagnosticArchiveSchema),
});

export const DiagnosticPageSchema = z.object({
  rows: z.array(z.unknown()),
  next: z.number().int().nonnegative(),
  end: z.number().int().nonnegative(),
  gap: z.boolean(),
});

export const TrafficEventSchema = z.object({
  version: z.literal(1),
  event: z.enum([
    'request',
    'dial',
    'outbound_error',
    'udp_send',
    'udp_reply',
    'capture_started',
    'capture_resumed',
    'capture_finished',
  ]),
  timestamp: z.iso.datetime(),
  capture_id: z.string().regex(/^[0-9a-f]{32}$/),
  client_id: z.number().int().positive(),
  identity: z.string().min(1).max(256),
  node: z.string().min(1).max(100),
  request_id: z.string().optional(),
  source: z.string().optional(),
  target: z.string().optional(),
  route_target: z.string().optional(),
  network: z.string().optional(),
  inbound: z.string().optional(),
  inbound_protocol: z.string().optional(),
  outbound: z.string().optional(),
  rule: z.string().optional(),
  outcome: z.string().optional(),
  error_kind: z.string().optional(),
  dial_target: z.string().optional(),
  dial_network: z.string().optional(),
  duration_us: z.number().nonnegative().optional(),
  datagram_bytes: z.number().nonnegative().optional(),
  local: z.string().optional(),
  remote: z.string().optional(),
  remote_family: z.string().optional(),
});
export type TrafficEvent = z.infer<typeof TrafficEventSchema>;
