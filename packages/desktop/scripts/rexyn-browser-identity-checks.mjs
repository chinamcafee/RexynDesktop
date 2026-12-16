import assert from "node:assert/strict";
export async function verifyConsoleIdentities({
  win,
  fixture,
  guest,
  mgr,
  ticket,
  executeAuthority,
  inspectConsoleIdentity,
  captureIdentityPage,
  executeManagedReview,
  show,
}) {
  const commands = [];
  const restore = [];
  for (const name of ["sendInputEvent", "insertText", "selectAll", "capturePage", "loadURL"]) {
    const prior = guest[name];
    restore.push(() => {
      guest[name] = prior;
    });
    guest[name] = function (...args) {
      commands.push(name);
      return prior.apply(this, args);
    };
  }
  const load = guest.loadURL.bind(guest);
  let expectedLoads = 0;
  const sites = [
    ["tencent", "https://console.cloud.tencent.com/cam", "主账号 ID：123456", "子用户 UIN：987654"],
    [
      "aliyun",
      "https://ram.console.aliyun.com/users",
      "所属账号 UID：123456",
      "RAM 用户 ID：987654",
    ],
    [
      "volcengine",
      "https://console.volcengine.com/iam",
      "主账号 ID：123456",
      "IAM 用户 ID：987654",
    ],
  ];
  const visit = async (url) => {
    expectedLoads++;
    await load(url);
    const end = Date.now() + 1300;
    while (guest.isLoadingMainFrame() && Date.now() < end)
      await new Promise((resolve) => setTimeout(resolve, 25));
    assert(!guest.isLoadingMainFrame());
  };
  // Hardware cursor moves can reach even an inactive embedded guest. Native
  // injected moves are counted at sendInputEvent, scripted moves in the DOM.
  const page = (head, content = "") =>
    "<main>" +
    content +
    '</main><header aria-label="账户">' +
    head +
    '</header><script>window.inputs=[];for(const type of ["keydown","mousedown","mousemove","beforeinput","focusin","scroll","click"])addEventListener(type,e=>{if(type!=="mousemove"||!e.isTrusted)inputs.push(type)},true);</script>';
  let scope = true;
  const probe = (cloud, who = ticket.session) =>
    inspectConsoleIdentity(win, mgr, who, cloud, "123456", () => scope);
  for (const [cloud, url, owner, operator] of sites) {
    for (const [html, field, expected] of [
      [page(owner + " " + operator), "operator", "verified"],
      [page(owner), "operator", "operator_unverified"],
      [page(owner + " <button>退出登录</button>"), "login", "authenticated"],
      [page(owner.replace("123456", "333333") + " " + operator), "login", "authenticated"],
      [
        page(owner + " " + operator + ' <span aria-hidden="true">12345</span>'),
        "account",
        "verified",
      ],
      [page(owner + " <span>12345</span> " + operator), "account", "account_changed"],
      [page(owner + " " + operator, '<main aria-busy="true">...</main>'), "login", "authenticated"],
      [
        page("", "<header>" + owner + " " + operator + "</header>"),
        "account",
        "account_unverified",
      ],
      [page("APPID 123456", operator + " " + owner), "account", "account_unverified"],
      [page(owner.replace("123456", "333333") + " " + operator), "account", "account_changed"],
      [
        page(owner + " " + operator, '<div role="alert">无权限访问该页面</div>'),
        "page",
        "permission_denied",
      ],
      [
        page(owner + " " + operator, '<main aria-busy="true">loading</main>'),
        "page",
        "page_loading",
      ],
      [
        page(owner + " " + operator, "<div data-mfa-challenge>验证</div>"),
        "login",
        "login_required",
      ],
      [page(owner + " " + operator, "<pre>验证码 登录验证 无权限</pre>"), "login", "authenticated"],
    ]) {
      show(html);
      await visit(url);
      const result = await probe(cloud);
      assert.equal(result[field], expected, cloud + " " + JSON.stringify(result));
      assert(!/123456|987654|token|cookie|operatorProof|https:/i.test(JSON.stringify(result)));
      if (expected === "verified") {
        assert.equal(result.account, "verified");
        assert.equal(result.login, "authenticated");
      }
    }
    assert.equal((await probe(cloud, "other")).page, "panel_unavailable");
    assert.equal((await probe("unknown")).page, "unsupported");
    show(page(owner + " " + operator));
    await visit(url.replace(".com/", ".com.invalid/"));
    assert.equal((await probe(cloud)).page, "navigation_changed");
    console.log(cloud, "independent session, operator, account and page matrix passed");
  }
  show(page("主账号 账号 ID：123456"));
  await visit(ticket.start);
  const retained = captureIdentityPage(win, mgr, ticket.session, () => true);
  await visit(ticket.start);
  assert.equal((await retained.check("tencent", "123456", () => true)).page, "navigation_changed");
  retained.dispose();
  scope = false;
  assert.equal((await probe("tencent")).page, "panel_unavailable");
  scope = true;
  const bound = {
    ...ticket,
    roleId: "42",
    initial: true,
    directory: {
      roleState: "verified",
      permissionState: "verified",
      bindings: [{ id: "3", name: "read" }],
      policyState: "absent",
    },
  };
  const background = { ...fixture, isFocused: () => false };
  const readonly = (t, live = () => true) =>
    executeAuthority(t, background, guest, mgr, () => assert.fail("background dispatch"), live);
  const before = guest.getURL();
  // Foreground has the same zero-navigation path when both sources suffice.
  const direct = await executeAuthority(
    bound,
    fixture,
    guest,
    mgr,
    () => assert.fail("initial dispatch"),
    () => true,
  );
  assert.equal(direct.result, "observed");
  assert.equal(direct.observation.sdkBindings, true);
  assert.equal(guest.getURL(), before);
  // Chromium can briefly report hidden after loadURL has resolved. A real
  // tab/session change invalidates the lease and is never treated as paint.
  const original = guest.executeJavaScriptInIsolatedWorld;
  let hiddenReads = 1;
  guest.executeJavaScriptInIsolatedWorld = async function (...args) {
    if (hiddenReads > 0) {
      hiddenReads--;
      return { page: "tab_inactive", login: "unknown", account: "unknown", operator: "unknown" };
    }
    return original.apply(this, args);
  };
  try {
    assert.equal((await readonly(bound)).result, "observed", "transient first paint");
    hiddenReads = 100;
    assert.equal((await readonly(bound)).result, "tab_inactive", "persistently hidden");
    assert(hiddenReads > 80);
    hiddenReads = 1;
    assert.notEqual(
      (await readonly(bound, () => hiddenReads === 1)).result,
      "observed",
      "expired lease",
    );
  } finally {
    guest.executeJavaScriptInIsolatedWorld = original;
  }
  console.log("first paint recovered, hidden tab and lost lease stopped");
  const data = await readonly(bound);
  assert.equal(data.result, "observed");
  assert.equal(data.observation.passive, true);
  for (const bad of [
    { bindings: null },
    { bindings: [{ id: "3", name: bound.policy.name }] },
    { document: "a".repeat(64) },
    { policyId: "1" },
  ]) {
    const out = await readonly({ ...bound, directory: { ...bound.directory, ...bad } });
    assert.equal(out.result, "navigation_changed");
  }
  assert.match(data.observation.operatorProof, /^[a-f0-9]{64}$/);
  assert.equal(data.observation.bindings[0].id, "3");
  assert.equal(
    (await readonly({ ...bound, step: "create", initial: false })).result,
    "window_inactive",
  );
  assert.equal(
    (await readonly({ ...bound, operatorProof: "a".repeat(64) })).result,
    "operator_changed",
  );
  assert.notEqual((await readonly({ ...bound, session: "elsewhere" })).result, "observed");
  assert.notEqual(
    (await readonly({ ...bound, expiresAt: new Date(0).toISOString() })).result,
    "observed",
  );
  assert.equal(
    (
      await readonly({
        ...bound,
        directory: { ...bound.directory, policyState: "permission_denied" },
      })
    ).result,
    "window_inactive",
  );
  assert.notEqual((await readonly(bound, () => false)).result, "observed");
  assert.equal(guest.getURL(), before);
  assert.deepEqual(await guest.executeJavaScript("window.inputs"), []);
  console.log("background SDK + same-document passive check: zero navigation, input and dispatch");
  show(
    page(
      '<button aria-label="账号信息" onmouseover="if(!event.isTrusted)window.inputs.push(123)">账户</button>',
    ),
  );
  await visit(ticket.start);
  assert.equal((await readonly(bound)).result, "window_inactive");
  assert.deepEqual(await guest.executeJavaScript("window.inputs"), []);
  show(page("主账号 账号 ID：123456", '<input type="password">'));
  await visit(ticket.start);
  assert.equal((await readonly(bound)).result, "login_required");
  console.log("background auth challenge and compact menu guarded");
  const review = { ...bound, subject: ticket.policy.role, account: ticket.policy.account };
  const roleRow = "<table><tr><td>" + review.subject + "</td></tr></table>";
  for (const [owner, body, want] of [
    ["主账号 账号 ID：123456", roleRow, "reviewed"],
    ["所属账号 ID：123456", roleRow, "operator_unverified"],
    ["APPID 123456", roleRow, "account_unverified"],
    ["主账号 账号 ID：123456", "<div role=alert>无权限访问该页面</div>", "permission_denied"],
    ["主账号 账号 ID：123456", "<table><tr><td>another</td></tr></table>", "role_unverified"],
  ]) {
    show(page(owner, body));
    await visit(ticket.target);
    const seen = await executeManagedReview(
      review,
      background,
      guest,
      mgr,
      async () => true,
      () => true,
    );
    assert.equal(seen.result, want);
    assert.equal(seen.computer, 0);
    assert.equal(guest.getURL(), ticket.target);
    assert.deepEqual(await guest.executeJavaScript("window.inputs"), []);
  }
  console.log(
    "signed target review: passive identity and role, no input, owner marker alone rejected",
  );
  for (const reset of restore) reset();
  assert.deepEqual(commands, Array(expectedLoads).fill("loadURL"));
  console.log(
    "only fixture navigation recorded, zero desktop input, capture and driver navigation",
  );
}
