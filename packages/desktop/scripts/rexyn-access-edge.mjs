import assert from "node:assert/strict";

// Keep all synthetic changes inside the test harness. No installed client
// or real middleware is involved in these UI flows.
export async function edgeCases({ page, app, click, shot, server, runBuiltin, tools }) {
  const goto = async (mode) => page.goto(server.resolvedUrls.local[0] + "?" + mode);
  await goto("swapped");
  await page.getByText("项目或环境不匹配", { exact: false }).waitFor();
  assert.equal(await page.getByRole("button", { name: "登记", exact: true }).count(), 0);
  await shot("UI02-untrusted-scope");
  await goto("malformed");
  await page.getByText("访问失败，请检查版本与身份", { exact: false }).waitFor();
  assert(!(await page.locator("body").innerText()).includes("fake-private-marker"));
  await shot("UI01-untrusted-error");
  await goto("large");
  await page.getByText("已显示 20 / 48", { exact: true }).waitFor();
  await click("加载更多");
  await page.getByText("已显示 40 / 48", { exact: true }).waitFor();
  await page.getByLabel("筛选服务", { exact: true }).selectOption("registry");
  await page.getByText("合成服务 48", { exact: true }).first().waitFor();
  await shot("UI01-filtered");
  await goto("legacy");
  await page.getByText("旧版 Bridge 不支持当前访问协议", { exact: false }).first().waitFor();
  assert.equal(await page.getByRole("button", { name: "预检", exact: true }).count(), 0);
  await shot("UI01-old-bridge");
  await goto("edge");
  await page.getByText("诊断入口", { exact: true }).first().waitFor();
  await page.getByText("多个环境", { exact: true }).waitFor();
  await click("关联访问");
  const chooser = page.getByRole("dialog");
  await chooser.getByText("选择关联环境", { exact: true }).waitFor();
  await shot("UI05-vault-choice");
  await chooser.getByRole("button", { name: /备用/ }).click();
  await page.getByRole("heading", { name: /备用/ }).waitFor();
  await shot("UI05-vault-chosen");
  await goto("edge");
  await page.waitForFunction(() => !!window.viewMode);
  await page.evaluate(() => window.viewMode("late"));
  await page.getByText("读取服务…", { exact: true }).waitFor();
  await shot("UI02-loading");
  await page.evaluate(() => window.viewMode("peer"));
  await page.getByRole("heading", { name: /同名项目/ }).waitFor();
  await page.waitForTimeout(1700);
  assert.equal(await page.getByText("监控面板", { exact: true }).count(), 0);
  await shot("UI02-late");
  await page.evaluate(() => window.viewMode("denied"));
  await page.getByText("当前身份未获授权", { exact: false }).first().waitFor();
  await shot("UI01-denied");
  assert.equal(await page.getByText("同名项目", { exact: false }).count(), 0);
  await page.evaluate(() => window.viewMode("edge"));
  const conflict = page.getByRole("button", { name: /来源冲突/ });
  await conflict.click();
  await page.getByText("多个来源不一致", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "登记", exact: true }).count(), 0);
  await shot("UI01-source-conflict");
  await page.setViewportSize({ width: 548, height: 852 });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1.25));
  await page.evaluate(() => (document.documentElement.style.fontSize = "20px"));
  await shot("UI01-conflict-zoom");
  await click("返回服务列表");
  await shot("UI01-service-list-zoom");
  await page.getByRole("button", { name: /诊断入口/ }).click();
  await click("登记");
  await page.getByLabel("端口策略").selectOption("fixed");
  await click("预检");
  await click("提交审批");
  await click("批准并开启");
  await page.getByText("本机端口已占用", { exact: false }).first().waitFor();
  assert.equal(await page.getByRole("button", { name: "打开浏览器", exact: true }).count(), 0);
  await shot("UI04-port-conflict");
  await page.getByLabel("端口策略").selectOption("prefer");
  await click("预检");
  await click("提交审批");
  await click("拒绝");
  await page.getByText("已拒绝本次访问申请", { exact: true }).waitFor();
  assert.equal(await page.getByText("本机端口已占用", { exact: false }).count(), 0);
  await shot("UI03-denied");
  await click("预检");
  await click("提交审批");
  await click("批准并开启");
  await page
    .locator("aside")
    .getByText(/^(验证中|建立中)$/)
    .first()
    .waitFor();
  assert.equal(await page.getByText("本机端口", { exact: true }).count(), 0);
  await shot("UI04-verifying");
  await page.locator("aside").getByText("可用", { exact: true }).first().waitFor({ timeout: 12000 });
  await shot("UI04-detail-zoom");
  const a = await runBuiltin("rexyn_access_list", { environment_id: "edge" }, "reader-a", "a-start");
  const b = await runBuiltin("rexyn_access_list", { environment_id: "edge" }, "reader-b", "b-start");
  assert.notEqual(a.sessionId, b.sessionId);
  await click("发现服务");
  for (const s of [a, b]) {
    await click("委托 " + s.sessionId);
    await click("确认委托");
    await page.getByText("已委托 · " + s.sessionId).waitFor();
  }
  await page.getByText("使用者 · 2", { exact: true }).waitFor();
  await shot("UI06-two-users");
  await click("结束连接");
  const dialog = page.getByRole("dialog");
  await dialog.getByText(/2 个绑定/).waitFor();
  await shot("UI06-shared-zoom");
  await tools.endAccessSession("/isolated", "reader-a");
  await dialog.getByText("使用者或连接版本已变化", { exact: false }).waitFor({ timeout: 8500 });
  assert.equal(await dialog.getByRole("button", { name: "确认结束" }).isDisabled(), true);
  await shot("UI06-changed");
  await page.keyboard.press("Escape");
  await page.getByText("使用者 · 1", { exact: true }).waitFor();
  const r = await runBuiltin("rexyn_access_list", { environment_id: "edge" }, "reader-b", "b-remaining");
  assert.equal(r.items.length, 1);
  await shot("UI06-remaining");
  await tools.endAccessSession("/isolated", "reader-b");
  await click("发现服务");
  await page.getByText("使用者 · 0", { exact: true }).waitFor();
  await click("结束连接");
  await click("确认结束");
  await page.getByText("本机端口", { exact: true }).waitFor({ state: "hidden" });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(1));
}

