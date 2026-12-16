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
  await publish("verify_account", "role_unverified", 19, "核对部署角色");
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
  console.log("grant labels: missing evidence, focus and closed task distinguished");
}
