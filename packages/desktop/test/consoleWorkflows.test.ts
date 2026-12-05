import { describe, expect, it } from "vitest";

import { aliyunIdentityWorkflow, tencentIdentityWorkflow, workflowFor } from "../src/main/consoleWorkflows";

const workflows = [aliyunIdentityWorkflow, tencentIdentityWorkflow];

describe("建身份流程的结构约束", () => {
  it("两家云都有完整流程", () => {
    expect(workflowFor("aliyun")).toBeDefined();
    expect(workflowFor("tencent")).toBeDefined();
    expect(workflowFor("volcano")).toBeUndefined();
  });

  it.each(workflows)("$vendorId：顺序必须是 建角色 → 绑策略 → 建引导用户 → 授 AssumeRole", (workflow) => {
    const order = workflow.steps.map((step) => step.id);
    expect(order.indexOf("create-role")).toBeLessThan(order.indexOf("attach-policy"));
    expect(order.indexOf("attach-policy")).toBeLessThan(order.indexOf("create-bootstrap-user"));
    expect(order.indexOf("create-bootstrap-user")).toBeLessThan(order.indexOf("grant-assume-only"));
  });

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

  it.each(workflows)("$vendorId：没有可选步骤——建身份任何一步跳过都会留下半个权限模型", (workflow) => {
    expect(workflow.steps.filter((step) => step.optional)).toEqual([]);
  });

  it.each(workflows)("$vendorId：每家都要写清自己对角色/用户的叫法", (workflow) => {
    expect(workflow.identityVocabulary.role).not.toBe("");
    expect(workflow.identityVocabulary.user).not.toBe("");
    expect(workflow.identityVocabulary.assumeEntry).not.toBe("");
  });

  it("阿里云与腾讯云叫法不同但结构相同（这是可迁移的前提）", () => {
    expect(aliyunIdentityWorkflow.identityVocabulary.role).toBe("RAM 角色");
    expect(tencentIdentityWorkflow.identityVocabulary.role).toBe("CAM 角色");
    expect(aliyunIdentityWorkflow.steps.map((s) => s.id)).toEqual(
      tencentIdentityWorkflow.steps.map((s) => s.id),
    );
  });
});
