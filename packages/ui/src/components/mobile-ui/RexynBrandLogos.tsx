import type { SVGProps } from "react";
import { cn } from "@/components/lib/utils.js";

/** 品牌 R 字形的外轮廓与内负空间，统一使用 evenodd 形成镂空。 */
export const REXYN_GLYPH_PATH =
  "M286 262 H566 C676 262 748 332 748 446 C748 526 714 582 648 612 L760 760 H600 L488 612 H406 V760 H286 Z M406 382 H536 L596 448 L536 512 H406 Z";

/** REXYN 字标在 Helvetica Bold 轮廓上的归一化路径。 */
export const REXYN_WORDMARK_PATH =
  "M782 -578H464V0H163V-1474H886Q1041 -1471 1124.5 -1436.0Q1208 -1401 1266 -1333Q1314 -1277 1342.0 -1209.0Q1370 -1141 1370 -1054Q1370 -949 1317.0 -847.5Q1264 -746 1142 -704Q1244 -663 1286.5 -587.5Q1329 -512 1329 -357V-258Q1329 -157 1337 -121Q1349 -64 1393 -37V0H1054Q1040 -49 1034 -79Q1022 -141 1021 -206L1019 -343Q1017 -484 967.5 -531.0Q918 -578 782 -578ZM969 -846Q1061 -888 1061 -1012Q1061 -1146 972 -1192Q922 -1218 822 -1218H464V-822H813Q917 -822 969 -846Z M2811 -644H2095V-265H2911V0H1794V-1474H2875V-1213H2095V-900H2811Z M4486 0H4112L3832 -502L3536 0H3178L3652 -751L3201 -1474H3569L3832 -995L4102 -1474H4458L4007 -763Z M6007 -1474 5514 -554V0H5206V-554L4696 -1474H5059L5365 -832L5658 -1474Z M7525 0H7217L6615 -1047V0H6328V-1474H6651L7238 -445V-1474H7525Z";

export interface RexynGlyphProps extends SVGProps<SVGSVGElement> {
  animated?: boolean;
}

/** 纯 R 字形，用于标题栏、启动页和分享卡等已有自绘底座的场景。 */
export function RexynGlyph({ className, animated = false, ...props }: RexynGlyphProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="262 248 490 514"
      fill="none"
      className={cn("shrink-0 text-current", className)}
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {animated ? (
        <animate
          attributeName="opacity"
          begin="3s"
          dur="1.8s"
          repeatCount="indefinite"
          values="1;0.4;1"
        />
      ) : null}
      <path fill="currentColor" fillRule="evenodd" clipRule="evenodd" d={REXYN_GLYPH_PATH} />
    </svg>
  );
}

/** Rexyn 字标，用于需要独立品牌字样的分享/宣传卡。 */
export function RexynWordmark({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 7402 1514"
      fill="none"
      className={cn("shrink-0 text-current", className)}
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <g transform="translate(-143 1494)" fill="currentColor">
        <path d={REXYN_WORDMARK_PATH} />
      </g>
    </svg>
  );
}
