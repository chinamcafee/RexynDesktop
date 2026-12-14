/**
 * 控制台接管时的通道选择：Browser Use 优先，只有被授权的只读控件可在输入前申请图形交接。
 *
 * 为什么要把这件事写成纯函数而不是交给模型临场判断：
 * 1. 模型会"再试一次"，而控制台的风控最恨重复尝试（连点会锁定、重复提交会触发风控）；
 * 2. 切通道的依据是**错误类型**，不是错误消息——"元素找不到"该切，"权限不足"不该切；
 * 3. 这套规则要能单测，否则每次改都是靠手感。
 *
 * 这里只回答一个问题：下一步该用哪个通道，或者该停手找人。
 */

export type ConsoleChannel = "browser" | "computer" | "human";

export type ConsoleAction =
  | "navigate"
  | "click"
  | "fill"
  | "select"
  | "submit"
  | "read"
  | "captcha-image"
  | "captcha-text"
  | "sms-send"
  | "sms-fill";

/**
 * 失败原因，按"换通道有没有用"分类：
 * - 换通道可能有用：未发送且目标可复核的只读导航
 * - 换通道没用：权限不足（要人）、需要人验证（要人）、参数错（要改参数）
 */
export type ConsoleFailure =
  | "not-found"
  | "not-interactable"
  | "obscured"
  | "outcome-unknown"
  | "timeout"
  | "stale-snapshot"
  | "permission-denied"
  | "needs-human"
  | "invalid-input";

export interface Attempt {
  channel: ConsoleChannel;
  action: ConsoleAction;
  failure?: ConsoleFailure;
}

/** 每个动作最多尝试多少次。本人验证无自动输入额度。 */
const ATTEMPT_LIMITS: Record<ConsoleAction, number> = {
  navigate: 1,
  click: 2,
  fill: 1,
  select: 1,
  submit: 1,
  read: 1,
  "captcha-image": 0,
  "captcha-text": 0,
  "sms-send": 0,
  "sms-fill": 0,
};

const FAILURES_FIXED_BY_SWITCHING: ReadonlySet<ConsoleFailure> = new Set<ConsoleFailure>([
  "not-found",
  "not-interactable",
]);

/**
 * 本人验证的全部操作留在可信窗口，验证码不进入对话。
 */
export function actionNeedsHumanCode(action: ConsoleAction): boolean {
  return (
    action === "sms-send" ||
    action === "sms-fill" ||
    action === "captcha-image" ||
    action === "captcha-text"
  );
}

/**
 * 决定下一步。
 *
 * 返回只有三种：browser / computer / human。
 *
 * 刻意不提供"任务失败"这一种返回值：调用方拿到 null 时最容易做出的事就是自己
 * 再试一次，而那正是风控最恨的行为。任何"没有自动路径"的情况都交给人，
 * 让人决定是重来、换方式还是放弃。
 */
export function nextChannel(action: ConsoleAction, attempts: readonly Attempt[]): ConsoleChannel {
  const forAction = attempts.filter((attempt) => attempt.action === action);
  const limit = ATTEMPT_LIMITS[action];

  // 短信码是人力环节，不占用 browser/computer 的尝试额度。
  if (actionNeedsHumanCode(action)) return "human";

  const last = forAction[forAction.length - 1];
  if (!last) return "browser"; // 首轮先从 browser 开始
  if (!last.failure || action !== "click") return "human";

  if (!FAILURES_FIXED_BY_SWITCHING.has(last.failure)) {
    // 权限不足/需要人/参数错：换通道不可能变好，直接交给人。
    return "human";
  }

  // 额度用尽：不再自动重试，交给人。
  if (forAction.length >= limit) return "human";

  // browser 失败 → computer 兜底；computer 也失败 → 只剩人。
  // 不回切 browser：同一动作在同一通道连续失败两次，第三次大概率还是失败，
  // 而每次重试都在给风控加分。
  return last.channel === "browser" ? "computer" : "human";
}

/**
 * 提交类动作的前置检查：表单没填完就别提交。
 *
 * 单独抽出来的原因：控制台一旦提交就落库，回滚要人工，代价远大于多问一句。
 */
export interface SubmitReadiness {
  requiredFieldsFilled: boolean;
  captchaSatisfied: boolean;
  /** 提交按钮是否可点（有些控制台在字段合法前保持禁用）。 */
  submitEnabled: boolean;
}

export function canSubmit(state: SubmitReadiness): { allowed: boolean; reason?: string } {
  if (!state.requiredFieldsFilled) return { allowed: false, reason: "必填项尚未填完" };
  if (!state.captchaSatisfied) return { allowed: false, reason: "验证码尚未通过" };
  if (!state.submitEnabled) return { allowed: false, reason: "提交按钮仍为禁用态" };
  return { allowed: true };
}
