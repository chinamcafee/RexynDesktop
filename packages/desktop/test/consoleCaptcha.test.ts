import { describe, expect, it } from "vitest";

import { runCaptchaFlow, type CaptchaChallenge } from "../src/main/consoleCaptcha";

const image = (tag: string): CaptchaChallenge => ({ imageBase64: `img-${tag}`, mimeType: "image/png" });

describe("runCaptchaFlow", () => {
  it("识别成功且页面认可：一次通过", async () => {
    const outcome = await runCaptchaFlow({
      capture: async () => image("a"),
      solve: async () => "8H3K",
      submit: async (answer) => answer === "8H3K",
    });

    expect(outcome).toMatchObject({ ok: true, answer: "8H3K", attempts: 1 });
  });

  it("第一张识别错、第二张正确：换图重试后通过", async () => {
    let n = 0;
    const outcome = await runCaptchaFlow({
      capture: async () => image(`a${(n += 1)}`),
      solve: async () => (n === 1 ? "WRONG" : "RIGHT"),
      submit: async (answer) => answer === "RIGHT",
    });

    expect(outcome).toMatchObject({ ok: true, answer: "RIGHT", attempts: 2 });
  });

  it("两次都不过就停手，不再自动尝试（避免触发风控）", async () => {
    const outcome = await runCaptchaFlow({
      capture: async () => image("a"),
      solve: async () => "WRONG",
      submit: async () => false,
    });

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.attempts).toBe(2);
      expect(outcome.needHuman).toContain("连续识别失败");
    }
  });

  it("模型看不清（返回 null）立即转人工，不浪费第二次机会", async () => {
    let captures = 0;
    const outcome = await runCaptchaFlow({
      capture: async () => {
        captures += 1;
        return image("a");
      },
      solve: async () => null,
      submit: async () => true,
    });

    expect(outcome.ok).toBe(false);
    expect(captures).toBe(1);
    if (!outcome.ok) expect(outcome.needHuman).toContain("无法自动识别");
  });

  it("抓不到验证码图片时直接交给人，不做无意义重试", async () => {
    let captures = 0;
    const outcome = await runCaptchaFlow({
      capture: async () => {
        captures += 1;
        return undefined;
      },
      solve: async () => "1234",
      submit: async () => true,
    });

    expect(outcome.ok).toBe(false);
    expect(captures).toBe(1);
    if (!outcome.ok) expect(outcome.needHuman).toContain("找不到验证码");
  });

  it("solver 抛错不会让流程崩掉，按识别失败处理", async () => {
    const outcome = await runCaptchaFlow({
      capture: async () => image("a"),
      solve: async () => {
        throw new Error("model timeout");
      },
      submit: async () => true,
    });

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.needHuman).toContain("无法自动识别");
  });

  it("答案前后空格会被裁掉再提交", async () => {
    const submitted: string[] = [];
    const outcome = await runCaptchaFlow({
      capture: async () => image("a"),
      solve: async () => "  7JQ2 \n",
      submit: async (answer) => {
        submitted.push(answer);
        return true;
      },
    });

    expect(outcome).toMatchObject({ ok: true, answer: "7JQ2" });
    expect(submitted).toEqual(["7JQ2"]);
  });

  it("每次尝试都留痕，便于事后复盘为什么转人工", async () => {
    const attempts: string[] = [];
    await runCaptchaFlow({
      capture: async () => image("a"),
      solve: async () => "X",
      submit: async () => false,
      onAttempt: (attempt) => attempts.push(`${attempt.action}:${attempt.failure ?? "ok"}`),
    });

    expect(attempts).toEqual(["captcha-text:invalid-input", "captcha-text:invalid-input"]);
  });
});
