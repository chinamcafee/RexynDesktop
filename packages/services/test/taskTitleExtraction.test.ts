import { describe, expect, it } from "vitest";
import {
  buildTaskTitleMessages,
  fallbackTaskTitle,
  parseGeneratedTaskTitle,
  prepareTaskPromptForTitle,
  resolveTaskTitleSelection,
} from "../src/zcode-agent/zcodeTaskIndexSyncer.js";

describe("prepareTaskPromptForTitle", () => {
  it("剥掉开头固定的【对话约定】规则块，只留下真正的任务正文", () => {
    const raw = [
      "【对话约定】",
      "- 全程简体中文：你的每一段说明都用中文。",
      "- 不可逆选择不许默认：资源命名、可用区先等确认。",
      "",
      "请在本会话自动完成 kkRepo 制品源交付。",
      "1. 先核对原项目和环境。",
    ].join("\n");
    const body = prepareTaskPromptForTitle(raw);
    expect(body.startsWith("请在本会话自动完成")).toBe(true);
    expect(body).not.toContain("全程简体中文");
    expect(body).toContain("1. 先核对原项目和环境。");
  });

  it("没有规则条目的普通消息保持原样，纯规则消息不丢内容", () => {
    expect(prepareTaskPromptForTitle("帮我修复登录页的重试问题")).toBe(
      "帮我修复登录页的重试问题",
    );
    const onlyRules = "【对话约定】\n- 规则一\n- 规则二";
    expect(prepareTaskPromptForTitle(onlyRules)).toBe(onlyRules);
  });

  it("超长正文限制在可接受上下文内并保留任务开头", () => {
    const body = `修复部署脚本${"很长的说明".repeat(2_000)}`;
    const prepared = prepareTaskPromptForTitle(body);
    expect(prepared.length).toBeLessThanOrEqual(4_010);
    expect(prepared.startsWith("修复部署脚本")).toBe(true);
  });
});

describe("parseGeneratedTaskTitle", () => {
  it("解析 JSON、markdown fence、带思考段落的输出", () => {
    expect(parseGeneratedTaskTitle('{"title":"部署 kkRepo 并归档凭据"}')).toBe(
      "部署 kkRepo 并归档凭据",
    );
    expect(parseGeneratedTaskTitle('```json\n{"title":"修复登录重试"}\n```')).toBe("修复登录重试");
    expect(parseGeneratedTaskTitle('\u003cthinking\u003e先想想\u003c/thinking\u003e\n{"title":"提取任务标题"}')).toBe(
      "提取任务标题",
    );
    expect(parseGeneratedTaskTitle("标题：部署 kkRepo。")).toBe("部署 kkRepo");
    expect(parseGeneratedTaskTitle('"修复构建脚本"')).toBe("修复构建脚本");
  });

  it("空响应或无效内容返回 null，过长标题被截断", () => {
    expect(parseGeneratedTaskTitle("")).toBeNull();
    expect(parseGeneratedTaskTitle("   ")).toBeNull();
    expect(parseGeneratedTaskTitle("测试")).toBe("测试");
    const long = parseGeneratedTaskTitle("一".repeat(80));
    expect(long?.endsWith("…")).toBe(true);
    expect(Array.from(long ?? "").length).toBeLessThanOrEqual(48);
  });
});

describe("buildTaskTitleMessages / fallbackTaskTitle", () => {
  it("标题请求带 system 规则和首条用户素材", () => {
    const messages = buildTaskTitleMessages("修复构建脚本");
    expect(messages[0].role).toBe("system");
    expect(messages[1]).toEqual({
      role: "user",
      content: expect.stringContaining("修复构建脚本"),
    });
  });

  it("模型失败时的兜底取第一句并限长", () => {
    expect(fallbackTaskTitle("请在本会话自动完成 kkRepo 制品源交付。步骤一……")).toBe(
      "请在本会话自动完成 kkRepo 制品源交付",
    );
    expect(fallbackTaskTitle("\n\n- 检查日志并修复超时问题。")).toBe("检查日志并修复超时问题");
    expect(fallbackTaskTitle("")).toBeNull();
  });
});

describe("resolveTaskTitleSelection", () => {
  it("必需档位的模型补上该模型支持的最低档位，不继承会话高档位", () => {
    const selection = resolveTaskTitleSelection(
      {
        providerId: "deepseek",
        modelId: "deepseek-flash",
        options: { reasoningLevel: "max" },
      },
      {
        model: {
          available: [
            {
              ref: { providerId: "deepseek", modelId: "deepseek-flash" },
              reasoning: {
                levels: [{ value: "low" }, { value: "medium" }, { value: "high" }],
                defaultLevel: "high",
              },
            },
          ],
        },
      },
    );
    expect(selection).toEqual({
      providerId: "deepseek",
      modelId: "deepseek-flash",
      options: { reasoningLevel: "low" },
    });
  });

  it("模型无档位配置时使用会话当前档位，再没有就不带 options", () => {
    expect(
      resolveTaskTitleSelection(
        { providerId: "p", modelId: "m" },
        { thoughtLevel: { enabled: true, current: "medium", available: [] } },
      ),
    ).toEqual({ providerId: "p", modelId: "m", options: { reasoningLevel: "medium" } });
    expect(resolveTaskTitleSelection({ providerId: "p", modelId: "m" })).toEqual({
      providerId: "p",
      modelId: "m",
    });
  });
});
