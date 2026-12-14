import { describe, expect, it } from "vitest";

import {
  workflowFor,
  parseReviewTicket,
  consoleLocation,
  mainProcessOnly,
} from "../src/main/consoleWorkflows";

const vocab = {
  fourth: { role: "RAM 角色", user: "User", assumeEntry: "Assume" },
  fifth: { role: "CAM 角色", user: "Other user", assumeEntry: "Login" },
};
const fourth = workflowFor("fourth", vocab)!;
const fifth = workflowFor("fifth", vocab)!;
const workflows = [fourth, fifth];

describe("建身份流程的结构约束", () => {
  it("两家云都有完整流程", () => {
    expect(workflowFor("fourth", vocab)).toBeDefined();
    expect(workflowFor("fifth", vocab)).toBeDefined();
    expect(workflowFor("unregistered", vocab)).toBeUndefined();
  });

  it.each(workflows)(
    "$vendorId：顺序必须是 建角色 → 绑策略 → 建引导用户 → 授 AssumeRole",
    (workflow) => {
      const order = workflow.steps.map((step) => step.id);
      expect(order.indexOf("create-role")).toBeLessThan(order.indexOf("attach-policy"));
      expect(order.indexOf("attach-policy")).toBeLessThan(order.indexOf("create-bootstrap-user"));
      expect(order.indexOf("create-bootstrap-user")).toBeLessThan(
        order.indexOf("grant-assume-only"),
      );
    },
  );

  it.each(workflows)("$vendorId：最后一步必须是验证换票，否则不算接管成功", (workflow) => {
    expect(workflow.steps.at(-1)?.id).toBe("verify-assume-role");
    expect(workflow.steps.at(-1)?.verify).toBe("assume-role-works");
  });

  it.each(workflows)("$vendorId：提权入口在建完后必须收窄", (workflow) => {
    const ids = workflow.steps.map((step) => step.id);
    expect(ids).toContain("restrict-bootstrap");
    expect(ids.indexOf("restrict-bootstrap")).toBeGreaterThan(ids.indexOf("create-bootstrap-user"));
  });

  it.each(workflows)("$vendorId：短信验证码是两步（发送 + 回填），且都在建密钥之后", (workflow) => {
    const actions = workflow.steps.map((step) => step.action);
    const sendIndex = actions.indexOf("sms-send");
    expect(sendIndex).toBeGreaterThan(actions.indexOf("click") + 2);
    // 发码紧跟着回填，中间不允许插别的动作（否则用户拿到的码会过期）。
    expect(actions[sendIndex + 1]).toBe("sms-fill");
  });

  it.each(workflows)(
    "$vendorId：没有可选步骤——建身份任何一步跳过都会留下半个权限模型",
    (workflow) => {
      expect(workflow.steps.filter((step) => step.optional)).toEqual([]);
    },
  );

  it.each(workflows)("$vendorId：每家都要写清自己对角色/用户的叫法", (workflow) => {
    expect(workflow.identityVocabulary.role).not.toBe("");
    expect(workflow.identityVocabulary.user).not.toBe("");
    expect(workflow.identityVocabulary.assumeEntry).not.toBe("");
  });

  it("不同适配器提供各自词汇，保持通用流程（这是可迁移的前提）", () => {
    expect(fourth.identityVocabulary.role).toBe("RAM 角色");
    expect(fifth.identityVocabulary.role).toBe("CAM 角色");
    expect(fourth.steps.map((s) => s.id)).toEqual(fifth.steps.map((s) => s.id));
  });
});

it("拒绝跨站、相似域、非受管地址、过期或附带自由命令的委托", () => {
  const input = {
    id: "assist-1",
    job: "job-1",
    step: "read",
    version: 3,
    digest: "a".repeat(64),
    vendor: "fourth",
    identity: "fourth:fixture",
    session: "sess_1",
    account: "10000",
    subject: "operator",
    region: "r1",
    label: "Roles",
    start: "https://console.example.test/identity",
    target: "https://console.example.test/identity/roles",
    expiresAt: new Date(Date.now() + 20000).toISOString(),
  };
  expect(parseReviewTicket(input)).toBeDefined();
  for (const extra of [
    { target: "https://console.example.test.evil.test/identity" },
    { target: "https://evil.test/" },
    { start: "http://console.example.test/identity" },
    { expiresAt: new Date(0).toISOString() },
    { url: "other" },
    { command: "execute" },
    { target: "https://user@console.example.test/" },
    { version: 0 },
  ]) {
    expect(parseReviewTicket({ ...input, ...extra })).toBeUndefined();
  }
});

it("普通窗口不能签发后台控件票据，路径别名也不能使用", () => {
  for (const path of [
    "/api/v2/access/workspace/console/claim",
    "/api/v2/access/workspace/console/begin?test",
    "/api/v2/access/workspace//console/report",
    "/api/v2/access/workspace/%63onsole/report",
    "/api/v2/access/workspace/a/../console/begin",
    "/api/v2/access/workspace/%2563onsole/claim",
    "/api/v2/access/power",
  ]) {
    expect(mainProcessOnly(path)).toBe(true);
  }
  expect(mainProcessOnly("/api/v2/access/workspace/recovery/decide")).toBe(false);
  expect(mainProcessOnly("/api/v2/access/workspace/urls?cursor=%2F")).toBe(false);
});
it("未登记、跨子域、带凭据和登录跳转不等于登录", () => {
  const expected = "https://cloud.example.invalid/";
  expect(consoleLocation(expected, expected + "roles")).toBe("same");
  expect(consoleLocation(expected, expected + "signin")).toBe("login");
  expect(consoleLocation(expected, expected + "#/login")).toBe("login");
  for (const url of [
    "https://other.example.invalid/",
    "https://cloud.example.invalid.evil.invalid/",
    "http://cloud.example.invalid/",
    "https://x@cloud.example.invalid/",
    "https://cloud.example.invalid:123/",
  ])
    expect(consoleLocation(expected, url)).toBe("other");
  expect(consoleLocation("", expected)).toBe("other");
});
