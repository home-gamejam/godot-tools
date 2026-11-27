// Output conventions shared by every gdcli command (see README.md "Output").
//
//   stdout: `OK k=v ...` summary line, then one record per line.
//   --json: the bridge's `result` as JSON instead.
//   stderr: `ERR <code> <message>`.
//   exit:   0 ok, 1 error, 2 malformed invocation.

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_USAGE = 2;

/** A failed command: printed as `ERR <code> <message>`, exit 1 (or `exit`). */
export class CommandError extends Error {
  constructor(public code: string, message: string, public detail: string[] = [], public exit = 1) {
    super(message);
  }
}

/** A malformed invocation: printed as `ERR usage <message>`, exit 2. */
export class UsageError extends Error {
  constructor(message: string, public usage?: string) {
    super(message);
  }
}

/** Formats one summary value; quotes it (JSON style) when it contains whitespace. */
export function kv(pairs: Record<string, string | number | boolean>): string {
  return Object.entries(pairs)
    .map(([k, v]) => {
      const s = String(v);
      return `${k}=${/[\s"]/.test(s) || s === "" ? JSON.stringify(s) : s}`;
    })
    .join(" ");
}

export interface Output {
  json: boolean;
  limit: number;
}

/** Prints the `OK ...` line followed by records, truncated to `--limit`. */
export function printOk(
  out: Output,
  summary: Record<string, string | number | boolean>,
  records: string[] = [],
): void {
  const head = Object.keys(summary).length ? `OK ${kv(summary)}` : "OK";
  const lines = [head, ...truncate(records, out.limit)];
  console.log(lines.join("\n"));
}

export function truncate(records: string[], limit: number): string[] {
  if (records.length <= limit) return records;
  return [...records.slice(0, limit), `... ${records.length - limit} more (--limit)`];
}

export function printJson(value: unknown): void {
  console.log(JSON.stringify(value, null, 2));
}

/** Aligns uniform records into columns under a single header line. */
export function table(header: string[], rows: string[][]): string[] {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length)));
  const line = (cells: string[]) =>
    cells.map((c, i) => (i === cells.length - 1 ? c : c.padEnd(widths[i]))).join("  ").trimEnd();
  return [line(header), ...rows.map(line)];
}

/** Shortens a long literal for overview listings (`scene tree`); `scene get` prints it whole. */
export function abbreviate(value: string, max = 80): string {
  if (value.length <= max) return value;
  const type = value.match(/^([A-Za-z0-9_]+)\(/)?.[1] ?? (value.startsWith("[") ? "Array" : value.startsWith("{") ? "Dictionary" : "value");
  return `<${type} ${value.length} chars>`;
}
