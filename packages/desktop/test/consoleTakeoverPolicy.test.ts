import { describe, expect, it } from "vitest";

import {
  actionNeedsHumanCode,
  canSubmit,
  nextChannel,
  type Attempt,
  type ConsoleAction,
  type ConsoleFailure,
} from "../src/main/consoleTakeoverPolicy.js";

function fail(
  action: ConsoleAction,
  channel: "browser" | "computer" | "human",
  failure: ConsoleFailure,
): Attempt {
  return { action, channel, failure };
}

describe("nextChannel", () => {
  it("首次尝试一律从 browser 开始", () => {
    expect(nextChannel("click", [])).toBe("browser");
    expect(nextChannel("fill", [])).toBe("browser");
    expect(nextChannel("navigate", [])).toBe("browser");
  });

  it("browser 找不到元素时切到 computer 兜底", () => {
    expect(nextChannel("click", [fail("click", "browser", "not-found")])).toBe("computer");
    expect(nextChannel("fill", [fail("fill", "browser", "not-interactable")])).toBe("human");
    expect(nextChannel("click", [fail("click", "browser", "obscured")])).toBe("human");
  });

  it("computer 也失败就交给人，不回切 browser", () => {
    const attempts = [
      fail("click", "browser", "not-found"),
      fail("click", "computer", "not-found"),
    ];
    expect(nextChannel("click", attempts)).toBe("human");
  });

  it("权限不足与需要人验证不换通道，直接交给人", () => {
    expect(nextChannel("click", [fail("click", "browser", "permission-denied")])).toBe("human");
    expect(nextChannel("fill", [fail("fill", "browser", "needs-human")])).toBe("human");
    expect(nextChannel("fill", [fail("fill", "browser", "invalid-input")])).toBe("human");
  });

  it("提交只给一次机会：失败即停，避免重复落库", () => {
    expect(nextChannel("submit", [fail("submit", "browser", "timeout")])).toBe("human");
  });

  it("发短信验证码只给一次机会：连点会触发风控锁定", () => {
    expect(nextChannel("sms-send", [fail("sms-send", "browser", "timeout")])).toBe("human");
  });

  it("导航允许三次，用完交给用户（不返回空值让调用方自己乱试）", () => {
    const attempts = [
      fail("navigate", "browser", "timeout"),
      fail("navigate", "computer", "timeout"),
      fail("navigate", "human", "timeout"),
    ];
    expect(nextChannel("navigate", attempts)).toBe("human");
  });

  it("短信码永远走人，且不占用通道重试额度", () => {
    expect(actionNeedsHumanCode("sms-fill")).toBe(true);
    expect(nextChannel("sms-send", [])).toBe("human");
    expect(nextChannel("captcha-text", [])).toBe("human");
    expect(nextChannel("sms-fill", [])).toBe("human");
    // 已经有过 browser/computer 尝试也不改变结论
    const attempts = [
      fail("sms-fill", "browser", "not-found"),
      fail("sms-fill", "computer", "not-found"),
    ];
    expect(nextChannel("sms-fill", attempts)).toBe("human");
  });

  it("图形验证不能在超时后切换重放", () => {
    expect(nextChannel("captcha-image", [])).toBe("human");
    expect(nextChannel("captcha-image", [fail("captcha-image", "browser", "timeout")])).toBe(
      "human",
    );
    const twoFails = [
      fail("captcha-image", "browser", "timeout"),
      fail("captcha-image", "computer", "timeout"),
    ];
    expect(nextChannel("captcha-image", twoFails)).toBe("human");
  });

  it("同一操作已成功时不再提交", () => {
    const attempts: Attempt[] = [{ action: "click", channel: "computer" }];
    expect(nextChannel("click", attempts)).toBe("human");
  });
});

describe("canSubmit", () => {
  it("必填项没填完不许提交", () => {
    const result = canSubmit({
      requiredFieldsFilled: false,
      captchaSatisfied: true,
      submitEnabled: true,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain("必填项");
  });

  it("验证码没过不许提交", () => {
    const result = canSubmit({
      requiredFieldsFilled: true,
      captchaSatisfied: false,
      submitEnabled: true,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain("验证码");
  });

  it("按钮仍是禁用态就不点（防止点了没反应被当成通道故障）", () => {
    const result = canSubmit({
      requiredFieldsFilled: true,
      captchaSatisfied: true,
      submitEnabled: false,
    });
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain("禁用");
  });

  it("三项都满足才允许提交", () => {
    expect(
      canSubmit({ requiredFieldsFilled: true, captchaSatisfied: true, submitEnabled: true }),
    ).toEqual({
      allowed: true,
    });
  });
});

it.each(["timeout", "stale-snapshot", "outcome-unknown", "obscured"] as const)(
  "输入可能发送后停止 %s",
  (failure) => {
    expect(nextChannel("click", [fail("click", "browser", failure)])).toBe("human");
  },
);
