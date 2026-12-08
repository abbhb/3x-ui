import writeXlsx, { type Sheet, type SheetData } from 'write-excel-file/universal';
import type { AppId, Connection, Outcome, TrafficEvent } from './records';

export type WorkbookText = {
  requests: string;
  evidence: string;
  columns: Record<string, string>;
  apps: Record<AppId, string>;
  outcomes: Record<Outcome, string>;
};

type CellValue = string | number | undefined;
type Column<Row> = [key: string, width: number, value: (row: Row) => CellValue];

const cell = (value: CellValue) => {
  if (typeof value === 'number') return { type: Number, value };
  if (value === undefined) return null;
  // Keep captured or imported strings as text cells, including leading '='.
  return {
    type: String,
    value: value
      .replace(/[\p{Cc}\uFFFE\uFFFF]/gu, (character) =>
        '\t\n\r'.includes(character) ? character : '�',
      )
      .slice(0, 32767),
  };
};

function sheets<Row>(
  name: string,
  labels: WorkbookText,
  rows: Iterable<Row>,
  columns: Column<Row>[],
) {
  const maxRowsPerSheet = 1048576;
  const header = columns.map(([key]) => ({
    type: String,
    value: labels.columns[key] || key,
    fontWeight: 'bold' as const,
    backgroundColor: '#EDF4FF',
    textColor: '#203B69',
  }));
  const result: Sheet<Blob>[] = [];
  let data: SheetData = [header];
  const flush = () => {
    const sheet = result.length ? `${name} ${result.length + 1}` : name;
    result.push({
      sheet,
      data,
      stickyRowsCount: 1,
      columns: columns.map(([, width]) => ({ width })),
    });
    data = [header];
  };
  for (const row of rows) {
    if (data.length === maxRowsPerSheet) flush();
    data.push(columns.map(([, , value]) => cell(value(row))));
  }
  flush();
  return result;
}

function* detailRows(rows: Connection[]) {
  for (const row of rows) yield* row.events;
}

export function writeTrafficWorkbook(rows: Connection[], labels: WorkbookText) {
  const connections: Column<Connection>[] = [
    ['time', 31, (row) => row.primary.timestamp],
    ['identity', 22, (row) => row.primary.identity],
    ['clientId', 12, (row) => row.primary.client_id],
    ['node', 18, (row) => row.primary.node],
    [
      'application',
      23,
      (row) => row.apps.map((hint) => labels.apps[hint.app]).join(', ') || labels.apps.unknown,
    ],
    ['basis', 36, (row) => row.apps.map((hint) => hint.domain).join(', ')],
    ['target', 43, (row) => row.primary.target],
    ['routeTarget', 40, (row) => row.primary.route_target],
    ['network', 11, (row) => row.primary.network?.toUpperCase()],
    ['outcome', 26, (row) => labels.outcomes[row.outcome]],
    ['errors', 12, (row) => row.errorCount],
    ['dialMs', 18, (row) => row.dialMs],
    ['source', 33, (row) => row.primary.source],
    ['inbound', 23, (row) => row.primary.inbound],
    ['outbound', 24, (row) => row.primary.outbound],
    ['rule', 24, (row) => row.primary.rule],
    ['requestId', 28, (row) => row.primary.request_id],
    ['captureId', 34, (row) => row.primary.capture_id],
  ];
  const evidence: Column<TrafficEvent>[] = [
    ['time', 31, (row) => row.timestamp],
    ['identity', 22, (row) => row.identity],
    ['clientId', 12, (row) => row.client_id],
    ['node', 18, (row) => row.node],
    ['requestId', 28, (row) => row.request_id],
    ['captureId', 34, (row) => row.capture_id],
    ['event', 22, (row) => row.event],
    ['outcome', 23, (row) => row.outcome],
    ['error', 24, (row) => row.error_kind],
    ['stage', 21, (row) => row.stage],
    ['errorCode', 28, (row) => row.error_code],
    ['network', 11, (row) => row.network?.toUpperCase()],
    ['target', 43, (row) => row.target],
    ['routeTarget', 40, (row) => row.route_target],
    ['dialTarget', 40, (row) => row.dial_target],
    ['source', 33, (row) => row.source],
    ['local', 33, (row) => row.local],
    ['remote', 36, (row) => row.remote],
    ['family', 14, (row) => row.remote_family],
    ['duration', 16, (row) => row.duration_us],
    ['datagram', 18, (row) => row.datagram_bytes],
    ['inbound', 24, (row) => row.inbound],
    ['outbound', 24, (row) => row.outbound],
    ['rule', 24, (row) => row.rule],
  ];
  return writeXlsx([
    ...sheets(labels.requests, labels, rows, connections),
    ...sheets(labels.evidence, labels, detailRows(rows), evidence),
  ]).toBlob();
}
