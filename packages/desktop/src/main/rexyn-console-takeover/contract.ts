/** 控制台接管通道策略的类型契约；实现仍在 ../consoleTakeoverPolicy.ts。 */
export interface RexynConsoleTakeoverContract {
  nextChannel: typeof import("@desktop/main/consoleTakeoverPolicy.js").nextChannel;
  executeManagedReview: typeof import("./review.js").executeManagedReview;
  guestIsVisible: typeof import("./review.js").guestIsVisible;
  canSubmit: typeof import("@desktop/main/consoleTakeoverPolicy.js").canSubmit;
  actionNeedsHumanCode: typeof import("@desktop/main/consoleTakeoverPolicy.js").actionNeedsHumanCode;
}
