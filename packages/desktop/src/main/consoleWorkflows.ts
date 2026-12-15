import type { ConsoleAction } from "./consoleTakeoverPolicy.js";

/**
 * 建子身份的流程定义。
 *
 * 这里是"做什么、按什么顺序做"，不是"点哪个 CSS 选择器"——选择器随控制台改版而变，
 * 顺序与安全约束不该跟着变。执行时由控制台驱动的快照/定位把语义步骤解析成具体元素。
 *
 * 安全约束写在结构里，不靠执行者自觉：
 *   1. 必须是「建角色 → 绑最小策略 → 建引导用户 → 给引导用户只授 AssumeRole」
 *   2. 最后一步必须是"验证换票"，没验证过就不算接管成功
 *   3. 提权入口（能改身份的那把钥匙）在建完后必须收窄或删除
 */

export interface WorkflowStep {
  id: string;
  /** 语义动作，执行器按通道策略跑。 */
  action: ConsoleAction;
  /** 给人看的说明；也是执行器找不到元素时唯一的线索。 */
  title: string;
  /** 该步骤失败时是否可以跳过（只有"非关键"步骤才允许）。 */
  optional?: boolean;
  /** 该步骤之后必须完成的校验点。 */
  verify?: "role-exists" | "policy-attached" | "bootstrap-restricted" | "assume-role-works";
}

export interface IdentityWorkflow {
  vendorId: string;
  /** 该云对"角色"的叫法与入口，写清楚才有可迁移性。 */
  identityVocabulary: { role: string; user: string; assumeEntry: string };
  steps: WorkflowStep[];
}

const SHARED_STEPS: WorkflowStep[] = [
  {
    id: "open-identity",
    action: "navigate",
    title: "打开身份与访问控制台",
    verify: undefined,
  },
  {
    id: "create-role",
    action: "click",
    title: "创建角色（不是用户：角色本身没有密钥）",
    verify: "role-exists",
  },
  {
    id: "attach-policy",
    action: "click",
    title: "给角色绑定最小权限策略（只读起步，采购写权限按需再加）",
    verify: "policy-attached",
  },
  {
    id: "create-bootstrap-user",
    action: "click",
    title: "创建引导用户：只用于换取临时凭证",
  },
  {
    id: "grant-assume-only",
    action: "click",
    title: "给引导用户只授「扮演角色」这一条策略",
    verify: "bootstrap-restricted",
  },
  {
    id: "create-bootstrap-key",
    action: "sms-send",
    title: "创建引导用户的访问密钥（会触发短信验证码）",
  },
  {
    id: "fill-bootstrap-key",
    action: "sms-fill",
    title: "等待本人在控制台完成验证",
  },
  {
    id: "restrict-bootstrap",
    action: "click",
    title: "确认引导用户只保留换票权限，额外权限须单独核准后处理",
    verify: "bootstrap-restricted",
  },
  {
    id: "verify-assume-role",
    action: "read",
    title: "验证换票：用引导凭据 AssumeRole 一次，确认拿到的是角色身份",
    verify: "assume-role-works",
  },
];

/** Vocabulary is supplied by the registered capability, never by vendor-name branches here. */
export function workflowFor(
  vendorId: string,
  vocabulary: Readonly<Record<string, IdentityWorkflow["identityVocabulary"]>>,
): IdentityWorkflow | undefined {
  if (!Object.hasOwn(vocabulary, vendorId)) return;
  const value = vocabulary[vendorId];
  if (!value?.role || !value.user || !value.assumeEntry) return;
  return {
    vendorId,
    identityVocabulary: { ...value },
    steps: SHARED_STEPS.map((step) => ({ ...step })),
  };
}

export interface ReviewTicket {
  job: string;
  version: number;
  digest: string;
  id: string;
  step: string;
  expiresAt: string;
  vendor: string;
  identity: string;
  region: string;
  session: string;
  start: string;
  login?: string;
  target: string;
  label: string;
  account: string;
  subject: string;
}

function trustedURL(raw: string): URL | undefined {
  try {
    const u = new URL(raw);
    if (
      u.protocol !== "https:" ||
      u.port ||
      u.username ||
      u.password ||
      u.search ||
      u.hash ||
      u.href !== raw
    )
      return;
    return u;
  } catch {
    return;
  }
}
export function parseReviewTicket(input: unknown): ReviewTicket | undefined {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return;
  const v = input as Record<string, unknown>;
  const components = [
    "id",
    "job",
    "step",
    "vendor",
    "identity",
    "region",
    "account",
    "subject",
  ] as const;
  for (const key of components) {
    const value = v[key];
    if (typeof value !== "string" || !/^[\w:@.-]{1,128}$/.test(value)) return;
  }
  if (
    Object.keys(v).length !== (Object.hasOwn(v, "login") ? 16 : 15) ||
    !Number.isSafeInteger(v.version) ||
    Number(v.version) <= 0 ||
    typeof v.session !== "string" ||
    !/^[\w:@.-]{0,180}$/.test(v.session) ||
    typeof v.digest !== "string" ||
    !/^[\da-f]{64}$/.test(v.digest) ||
    typeof v.label !== "string" ||
    v.label.length > 80 ||
    !v.label.trim() ||
    typeof v.start !== "string" ||
    typeof v.target !== "string" ||
    typeof v.expiresAt !== "string"
  )
    return;
  const ttl = Date.parse(v.expiresAt) - Date.now();
  const start = trustedURL(v.start);
  const target = trustedURL(v.target);
  if (Object.hasOwn(v, "login")) {
    const login = typeof v.login === "string" ? trustedURL(v.login) : undefined;
    if (!login || login.pathname === "/" || v.login === v.start || v.login === v.target) return;
  }
  if (
    !start ||
    !target ||
    target.origin !== start.origin ||
    start.href === target.href ||
    !(ttl > 0 && ttl <= 75000)
  )
    return;
  return input as ReviewTicket;
}

// 站点相同只能作为屏幕就绪线索，身份及权限仍由 Bridge 验证。
export function consoleLocation(
  start: string,
  raw: string,
  login?: string,
): "same" | "login" | "other" {
  try {
    const base = new URL(start);
    const u = new URL(raw);
    if (
      base.protocol !== "https:" ||
      base.port ||
      base.username ||
      base.password ||
      u.protocol !== "https:" ||
      u.username ||
      u.password
    )
      return "other";
    // 受信登录站点可能与控制台不同源。仅识别精确路径并交还本人，不允许读取或操作登录页。
    const entry = login ? trustedURL(login) : undefined;
    if (entry && u.origin === entry.origin && u.pathname === entry.pathname) return "login";
    if (u.origin !== base.origin) return "other";
    const path = decodeURIComponent(u.pathname + u.hash);
    return /(?:^|[/#._-])(?:login|sign[-_]?in|passport|sso|mfa)(?:$|[/?._-])/i.test(path)
      ? "login"
      : "same";
  } catch {
    return "other";
  }
}

// 主进程持有的通道不可经渲染层签名。先拒绝非规范路径，避免两端解析差异。
export function mainProcessOnly(path: string): boolean {
  const raw = path.split("?")[0] ?? "";
  try {
    const route = decodeURIComponent(raw);
    return (
      route.startsWith("/api/v2/access/power") ||
      route.startsWith("/api/v2/access/workspace/console") ||
      /(?:^|\/)\.{1,2}(?:\/|$)|[\\?#%]|\/\//u.test(route) ||
      [...route].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)
    );
  } catch {
    return true;
  }
}
