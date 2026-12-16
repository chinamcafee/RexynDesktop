// 同一提交后，侧栏与交付、授权、需求各自更新。只用隔离 IPC 和合成项目。
import assert from "node:assert/strict";

export async function verifyInboxWatch({ page, shot, inboxReview, reset }) {
  // 用可控的提交信号代替固定延时。新状态必须在旧版四秒轮询前到达。
  const authority = {
    ...inboxReview,
    kind: "authority",
    job: "deliver-a",
    jobVersion: 12,
    jobDigest: "bound",
    trigger: "delivery",
    nextAction: { kind: "wait_console", actor: "desktop", taskId: "authority-a", version: 2 },
  };
  const tray = page.getByTestId("rexyn-inbox");
  await reset({
    inboxItems: [authority],
    inboxWatch: { cursor: "1".repeat(64), rows: [authority], waiting: [] },
  });
  const watched = () =>
    page.waitForFunction(() => window.inboxWatch?.waiting?.length > 0, null, { timeout: 1800 });
  const publish = async (kind, reason, version, expected) => {
    await watched();
    await page.evaluate(
      ({ base, kind, reason, version }) => {
        const x = window.inboxWatch;
        x.cursor = String(version).padStart(64, "0");
        const row = {
          ...base,
          nextAction: {
            ...base.nextAction,
            actor: kind === "wait_console" ? "desktop" : "operator",
            kind,
            reason,
            version,
          },
        };
        x.rows = kind === "wait_console" ? [] : [row];
        x.activity = kind === "wait_console" ? [row] : [];
        x.waiting.splice(0).forEach((r) => r());
      },
      { base: authority, kind, reason, version },
    );
    if (expected) await tray.getByText(expected, { exact: true }).waitFor({ timeout: 1500 });
    else await tray.waitFor({ state: "hidden", timeout: 1500 });
    assert.equal(await tray.getByText("打开原会话控制台").count(), 0);
  };
  await watched();
  assert.equal(await tray.count(), 0);
  await publish("verify_identity", "login_required", 3, "在原会话完成登录验证");
  await publish("wait_console", "", 5);
  await publish("verify_account", "account_unverified", 6, "核对控制台账号");
  await shot("C01-account");
  await publish("wait_console", "", 8);
  await publish("focus_console", "window_inactive", 9, "切回原会话窗口");
  await publish("focus_console", "session_inactive", 10, "切回原部署会话");
  await publish("wait_console", "", 11);
  await publish("focus_console", "tab_inactive", 12, "切回原控制台标签");
  await publish("approve_authority", "", 13, "审核临时权限");
  await publish("wait_console", "", 14);
  await publish("review_authority", "expired", 15, "临时授权已到期");
  await publish("wait_console", "", 16);
  // 焦点触发的新快照与旧等待同时在途，旧等待返回后仍应继续订阅新变化。
  await watched();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForTimeout(80);
  await publish("authority_ready", "", 18, "继续原任务");
  await watched();
  await page.evaluate(() => {
    const x = window.inboxWatch;
    x.fail = true;
    x.waiting.splice(0).forEach((r) => r());
  });
  await tray.getByText("模拟连接中断").waitFor({ timeout: 1500 });
  assert.equal(await tray.getByText("继续原任务").count(), 0);
  await page.evaluate(() => {
    const x = window.inboxWatch;
    x.fail = false;
    x.rows = [];
    x.cursor = "a".repeat(64);
    window.dispatchEvent(new Event("focus"));
  });
  await tray.waitFor({ state: "hidden", timeout: 1500 });
  await publish("verify_operator", "operator_unverified", 19, "核对网页登录人");
  await publish("verify_operator", "operator_changed", 20, "网页登录人已变化");
  await publish("verify_role", "role_mismatch", 21, "部署角色不符");
  await publish("check_permission", "permission_denied", 22, "核对读取权限");
  await publish("check_page", "page_timeout", 23, "检查控制台加载状态");
  await publish("verify_role", "role_unverified", 24, "核对部署角色");
  // 点击前立即断联。失联后的历史卡片不再可见，也不能提交旧版本。
  await page.evaluate(() => {
    window.inboxWatch.fail = true;
  });
  await tray.getByText("核对部署角色").click();
  await tray.getByText("模拟连接中断").waitFor({ timeout: 1500 });
  assert.equal(await tray.getByText("核对部署角色").count(), 0);
  assert.equal(await page.getByRole("dialog").count(), 0);
  console.log(
    "inbox watch: no desktop work counted, live login, focus, account and approval, reconnect clears stale tasks",
  );
}

