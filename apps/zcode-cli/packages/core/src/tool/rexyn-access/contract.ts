import type { RexynAccessAction, RexynAccessInput, RexynAccessOutput } from "@zcode/contracts";

export interface AccessCaller {
  sessionId: string;
  workspace: string;
  call: string;
  trace: string;
  signal: AbortSignal;
}
export interface AccessPort {
  run(
    action: RexynAccessAction,
    input: RexynAccessInput,
    caller: AccessCaller,
  ): Promise<RexynAccessOutput>;
}
export const MAX_ACCESS_BYTES = 64 * 1024;
export const ACCESS_TIMEOUT_MS = 10_000;