export async function dualCases({ page, click, shot, server }) {
  await page.setViewportSize({ width: 1170, height: 828 });
  await page.goto(server.resolvedUrls.local[0] + "?dual");
  const launch = async (label) => {
    await click(label);
    await click("登记");
    await page.getByLabel("访问用途").selectOption("debug");
    await click("预检");
    await click("提交审批");
    await click("批准并开启");
    await page.getByText("本机联调地址").waitFor();
    return page.getByText(/^http:\/\/127\.0\.0\.1:\d+$/).textContent();
  };
  const testOnly = async (path, data = {}) => {
    const reply = await page.evaluate((q) => window.rexyn.request(q), {
      method: "POST",
      path: "/api/v2/" + path,
      body: { requestId: crypto.randomUUID(), ...data },
    });
    assert.equal(reply.status, 200);
    return JSON.parse(reply.body);
  };
  const a = await launch("隔离 A");
  await shot("UI09-first");
  const b = await launch("隔离 B");
  assert.notEqual(a, b);
  const probe = async (url, source, token) => {
    const reply = await fetch(url + "/api/test", {
      headers: {
        Origin: "http://127.0.0.1:" + source,
        Authorization: "Bearer " + token,
        "X-Rexyn-Trace": "ui-tenant-" + source,
      },
      signal: AbortSignal.timeout(1500),
    });
    await reply.body.cancel();
    return reply.status;
  };
  const checkA = () => probe(a, 4173, "synthetic-fixture");
  const checkB = () => probe(b, 4174, "synthetic-secondary");
  assert.equal(await checkA(), 200);
  assert.equal(await checkB(), 200);
  assert.equal(await probe(a, 4174, "synthetic-fixture"), 403);
  assert.equal(await probe(a, 4173, "synthetic-secondary"), 403);
  assert.equal(await probe(b, 4173, "synthetic-secondary"), 403);
  assert.equal(await probe(b, 4174, "synthetic-fixture"), 403);
  await click("发现服务");
  await page.getByText("已拒绝", { exact: true }).first().waitFor();
  await shot("UI09-second");
  assert.equal((await testOnly("fixture/expire")).expired, 1);
  await click("隔离 A");
  await page.getByText("已到期", { exact: true }).first().waitFor();
  await page.getByText("本机联调地址").waitFor({ state: "hidden" });
  await assert.rejects(checkA());
  assert.equal(await checkB(), 200);
  await shot("UI09-expired");
  await click("隔离 B");
  await page.getByText("本机联调地址").waitFor();
  await shot("UI09-survivor");
  assert.equal((await testOnly("access/power", { action: "suspend", epoch: 1 })).suspended, true);
  await click("发现服务");
  await page.getByText("设备暂停 · 重新核对中", { exact: true }).waitFor();
  assert.equal(await page.getByText("本机联调地址").count(), 0);
  await assert.rejects(checkB());
  for (const name of ["停用", "移除", "预检"]) assert(await page.getByRole("button", { name, exact: true }).isDisabled());
  await shot("UI07-suspended");
  assert.equal((await testOnly("access/power", { action: "resume", epoch: 2 })).suspended, false);
  await click("发现服务");
  await page.getByText("设备暂停 · 重新核对中", { exact: true }).waitFor({ state: "hidden" });
  assert.equal(await page.getByText("本机联调地址").count(), 0);
  await assert.rejects(checkB());
  await shot("UI07-awake");
  assert.equal((await testOnly("fixture/unlinked")).injected, true);
  await click("核对规则");
  const dialog = page.getByRole("dialog");
  await dialog.getByText("核对并清理临时规则？").waitFor();
  await shot("UI07-separate");
  await dialog.getByRole("button", { name: "确认核销" }).click();
  const checking = page.getByRole("button", { name: "核销中", exact: true });
  await checking.waitFor();
  assert.equal(await checking.isDisabled(), true);
  await shot("UI07-separate-checking");
  await page.getByText("访问回收待核对", { exact: false }).waitFor({ state: "hidden", timeout: 9500 });
  const cleanup = await page.evaluate(() => window.rexyn.request({ method: "GET", path: "/api/v2/access/cleanup" }));
  assert.equal(cleanup.status, 200);
  assert.equal(JSON.parse(cleanup.body).items.length, 0);
  await shot("UI07-separate-cleared");
}
