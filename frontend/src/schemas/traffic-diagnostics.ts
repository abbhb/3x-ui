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
  stage: z.string().optional(),
  error_code: z.string().optional(),
  dial_target: z.string().optional(),
  dial_network: z.string().optional(),
  duration_us: z.number().nonnegative().optional(),
  datagram_bytes: z.number().nonnegative().optional(),
  local: z.string().optional(),
  remote: z.string().optional(),
  remote_family: z.string().optional(),
});
export type TrafficEvent = z.infer<typeof TrafficEventSchema>;

export const SamplingStateSchema = z.object({
  rate: z.number().int().min(0).max(100),
  clients: z.number().int().nonnegative(),
  retentionDays: z.number().int().positive(),
  diskBytes: z.number().int().positive(),
  archiveLimit: z.number().int().positive(),
  runtime: z
    .object({
      updatedAt: z.iso.datetime(),
      rate: z.number().int().min(0).max(100),
      archived: z.number().int().nonnegative(),
      dropped: z.number().int().nonnegative(),
      error: z.string().optional(),
    })
    .nullable(),
});

export const SampleArchiveSchema = z.object({
  id: z.string().regex(/^\d{13}-[1-9]\d*-[0-9a-f]{32}$/),
  clientId: z.number().int().positive(),
  closedAt: z.iso.datetime(),
  bytes: z.number().int().positive(),
});
export type SampleArchive = z.infer<typeof SampleArchiveSchema>;
export const SampleArchivesSchema = z.array(SampleArchiveSchema);
export const SampleArchiveBodySchema = z.object({
  gzip: z
    .string()
    .min(1)
    .max(400 * 1024),
});

export function sampleGzipBytes(base64: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}
