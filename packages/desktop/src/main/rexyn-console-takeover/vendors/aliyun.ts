import type { IdentityRules } from "./identityRules.js";
export const aliyunIdentity: IdentityRules = {
  vendor: "aliyun",
  origins: [
    "https://ram.console.aliyun.com",
    "https://home.console.aliyun.com",
    "https://ecs.console.aliyun.com",
    "https://vpc.console.aliyun.com",
  ],
  login: [
    "https://signin.aliyun.com/login.htm",
    "https://account.aliyun.com/login/login.htm",
    "https://ram.aliyun.com/login.htm",
  ],
  areas: "[data-role=account-info],[data-testid=account-center],.aliyun-console-topbar",
  menu: "[aria-label='账号中心'],[data-role='account-trigger']",
  identifier: String.raw`[1-9]\d{4,31}`,
  tenantLabels: String.raw`(?:所属|主)?[账帐]号\s*(?:UID|ID)|阿里云账号\s*UID|account\s*(?:uid|id)`,
  actorLabels: String.raw`(?:RAM\s*用户|登录用户|当前用户|ram\s*user|user)\s*(?:UID|ID)`,
  rootBadge: String.raw`(?:主[账帐]号|阿里云账号|root\s*account)(?!\s*(?:id|uid)\b)`,
  memberBadge: String.raw`RAM\s*(?:用户|角色|user|role)|子[账帐]号|联合身份`,
  tenantAttrs: ["data-account-id", "data-account-uid", "data-owner-uid"],
  actorAttrs: ["data-user-id", "data-ram-user-id", "data-principal-id"],
  challenge: "扫码登录|安全验证|身份验证|多因素认证|二次验证",
  verify: "安全验证|身份验证|多因素认证|二次验证",
  denied: "无权限|权限不足|没有权限|访问被拒|未授权|Forbidden.RAM",
};
