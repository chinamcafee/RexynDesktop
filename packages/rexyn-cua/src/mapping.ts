export type ToolCall = {
  tool: string;
  arguments: Record<string, unknown>;
  unsupported?: false;
};

export type UnsupportedToolCall = {
  tool: "";
  arguments: Record<string, unknown>;
  unsupported: true;
  reason: string;
};

const CLICK_COUNTS: Record<string, { button: string; count: number }> = {
  left_click: { button: "left", count: 1 },
  double_click: { button: "left", count: 2 },
  triple_click: { button: "left", count: 3 },
  right_click: { button: "right", count: 1 },
  middle_click: { button: "middle", count: 1 },
};

function targetArgs(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of ["x", "y", "element_token", "element", "element_index", "capture_id", "window_id", "pid", "app", "app_ref"]) {
    if (input[key] !== undefined) out[key] = input[key];
  }
  if (out.element_token === undefined && out.element !== undefined) {
    out.element_token = out.element;
    delete out.element;
  }
  return out;
}

// cua-driver's click/drag/scroll contract uses a typed target plus an explicit
// delivery mode. Earlier flat x/y/clipboard-style payloads are rejected by the
// current driver, so build the canonical shape here.
function actionTarget(input: Record<string, unknown>): Record<string, unknown> {
  if (input.target && typeof input.target === "object") return input.target as Record<string, unknown>;
  if (input.window_id !== undefined && input.pid !== undefined) {
    return { kind: "window", pid: Number(input.pid), window_id: Number(input.window_id) };
  }
  return { kind: "desktop", display_id: "primary" };
}

function deliveryMode(input: Record<string, unknown>): string {
  return typeof input.delivery_mode === "string" ? input.delivery_mode : "background";
}

function clickArgs(input: Record<string, unknown>): Record<string, unknown> {
  const target = actionTarget(input);
  const args: Record<string, unknown> = { target, delivery_mode: target.kind === "desktop" ? "foreground" : deliveryMode(input) };
  for (const key of ["x", "y", "element_token", "capture_id"]) {
    if (input[key] !== undefined) args[key] = input[key];
  }
  if (typeof input.session === "string") args.session = input.session;
  return args;
}

function pointerArgs(input: Record<string, unknown>): Record<string, unknown> {
  const args: Record<string, unknown> = { target: actionTarget(input) };
  for (const key of ["x", "y"]) {
    if (input[key] !== undefined) args[key] = input[key];
  }
  if (typeof input.session === "string") args.session = input.session;
  return args;
}

function pickArgs(input: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  for (const key of keys) {
    if (input[key] !== undefined) args[key] = input[key];
  }
  return args;
}

function windowIdArgs(input: Record<string, unknown>): Record<string, unknown> {
  return pickArgs(input, ["pid", "window_id", "session"]);
}

function listWindowsArgs(input: Record<string, unknown>): Record<string, unknown> {
  return pickArgs(input, ["pid", "on_screen_only"]);
}

