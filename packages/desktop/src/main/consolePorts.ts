import type { ControlledView } from "./browserView/browserCommandTypes.js";
import { executeBrowserCommandOnView } from "./browserView/browserCommandExecutor.js";
import type { BrowserStepDriver, ComputerStepDriver } from "./consoleStepRunner.js";
import { browserCommandSchema, type BrowserCommand } from "@zcode/shared";

/**
 * 装配层的真实端口实现。
 *
 * 浏览器端口：复用既有的浏览器命令执行器（受控视图 + CDP），
 * 这一步不需要新写任何页面操作逻辑——运行器要的 just 是"跑一条命令、告诉我成没成"。
 *
 * 电脑端口：坐标级输入。先走浏览器通道内的 坐标点击与聚焦输入，
 * 因为它作用在同一个受控视图上、不抢系统焦点；只有调用方显式给了 OS 级实现时才用 OS CU。
 */

type StepMethod = Parameters<BrowserStepDriver["run"]>[0];

function toBrowserCommand(input: StepMethod): BrowserCommand {
  switch (input.method) {
    case "navigate":
      return { method: "navigate", url: input.url ?? "" };
    case "click":
      return { method: "click", ref: input.ref ?? "" };
    case "type":
      return { method: "type", ref: input.ref ?? "", text: input.text ?? "" };
    case "press":
      return { method: "press", key: input.key ?? "" };
    case "select":
      return { method: "select", ref: input.ref ?? "", values: [input.value ?? ""] };
    case "screenshot":
      return { method: "screenshot" };
    case "snapshot":
      return { method: "snapshot" };

  }
}

/** 把受控视图包成运行器要的浏览器端口。 */
export function createBrowserStepDriver(view: ControlledView): BrowserStepDriver {
  return {
    async run(input) {
      const command = browserCommandSchema.safeParse(toBrowserCommand(input));
      if (!command.success) return { ok: false, error: { code: "execution_error", message: "控制台参数无效" } };
      const result = await executeBrowserCommandOnView(view, command.data);
      return {
        ok: result.ok === true,
        ...(result.error
          ? { error: { code: String(result.error.code), message: result.error.message } }
          : {}),
      };
    },
  };
}

/**
 * 浏览器内的坐标级兜底：用 CUA 命令作用在同一个受控视图上。
 *
 * 为什么优先用它而不是系统级 CUA：webview 是 Chromium 自己画的，
 * 系统级点击要经过窗口命中测试，多一层不确定性；而 坐标点击直接把事件送进页面。
 * 系统级 CUA 只在"对话框不在页面里"（原生弹窗、系统面板）时才需要。
 */
export function createInPageComputerDriver(view: ControlledView): ComputerStepDriver {
  return {
    async click(point) {
      const result = await executeBrowserCommandOnView(view, {
        method: "click",
        x: point.x,
        y: point.y,
      });
      if (!result.ok) throw new Error(result.error?.message ?? "click failed");
    },
    async typeText(text) {
      const result = await executeBrowserCommandOnView(view, { method: "type", text });
      if (!result.ok) throw new Error(result.error?.message ?? "type failed");
    },
    async pressKey(keys) {
      const result = await executeBrowserCommandOnView(view, {
        method: "cuaKeypress",
        keys,
      });
      if (!result.ok) throw new Error(result.error?.message ?? "cuaKeypress failed");
    },
  };
}

/**
 * 系统级 CUA 端口。只在调用方确实实现了这三件事时使用（原生对话框场景）。
 * 没有实现就别传，运行器会明确说"兜不了底，要人"。
 */
export interface OsComputerControls {
  click(point: { x: number; y: number }): Promise<void>;
  typeText(text: string): Promise<void>;
}

export function createOsComputerDriver(controls: OsComputerControls): ComputerStepDriver {
  return {
    click: (point) => controls.click(point),
    typeText: (text) => controls.typeText(text),
  };
}
