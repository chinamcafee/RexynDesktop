import { describe, expect, it } from "vitest";

import { runIdentityWorkflow, runBoundReview, type ReviewSurface } from "../src/main/consoleWiring";
import type { IdentityWorkflow } from "../src/main/consoleWorkflows";

const workflow: IdentityWorkflow = {
  vendorId: "stub",
  identityVocabulary: { role: "角色", user: "用户", assumeEntry: "AssumeRole" },
  steps: [
    { id: "open", action: "navigate", title: "打开" },
    { id: "create-role", action: "click", title: "建角色" },
    { id: "verify", action: "read", title: "验证" },
  ],
};

function okBrowser() {
  return { run: async () => ({ ok: true }) };
}

describe("runIdentityWorkflow", () => {
  it("按顺序走完，返回最后一步作为停点", async () => {
    const seen: string[] = [];
    const result = await runIdentityWorkflow({
      workflow,
      browser: okBrowser(),
      resolve: async (step) => {
        seen.push(step.id);
        return { ref: `ref-${step.id}`, url: "https://console.example/" };
      },
    });

    expect(result.ok).toBe(true);
    expect(result.stoppedAt).toBe("verify");
    expect(seen).toEqual(["open", "create-role", "verify"]);
    expect(result.steps.map((s) => s.ok)).toEqual([true, true, true]);
  });

  it("页面没有对应元素时立刻停下，不猜选择器", async () => {
    const result = await runIdentityWorkflow({
      workflow,
      browser: okBrowser(),
      resolve: async (step) => (step.id === "create-role" ? undefined : { ref: "x" }),
    });

    expect(result.ok).toBe(false);
    expect(result.stoppedAt).toBe("create-role");
    expect(result.reason).toContain("没有找到对应元素");
    // 停下的那一步之后不应再被解析
    expect(result.steps.map((s) => s.id)).toEqual(["open", "create-role"]);
  });

  it("失败且无人处理时停止，并把原因带回", async () => {
    const result = await runIdentityWorkflow({
      workflow,
      browser: { run: async () => ({ ok: false, error: { code: "ref_not_found" } }) },
      resolve: async () => ({ ref: "x", point: { x: 1, y: 2 } }),
    });

    expect(result.ok).toBe(false);
    expect(result.stoppedAt).toBe("open");
    expect(result.reason).toBeTruthy();
  });

  it("人处理后声明可以继续，则跳过该步继续推进", async () => {
    let failures = 0;
    const result = await runIdentityWorkflow({
      workflow,
      browser: {
        run: async () => {
          failures += 1;
          return failures === 1 ? { ok: false, error: { code: "ref_not_found" } } : { ok: true };
        },
      },
      resolve: async () => ({ ref: "x", point: { x: 1, y: 2 } }),
      requestHuman: async () => true,
    });

    expect(result.ok).toBe(true);
    expect(result.steps[0]?.ok).toBe(false);
    expect(result.steps).toHaveLength(3);
  });

  it("人处理时选择放弃，立即停止", async () => {
    const result = await runIdentityWorkflow({
      workflow,
      browser: { run: async () => ({ ok: false, error: { code: "navigation_blocked" } }) },
      resolve: async () => ({ ref: "x" }),
      requestHuman: async () => false,
    });

    expect(result.ok).toBe(false);
    expect(result.stoppedAt).toBe("open");
  });

  it("每一步的尝试都会回传，便于审计在哪一步切了通道", async () => {
    const attempts: string[] = [];
    await runIdentityWorkflow({
      workflow: { ...workflow, steps: [{ id: "open", action: "click", title: "只读导航" }] },
      browser: { run: async () => ({ ok: false, error: { code: "ref_not_found" } }) },
      computer: { click: async () => {}, typeText: async () => {} },
      confirmReadOnlyPoint: async () => true,
      resolve: async () => ({ ref: "x", point: { x: 3, y: 4 } }),
      onAttempt: (attempt, step) =>
        attempts.push(`${step.id}:${attempt.channel}:${attempt.failure ?? "ok"}`),
    });

    expect(attempts[0]).toBe("open:browser:not-found");
    expect(attempts[1]).toBe("open:computer:ok");
  });
});

describe("受管控制台交接", () => {
  function harness() {
    const calls: string[] = [];
    let snapshot: ReviewSurface = {
      binding: "owner-1",
      page: "start",
      focused: true,
      account: true,
      subject: false,
      point: { x: 10, y: 15 },
      graphical: false,
    };
    const ports = {
      active: () => true,
      inspect: async () => ({ ...snapshot }),
      navigate: async () => {
        calls.push("browser");
        snapshot.page = "target";
        snapshot.subject = true;
        return true;
      },
      capture: async () => {
        calls.push("frame");
        return true;
      },
      click: async () => {
        calls.push("computer");
        snapshot.page = "target";
        snapshot.subject = true;
      },
    };
    return { ports, calls, snapshot };
  }
  it("优先浏览器，并且交还后再核验主体", async () => {
    const { ports, calls } = harness();
    expect(await runBoundReview(ports)).toEqual({ result: "reviewed", browser: 1, computer: 0 });
    expect(calls).toEqual(["browser"]);
  });
  it("图形控件只在同一窗口核对和抓帧后交接一次", async () => {
    const { ports, calls, snapshot } = harness();
    snapshot.graphical = true;
    expect(await runBoundReview(ports)).toEqual({ result: "reviewed", browser: 1, computer: 1 });
    expect(calls).toEqual(["frame", "computer"]);
  });
  it("没有回执时不点击、不再次导航", async () => {
    const { ports, calls } = harness();
    ports.navigate = async () => {
      calls.push("lost");
      throw Error("no response");
    };
    expect((await runBoundReview(ports)).result).toBe("outcome_unknown");
    expect(calls).toEqual(["lost"]);
  });
  it.each(["focus", "account", "switch", "point", "stale", "missing"])(
    "revalidates %s after the capture",
    async (issue) => {
      const { ports, calls, snapshot } = harness();
      snapshot.graphical = true;
      let active = true;
      ports.active = () => active;
      ports.capture = async () => {
        if (issue === "focus") snapshot.focused = false;
        if (issue === "switch") snapshot.binding = "other";
        if (issue === "account") snapshot.account = false;
        if (issue === "point") snapshot.point = { x: 11, y: 15 };
        if (issue === "stale") active = false;
        return issue !== "missing";
      };
      expect((await runBoundReview(ports)).result).not.toBe("reviewed");
      expect(calls).toHaveLength(0);
    },
  );
  it("不能信任只出现登录页、缺失主体或错误站点", async () => {
    for (const page of ["login", "other", "target"] as const) {
      const { ports, calls, snapshot } = harness();
      snapshot.page = page;
      expect((await runBoundReview(ports)).result).not.toBe("reviewed");
      expect(calls).toHaveLength(0);
    }
  });
});
