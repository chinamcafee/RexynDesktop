/** 品牌文案契约：界面文案里的品牌名只能来自这里，不再散落硬编码。 */
export interface RexynBrandCopyContract {
  /** 外部品牌词，必须替换为 RexynDesktop 之后才能出现在界面文案里。 */
  readonly legacyBrand: "ZCode" | "Z Code" | "zcode";
  /** 界面使用的品牌名。 */
  readonly brand: "RexynDesktop";
}
