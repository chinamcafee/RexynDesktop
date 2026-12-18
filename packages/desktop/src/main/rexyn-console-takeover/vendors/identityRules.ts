// 只允许内置厂商代码声明站点、语义和补充选择器。票据或页面不能传入脚本。
export interface IdentityRules {
  vendor: string;
  origins: string[];
  login: string[];
  areas: string;
  menu: string;
  busy?: string;
  portal?: string;
  drawer?: {
    width: number;
    toggle: string;
    panel: string;
    badge: string;
    field: string;
  };
  identifier: string;
  tenantLabels: string;
  actorLabels: string;
  rootBadge: string;
  memberBadge: string;
  tenantAttrs: string[];
  actorAttrs: string[];
  challenge: string;
  /** 控制台内的安全验证（图形码/滑块/短信二次验证）文案；与登录提示分开识别。 */
  verify?: string;
  denied: string;
}
