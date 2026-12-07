/** 环境标签的唯一映射：面板、身份页、绑定弹窗共用。 */
export const ENVIRONMENT_LABELS: Record<string, string> = {
  dev: "开发环境",
  test: "测试环境",
  staging: "预正式环境",
  prod: "正式环境",
};

export const ENVIRONMENT_ORDER = ["dev", "test", "staging", "prod"] as const;

export function environmentLabel(value: string | undefined): string {
  if (!value) return "环境未标定";
  return ENVIRONMENT_LABELS[value] ?? value;
}

/** 环境标签的视觉语气：正式环境用警示色，开发/测试用中性色。 */
export function environmentTone(value: string | undefined): string {
  switch (value) {
    case "prod":
      return "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-400";
    case "staging":
      return "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400";
    case "test":
      return "border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-400";
    case "dev":
      return "border-border bg-background text-foreground-subtle";
    default:
      return "border-dashed border-border bg-background text-foreground-subtle";
  }
}
