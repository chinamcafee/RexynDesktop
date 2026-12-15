/** 主进程完成来源核验和文本脱敏后，才向本机镜像提交。 */
export interface JournalAsset {
  name: string;
  mime: string;
  bytes: Uint8Array;
}
export interface JournalEntry {
  // Durable source and revision digest. Capture time and rowId are not identity.
  key: string;
  line: string;
  markdown: string;
  assets?: JournalAsset[];
  // Old renderer events have no durable key. A match consumes one dated occurrence.
  legacy?: string;
  sourceAt?: number;
}
export interface RexynDebugJournalContract {
  /** Reconcile interrupted batches at startup, without resubmitting a conversation. */
  recover(root: string): Promise<number>;
  /** Serial within a session. Waits for durable files. Repeating a committed key is harmless. */
  append(root: string, session: string, header: string, entries: JournalEntry[]): Promise<number>;
  /** Write the CLI byte offsets only after all matching batches were committed. */
  saveCursor(root: string, state: string): Promise<void>;
}
