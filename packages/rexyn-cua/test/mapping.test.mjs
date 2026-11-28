import assert from "node:assert/strict";
import test from "node:test";
import { mapZCodeTool, normalizeState } from "../dist/mapping.js";

test("maps ZCode click names to the cua-driver target contract", () => {
  const click = mapZCodeTool("left_click", { x: 10, y: 20 });
  assert.equal(click.tool, "click");
  assert.deepEqual(click.arguments.target, { kind: "desktop", display_id: "primary" });
  assert.equal(click.arguments.delivery_mode, "foreground");
  assert.equal(click.arguments.x, 10);
  assert.equal(click.arguments.y, 20);
  assert.equal(click.arguments.button, "left");
  assert.equal(click.arguments.count, 1);
  assert.equal(mapZCodeTool("double_click", { pid: 7, window_id: 3, x: 1, y: 2 }).arguments.count, 2);
  assert.equal(mapZCodeTool("left_click", { pid: 7, window_id: 3, x: 1, y: 2 }).arguments.delivery_mode, "background");
});

test("maps keys and clipboard", () => {
  assert.equal(mapZCodeTool("key", { key: "cmd+c" }).tool, "hotkey");
  assert.equal(mapZCodeTool("key", { key: "ENTER" }).tool, "press_key");
  assert.equal(mapZCodeTool("read_clipboard", {}).tool, "clipboard_read");
  assert.equal(mapZCodeTool("write_clipboard", { text: "x" }).tool, "clipboard_write");
});

test("maps read-only desktop tools", () => {
  assert.equal(mapZCodeTool("get_screen_size", {}).tool, "get_screen_size");
  assert.equal(mapZCodeTool("get_cursor_position", {}).tool, "get_cursor_position");
  assert.equal(mapZCodeTool("get_app_state", {}).tool, "get_desktop_state");
  assert.equal(mapZCodeTool("get_app_state", { pid: 1, window_id: 2 }).tool, "get_window_state");
  assert.equal(mapZCodeTool("open_application", { app: "Finder" }).tool, "launch_app");
});

test("rejects unsupported select_text and arbitrary perform_action", () => {
  assert.equal(mapZCodeTool("select_text", {}).unsupported, true);
  assert.equal(mapZCodeTool("perform_action", {}).unsupported, true);
  assert.equal(mapZCodeTool("hold_key", { key: "x" }).unsupported, true);
});

test("maps a menu perform_action to invoke_menu with a typed path", () => {
  const mapped = mapZCodeTool("perform_action", { pid: 7, window_id: 3, menu_path: "File > Save As..." });
  assert.equal(mapped.tool, "invoke_menu");
  assert.deepEqual(mapped.arguments.path, ["File", "Save As..."]);
  assert.equal(mapped.arguments.pid, 7);
  assert.equal(mapped.arguments.window_id, 3);
});

test("normalizes capture state", () => {
  const state = normalizeState({ structuredContent: { capture_id: "cap-1", app: "Finder", elements: [{ role: "AXButton" }] } });
  assert.equal(state.state_id, "cap-1");
  assert.equal(state.capture_id, "cap-1");
  assert.equal(state.app, "Finder");
  assert.equal(state.elements.length, 1);
});
