/** 登记受管入口；实现仍在原文件，不搬运代码。 */
export const rexynBrandCopyModule = {
  id: "rexyn-brand-copy",
  requires: ["desktop", "ui", "shared", "services", "provider", "zcode-cli"],
  provides: ["rexyn-brand-copy"],
  publicEntrypoints: ["packages/desktop/src/main/rexyn-brand-copy/contract.ts"],
} as const;
