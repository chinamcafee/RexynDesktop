import { verifyInboxWatch } from "./rexyn-grant-sync-checks.mjs";
import assert from "node:assert/strict";

export async function verifyRetirement({ page, button, wait, shot, errors }) {
  await page.waitForFunction(() => typeof window.showRemoval === "function");
  const reset = async (properties = {}) => {
    await page.evaluate((properties) => {
      Object.assign(window, {
        legacy: false,
        readConflict: false,
        allowRemoval: false,
        inboxItems: [],
        inboxLate: false,
        inboxWatch: null,
        stillPresent: false,
        scopeDrift: false,
        conflictPage: false,
        lostReceipt: false,
        retirement: null,
        grant: null,
        grantCommand: null,
        projectRetirement: undefined,
        retireWrites: [],
        uiLocale: "zh-CN",
        ...properties,
      });
      return window.showRemoval();
    }, properties);
  };
  const menu = button("部署项目「示例服务」操作");
  const open = async (label = "退役与回收") => {
    await menu.click();
    await page.getByRole("menuitem", { name: label, exact: true }).click();
  };
  const next = async (state) => {
    await page.evaluate((state) => {
      const j = window.retirement;
      j.state = state;
      j.version++;
      j.code = state === "blocked" ? "release_pending" : "";
      j.canRemove = state === "complete";
      j.completed = j.canRemove ? j.actions.length : 3;
      for (const [i, item] of j.actions.entries())
        item.state = i < j.completed ? "done" : "pending";
    }, state);
  };
  await page.setViewportSize({ width: 1200, height: 830 });
  await page.evaluate(() => (document.documentElement.className = "dark theme-zai-dark"));
  const reviewWith = (code) => ({
    deploymentId: "original",
    projectId: "scope-a",
    environmentId: "env-a",
    id: "retire-before",
    version: 3,
    digest: "review-before",
    state: "review",
    mode: "reconcile",
    code: "",
    canPause: code === "execution_busy",
    canApprove: !code,
    canRemove: false,
    completed: 0,
    cloudWrite: false,
    blockers: code ? [code] : [],
    expiresAt: new Date(Date.now() + 600000).toISOString(),
    actions: [
      {
        kind: "network",
        id: "network-original",
        effect: "retain",
        reason: "verification_required",
        state: "pending",
      },
    ],
  });
  const inboxReview = {
    kind: "retirement",
    name: "示例服务",
    environment: "dev",
    deploymentId: "original",
    projectId: "scope-a",
    environmentId: "env-a",
    remaining: 6,
    releases: 4,
    expiresAt: new Date(Date.now() + 120000).toISOString(),
    nextAction: {
      kind: "approve_retirement",
      actor: "operator",
      taskId: "retire-before",
      version: 3,
    },
  };
  await verifyInboxWatch({ page, shot, inboxReview, reset });
  const tray = page.getByTestId("rexyn-inbox");
  const inboxItems = [
    inboxReview,
    {
      ...inboxReview,
      kind: "purchase",
      requestId: "request-fee",
      hours: 730,
      amountMinor: 22630,
      currency: "CNY",
      nextAction: { kind: "approve_quote", actor: "operator", taskId: "job-a", version: 5 },
    },
  ];
  await page.setViewportSize({ width: 394, height: 754 });
  await reset({ retirement: reviewWith(""), inboxItems });
  await tray.getByText("剩余 6 项 · 释放 4 项").waitFor();
  await shot("D02-dark");
  await page.evaluate(() => {
    window.inboxItems[0].nextAction.version++;
  });
  await tray.getByText("审核退役清单").click();
  await wait("待办已更新，请核对最新清单");
  assert.equal(await page.getByRole("dialog").count(), 0);
  await shot("D02-stale");
  await tray.getByText("审核退役清单").click();
  await button("核对并继续").waitFor();
  assert.deepEqual(await page.evaluate(() => window.retireWrites), []);
  await page.keyboard.press("Escape");
  await page.evaluate(() => (document.documentElement.className = "light theme-zai-light"));
  await reset({ uiLocale: "en-US", retirement: reviewWith(""), inboxItems });
  await tray.getByText("6 remaining · 4 releases").waitFor();
  await shot("D02-light-en");
  await page.evaluate(() => {
    window.inboxLate = true;
  });
  await tray.getByText("Approve retirement").click();
  await page.waitForFunction(() => !!window.respondInbox);
  await reset();
  await page.evaluate(() => {
    window.respondInbox();
    document.documentElement.className = "dark theme-zai-dark";
  });
  await menu.waitFor();
  assert.equal(await page.getByRole("dialog").count(), 0);
  assert.deepEqual(await page.evaluate(() => window.retireWrites), []);
  console.log("inbox exact target, stale and late response isolation passed");
  await page.setViewportSize({ width: 1200, height: 830 });
  await reset({ projectRetirement: "check_order", retirement: reviewWith("purchase_unknown") });
  const orderButton = button("核对订单与退役");
  await orderButton.waitFor({ timeout: 2500 });
  await shot("R10-sidebar-order");
  await orderButton.click();
  await page.getByRole("alert").first().waitFor();
  assert.equal(await button("核对并继续").count(), 0);
  assert.equal(await button("确认退役").count(), 0);
  await button("独立核对订单").click();
  await wait("仅收到部分编号");
  await shot("R11-unresolved-order");
  await button("重新核对").click();
  await button("核对并继续").waitFor();
  assert.deepEqual(await page.evaluate(() => window.retireWrites.map((q) => q.action || q.mode)), [
    "reconcile",
  ]);
  await page.keyboard.press("Escape");
  const partial = {
    ...reviewWith(""),
    batch: { reasons: ["asset_referenced"] },
    mode: "destroy",
    canApprove: true,
    cloudWrite: true,
    actions: [
      {
        id: "host-a",
        kind: "compute",
        effect: "release",
        state: "pending",
        refund: { amountMinor: 4019, currency: "CNY", termEnd: "2099-01-01T00:00:00Z" },
      },
      {
        id: "sg-a",
        kind: "security_group",
        effect: "retain",
        state: "pending",
        reason: "dependency_pending",
      },
    ],
  };
  await reset({ projectRetirement: "review", retirement: partial });
  await button("审核退役清单").click();
  await button("重新核对退款").waitFor();
  await wait("预计退还 40.19 CNY");
  await shot("B04-refundable");
  await button("核对并继续").click();
  await wait("预计退还 40.19 CNY");
  assert(await button("确认退役并释放").isDisabled());
  await page.keyboard.press("Escape");
  await reset({
    projectRetirement: "partial",
    retirement: {
      ...partial,
      state: "partial",
      completed: 2,
      canApprove: false,
      actions: partial.actions.map((a) => ({ ...a, state: "done" })),
      history: [{ id: "prior", digest: "digest", completed: 2, updatedAt: "2026-01-01" }],
    },
  });
  await button("核对剩余资源").click();
  await button("核对剩余范围").waitFor();
  assert.equal(await button("删除部署登记").count(), 0);
  await shot("B03-batch");
  await page.keyboard.press("Escape");
  await reset({ projectRetirement: "pause", retirement: reviewWith("execution_busy") });
  await button("暂停并核对退役").click();
  await button("暂停交付并核对").waitFor();
  await shot("R12-pause");
  await button("暂停交付并核对").click();
  await button("核对并继续").waitFor();
  await wait("待审批的采购");
  await wait("撤销待审报价");
  await shot("R13-updated");
  assert.deepEqual(await page.evaluate(() => window.retireWrites.map((q) => q.action)), ["pause"]);
  await page.keyboard.press("Escape");
  const denied = {
    ...reviewWith("permission_required"),
    permissionActions: ["example:ListReferences"],
  };
  await reset({ projectRetirement: "recheck", retirement: denied });
  await button("重新核对退役").click();
  await wait("需核对的权限");
  await wait("example:ListReferences");
  assert.equal(await button("核对并继续").count(), 0);
  await button("核对授权范围").waitFor();
  await shot("R14-permission");
  assert.equal(await page.evaluate(() => window.retireWrites.length), 0);
  await page.keyboard.press("Escape");
  const grant = {
    state: "review",
    id: "author-1",
    digest: "snapshot",
    version: 2,
    job: denied.id,
    trigger: "retirement",
    session: "sess_demo",
    vendor: "fixture",
    name: "demo-lease",
    account: "123456",
    role: "owner",
    region: "zone-a",
    rights: [
      { action: "demo:Create", resource: "zone-a/network/*" },
      { action: "demo:Allocate", resource: "zone-a/key-1" },
    ],
    baseline: [{ name: "readonly", id: "1" }],
    local: ["readonly"],
    wildcard: true,
    until: new Date(Date.now() + 3600000).toISOString(),
    reviewUntil: new Date(Date.now() + 300000).toISOString(),
  };
  await reset({ projectRetirement: "recheck", retirement: denied, grant });
  await button("重新核对退役").click();
  const grantPanel = page.getByTestId("authority-panel");
  const grantApprove = button("批准临时授权");
  await grantApprove.waitFor();
  assert(await grantApprove.isDisabled());
  await grantPanel.getByRole("checkbox").nth(1).click();
  assert(await grantApprove.isDisabled());
  await grantPanel.getByRole("checkbox").nth(0).click();
  await shot("A03-temporary");
  await grantApprove.click();
  await page.waitForFunction(() => !!window.grantCommand);
  const cmd = await page.evaluate(() => window.grantCommand);
  assert.equal(cmd.wildcard, true);
  assert.equal(cmd.action, "approve");
  assert.equal(cmd.version, 2);
  assert.equal(cmd.digest, "snapshot");
  await reset({ projectRetirement: "review", retirement: reviewWith("") });
  await button("审核退役清单").click();
  await button("核对并继续").waitFor();
  await page.keyboard.press("Escape");
  await reset();
  await button("发起退役").click();
  await button("核对已释放资源").waitFor();
  assert.equal(await page.evaluate(() => window.retireWrites.length), 0);
  await page.keyboard.press("Escape");
  console.log(
    "retirement side button: blocked order, refresh, pause, signed review and idle passed",
  );
  await open("删除部署项目");
  await button("确认删除").click();
  await button("退役与回收").click();
  await button("核对已释放资源").click();
  await button("核对并继续").waitFor();
  await shot("R01-reconcile");
  await button("核对并继续").click();
  assert(await button("确认退役").isDisabled());
  await page.getByRole("textbox").fill("示例服务");
  await button("确认退役").click();
  await wait("回收中");
  await next("complete");
  await button("删除部署登记").waitFor();
  await shot("R02-complete");
  assert.equal(await page.evaluate(() => window.writes.length), 1);
  await button("删除部署登记").click();
  await button("确认删除").waitFor();
  await button("取消").click();
  assert.equal(await page.evaluate(() => window.writes.length), 1);
  await reset({ conflictPage: true });
  await open();
  await button("核对已释放资源").click();
  await button("核对并继续").click();
  await page.getByRole("textbox").fill("示例服务");
  await button("确认退役").click();
  await page.getByText("清单已更新，请核对本次变化").waitFor({ timeout: 4000 });
  assert.equal(await button("确认退役").count(), 0);
  assert.deepEqual(
    await page.evaluate(() => window.retireWrites.map((q) => q.action || q.recheck?.id || q.mode)),
    ["reconcile", "approve", "retire-10"],
  );
  await shot("R20-replanned");
  await button("核对并继续").click();
  assert.equal(await page.getByRole("textbox").inputValue(), "");
  await page.keyboard.press("Escape");
  await reset({ lostReceipt: true });
  await open();
  await button("核对已释放资源").click();
  await button("核对并继续").click();
  await page.getByRole("textbox").fill("示例服务");
  await button("确认退役").click();
  await wait("回收中");
  await next("complete");
  await button("删除部署登记").waitFor();
  assert.deepEqual(await page.evaluate(() => window.retireWrites.map((q) => q.action || q.mode)), [
    "reconcile",
    "approve",
  ]);
  await page.keyboard.press("Escape");
  console.log(
    "retirement refresh: replaced stale preview, cleared consent, lost decision read back once",
  );
  await reset({ stillPresent: true });
  await open();
  await button("核对已释放资源").click();
  await wait("云端资源仍在使用");
  assert.equal(await button("核对并继续").count(), 0);
  await shot("R03-still-live");
  await button("回收专用云资源").click();
  await button("核对并继续").click();
  await page.getByRole("textbox").fill("示例服务");
  assert(await button("确认退役并释放").isDisabled());
  await page.getByRole("checkbox").click();
  await shot("R04-destroy");
  await button("确认退役并释放").click();
  await wait("回收中");
  await next("blocked");
  await button("继续核对").waitFor();
  await shot("R05-blocked");
  await button("继续核对").click();
  await page.getByRole("textbox").fill("示例服务");
  await page.getByRole("checkbox").click();
  await button("确认退役并释放").click();
  await wait("回收中");
  assert.deepEqual(await page.evaluate(() => window.retireWrites.map((q) => q.mode || q.action)), [
    "reconcile",
    "destroy",
    "approve",
    "resume",
  ]);
  await next("complete");
  await button("删除部署登记").waitFor();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 748 });
  await page.evaluate(() => (document.documentElement.className = "light theme-zai-light"));
  await reset();
  await open();
  await button("回收专用云资源").click();
  await button("核对并继续").waitFor();
  await shot("R06-narrow");
  await button("取消计划").click();
  await button("核对已释放资源").waitFor();
  assert.equal(await page.evaluate(() => window.retireWrites.at(-1).action), "reject");
  await page.evaluate(() => (window.scopeDrift = true));
  await button("核对已释放资源").click();
  await page.getByRole("alert").waitFor();
  assert.equal(await button("核对并继续").count(), 0);
  await shot("R07-source-drift");
  await page.keyboard.press("Escape");
  await reset({ uiLocale: "en-US" });
  await open("Retire deployment");
  await button("Review cloud release").click();
  await button("Review and continue").waitFor();
  await shot("R08-en-light");
  await button("Review and continue").click();
  await page.getByRole("textbox").waitFor();
  await shot("R09-en-confirm");
  assert.deepEqual(errors, []);
  console.log(
    "retirement: menu, old deletion block, reconcile, cloud consent, resume, retention, identity drift and independent removal passed",
  );
}
