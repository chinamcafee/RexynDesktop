import { describe, expect, it } from "vitest";

import { classifyBrowserError, guardSubmit, runConsoleStep } from "../src/main/consoleStepRunner";

function browserDriver(results: Array<{ ok: boolean; error?: { code?: string } }>) {
  const calls: unknown[] = [];
  return {
    calls,
    run: async (input: unknown) => {
      calls.push(input);
      return results.shift() ?? { ok: true };
    },
  };
}

function computerDriver() {
  const clicks: Array<{ x: number; y: number }> = [];
  const typed: string[] = [];
  return {
    clicks,
    typed,
    click: async (point: { x: number; y: number }) => {
      clicks.push(point);
    },
    typeText: async (text: string) => {
      typed.push(text);
    },
  };
}

describe("classifyBrowserError", () => {
  it("把'换通道可能有用'的错误归到可切换类", () => {
    expect(classifyBrowserError("ref_not_found")).toBe("not-found");
    expect(classifyBrowserError("capability_unsupported")).toBe("not-interactable");
    expect(classifyBrowserError("renderer_unreachable")).toBe("outcome-unknown");
    expect(classifyBrowserError("backend_unavailable")).toBe("outcome-unknown");
  });

  it("把'换通道没用'的错误归到人工类", () => {
    expect(classifyBrowserError("navigation_blocked")).toBe("permission-denied");
    expect(classifyBrowserError("cancelled")).toBe("needs-human");
    expect(classifyBrowserError("execution_error")).toBe("invalid-input");
  });
});

describe("runConsoleStep", () => {
  it("浏览器找不到元素时切 Computer Use 并点中", async () => {
    const browser = browserDriver([{ ok: false, error: { code: "ref_not_found" } }]);
    const computer = computerDriver();

    const outcome = await runConsoleStep(
      { action: "click", ref: "e12", point: { x: 100, y: 200 } },
      { browser, computer },
      { confirmReadOnlyPoint: async () => true },
    );

    expect(outcome.ok).toBe(true);
    expect(browser.calls).toHaveLength(1);
    expect(computer.clicks).toEqual([{ x: 100, y: 200 }]);
    expect(outcome.attempts.map((a) => a.channel)).toEqual(["browser", "computer"]);
  });

  it("不在备用通道输入文本", async () => {
    const browser = browserDriver([{ ok: false, error: { code: "capability_unsupported" } }]);
    const computer = computerDriver();

    const outcome = await runConsoleStep(
      { action: "fill", ref: "input-1", text: "rexyn-ops", point: { x: 10, y: 20 } },
      { browser, computer },
    );

    expect(outcome.ok).toBe(false);
    expect(computer.clicks).toEqual([]);
    expect(computer.typed).toEqual([]);
  });

  it("提交失败不切通道也不重试，直接交给人", async () => {
    const browser = browserDriver([{ ok: false, error: { code: "timeout" } }]);
    const computer = computerDriver();

    const outcome = await runConsoleStep(
      { action: "submit", ref: "ok-btn", point: { x: 1, y: 2 } },
      { browser, computer },
    );

    expect(outcome.ok).toBe(false);
    expect(outcome.needHuman).toBeTruthy();
    expect(computer.clicks).toHaveLength(0);
    expect(browser.calls).toHaveLength(1);
  });

  it("本人发码，不自动点击", async () => {
    const browser = browserDriver([{ ok: false, error: { code: "timeout" } }]);
    const computer = computerDriver();

    const outcome = await runConsoleStep(
      { action: "sms-send", ref: "send-btn", point: { x: 3, y: 4 } },
      { browser, computer },
    );

    expect(outcome.ok).toBe(false);
    expect(browser.calls).toHaveLength(0);
    expect(computer.clicks).toHaveLength(0);
  });

  it("短信验证码回填永远交给人，不占用通道", async () => {
    const browser = browserDriver([{ ok: true }]);
    const outcome = await runConsoleStep(
      { action: "sms-fill", ref: "code", text: "123456", point: { x: 5, y: 6 } },
      { browser, computer: computerDriver() },
    );

    expect(outcome.ok).toBe(false);
    expect(outcome.needHuman).toContain("短信验证码");
    expect(browser.calls).toHaveLength(0);
  });

  it("缺少坐标时 Computer Use 兜不了底，交给人而不是假装重试", async () => {
    const browser = browserDriver([{ ok: false, error: { code: "ref_not_found" } }]);
    const outcome = await runConsoleStep(
      { action: "click", ref: "e1" },
      { browser, computer: computerDriver() },
    );

    expect(outcome.ok).toBe(false);
    expect(outcome.needHuman).toContain("坐标");
  });

  it("浏览器一次成功就不碰 Computer Use", async () => {
    const browser = browserDriver([{ ok: true }]);
    const computer = computerDriver();

    const outcome = await runConsoleStep(
      { action: "click", ref: "e12", point: { x: 1, y: 1 } },
      { browser, computer },
    );

    expect(outcome.ok).toBe(true);
    expect(computer.clicks).toHaveLength(0);
    expect(outcome.attempts).toHaveLength(1);
  });
});

describe("guardSubmit", () => {
  it("条件不满足时给明确原因", () => {
    const verdict = guardSubmit({
      requiredFieldsFilled: false,
      captchaSatisfied: true,
      submitEnabled: true,
    });
    expect(verdict.ok).toBe(false);
  });

  it("三项齐备才放行", () => {
    expect(
      guardSubmit({ requiredFieldsFilled: true, captchaSatisfied: true, submitEnabled: true }),
    ).toEqual({
      ok: true,
    });
  });
});

it.each(["timeout", "renderer_unreachable", "other"])(
  "does not click again after an ambiguous response %s",
  async (code) => {
    const computer = computerDriver();
    const outcome = await runConsoleStep(
      { action: "click", ref: "approve", point: { x: 1, y: 2 } },
      { browser: browserDriver([{ ok: false, error: { code } }]), computer },
    );
    expect(outcome.ok).toBe(false);
    expect(computer.clicks).toHaveLength(0);
  },
);
it("does not translate a failed read into a coordinate click", async () => {
  const computer = computerDriver();
  await runConsoleStep(
    { action: "read", point: { x: 1, y: 2 } },
    { browser: browserDriver([{ ok: false, error: { code: "ref_not_found" } }]), computer },
  );
  expect(computer.clicks).toHaveLength(0);
});

it("没有受管控件证明时拒绝传入的任意坐标", async () => {
  const computer = computerDriver();
  const outcome = await runConsoleStep(
    { action: "click", ref: "payment", point: { x: 100, y: 200 } },
    { browser: browserDriver([{ ok: false, error: { code: "ref_not_found" } }]), computer },
  );
  expect(outcome.ok).toBe(false);
  expect(computer.clicks).toEqual([]);
});
