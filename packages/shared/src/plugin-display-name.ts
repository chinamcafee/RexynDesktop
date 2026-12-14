import { REXYN_DESKTOP_DISPLAY_NAME } from "./desktopMenu.js";
import {
  isPublicStoreMarketplaceId,
  ZCODE_OFFICIAL_PLUGIN_MARKETPLACE_ID,
} from "./plugin-marketplaces.js";
import type { ZCodePluginStoreListing } from "./zcode-protocol/index.js";

const CANONICAL_PLUGIN_NAME_ACRONYMS: Readonly<Record<string, string>> = {
  aws: "AWS",
  mcp: "MCP",
  zcode: REXYN_DESKTOP_DISPLAY_NAME,
};

// 安装升级后旧目录和 CDN 仍可能返回旧品牌。只改官方目录的展示副本，不改插件标识、地址和第三方文案。
export function formatOfficialPluginCopy(marketplace: string | undefined, text: string): string {
  if (!marketplace || !isPublicStoreMarketplaceId(marketplace)) return text;
  return text.replace(
    /(?<![a-z0-9_@./-])z[ \u00a0]*code(?![a-z0-9_/@-]|\.[a-z0-9]|:\/\/)/giu,
    REXYN_DESKTOP_DISPLAY_NAME,
  );
}

// 部分内置清单把上游产品名放在作者栏。该栏显示发行来源，不能改写真实作者或插件清单。
export function resolvePluginAttribution(marketplace: string, author: string) {
  const source =
    isPublicStoreMarketplaceId(marketplace) && /^z[ \u00a0]*code$/iu.test(author.trim());
  return { source, text: source ? REXYN_DESKTOP_DISPLAY_NAME : author };
}

/** listing 的多语言字段先精确匹配，再按语言前缀兜底。 */
export function resolveLocalizedText(
  locale: string,
  base: string | undefined,
  i18n: Record<string, string> | undefined,
): string | undefined {
  if (i18n) {
    const exact = i18n[locale];
    if (exact) return exact;
    const language = locale.split("-")[0];
    if (language) {
      const match = Object.entries(i18n).find(([key]) => key.split("-")[0] === language);
      if (match?.[1]) return match[1];
    }
  }
  return base;
}

export function formatCanonicalPluginName(name: string, locale: string): string {
  return name
    .trim()
    .split(/[-_]+/u)
    .filter(Boolean)
    .map(
      (part) =>
        CANONICAL_PLUGIN_NAME_ACRONYMS[part.toLowerCase()] ??
        `${part.charAt(0).toLocaleUpperCase(locale)}${part.slice(1)}`,
    )
    .join(" ");
}

/**
 * 用户可见插件名称只信任与完整 Plugin ID 关联的 listing；缺失时才回退到 canonical slug。
 * 不按裸 manifest name 猜测官方产品名，避免同名 marketplace 插件互相覆盖。
 */
export function resolvePluginDisplayName(
  plugin: { name: string; id?: string; marketplace?: string; listing?: ZCodePluginStoreListing },
  locale: string,
): string {
  const label = resolveLocalizedText(
    locale,
    plugin.listing?.displayName,
    plugin.listing?.displayNameI18n,
  );
  if (!label) return formatCanonicalPluginName(plugin.name, locale);
  const officialId = ZCODE_OFFICIAL_PLUGIN_MARKETPLACE_ID;
  const marketplace =
    plugin.marketplace ?? (plugin.id?.endsWith("@" + officialId) ? officialId : undefined);
  return formatOfficialPluginCopy(marketplace, label);
}
