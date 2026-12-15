import type { RexynDebugJournalContract, JournalEntry } from "./contract.js";

/** 用户开启日志时，同一终态变更的 IPC 确认丢失可重送。 */
export async function exampleRexynDebugJournal(
  writer: RexynDebugJournalContract,
  root: string,
  redacted: JournalEntry,
) {
  const count = await writer.append(root, "sess_example", "# 示例\n", [redacted]);
  const replayed = await writer.append(root, "sess_example", "# 示例\n", [redacted]);
  return { count, replayed };
}
