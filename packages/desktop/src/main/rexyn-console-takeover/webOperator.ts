import { randomUUID } from "node:crypto";
import type { WebContents } from "electron";
import {
  browserEvidence,
  evidenceIssue,
  operatorDigest,
  SESSION_OPERATOR_ACTOR,
  guardedAction,
  toggleAccountDrawer,
  type DrawerBinding,
} from "./browserIdentity.js";
import type {
  AuthorityTicket,
  AuthorityObservation,
  AuthorityReport,
} from "./authorityContract.js";

type Driver = {
  site: (url: string) => boolean;
  landing: (url: string) => boolean;
  proofScript: (t: AuthorityTicket, url: string) => string;
};
const digest = /^[a-f0-9]{64}$/;
export function validDirectory(t: AuthorityTicket) {
  if (t.operatorProof && !digest.test(t.operatorProof)) return false;
  if (
    t.initial !== undefined &&
    (typeof t.initial !== "boolean" ||
      (t.initial && (t.closing || t.step !== "inspect" || t.owned.id)))
  )
    return false;
  const d = t.directory;
  if (!d) return true;
  if (
    !["verified", "permission_denied"].includes(d.roleState) ||
    !["verified", "permission_denied"].includes(d.permissionState)
  )
    return false;
  if (d.policyState && !["verified", "absent", "permission_denied"].includes(d.policyState))
    return false;
  if (d.policyState === "verified" && (!d.policyId || !d.document || !digest.test(d.document)))
    return false;
  if (d.policyState && (d.roleState !== "verified" || d.permissionState !== "verified"))
    return false;
  if (d.policyState !== "verified" && d.document) return false;
  if (!d.policyState && d.policyId) return false;
  if (d.permissionState !== "verified") return d.bindings === null;
  if (!t.roleId || !Array.isArray(d.bindings) || d.bindings.length > 512) return false;
  const ids = new Set<string>(),
    names = new Set<string>();
  for (const v of d.bindings) {
    if (
      !v ||
      typeof v.id !== "string" ||
      typeof v.name !== "string" ||
      !v.id ||
      !v.name ||
      ids.has(v.id) ||
      names.has(v.name)
    )
      return false;
    ids.add(v.id);
    names.add(v.name);
  }
  return d.policyState !== "absent" || (!names.has(t.policy.name) && !d.policyId);
}
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
type Check = () => boolean;

export async function operatorState(
  t: AuthorityTicket,
  guest: WebContents,
  valid: Check,
  binding?: DrawerBinding,
) {
  const read = await browserEvidence(guest, t.vendor, t.policy.account, valid, binding);
  let issue = evidenceIssue(read);
  const proof =
    !issue && read.actor ? operatorDigest(t.id, t.vendor, t.policy.account, read.actor) : "";
  const sessionProof = operatorDigest(t.id, t.vendor, t.policy.account, SESSION_OPERATOR_ACTOR);
  // 会话级证明与严格账号/操作人证明之间允许相互升级（与 Bridge Receive 规则一致）：
  // 早期页面菜单读不到时用会话证明签发，后续受管控制台能读到真实操作人时应
  // 继续推进而不是误判 operator_changed；两个不同的严格操作人仍必须拦截。
  if (
    !issue &&
    t.operatorProof &&
    proof !== t.operatorProof &&
    t.operatorProof !== sessionProof &&
    proof !== sessionProof
  )
    issue = "operator_changed";
  return { issue, proof, actor: read.actor, menu: read.menu, drawerOpen: read.drawerOpen };
}

// No browser command port, renderer-supplied code or begin callback is available here.
// Only complete, independent pre-creation evidence may finish a passive inspection.
export function allowsPassive(t: AuthorityTicket): boolean {
  const d = t.directory;
  return (
    t.step === "inspect" &&
    !!t.initial &&
    !!t.roleId &&
    !t.closing &&
    validDirectory(t) &&
    d?.roleState === "verified" &&
    d.permissionState === "verified" &&
    !!d.bindings &&
    d.policyState === "absent"
  );
}

