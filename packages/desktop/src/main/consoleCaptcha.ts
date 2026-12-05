import type { Attempt, ConsoleFailure } from "./consoleTakeoverPolicy.js";

/**
 * 图形验证码的处理流程。
 *
 * 分工：
 *   抓图（Browser Use 截图） → 识别（交给已配置的多模态模型，不另建客户端） → 回填 → 提交判定
 *   失败可以换一张再来一次；两次不过就停手，转人工。
 *
 * 为什么把"识别"做成注入的 solver：main 进程不该自己持有模型凭证，
 * 模型调用走 agent 侧（同一套 provider 配置）。这里只负责"流程与次数"，
 * 这样"最多试两次"这条约束才不会被模型自己改掉。
 */

export interface CaptchaChallenge {
  imageBase64: string;
  mimeType: "image/png";
  /** 供 solver 参考：验证码输入框的 ref，便于它回填。 */
  inputRef?: string;
}

export interface CaptchaSolver {
  /**
   * 识别验证码。
   * 返回 null 表示"看不清/不是验证码"，调用方会换图重试或转人工。
   */
  solve(challenge: CaptchaChallenge, attempt: number): Promise<string | null>;
}

export interface CaptchaFlowDependencies {
  /** 抓验证码图片；失败返回 undefined。 */
  capture(): Promise<CaptchaChallenge | undefined>;
  solve: CaptchaSolver["solve"];
  /** 回填并提交；返回页面是否认可（true = 通过了）。 */
  submit(answer: string): Promise<boolean>;
  /** 默认 2：第一张看不清可以换一张，第二张还不行就交给人。 */
  maxAttempts?: number;
  onAttempt?: (attempt: Attempt) => void;
}

export type CaptchaOutcome =
  | { ok: true; answer: string; attempts: number }
  | { ok: false; needHuman: string; attempts: number; lastFailure?: ConsoleFailure };

export async function runCaptchaFlow(deps: CaptchaFlowDependencies): Promise<CaptchaOutcome> {
  const maxAttempts = deps.maxAttempts ?? 2;
  let lastFailure: ConsoleFailure | undefined;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const challenge = await deps.capture();
    if (!challenge || !challenge.imageBase64) {
      lastFailure = "not-found";
      deps.onAttempt?.({ channel: "browser", action: "captcha-image", failure: "not-found" });
      // 抓不到图说明页面上没有验证码控件（或通道坏了），换图重试没有意义。
      return {
        ok: false,
        needHuman: "页面上找不到验证码图片，需要人工确认弹窗状态。",
        attempts: attempt,
        lastFailure,
      };
    }

    let answer: string | null = null;
    try {
      answer = await deps.solve(challenge, attempt);
    } catch {
      answer = null;
    }
    if (!answer) {
      lastFailure = "needs-human";
      deps.onAttempt?.({ channel: "browser", action: "captcha-text", failure: "needs-human" });
      // 模型看不清：继续换图只会浪费一次机会，直接交给人。
      return {
        ok: false,
        needHuman: "验证码无法自动识别，请人工填写。",
        attempts: attempt,
        lastFailure,
      };
    }

    const accepted = await deps.submit(answer.trim());
    deps.onAttempt?.({
      channel: "browser",
      action: "captcha-text",
      failure: accepted ? undefined : "invalid-input",
    });
    if (accepted) {
      return { ok: true, answer: answer.trim(), attempts: attempt };
    }
    lastFailure = "invalid-input";
  }

  return {
    ok: false,
    needHuman: "验证码连续识别失败，请人工填写（继续自动尝试可能触发风控）。",
    attempts: maxAttempts,
    lastFailure,
  };
}
