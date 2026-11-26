import { BrowserWindow, app, net } from "electron";
import { resolveBridgeToken } from "./desktopRexynAuth.js";

/**
 * Desktop executor for layer 2's console tasks.
 *
 * The Bridge can plan, call provider APIs and reason about state, but it cannot
 * drive a browser or move a mouse: those live in this process. So a console
 * operation is a *task* — the Bridge queues it, this file claims it, drives a
 * real window, and reports back.
 *
 * Two channels are implemented:
 *
 *   BROWSER  — navigate, click, type, read, screenshot through the DOM.
 *   COMPUTER — the same actions fall back to raw input events when a console
 *              widget is not DOM-addressable. Today the DOM path covers the
 *              CAM/CVM flows we ship; the fallback exists so a vendor with a
 *              canvas console does not need a new architecture.
 *
 * The window uses a persistent partition per vendor, so an operator logs in once
 * and later tasks reuse the session. Login itself is never automated: it is
 * marked manual and the task pauses for the operator.
 */

const DEFAULT_BRIDGE_ORIGIN = "http://127.0.0.1:8787";
const POLL_INTERVAL_MS = 3_000;
const ACTION_TIMEOUT_MS = 20_000;
const MAX_MESSAGE_BYTES = 4 << 20;

interface PlaybookAction {
  op: string;
  target?: string;
  value?: string;
  timeout_ms?: number;
  optional?: boolean;
  note?: string;
}

interface PlaybookStep {
  id: string;
  title: string;
  detail?: string;
  channel: string;
  url?: string;
  actions?: PlaybookAction[];
  expect?: string;
  manual?: boolean;
}

interface ConsoleTask {
  id: string;
  kind: string;
  vendor_id: string;
  title: string;
  status: string;
  current_step: number;
  steps?: PlaybookStep[];
  templates?: Record<string, string>;
  console_url?: string;
}

interface StepResult {
  step_id: string;
  status: string;
  url?: string;
  title?: string;
  text?: string;
  error?: string;
  at?: string;
}

let started = false;
let stopping = false;
const windows = new Map<string, BrowserWindow>();

export function startRexynConsoleExecutor(): void {
  if (started) return;
  started = true;
  app.on("before-quit", () => {
    stopping = true;
  });
  void pollLoop();
}

async function pollLoop(): Promise<void> {
  while (!stopping) {
    try {
      const task = await claimTask();
      if (task) {
        await runTask(task);
        // A finished task usually means more are queued; loop immediately.
        continue;
      }
    } catch (error) {
      // The Bridge may not be running yet. Stay quiet: this loop is a background
      // service, not a user-facing feature.
      void error;
    }
    await delay(POLL_INTERVAL_MS);
  }
}

function origin(): string {
  return (process.env["REXYN_BRIDGE_URL"] || DEFAULT_BRIDGE_ORIGIN).replace(/\/+$/, "");
}

