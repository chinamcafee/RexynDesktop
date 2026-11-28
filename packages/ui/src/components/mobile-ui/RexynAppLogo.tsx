import type { RexynAppLogoProps } from "@/components/mobile-ui/contract.js";
import { RexynGlyph } from "@/components/mobile-ui/RexynBrandLogos.js";
import { cn } from "@/components/lib/utils.js";

/**
 * 桌面端与移动远控共用的 Rexyn 应用图标：黑底圆角方块 + 白色 R 字形。
 * 装饰性徽标，调用方负责在旁边给出可读品牌文字。
 */
export function RexynAppLogo({ className }: RexynAppLogoProps) {
  return (
    <span
      aria-hidden="true"
      data-app-logo="rexyn"
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center rounded-[22%] bg-[linear-gradient(180deg,#000000_0%,#151718_100%)] text-white ring-1 ring-white/10",
        className,
      )}
    >
      <RexynGlyph className="w-[62%]" />
    </span>
  );
}
