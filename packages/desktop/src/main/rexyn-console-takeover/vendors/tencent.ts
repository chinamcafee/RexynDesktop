import type { IdentityRules } from "./identityRules.js";

export const tencentIdentity: IdentityRules = {
  vendor: "tencent",
  busy: ".app-cam-loading,.tea-loading",
  origins: ["https://console.cloud.tencent.com"],
  // 微信登录会停留在转发、回调或二次验证页。只按精确路径交还本人，不能当作 CAM 操作页。
  login: [
    "https://cloud.tencent.com/login",
    "https://cloud.tencent.com/login/forward",
    "https://cloud.tencent.com/login/callback",
    "https://cloud.tencent.com/login/verify",
  ],
  areas: ".qc-header-nav,.topnav-user,.tc-user-info,.app-cam-account,.sdk-nav-v2-nav-user-info",
  menu: ".qc-header-nav .sdk-nav-v2-nav-user-info .sdk-nav-v2-nav-user-info-account-avatar,.topnav-user,.tc-user-info",
  portal:
    ".sdk-menus-dropdown__overlay,.sdk-nav-v2-user-info,.sdk-nav-v2-nav-user-info-account-popup",
  identifier: String.raw`[1-9]\d{4,31}`,
  tenantLabels: String.raw`(?:所属|主)?[账帐][号户]\s*(?:ID|UIN)|(?:owner|root|parent)\s*(?:account\s*)?(?:id|uin)|account\s*id`,
  actorLabels: String.raw`(?:子用户|子账号|登录用户|当前用户|当前身份|操作人|sub[- ]?user|user)\s*(?:ID|UIN)`,
  rootBadge: String.raw`(?:主[账帐][号户]|root\s*account|main\s*account)(?!\s*(?:id|uin)\b)`,
  memberBadge: String.raw`子用户|子[账帐]号|sub[- ]?user|协作者|联合身份|角色登录`,
  tenantAttrs: ["data-account-id", "data-owner-uin", "data-uin"],
  actorAttrs: ["data-user-id", "data-user-uin", "data-principal-id", "data-current-uin"],
  challenge: "请扫码登录|登录验证|请输入验证码|完成安全验证|二次身份验证|微信扫码验证",
  denied: "无权限|权限不足|没有权限|未被授权|访问被拒|UnauthorizedOperation",
};
