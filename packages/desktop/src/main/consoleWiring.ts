import {
  runConsoleStep,
  type BrowserStepDriver,
  type ComputerStepDriver,
  type ConsoleStep,
} from "./consoleStepRunner.js";
import type { IdentityWorkflow, WorkflowStep } from "./consoleWorkflows.js";
import type { Attempt } from "./consoleTakeoverPolicy.js";

/**
 * 装配层：把「流程定义」+「步骤运行器」接到真实的浏览器与电脑操作端口上。
 *
 * 这一层只做三件事，且都不含云厂商知识：
 *   1. 按流程顺序推进步骤；
 *   2. 每一步先向页面解析器要 ref/坐标，再交给运行器（运行器负责切通道）；
 *   3. 遇到需要人的步骤就停下并回传原因，绝不自作主张继续。
 *
 * 真正的端口实现由调用方注入：浏览器端口来自 browserGuestManager 的受控视图，
 * 电脑端口来自 CUA。这样装配层能在单测里跑完整流程，不需要真 Electron。
 */

export interface StepElement {
  /** Browser Use 用的元素引用（快照 ref）。 */
  ref?: string;
  /** Computer Use 用的落点。 */
  point?: { x: number; y: number };
  /** 该步骤实际要输入的内容（由解析器或上层决定）。 */
  text?: string;
  url?: string;
  value?: string;
}

export type StepResolver = (step: WorkflowStep) => Promise<StepElement | undefined>;

export interface WorkflowRunOptions {
  workflow: IdentityWorkflow;
  confirmReadOnlyPoint?: (step: ConsoleStep) => Promise<boolean>;
  browser?: BrowserStepDriver;
  computer?: ComputerStepDriver;
  /** 把语义步骤解析成具体元素；解析不到就返回 undefined，运行器会按策略处理。 */
  resolve: StepResolver;
  /**
   * 需要人介入时的回调（短信码、图形码失败、权限不足）。
   * 返回 true 表示人已处理后可以继续，false 表示放弃本次接管。
   */
  requestHuman?: (input: { step: WorkflowStep; reason: string }) => Promise<boolean>;
  onStepStart?: (step: WorkflowStep, index: number) => void;
  onAttempt?: (attempt: Attempt, step: WorkflowStep) => void;
}

export interface WorkflowRunResult {
  ok: boolean;
  /** 停在哪一步；ok 时是最后一步的 id。 */
  stoppedAt?: string;
  reason?: string;
  steps: Array<{ id: string; ok: boolean; attempts: Attempt[] }>;
}

export async function runIdentityWorkflow(options: WorkflowRunOptions): Promise<WorkflowRunResult> {
  const completed: WorkflowRunResult["steps"] = [];
  const steps = options.workflow.steps;

  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index]!;
    options.onStepStart?.(step, index);

    const element = await options.resolve(step);
    if (!element) {
      // 解析不到元素说明页面不在这一步该在的位置：不猜、不空转。
      const reason = `第 ${index + 1} 步「${step.title}」在页面上没有找到对应元素，接管停在这里。`;
      completed.push({ id: step.id, ok: false, attempts: [] });
      return { ok: false, stoppedAt: step.id, reason, steps: completed };
    }

    const consoleStep: ConsoleStep = {
      action: step.action,
      ref: element.ref,
      point: element.point,
      text: element.text,
      url: element.url,
      value: element.value,
    };

    const outcome = await runConsoleStep(
      consoleStep,
      {
        browser: options.browser,
        computer: options.computer,
      },
      {
        confirmReadOnlyPoint: options.confirmReadOnlyPoint,
        onAttempt: (attempt) => options.onAttempt?.(attempt, step),
      },
    );

    completed.push({ id: step.id, ok: outcome.ok, attempts: outcome.attempts });

    if (!outcome.ok) {
      const reason = outcome.needHuman ?? `第 ${index + 1} 步「${step.title}」失败。`;
      const handler = options.requestHuman;
      if (handler && (await handler({ step, reason }))) {
        // 人处理后认为可以继续：这一步算完成，继续往下走。
        continue;
      }
      return { ok: false, stoppedAt: step.id, reason, steps: completed };
    }
  }

  return { ok: true, stoppedAt: steps.at(-1)?.id, steps: completed };
}

export interface ReviewSurface {
  /** Session, webContents, document and tab generation. Never a screen coordinate supplied by the model. */
  binding: string;
  page: "start" | "login" | "other" | "target";
  focused: boolean;
  account: boolean;
  subject: boolean;
  issue?: ReviewOutcome;
  point?: { x: number; y: number };
  graphical: boolean;
}
interface ReviewPorts {
  active(): boolean;
  inspect(): Promise<ReviewSurface>;
  navigate(): Promise<boolean>;
  capture(): Promise<boolean>;
  click(point: { x: number; y: number }): Promise<void>;
}
export type ReviewOutcome =
  | "reviewed"
  | "login_required"
  | "window_changed"
  | "subject_unverified"
  | "account_unverified"
  | "operator_unverified"
  | "role_unverified"
  | "account_changed"
  | "operator_changed"
  | "permission_denied"
  | "page_timeout"
  | "tab_inactive"
  | "control_unavailable"
  | "outcome_unknown"
  | "panel_unavailable"
  | "window_inactive"
  | "operator_required";
export interface ReviewReport {
  result: ReviewOutcome;
  browser: number;
  computer: number;
}

/**
 * One read-only transition on one owned surface. Never retry after sending
 * input. Return control to the browser before reporting an observed result.
 */
export async function runBoundReview(ports: ReviewPorts): Promise<ReviewReport> {
  let browser = 0;
  let computer = 0;
  let dispatched = false;
  const report = (result: ReviewOutcome): ReviewReport => ({ result, browser, computer });
  try {
    if (!ports.active()) return report("window_changed");
    const initial = await ports.inspect();
    if (!ports.active() || !initial.focused || !initial.binding) return report("window_changed");
    browser = 1;
    if (initial.issue) return report(initial.issue);
    if (initial.page === "login") return report("login_required");
    if (initial.page === "other") return report("window_changed");
    if (!initial.account) return report("subject_unverified");
    if (initial.page === "target")
      return report(initial.subject ? "reviewed" : "subject_unverified");
    if (!initial.point) return report("control_unavailable");
    if (initial.graphical) {
      // The semantic driver explicitly declined this control before any
      // input was sent. Both a fresh capture and an exact hit are required.
      const started = performance.now();
      if (!(await ports.capture())) return report("control_unavailable");
      const current = await ports.inspect();
      if (current.issue && ports.active()) return report(current.issue);
      if (
        !ports.active() ||
        performance.now() - started > 1500 ||
        initial.binding !== current.binding ||
        !current.focused ||
        !current.account ||
        current.page !== "start" ||
        !current.graphical ||
        !current.point ||
        current.point.x !== initial.point.x ||
        current.point.y !== initial.point.y
      )
        return report("window_changed");
      computer = 1;
      dispatched = true;
      await ports.click(current.point);
    } else {
      dispatched = true;
      if (!(await ports.navigate())) return report("outcome_unknown");
    }
    const after = await ports.inspect();
    if (!ports.active() || !after.focused || after.binding !== initial.binding)
      return report("window_changed");
    if (after.issue) return report(after.issue);
    if (after.page === "login") return report("login_required");
    if (after.page !== "target") return report("outcome_unknown");
    return report(after.account && after.subject ? "reviewed" : "subject_unverified");
  } catch {
    return report(dispatched ? "outcome_unknown" : "window_changed");
  }
}
