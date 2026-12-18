import { createHash } from "node:crypto";
import type {
  AuthorityTicket,
  AuthorityObservation,
  AuthorityPort,
} from "../../authorityContract.js";
import { camDOM, readCamEditor, writeCamEditor } from "./camDOM.js";

const origin = "https://console.cloud.tencent.com";
const start = origin + "/cam";
// 经过身份服务登录后可能回到总览。这里只允许从受管标签导航离开，
// 总览本身不提供任何角色、账号或策略的写入证明。
function landing(url: string) {
  try {
    const u = new URL(url);
    return (
      u.origin === origin &&
      !u.username &&
      !u.password &&
      !u.hash &&
      url === u.href &&
      ["/", "/cam/overview", "/cam/"].includes(u.pathname)
    );
  } catch {
    return false;
  }
}
const roles = start + "/role";
const policies = start + "/policy";
function site(url: string) {
  try {
    const u = new URL(url);
    return (
      url === u.href &&
      u.origin === origin &&
      !u.username &&
      !u.password &&
      !u.hash &&
      ([start, roles, policies, policies + "/createV2"].includes(url) ||
        /^\/cam\/role\/detail\?roleId=[1-9]\d*$/.test(u.pathname + u.search) ||
        /^\/cam\/policy\/detail\/\d+(?:&rexyn-grant-[\w-]+(?:&[\w-]+)*)?$/.test(
          u.pathname + u.search,
        ))
    );
  } catch {
    return false;
  }
}
const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
function canonical(x: unknown): string {
  if (Array.isArray(x)) return "[" + x.map(canonical).join(",") + "]";
  if (x && typeof x === "object")
    return (
      "{" +
      Object.entries(x)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([k, v]) => JSON.stringify(k) + ":" + canonical(v))
        .join(",") +
      "}"
    );
  return JSON.stringify(x);
}
async function run(t: AuthorityTicket, p: AuthorityPort): Promise<AuthorityObservation> {
  const { name, account, role, document } = t.policy;
  const proof = canonical(JSON.parse(document));
  let roleId = t.roleId ?? "";
  let policyId = t.owned.id;
  let href = "";
  async function read<T>(op: string, expected = "", wait = true): Promise<T> {
    // 结构仍未渲染时将原页交回只读观察。禁止慢页面反复导航。
    const initial = t.step === "inspect" && !t.closing && t.initial !== false;
    const end = Date.now() + (wait ? (op === "loaded" ? 8500 : op === "search" || op === "policy" ? 12000 : 4700) : 0);
    let failure = "inventory_incomplete";
    do {
      const arg = {
        op,
        account,
        role,
        roleId,
        name,
        href,
        policyId,
        expected,
        until: Math.min(Date.parse(t.expiresAt), Date.now() + 3000),
      };
      const readPage = (modelText?: string, probeOnly = false) =>
        p.evaluate<{
          error?: string;
          waiting?: string;
          value?: T;
          model?: boolean;
          point?: { x: number; y: number };
        }>(camDOM + "(" + JSON.stringify({ ...arg, modelText, probeOnly }) + ")", op === "loaded");
      let v = await readPage();
      if (v?.point) {
        if (op !== "syntax" && op !== "usage") throw new Error("navigation_changed");
        const point = v.point;
        await p.readOnlyTab(point, async () => {
          const next = await readPage(undefined, true);
          return next?.point?.x === point.x && next.point.y === point.y;
        });
        return true as T;
      }
      if (v?.model) {
        // 只接受当前详情或已填写草稿的完整模型。提交前再次比对，不能靠可见片段推断。
        if (!["doc", "draftCheck", "create"].includes(op)) throw new Error("editor_unverified");
        const raw = await p.readEditor();
        let content: unknown;
        try {
          content = JSON.parse(raw);
        } catch {
          throw new Error("editor_unverified");
        }
        if (canonical(content) !== proof) throw new Error("editor_unverified");
        v = await readPage(raw);
      }
      failure =
        v?.waiting === "account_unverified" || v?.waiting === "role_unverified"
          ? v.waiting
          : "inventory_incomplete";
      // The role document is already present. The outer owner can now wait
      // without requiring foreground focus, and only recheck on fresh evidence.
      if(initial && op==="loaded" && v?.waiting==="role_unverified")throw new Error(v.waiting);
      if (v?.error) throw new Error(v.error);
      if (v?.value !== undefined) return v.value;
      if (!wait) break;
      await delay(160);
    } while (Date.now() < end);
    throw new Error(failure);
  }
  async function go(url: string) {
    if (!site(url)) throw new Error("navigation_changed");
    await p.navigate(url);
    href = url;
    await read("loaded");
  }
  async function lookup(dialog = false) {
    await read("search", dialog ? "dialog" : "");
    await p.enter();
  }
  const roleURL = () => roles + "/detail?roleId=" + roleId;
  async function observe(beforeWrite = false): Promise<AuthorityObservation> {
    if (!roleId) {
      await go(roles);
      roleId = await read<string>("role");
    }
    await go(roleURL());
    // 绑定取自受管 SDK 对同一角色的完整查询。明确的读取拒绝才允许依赖网页清单。
    const sdk =
      beforeWrite && t.directory?.permissionState === "verified" ? t.directory.bindings : undefined;
    const bindings = sdk ?? (await read<AuthorityObservation["bindings"]>("bindings"));
    const obs: AuthorityObservation = {
      role,
      roleId,
      account,
      complete: true,
      bindings,
      ...(sdk ? { sdkBindings: true } : {}),
      relations: [],
    };
    await go(policies);
    await lookup();
    type Found = { id: string; name: string; path: string };
    let value = await read<Found | null>("policy");
    // 搜索回车后列表常先短暂清空再显示结果：必须连续两次读数一致才算
    // 稳定结果。只有持续不稳定到有界窗口结束才交回外层重试，不能把正常
    // 的“先空后有”中间态误报成库存冲突导致回收永远重试。
    const settleUntil = Date.now() + 5000;
    for (;;) {
      await delay(350);
      const next = await read<Found | null>("policy");
      if (canonical(value) === canonical(next)) break;
      value = next;
      if (Date.now() >= settleUntil) throw new Error("inventory_incomplete");
    }
    if (!value) return obs;
    policyId = value.id;
    await go(origin + value.path);
    await read("syntax");
    const detail = await read<{ raw: unknown; version: string }>("doc");
    const actual = canonical(detail.raw);
    if (actual !== proof) throw new Error("inventory_incomplete");
    obs.policy = { name, id: policyId, version: detail.version };
    obs.document = createHash("sha256").update(actual).digest("hex");
    await read("usage");
    obs.relations = await read<string[]>("relations");
    return obs;
  }
  const transient = new Set([
    "inventory_incomplete",
    "navigation_changed",
    "page_loading",
    "account_unverified",
    "operator_unverified",
    "role_unverified",
    "editor_unverified",
  ]);
  const tryObserve = async (beforeWrite: boolean, delays: number[]) => {
    let lastError: unknown;
    for (let i = 0; i < delays.length; i++) {
      const wait = delays[i] ?? 0;
      if (wait) await delay(wait);
      try {
        return await observe(beforeWrite);
      } catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : "";
        if (!transient.has(message) || i === delays.length - 1) throw error;
      }
    }
    throw lastError instanceof Error ? lastError : new Error("inventory_incomplete");
  };
  const x = await tryObserve(true, [0, 700, 1400, 2600]);
  if (t.step === "inspect") return x;
  if (
    t.roleId !== x.roleId ||
    (t.step === "create" && x.policy) ||
    (t.step !== "create" &&
      (!x.policy ||
        x.policy.name !== t.owned.name ||
        x.policy.version !== t.owned.version ||
        x.policy.id !== t.owned.id))
  )
    throw new Error("inventory_incomplete");
  // Stage only in a recognized form. No credential fields, keyboard shortcuts,
  // clipboard or coordinates are used for a submission.
  if (t.step === "create") {
    await go(policies + "/createV2");
    await read("blank");
    await read("next", "", false);
    await read("draft");
    await p.replace(document);
    const value = await read<unknown>("draftCheck");
    if (canonical(value) !== proof) throw new Error("editor_unverified");
    await p.dispatch(x);
    await read("create", JSON.stringify(value), false);
  } else {
    if (t.step === "delete") {
      if (x.relations.length) throw new Error("inventory_incomplete");
      await go(policies);
      await lookup();
      await read("policy");
      await read("deleteDraft");
    } else {
      await go(roleURL());
      const rows = await read<AuthorityObservation["bindings"]>("bindings");
      const byID = (items: AuthorityObservation["bindings"]) =>
        canonical([...items].sort((a, b) => a.id.localeCompare(b.id)));
      if (byID(rows) !== byID(x.bindings)) throw new Error("inventory_incomplete");
      if (t.step === "attach") {
        await read("authorize", "", false);
        await lookup(true);
        await read("select");
      } else if (t.step === "detach") await read("detachDraft");
      else throw new Error("navigation_changed");
    }
    await read("confirmCheck", t.step);
    await p.dispatch(x);
    await read("confirm", t.step, false);
  }
  // Every effect is read independently from the original role and policy lists.
  // Right after a confirmed click the console often navigates or reloads its
  // list; a single immediate read can transiently miss the row and would turn
  // an already-applied write into submission_unknown. Poll read-only a few
  // times first. This never replays the write.
  return tryObserve(false, [1200, 1400, 2200, 3200, 4500]);
}
function accepts(t: AuthorityTicket) {
  return (
    t.vendor === "tencent" &&
    t.start === start &&
    t.target === roles &&
    t.login === "https://cloud.tencent.com/login" &&
    /^rexyn-grant-[a-z0-9_]{5,48}$/.test(t.policy.name) &&
    /^[1-9]\d{4,31}$/.test(t.policy.account) &&
    (!t.roleId || /^[1-9]\d+$/.test(t.roleId)) &&
    (!t.owned.id || /^[1-9]\d+$/.test(t.owned.id))
  );
}
// 只在原标签等待明确页面证据。这个探针不得打开菜单、点击或录入。
function proofScript(t: AuthorityTicket, href: string) {
  return (
    camDOM +
    "(" +
    JSON.stringify({
      op: "proof",
      probeOnly: true,
      href,
      roleId: t.roleId,
      role: t.policy.role,
      account: t.policy.account,
      until: Date.now() + 1300,
    }) +
    ")"
  );
}
export const camAuthority = {
  proofScript,
  id: "cam-role-v1",
  site,
  landing,
  accepts,
  run,
  readEditor: readCamEditor,
  writeEditor: writeCamEditor,
};
