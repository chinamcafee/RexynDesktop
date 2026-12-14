/** 只登记现有入口；实现位置与调用链保持不变。 */
export const rexynConsoleTakeoverModule = {
  id: "rexyn-console-takeover",
  requires: ["desktop", "shared"],
  provides: ["rexyn-console-takeover"],
  publicEntrypoints: [
    "packages/desktop/src/main/consoleTakeoverPolicy.ts",
    "packages/desktop/src/main/rexyn-console-takeover/contract.ts",
    "packages/desktop/src/main/rexyn-console-takeover/review.ts",
  ],
} as const;
