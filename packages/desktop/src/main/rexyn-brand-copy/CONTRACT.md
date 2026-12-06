# 品牌文案

RexynDesktop 里一切**用户可见**文案不再出现旧品牌 `ZCode`，统一为 `RexynDesktop`。

替换边界（改了会坏，必须保留原样）：

- `ZCode Protocol/1` 协议头
- `zcode-*` 标识符、`@zcode/*` 包路径、`zcode.` 域名
- 用户代理里的 `... ZCode/1.0` 片段（服务端可能依赖）
- 内部日志与注释

当前受本约束的两处实现：

- `packages/desktop/src/main/windowsCuaOperationIndicatorContent.ts`（"正在操作电脑"提示）
- `packages/ui/src/v4/officeSuggestedPrompts.ts`（建议提示词）

其余界面文案已在 `chore(brand)` 一次性替换；新增文案时不要再写死旧品牌名。
