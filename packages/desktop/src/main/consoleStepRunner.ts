import {
  canSubmit,
  nextChannel,
  type Attempt,
  type ConsoleAction,
  type ConsoleChannel,
  type ConsoleFailure,
  type SubmitReadiness,
} from "./consoleTakeoverPolicy.js";

/**
 * 把"一步控制台操作"跑完：Browser Use 优先，失败按策略切 Computer Use。
 *
 * 这一层刻意不依赖 Electron 或真实浏览器：驱动是注入的，策略是纯函数，
 * 于是"会不会切、切几次、什么时候停"能在单测里断言，而不是靠线上观察。
 */

export interface BrowserStepDriver {
  /** 与 @zcode/shared 的 BrowserCommandResult 同构的最小面。 */
  run(input: {
    method: "navigate" | "click" | "type" | "press" | "select" | "screenshot" | "snapshot";
    url?: string;
    ref?: string;
    text?: string;
    key?: string;
    value?: string;
  }): Promise<{ ok: boolean; error?: { code?: string; message?: string } }>;
}

export interface ComputerStepDriver {
  click(point: { x: number; y: number }): Promise<void>;
  typeText(text: string): Promise<void>;
  pressKey?(keys: string[]): Promise<void>;
}

export interface ConsoleStep {
  action: ConsoleAction;
  /** browser 通道用的元素引用（快照 ref 或选择器）。 */
  ref?: string;
  /** computer 通道用的落点。缺了就说明这步没法兜底，会直接交给人。 */
  point?: { x: number; y: number };
  text?: string;
  url?: string;
  key?: string;
  value?: string;
}

export interface StepOutcome {
  ok: boolean;
  attempts: Attempt[];
  /** 非空表示停手，需要人介入；内容是给人看的原因。 */
  needHuman?: string;
}

/** 浏览器错误码 → 策略层关心的失败类型。 */
export function classifyBrowserError(code: string | undefined): ConsoleFailure {
  switch (code) {
    case "ref_not_found":
      return "not-found";
    case "timeout":
      return "timeout";
    case "renderer_unreachable":
    case "backend_unavailable":
      // 这两类是"这个通道现在干不了活"，正是需要切 Computer Use 的场景。
      return "not-interactable";
    case "capability_unsupported":
      // 例如 fill 不在核心子集里：必须换通道。
      return "not-interactable";
    case "navigation_blocked":
      // 地址不在允许列表里：Computer Use 也点不动，交给人判断。
      return "permission-denied";
    case "cancelled":
      return "needs-human";
    case "duplicate_request_id":
    case "execution_error":
      return "invalid-input";
    default:
      // 未知错误按"可能换通道能好"处理一次，但不豁免额度。
      return "timeout";
  }
}

function toBrowserCommand(step: ConsoleStep) {
  switch (step.action) {
    case "navigate":
      return { method: "navigate" as const, url: step.url };
    case "click":
      return { method: "click" as const, ref: step.ref };
    case "fill":
      return { method: "type" as const, ref: step.ref, text: step.text ?? "" };
    case "select":
      return { method: "select" as const, ref: step.ref, value: step.value ?? "" };
    case "submit":
      return { method: "click" as const, ref: step.ref };
    case "read":
    case "captcha-image":
      return { method: "snapshot" as const };
    case "captcha-text":
      return { method: "type" as const, ref: step.ref, text: step.text ?? "" };
    case "sms-send":
      return { method: "click" as const, ref: step.ref };
    case "sms-fill":
      return { method: "type" as const, ref: step.ref, text: step.text ?? "" };
    default:
      return { method: "snapshot" as const };
  }
}

const HUMAN_ONLY_REASON: Partial<Record<ConsoleAction, string>> = {
  "sms-fill": "短信验证码只能由用户提供：Agent 负责点击发送与回填，码在用户手里。",
};

/**
 * 跑一步。返回 attempts 便于上层记录"这步试过哪些通道、因为什么失败"。
 */
export async function runConsoleStep(
  step: ConsoleStep,
  drivers: { browser?: BrowserStepDriver; computer?: ComputerStepDriver },
  options: { previousAttempts?: readonly Attempt[]; onAttempt?: (attempt: Attempt) => void } = {},
): Promise<StepOutcome> {
  const attempts: Attempt[] = [...(options.previousAttempts ?? [])];

  const record = (channel: ConsoleChannel, failure?: ConsoleFailure) => {
    const attempt: Attempt = { channel, action: step.action, failure };
    attempts.push(attempt);
    options.onAttempt?.(attempt);
  };

  const humanOnly = HUMAN_ONLY_REASON[step.action];
  if (humanOnly) {
    record("human", "needs-human");
    return { ok: false, attempts, needHuman: humanOnly };
  }

  for (;;) {
    const channel = nextChannel(step.action, attempts.filter((a) => a.action === step.action));

    if (channel === "human") {
      record("human", "needs-human");
      return {
        ok: false,
        attempts,
        needHuman: `${step.action} 没有可用的自动路径，需要人工确认页面状态。`,
      };
    }

    if (channel === "browser") {
      if (!drivers.browser) {
        record("browser", "not-interactable");
        continue;
      }
      const result = await drivers.browser.run(toBrowserCommand(step));
      if (result.ok) {
        record("browser");
        return { ok: true, attempts };
      }
      record("browser", classifyBrowserError(result.error?.code));
      continue;
    }

    // computer
    if (!drivers.computer || !step.point) {
      // 没有落点就兜不了底：这不是失败，是"这条路本来就不通"，交给人。
      record("computer", "not-interactable");
      return {
        ok: false,
        attempts,
        needHuman: `${step.action} 缺少可点击坐标，Computer Use 无法兜底。`,
      };
    }
    try {
      if (step.action === "fill" || step.action === "captcha-text" || step.action === "sms-fill") {
        await drivers.computer.click(step.point);
        await drivers.computer.typeText(step.text ?? "");
      } else {
        await drivers.computer.click(step.point);
      }
      record("computer");
      return { ok: true, attempts };
    } catch {
      record("computer", "not-interactable");
    }
  }
}

/** 提交前统一把关，避免"点了一下没反应"被误判成通道故障。 */
export function guardSubmit(state: SubmitReadiness): { ok: true } | { ok: false; reason: string } {
  const verdict = canSubmit(state);
  return verdict.allowed ? { ok: true } : { ok: false, reason: verdict.reason ?? "提交条件未满足" };
}
