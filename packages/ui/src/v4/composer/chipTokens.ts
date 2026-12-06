import { REXYN_TOOL_CATALOG } from "@/rexyn/toolCatalog.js";

/**
 * 从预填文本里推导「哪些词应该渲染成 chip」。
 *
 * 之前的做法是：调用方逐条把工具名传进来，编辑器只识别这些名字。
 * 结果是提示词里提到了工具、但调用方忘了写进清单时，那一段就退化成纯文本——
 * 每新增一条提示词都要重新记得这件事，遗漏是必然的。
 *
 * 这里改成按规则推导，调用方传的清单只是"补充"，不再是"全部"：
 *
 *   1. 目录已知工具：出现在文本里就成 chip（工具目录是唯一事实源）；
 *   2. 命名约定：rexyn_* 与 mcp__<server>__<tool> 即使还没进目录也成 chip，
 *      新工具落地当天就是对的，不需要同步改任何数组；
 *   3. 调用方显式声明的名字（例如内置工具 Bash/Read 这类不在 Rexyn 目录里的）。
 *
 * 刻意不把任意 snake_case 都当 chip：vendor_id、dependency_required 这些是
 * 字段名与状态值，chip 化只会让正文更难读。它们该由各自的注册表来加规则，
 * 不该在这里靠"看起来像代码"来猜。
 */

const CATALOG_TOOL_NAMES: readonly string[] = REXYN_TOOL_CATALOG.map((tool) => tool.name);

/** 工具名的形态约定：新增工具只要遵守它，就自动被识别。 */
const GENERIC_TOOL_PATTERNS: readonly RegExp[] = [
  /\brexyn_[a-z0-9_]+/g,
  /\bmcp__[a-z0-9_]+__[a-z0-9_]+\b/g,
];

export interface ToolTokenSources {
  /** 调用方显式声明的工具名（可为空）。 */
  declared?: readonly string[];
}

/**
 * 返回文本中应被识别为「工具」的词。
 * 顺序按长度降序，供上层构造正则交替式时避免短名吞掉长名。
 */
export function resolveToolTokens(text: string, sources: ToolTokenSources = {}): string[] {
  if (!text) return [];
  const found = new Set<string>();

  for (const name of sources.declared ?? []) {
    const trimmed = name.trim();
    if (trimmed && text.includes(trimmed)) found.add(trimmed);
  }

  for (const name of CATALOG_TOOL_NAMES) {
    if (text.includes(name)) found.add(name);
  }

  for (const pattern of GENERIC_TOOL_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      found.add(match[0]);
    }
  }

  return [...found].sort((left, right) => right.length - left.length);
}