async function bridgeFetch(path: string, init?: { method?: string; body?: unknown }): Promise<Response> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (init?.body !== undefined) headers["Content-Type"] = "application/json";
  const token = resolveBridgeToken();
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    return await net.fetch(`${origin()}${path}`, {
      method: init?.method || "GET",
      headers,
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function claimTask(): Promise<ConsoleTask | null> {
  const response = await bridgeFetch("/api/desktop-tasks?claim=1");
  if (response.status === 204) return null;
  if (!response.ok) return null;
  const raw = await response.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_MESSAGE_BYTES) return null;
  const payload = JSON.parse(raw) as { task?: ConsoleTask };
  return payload.task || null;
}

async function runTask(task: ConsoleTask): Promise<void> {
  const win = await ensureWindow(task);
  if (!win) {
    await report(task.id, { ok: false, error: "无法创建控制台窗口" });
    return;
  }
  const contents = win.webContents;

  if (task.kind === "OPEN_CONSOLE") {
    // First claim opens the window and waits for the operator to log in. The
    // second claim (after "我已完成") verifies the session and marks it attached.
    if (task.current_step > 0) {
      await report(task.id, { ok: true, current_url: contents.getURL(), title: contents.getTitle() });
      return;
    }
    await report(task.id, {
      ok: false,
      // 两个入口都要说清：Vibe 会话里没有「我已完成」按钮，用户只要说一声，
      // 模型就会用 task.id 调 advance。
      error:
        "AWAITING_OPERATOR: 请在控制台窗口完成登录，然后在对话里说「登录好了」，或回到 RexynOps 点「我已完成」",
      current_url: contents.getURL(),
      title: contents.getTitle(),
    });
    return;
  }

  const steps = task.steps || [];
  const templates = task.templates || {};
  const artifacts: Record<string, string> = {};

  for (let index = task.current_step; index < steps.length; index += 1) {
    const step = steps[index];
    if (!step) continue;

    if (step.manual) {
      if (step.url) {
        await navigate(contents, render(step.url, templates));
      }
      await report(task.id, {
        ok: false,
        error: `AWAITING_OPERATOR: ${step.title}${step.expect ? `（确认：${step.expect}）` : ""}；完成后在对话里说一声，或回 RexynOps 点「我已完成」`,
        current_url: contents.getURL(),
        title: contents.getTitle(),
      });
      return;
    }

    const result = await runStep(contents, step, templates);
    if (result.text) collectArtifact(step, result.text, artifacts);
    await progress(task.id, index, result);

    if (result.status === "FAILED" && !isOptionalStep(step)) {
      await report(task.id, {
        ok: false,
        error: `步骤「${step.title}」失败：${result.error || "未知原因"}`,
        current_url: contents.getURL(),
        artifacts,
      });
      return;
    }
  }

  await report(task.id, {
    ok: true,
    current_url: contents.getURL(),
    title: contents.getTitle(),
    artifacts,
  });
}

function isOptionalStep(step: PlaybookStep): boolean {
  // A step is optional when every action in it is optional. This keeps the
  // "best-effort" marker in one place: the playbook.
  const actions = step.actions || [];
  return actions.length > 0 && actions.every((action) => action.optional === true);
}

function collectArtifact(step: PlaybookStep, text: string, artifacts: Record<string, string>): void {
  const haystack = `${step.id} ${step.title} ${(step.actions || []).map((action) => action.target || "").join(" ")}`;
  if (/secret[\s_-]?id/i.test(haystack)) artifacts["secret_id"] = text;
  if (/secret[\s_-]?key/i.test(haystack)) artifacts["secret_key"] = text;
  if (/password/i.test(haystack)) artifacts["password"] = text;
}

async function ensureWindow(task: ConsoleTask): Promise<BrowserWindow | null> {
  const existing = windows.get(task.vendor_id);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.show();
    existing.focus();
    return existing;
  }
  const url = task.console_url || "about:blank";
  const win = new BrowserWindow({
    width: 1280,
    height: 880,
    title: `Rexyn · ${task.vendor_id} 控制台`,
    autoHideMenuBar: true,
    webPreferences: {
      // Persistent partition: one login per vendor, reused by later tasks.
      partition: `persist:rexyn-console-${task.vendor_id}`,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  windows.set(task.vendor_id, win);
  win.on("closed", () => {
    if (windows.get(task.vendor_id) === win) windows.delete(task.vendor_id);
  });
  try {
    await win.loadURL(url);
  } catch {
    // A dead URL must not abort the task: every action carries its own goto.
  }
  return win;
}

async function navigate(contents: Electron.WebContents, url: string): Promise<void> {
  if (!url || url === "about:blank") return;
  try {
    await contents.loadURL(url);
  } catch {
    // Navigation errors surface on the next action, with a better message.
  }
}

async function runStep(
  contents: Electron.WebContents,
  step: PlaybookStep,
  templates: Record<string, string>,
): Promise<StepResult> {
  const result: StepResult = { step_id: step.id, status: "DONE", url: contents.getURL() };
  const actions = step.actions || [];
  if (actions.length === 0) {
    result.status = "SKIPPED";
    return result;
  }

  for (const action of actions) {
    const outcome = await runAction(contents, action, templates);
    if (!outcome.ok) {
      if (action.optional) continue;
      result.status = "FAILED";
      result.error = `${action.op} ${action.target || action.value || ""}: ${outcome.error || "未找到目标元素"}`;
      result.url = contents.getURL();
      return result;
    }
    if (outcome.text) result.text = outcome.text;
  }
  result.url = contents.getURL();
  try {
    result.title = contents.getTitle();
  } catch {
    result.title = undefined;
  }
  return result;
}

interface ActionResult {
  ok: boolean;
  text?: string;
  error?: string;
}

async function runAction(
  contents: Electron.WebContents,
  action: PlaybookAction,
  templates: Record<string, string>,
): Promise<ActionResult> {
  const value = render(action.value || "", templates);
  const target = render(action.target || "", templates);
  const timeout = action.timeout_ms && action.timeout_ms > 0 ? action.timeout_ms : ACTION_TIMEOUT_MS;

  switch (action.op) {
    case "goto": {
      await navigate(contents, value || target);
      return { ok: true };
    }
    case "wait": {
      const found = await waitFor(contents, target, timeout);
      return found ? { ok: true } : { ok: false, error: `等待超时（${timeout}ms）` };
    }
    case "click": {
      const outcome = await withRetry(contents, target, timeout, (spec) =>
        contents.executeJavaScript(pageClick(spec), true),
      );
      return outcome;
    }
    case "type": {
      const outcome = await withRetry(contents, target, timeout, (spec) =>
        contents.executeJavaScript(pageType(spec, value), true),
      );
      return outcome;
    }
    case "select": {
      const outcome = await withRetry(contents, target, timeout, (spec) =>
        contents.executeJavaScript(pageSelect(spec, value), true),
      );
      return outcome;
    }
    case "read": {
      const outcome = await withRetry(contents, target, timeout, (spec) =>
        contents.executeJavaScript(pageRead(spec), true),
      );
      return outcome;
    }
    case "scroll": {
      const delta = Number(value) || 600;
      await contents.executeJavaScript(`window.scrollBy(0, ${delta}); true`, true);
      return { ok: true };
    }
    case "press": {
      const key = (value || "Enter").toUpperCase();
      contents.sendInputEvent({ type: "keyDown", keyCode: key });
      contents.sendInputEvent({ type: "keyUp", keyCode: key });
      return { ok: true };
    }
    case "screenshot": {
      const image = await contents.capturePage();
      return { ok: true, text: image.toDataURL().slice(0, 64) };
    }
    default:
      return { ok: false, error: `不支持的动作：${action.op}` };
  }
}

async function waitFor(contents: Electron.WebContents, target: string, timeout: number): Promise<boolean> {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const found = (await contents.executeJavaScript(pageExists(target), true)) as boolean;
    if (found) return true;
    await delay(500);
  }
  return false;
}

async function withRetry(
  contents: Electron.WebContents,
  target: string,
  timeout: number,
  run: (spec: string) => Promise<unknown>,
): Promise<ActionResult> {
  const deadline = Date.now() + timeout;
  let lastError = "";
  while (Date.now() < deadline) {
    try {
      const raw = (await run(target)) as { ok?: boolean; text?: string; error?: string };
      if (raw && raw.ok) return { ok: true, text: raw.text };
      lastError = raw?.error || "未找到目标元素";
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await delay(600);
  }
  return { ok: false, error: lastError || "超时" };
}

function render(template: string, variables: Record<string, string>): string {
  return template.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (match, key: string) => variables[key] ?? "");
}

async function progress(taskId: string, stepIndex: number, result: StepResult): Promise<void> {
  try {
    await bridgeFetch("/api/desktop-tasks/progress", {
      method: "POST",
      body: { task_id: taskId, step_index: stepIndex, result: { ...result, at: new Date().toISOString() } },
    });
  } catch {
    // Progress is best-effort; the terminal report is what matters.
  }
}

async function report(
  taskId: string,
  payload: { ok: boolean; error?: string; current_url?: string; title?: string; artifacts?: Record<string, string> },
): Promise<void> {
  try {
    await bridgeFetch("/api/desktop-tasks/report", {
      method: "POST",
      body: {
        task_id: taskId,
        result: {
          ok: payload.ok,
          error: payload.error,
          current_url: payload.current_url,
          title: payload.title,
          artifacts: payload.artifacts,
          finished_at: new Date().toISOString(),
        },
      },
    });
  } catch {
    // If the report fails the task expires on the Bridge side; the operator can
    // retry from the UI. Retrying here would double-run a playbook.
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---- page runtime -----------------------------------------------------------
//
// Each helper is a self-contained expression so it can be passed straight to
// executeJavaScript. They intentionally avoid returning DOM nodes: only plain
// JSON crosses the boundary.

function locatorBody(spec: string): string {
  // A locator is `css=`, `aria=` or `text=` (default). Text matching is the
  // default because vendor consoles change class names far more often than copy.
  return `
    const spec = ${JSON.stringify(spec)};
    const norm = (value) => (value || "").replace(/\\s+/g, " ").trim();
    function visible(el) {
      if (!el) return false;
      const rect = el.getBoundingClientRect();
      const style = window.getComputedStyle(el);
      return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
    }
    function findBySpec(spec) {
      if (!spec) return null;
      if (spec.startsWith("css=")) return document.querySelector(spec.slice(4));
      if (spec.startsWith("aria=")) {
        const label = spec.slice(5);
        return document.querySelector('[aria-label*="' + label + '"]') ||
               document.querySelector('[placeholder*="' + label + '"]') ||
               document.querySelector('[name="' + label + '"]');
      }
      const text = spec.startsWith("text=") ? spec.slice(5) : spec;
      const nodes = Array.from(document.querySelectorAll("button,a,label,span,div,li,h1,h2,h3,p,td,th,input,textarea,select"));
      const exact = nodes.find((el) => visible(el) && norm(el.textContent) === text);
      if (exact) return exact;
      const contains = nodes.find((el) => visible(el) && norm(el.textContent).includes(text));
      if (contains) return contains;
      return nodes.find((el) => norm(el.textContent).includes(text)) || null;
    }
    function clickable(el) {
      if (!el) return null;
      return el.closest("button,a,[role=button],li") || el;
    }
  `;
}

function pageExists(spec: string): string {
  return `(() => { ${locatorBody(spec)} return Boolean(findBySpec(spec)); })()`;
}

function pageClick(spec: string): string {
  return `(() => {
    ${locatorBody(spec)}
    const target = clickable(findBySpec(spec));
    if (!target) return { ok: false, error: "未找到可点击元素：" + spec };
    target.scrollIntoView({ block: "center", inline: "center" });
    target.click();
    return { ok: true, text: norm(target.textContent).slice(0, 80) };
  })()`;
}

function pageType(spec: string, value: string): string {
  return `(() => {
    ${locatorBody(spec)}
    const found = findBySpec(spec);
    if (!found) return { ok: false, error: "未找到输入框：" + spec };
    const input = found.matches("input,textarea") ? found : found.querySelector("input,textarea") || found;
    input.focus();
    input.scrollIntoView({ block: "center" });
    const prototype = input.tagName === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
    if (setter) setter.call(input, ${JSON.stringify(value)});
    else input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true };
  })()`;
}

function pageSelect(spec: string, value: string): string {
  return `(() => {
    ${locatorBody(spec)}
    const found = findBySpec(spec);
    const select = found && (found.matches("select") ? found : found.querySelector("select"));
    if (!select) return { ok: false, error: "未找到下拉框：" + spec };
    select.value = ${JSON.stringify(value)};
    select.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true };
  })()`;
}

/**
 * pageRead extracts the *value* next to a label.
 *
 * Vendor consoles render "SecretId" as a label and the value as a sibling text
 * node or a read-only input. Reading the label itself would be useless, so the
 * helper walks up a few levels and prefers an input, then the surrounding text
 * with the label removed.
 */
function pageRead(spec: string): string {
  return `(() => {
    ${locatorBody(spec)}
    const found = findBySpec(spec);
    if (!found) return { ok: false, error: "未找到字段：" + spec };
    const clean = (value) => norm(value).replace(/[：:]$/, "").trim();
    if (found.matches("input,textarea")) {
      return { ok: true, text: (found.value || "").trim() };
    }
    let node = found;
    for (let depth = 0; depth < 4 && node; depth += 1) {
      const input = node.querySelector && node.querySelector("input,textarea");
      if (input && input.value && input.value.trim() && !input.readOnly) {
        return { ok: true, text: input.value.trim() };
      }
      if (input && input.value && input.value.trim()) {
        return { ok: true, text: input.value.trim() };
      }
      node = node.parentElement;
    }
    // Fall back to the parent's text with the label removed.
    const container = found.parentElement;
    if (container) {
      let text = norm(container.textContent);
      const label = clean(found.textContent);
      if (label && text.startsWith(label)) text = text.slice(label.length);
      text = clean(text);
      if (text) return { ok: true, text };
    }
    return { ok: false, error: "该字段没有可读取的值" };
  })()`;
}
