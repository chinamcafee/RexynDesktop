import type { RexynBrandCopyContract } from "@desktop/main/rexyn-brand-copy/contract.js";

/** 装配方按契约取品牌名，而不是在每处文案里写死。 */
export function exampleBrandName(contract: RexynBrandCopyContract): string {
  return contract.brand;
}
