import type { IdentityRules } from "./identityRules.js";
export const volcengineIdentity: IdentityRules = {
  vendor: "volcengine",
  origins: ["https://console.volcengine.com"],
  login: ["https://console.volcengine.com/auth/login", "https://account.volcengine.com/login"],
  areas: "[data-role=iam-account],[data-testid=user-menu],.volc-console-header",
  menu: "[aria-label='用户信息'],[data-role='iam-account-menu']",
  identifier: String.raw`[1-9]\d{4,31}`,
  tenantLabels: String.raw`(?:主|所属)?[账帐][号户]\s*(?:ID|UID)|account\s*id`,
  actorLabels: String.raw`(?:IAM\s*用户|登录用户|子用户|当前用户|IAM\s*user|user)\s*(?:ID|UID)`,
  rootBadge: String.raw`(?:主[账帐][号户]|root\s*account)(?!\s*(?:id|uid)\b)`,
  memberBadge: String.raw`IAM\s*(?:用户|角色|user|role)|子用户|子[账帐]号|联合身份`,
  tenantAttrs: ["data-account-id", "data-owner-id"],
  actorAttrs: ["data-user-id", "data-iam-user-id", "data-principal-id"],
  challenge: "扫码登录|安全验证|多因素认证|登录验证",
  verify: "安全验证|多因素认证|登录验证",
  denied: "无权限|权限不足|没有权限|访问被拒|未授权|AccessDenied.Action",
};