export async function passiveInspection(
  t: AuthorityTicket,
  driver: Driver,
  guest: WebContents,
  valid: Check,
): Promise<AuthorityReport> {
  const d = t.directory;
  const wait = { result: "window_inactive" };
  if (!allowsPassive(t) || !t.roleId || !d?.bindings) return wait;
  if (!valid() || guest.isDestroyed()) return { result: "tab_inactive" };
  const url = guest.getURL();
  const state = await operatorState(t, guest, valid);
  if (!valid() || guest.isDestroyed() || guest.getURL() !== url)
    return { result: "navigation_changed" };
  const unverified =
    state.issue === "account_unverified" || state.issue === "operator_unverified";
  // 被动只读盘点拿不到账号菜单时自动降级为会话级证明；明确的换号/换人
  // 仍由 evidenceIssue 返回并在这里拦截，写入路径另有页面探针复核。
  if (state.issue && !unverified) return { result: state.issue };
  const proof =
    state.proof ||
    (unverified
      ? operatorDigest(t.id, t.vendor, t.policy.account, SESSION_OPERATOR_ACTOR)
      : "");
  if (!driver.site(url) && !driver.landing(url)) return { result: "navigation_changed" };
  if (driver.site(url)) {
    const issue = await roleEvidence(t, guest, driver, url);
    if (issue) return { result: issue };
  }
  if (!valid() || guest.isDestroyed() || guest.getURL() !== url || guest.isLoadingMainFrame())
    return { result: "navigation_changed" };
  return {
    result: "observed",
    observation: {
      passive: true,
      sdkBindings: true,
      operatorProof: proof,
      complete: true,
      account: t.policy.account,
      role: t.policy.role,
      roleId: t.roleId,
      bindings: d.bindings,
      relations: [],
    },
  };
}

// Probe scripts are defined by the registered adapter and can only read the original page.
export async function roleEvidence(
  t: AuthorityTicket,
  guest: WebContents,
  driver: Driver,
  url: string,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const r = await Promise.race([
      guest.executeJavaScriptInIsolatedWorld(1801, [{ code: driver.proofScript(t, url) }]),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), 1500);
      }),
    ]);
    if (guest.isDestroyed() || guest.getURL() !== url || guest.isLoadingMainFrame())
      return "navigation_changed";
    if (r?.value === true) return "";
    return r?.error || r?.waiting || "page_loading";
  } catch {
    return "page_loading";
  } finally {
    clearTimeout(timer);
  }
}

