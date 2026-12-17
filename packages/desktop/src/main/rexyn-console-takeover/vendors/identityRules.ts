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
  denied: string;
}