export function mapZCodeTool(toolName: string, raw: unknown = {}): ToolCall | UnsupportedToolCall {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (toolName in CLICK_COUNTS) {
    const click = CLICK_COUNTS[toolName];
    return { tool: "click", arguments: { ...clickArgs(input), button: click.button, count: click.count } };
  }
  switch (toolName) {
    case "request_access":
      return { tool: "start_session", arguments: {} };
    case "list_apps":
      return { tool: "list_apps", arguments: {} };
    case "list_windows":
      return { tool: "list_windows", arguments: listWindowsArgs(input) };
    case "get_app_state":
      return {
        tool: input.window_id && input.pid ? "get_window_state" : "get_desktop_state",
        arguments: input.window_id && input.pid ? windowIdArgs(input) : pickArgs(input, ["session"]),
      };
    case "screenshot":
    case "zoom":
      return {
        tool: input.window_id && input.pid ? "get_window_state" : "get_desktop_state",
        arguments: input.window_id && input.pid ? windowIdArgs(input) : pickArgs(input, ["session"]),
      };
    case "scroll":
      return { tool: "scroll", arguments: { ...pointerArgs(input), direction: input.direction ?? "down", by: "line", amount: input.amount ?? 3 } };
    case "left_click_drag": {
      const args: Record<string, unknown> = { target: actionTarget(input) };
      for (const key of ["from_x", "from_y", "to_x", "to_y", "duration_ms", "steps", "button", "modifier", "session"]) {
        if (input[key] !== undefined) args[key] = input[key];
      }
      return { tool: "drag", arguments: args };
    }
    case "mouse_move":
      return { tool: "move_cursor", arguments: { ...pointerArgs(input), x: input.x, y: input.y } };
    case "get_screen_size":
      return { tool: "get_screen_size", arguments: {} };
    case "get_cursor_position":
      return { tool: "get_cursor_position", arguments: {} };
    case "set_window_frame":
      return { tool: "set_window_frame", arguments: pickArgs(input, ["pid", "window_id", "x", "y", "width", "height", "session"]) };
    case "type":
      return { tool: "type_text", arguments: { target: actionTarget(input), text: input.text ?? input.value ?? "" } };
    case "set_value":
      return { tool: "set_value", arguments: pickArgs(input, ["target", "pid", "window_id", "element_token", "capture_id", "value", "text", "session"]) };
    case "select_text":
      return { tool: "", arguments: {}, unsupported: true, reason: "select_text has no direct cua-driver equivalent; use click/key composition or a driver extension" };
    case "key": {
      const key = String(input.key ?? input.keys ?? "");
      const chord = key.includes("+");
      return { tool: chord ? "hotkey" : "press_key", arguments: { key } };
    }
    case "perform_action":
      if (input.menu || input.menu_path) {
        const rawPath = input.menu_path ?? input.menu;
        const path = Array.isArray(rawPath) ? rawPath.map(String) : String(rawPath).split(">").map((part) => part.trim()).filter(Boolean);
        if (!input.pid || !input.window_id || path.length === 0) {
          return { tool: "", arguments: {}, unsupported: true, reason: "invoke_menu requires pid, window_id and a non-empty menu path" };
        }
        return { tool: "invoke_menu", arguments: { pid: input.pid, window_id: input.window_id, path, delivery_mode: deliveryMode(input) } };
      }
      return { tool: "", arguments: {}, unsupported: true, reason: "perform_action requires a menu path for cua-driver; arbitrary AX actions are not mapped" };
    case "wait":
      return { tool: "", arguments: {}, unsupported: true, reason: "wait is handled locally by the adapter" };
    case "read_clipboard":
      return { tool: "clipboard_read", arguments: {} };
    case "write_clipboard":
      return { tool: "clipboard_write", arguments: { text: input.text ?? "" } };
    case "stop_computer_control":
      return { tool: "end_session", arguments: {} };
    case "open_application":
      return { tool: "launch_app", arguments: { app: input.app ?? input.name } };
    case "hold_key":
      return { tool: "", arguments: {}, unsupported: true, reason: "hold_key has no cua-driver contract; use press_key/hotkey" };
    default:
      return { tool: "", arguments: {}, unsupported: true, reason: `unsupported Computer Use tool: ${toolName}` };
  }
}

function readNumber(source: Record<string, unknown>, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}

function readWindowBounds(source: Record<string, unknown>): Record<string, number> | undefined {
  const raw = source.window_bounds ?? source.windowBounds;
  if (!raw || typeof raw !== "object") return undefined;
  const bounds = raw as Record<string, unknown>;
  const x = readNumber(bounds, "x");
  const y = readNumber(bounds, "y");
  const width = readNumber(bounds, "width");
  const height = readNumber(bounds, "height");
  if (x === undefined || y === undefined || width === undefined || height === undefined) return undefined;
  return { x, y, width, height };
}

/**
 * 解析动作坐标空间。cua-driver 的 click/drag/scroll 坐标以 target 为准：
 * 窗口目标用窗口尺寸，桌面目标用屏幕尺寸；截图可能被 max_image_dimension 缩略，
 * 所以截图尺寸只作溯源，不能拿来判越界。
 */
function readViewport(source: Record<string, unknown>): Record<string, unknown> | null {
  const windowBounds = readWindowBounds(source);
  const screenWidth = readNumber(source, "screen_width", "screenWidth");
  const screenHeight = readNumber(source, "screen_height", "screenHeight");
  const imageWidth = readNumber(source, "screenshot_width", "screenshotWidth");
  const imageHeight = readNumber(source, "screenshot_height", "screenshotHeight");

  const width = windowBounds?.width ?? screenWidth ?? imageWidth;
  const height = windowBounds?.height ?? screenHeight ?? imageHeight;
  if (width === undefined || height === undefined || width <= 0 || height <= 0) return null;

  const viewport: Record<string, unknown> = { width, height };
  const scale = readNumber(source, "screenshot_scale", "screenshotScale", "scale_factor", "scaleFactor");
  if (scale !== undefined) viewport.scale = scale;
  if (imageWidth !== undefined) viewport.image_width = imageWidth;
  if (imageHeight !== undefined) viewport.image_height = imageHeight;
  if (windowBounds) viewport.window_bounds = windowBounds;
  return viewport;
}

export function normalizeState(result: unknown): Record<string, unknown> {
  const root = (result && typeof result === "object" ? result : {}) as Record<string, unknown>;
  const structured = (root.structuredContent && typeof root.structuredContent === "object"
    ? root.structuredContent
    : root) as Record<string, unknown>;
  const captureId = structured.capture_id ?? structured.captureId ?? structured.state_id;
  return {
    state_id: captureId ?? null,
    capture_id: captureId ?? null,
    snapshot_id: structured.snapshot_id ?? structured.snapshotId ?? null,
    app: structured.app ?? structured.app_name ?? null,
    window: structured.window ?? structured.window_title ?? null,
    elements: structured.elements ?? structured.ax_elements ?? [],
    text: structured.text ?? structured.ax_text ?? "",
    screenshot: structured.screenshot ?? structured.screenshot_base64 ?? null,
    viewport: readViewport(structured),
  };
}
