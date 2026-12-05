import type { RexynConsoleTakeoverContract } from "@desktop/main/rexyn-console-takeover/contract.js";

/** 装配方传入契约，按错误类型决定下一次用哪个通道。 */
export function exampleNextChannel(
  contract: RexynConsoleTakeoverContract,
  ...args: Parameters<RexynConsoleTakeoverContract["nextChannel"]>
) {
  return contract.nextChannel(...args);
}
