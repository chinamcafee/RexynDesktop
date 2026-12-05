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
    title: "回填用户提供的验证码，完成密钥创建",
  },
  {
    id: "restrict-bootstrap",
    action: "click",
    title: "确认引导用户除 AssumeRole 外没有任何权限（发现多余权限就删）",
    verify: "bootstrap-restricted",
  },
  {
    id: "verify-assume-role",
    action: "read",
    title: "验证换票：用引导凭据 AssumeRole 一次，确认拿到的是角色身份",
    verify: "assume-role-works",
  },
];

export const aliyunIdentityWorkflow: IdentityWorkflow = {
  vendorId: "aliyun",
  identityVocabulary: {
    role: "RAM 角色",
    user: "RAM 用户",
    assumeEntry: "sts:AssumeRole",
  },
  steps: SHARED_STEPS,
};

export const tencentIdentityWorkflow: IdentityWorkflow = {
  vendorId: "tencent",
  identityVocabulary: {
    role: "CAM 角色",
    user: "CAM 子用户",
    assumeEntry: "sts:AssumeRole",
  },
  steps: SHARED_STEPS,
};

export function workflowFor(vendorId: string): IdentityWorkflow | undefined {
  if (vendorId === "aliyun") return aliyunIdentityWorkflow;
  if (vendorId === "tencent") return tencentIdentityWorkflow;
  return undefined;
}