export async function verifyIntakeRefresh(page, prepaid) {
  const requests = await page.evaluate((prepaid) => {
    const count = window.apiCalls.length;
    window.publishInbox((prepaid ? "b" : "c").repeat(64));
    return count;
  }, prepaid);
  await page.waitForFunction(
    (n) =>
      window.apiCalls
        .slice(n)
        .some((q) => q.path.startsWith("/api/v2/access/workspace/requirements?")),
    requests,
    { timeout: 1300 },
  );
  await page.waitForTimeout(100);
  assert.equal(await page.getByRole("textbox").inputValue(), prepaid ? "20.99" : "0.29");
  assert.equal(await page.getByRole("combobox", { name: "可用区" }).inputValue(), "zone-b");
  assert.equal(await page.getByRole("radio", { checked: true }).count(), 2);
  console.log("inbox invalidation preserves unsent intake", prepaid ? "monthly" : "hourly");
}

export async function verifyGrantLabels({ page, button, wait }) {
  await page.evaluate(() =>
    window.showRecovery("blocked", {
      state: "attention",
      issue: "account_unverified",
      version: 6,
    }),
  );
  await wait("正在等待控制台账号信息");
  await page.evaluate(() =>
    window.showRecovery("blocked", { state: "attention", issue: "role_unverified", version: 7 }),
  );
  await wait("正在等待角色详情");
  await page.evaluate(() =>
    window.showRecovery("blocked", { state: "attention", issue: "window_inactive", version: 8 }),
  );
  await wait("切回原会话窗口后自动继续");
  assert.equal(await button("打开控制台").count(), 0);
  await page.evaluate(() =>
    window.showRecovery("blocked", { state: "cancelled", issue: "window_inactive", version: 10 }),
  );
  await wait("本次临时授权已结束");
  await page.evaluate(() =>
    window.showRecovery("blocked", { state: "cancelled", issue: "expired", version: 11 }),
  );
  await wait("授权已到期，请重新核对");
  await page.evaluate(() =>
    window.showRecovery("blocked", {
      state: "attention",
      issue: "session_inactive",
      version: 12,
    }),
  );
  await wait("切回原部署会话后自动继续");
  await page.evaluate(() =>
    window.showRecovery("blocked", { state: "attention", issue: "tab_inactive", version: 13 }),
  );
  await wait("切回原控制台标签后自动继续");
  for (const [index, [issue, expected]] of [
    ["operator_unverified", "正在等待网页登录人信息"],
    ["operator_changed", "网页登录人已变化"],
    ["role_mismatch", "目标角色与部署身份不符"],
    ["permission_denied", "无权读取角色或策略"],
    ["page_loading", "正在等待控制台加载"],
    ["page_timeout", "控制台页面加载超时"],
    ["account_changed", "当前控制台账号与部署账号不符"],
  ].entries()) {
    await page.evaluate(
      ({ issue, version }) =>
        window.showRecovery("blocked", { state: "attention", issue, version }),
      { issue, version: index + 24 },
    );
    await wait(expected);
    assert.equal(await button("打开控制台").count(), 0);
  }
  for (const [state, expected] of [
    ["operator_unverified", "正在等待网页登录人信息"],
    ["role_mismatch", "目标角色与部署身份不符"],
    ["permission_denied", "无权读取角色或策略"],
  ]) {
    await page.evaluate((state) => {
      window.recovery = null;
      window.handoffState = state;
      window.showWaiting();
    }, state);
    await wait(expected);
    assert.equal(await button("打开控制台").count(), 0);
  }
  await page.evaluate(() => {
    window.handoffState = null;
    window.needsPanel = false;
    window.scenario = "empty";
  });
  await page.evaluate(() =>
    window.showRecovery("blocked", {
      state: "attention",
      issue: "submission_unknown",
      readbackIssue: "operator_changed",
      version: 44,
    }),
  );
  await wait("写入结果待核对，请勿重复提交");
  await wait("网页登录人已变化");
  assert.equal(await button("打开控制台").count(), 0);
  console.log("grant labels: missing evidence, focus and closed task distinguished");
}

export async function verifyConsoleCard({ page, button, wait, shot }) {
  await page.evaluate(() => window.showIdentity());
  await button("权限明细").click();
  await button("核验身份").click();
  await wait("已登录");
  await wait("直接关联 4 条策略");
  await wait("后台");
  await shot("C01-identity");
  await page.evaluate(() => (window.probeMode = "limited"));
  await button("重新核验").click();
  await wait("读取被拒绝");
  assert.equal(await page.getByText("直接关联 4 条策略").count(), 0);
  await shot("C01-permission");
  await page.evaluate(() => (window.probeMode = "error"));
  await button("重新核验").click();
  await wait("核验失败，请检查部署身份及其绑定");
  assert.equal(await page.getByText("已登录").count(), 0);
  const calls = await page.evaluate(() =>
    window.apiCalls.filter((c) => c.path.endsWith("/identity-check")),
  );
  assert.equal(calls.length, 3);
  for (const v of calls) {
    assert.equal(v.method, "POST");
    assert.deepEqual(v.body, { vendor: "example", identityId: "example:deploy" });
  }
  console.log(
    "independent identity: signed route, scoped request, background and denied states, no stale result",
  );
}