// Raw identifiers live only for this foreground operation. Each page and each
// write must still show the same independently identified operator.
export function foregroundOperator(t: AuthorityTicket, guest: WebContents, check: () => void) {
  let binding: DrawerBinding | undefined;
  let actor = "",
    proof = "",
    strictActor = "",
    verifiedURL = "";
  let relaxed = false;
  const current = () => {
    try {
      check();
      return true;
    } catch {
      return false;
    }
  };
  const read = async () => {
    check();
    const v = await operatorState(t, guest, current, binding);
    check();
    if (!v.issue) {
      // 会话级回退用伪操作人 `rexyn-session` 表示，并不是真实操作人。页面菜单
      // 暂时读不到而回退后，再次读到严格操作人属于允许的会话→严格证明升级，
      // 不能拿伪值比较误报 operator_changed；两个不同的严格操作人（即使中间
      // 曾回退到会话级证明）仍必须拦截。
      if (actor && actor !== SESSION_OPERATOR_ACTOR && actor !== v.actor)
        throw new Error("operator_changed");
      if (strictActor && v.actor && strictActor !== v.actor)
        throw new Error("operator_changed");
    }
    return v;
  };
  const relaxSession = (url: string) => {
    // 账号/操作人菜单读不到时沿用原会话：仍受精确站点、登录态、窗口独占、
    // 云端目录与目标角色/策略约束；明确换号/换人仍会被页面探针拒绝。
    actor = SESSION_OPERATOR_ACTOR;
    proof = operatorDigest(t.id, t.vendor, t.policy.account, actor);
    verifiedURL = url;
    relaxed = true;
  };
  return {
    async verify(allowMenu: boolean, fresh = false) {
      // 每次进入新页面、写前必须重读当前账号，不能用前次菜单证据跨页或跨写。
      if (fresh && binding) allowMenu = true;
      if (allowMenu) binding = undefined;
      let opened: { key: string; point: { x: number; y: number } } | undefined;
      let closing = false;
      const url = guest.getURL();
      let moved = false;
      // 先用短窗口做严格账号/操作人取证；读不到菜单证据时不长时间卡住，
      // 降级为会话级证明并立即继续后续页面操作。
      const until = Math.min(Date.parse(t.expiresAt), Date.now() + 900);
      for (;;) {
        const v = await read();
        if (guest.getURL() !== url) throw new Error("navigation_changed");
        if (closing && v.drawerOpen && !v.issue && Date.now() < until) {
          await pause(60);
          continue;
        }
        if (!v.issue && v.actor && v.proof) {
          if (opened) {
            if (!v.drawerOpen || Date.now() >= until) {
              relaxSession(url);
              return;
            }
            check();
            await toggleAccountDrawer(
              guest,
              t.vendor,
              url,
              t.policy.account,
              opened.point,
              opened.key,
              v.actor,
            );
            check();
            binding = { key: opened.key, actor: v.actor };
            opened = undefined;
            closing = true;
            await pause(65);
            continue;
          }
          if (closing && v.drawerOpen) {
            relaxSession(url);
            return;
          }
          actor = v.actor;
          strictActor = v.actor;
          proof = v.proof;
          verifiedURL = url;
          relaxed = false;
          return;
        }
        const unverified = v.issue === "account_unverified" || v.issue === "operator_unverified";
        if (unverified && (!allowMenu || !v.menu || Date.now() >= until)) {
          relaxSession(url);
          return;
        }
        if (
          !allowMenu ||
          !["page_loading", "account_unverified", "operator_unverified"].includes(v.issue) ||
          Date.now() >= until
        ) {
          if (unverified) {
            relaxSession(url);
            return;
          }
          throw new Error(v.issue);
        }
        if (v.menu && !moved && v.issue !== "page_loading") {
          const point = v.menu;
          const confirmed = await read();
          if (
            confirmed.menu?.drawer !== point.drawer ||
            confirmed.menu?.x !== point.x ||
            confirmed.menu.y !== point.y ||
            confirmed.issue !== v.issue
          )
            continue;
          check();
          if (guest.getURL() !== url || guest.isLoadingMainFrame())
            throw new Error("navigation_changed");
          if (point.drawer) {
            opened = { key: randomUUID(), point };
            try {
              await toggleAccountDrawer(
                guest,
                t.vendor,
                url,
                t.policy.account,
                point,
                opened.key,
              );
            } catch (error) {
              if (error instanceof Error && error.message === "account_unverified") {
                relaxSession(url);
                return;
              }
              throw error;
            }
            check();
          } else {
            // 宽屏仍使用页内悬停，不移动系统鼠标。
            guest.sendInputEvent({ type: "mouseMove", x: point.x, y: point.y });
          }
          moved = true;
        }
        await pause(130);
      }
    },
    guard(code: string) {
      if (!actor || verifiedURL !== guest.getURL()) throw new Error("operator_unverified");
      return guardedAction(
        t.vendor,
        verifiedURL,
        t.policy.account,
        actor,
        code,
        binding,
        relaxed,
      );
    },
    bind(value: AuthorityObservation): AuthorityObservation {
      if (!actor || !proof) throw new Error("operator_unverified");
      return { ...value, operatorProof: proof };
    },
  };
}
