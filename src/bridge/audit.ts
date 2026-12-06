import { appendFile } from "node:fs/promises";
import type { CallRecord } from "./types.js";

export interface AuditSink {
  record(rec: CallRecord): Promise<void>;
}

export class MemoryAuditSink implements AuditSink {
  readonly records: CallRecord[] = [];
  async record(rec: CallRecord): Promise<void> {
    this.records.push({ ...rec });
  }
}

/** Append-only JSONL, one record per line; file created with mode 0o600. */
export class JsonlAuditSink implements AuditSink {
  private tail: Promise<void> = Promise.resolve();
  constructor(private readonly filePath: string) {}

  record(rec: CallRecord): Promise<void> {
    const line = `${JSON.stringify(rec)}\n`;
    const write = this.tail.then(() =>
      appendFile(this.filePath, line, { encoding: "utf8", mode: 0o600, flag: "a" }),
    );
    this.tail = write.catch(() => undefined);
    return write;
  }
}
