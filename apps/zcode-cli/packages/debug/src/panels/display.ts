import type {
  DataGroup as VisTimelineGroup,
  DataItem as VisTimelineItem,
  TimelineOptions,
} from "vis-timeline/standalone";
import type {
  CacheReport,
  ContextSectionSource,
  ContextSnapshotView,
  ContextUsageSource,
  NetworkRequestRecord,
  TokenConfidence,
  TokenMethod,
  TraceSpan,
  TraceSpanLane,
} from "../shared";
import { ganttItemStyle } from "../gantt-style";

export type EnvShell = "posix" | "powershell" | "cmd";

export const envShellLabels: Record<EnvShell, string> = {
  posix: "POSIX",
  powershell: "PowerShell",
  cmd: "CMD",
};

const laneOrder: TraceSpanLane[] = [
  "turn",
  "model",
  "tool",
  "permission",
  "subagent",
  "network",
  "storage",
  "log",
  "event",
];

export const laneLabels: Record<TraceSpanLane, string> = {
  turn: "Turn",
  model: "模型",
  tool: "工具",
  network: "网络",
  permission: "权限",
  storage: "存储",
  subagent: "子 Agent",
  event: "事件",
  log: "日志",
};

export const sourceLabels: Record<ContextSectionSource, string> = {
  system_prompt: "系统",
  skills: "技能",
  tools: "工具",
  other: "其他",
};

export const sourceClasses: Record<ContextSectionSource, string> = {
  system_prompt: "tone-system",
  skills: "tone-skills",
  tools: "tone-tools",
  other: "tone-other",
};

export const usageSourceLabels: Record<ContextUsageSource, string> = {
  system_prompt: "系统提示",
  meta_user_context: "Meta User 上下文",
  skills: "技能",
  tool_prompt: "工具提示",
  system_tool_schemas: "系统工具",
  mcp_tool_schemas: "MCP 工具",
  messages: "消息",
  other: "其他",
};

export const usageSourceClasses: Record<ContextUsageSource, string> = {
  system_prompt: "tone-system",
  meta_user_context: "tone-meta-user",
  skills: "tone-skills",
  tool_prompt: "tone-tools",
  system_tool_schemas: "tone-tool-schema",
  mcp_tool_schemas: "tone-mcp",
  messages: "tone-messages",
  other: "tone-other",
};

export function groupSections(snapshot?: ContextSnapshotView) {
  const groups = new Map<ContextSectionSource, number>();
  for (const section of snapshot?.sections ?? []) {
    groups.set(section.source, (groups.get(section.source) ?? 0) + section.tokens);
  }
  const total = [...groups.values()].reduce((sum, value) => sum + value, 0);
  return [...groups.entries()].map(([source, tokens]) => ({
    source,
    tokens,
    percent: total > 0 ? tokens / total : 0,
  }));
}

export function stringifyPayload(payload: unknown): string {
  if (typeof payload === "string") return payload;
  try {
    return JSON.stringify(payload, null, 2) ?? String(payload);
  } catch {
    return String(payload);
  }
}

export function formatEnvCommand(env: Record<string, string>, shell: EnvShell): string {
  const entries = Object.entries(env);
  if (entries.length === 0) return "";
  if (shell === "powershell") {
    return entries.map(([name, value]) => `$env:${name} = ${quotePowerShell(value)}`).join("\n");
  }
  if (shell === "cmd") {
    return entries
      .map(([name, value]) => `set "${name}=${value.replaceAll('"', '\\"')}"`)
      .join("\n");
  }
  return entries.map(([name, value]) => `export ${name}=${quotePosix(value)}`).join("\n");
}

function quotePosix(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function quotePowerShell(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

export function filterNetworkRequests(
  requests: NetworkRequestRecord[],
  filter: string,
): NetworkRequestRecord[] {
  const normalized = filter.trim().toLowerCase();
  if (!normalized) return requests;
  return requests.filter((request) =>
    [
      request.traceId,
      request.sessionId,
      request.turnId,
      request.spanId,
      request.method,
      request.host,
      request.path,
      request.url,
      request.status,
      request.statusCode ? String(request.statusCode) : "",
    ]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(normalized)),
  );
}

export function buildGanttGroups(spans: TraceSpan[]): VisTimelineGroup[] {
  const activeLanes = new Set(spans.map((span) => span.lane));
  return laneOrder
    .filter((lane) => activeLanes.has(lane))
    .map((lane, index) => ({
      id: lane,
      content: laneLabels[lane],
      order: index,
      className: `gantt-group lane-${lane}`,
    }));
}

export function buildGanttItems(spans: TraceSpan[]): VisTimelineItem[] {
  return spans.map((span) => {
    const runningEndAt =
      !span.endAt && span.status === "running" ? new Date().toISOString() : undefined;
    const type = span.endAt || runningEndAt ? "range" : "point";
    return {
      id: span.id,
      group: span.lane,
      content: ganttItemContent(span),
      title: escapeTimelineContent(ganttItemTitle(span)),
      start: span.startAt,
      end: span.endAt ?? runningEndAt,
      type,
      style: ganttItemStyle(type),
      className: `gantt-item lane-${span.lane} span-status-${span.status}`,
    };
  });
}

function ganttItemContent(span: TraceSpan): string {
  return [
    `<span class="gantt-item-title">${escapeTimelineContent(span.label)}</span>`,
    `<span class="gantt-item-meta"> · ${escapeTimelineContent(ganttItemMeta(span))}</span>`,
  ].join("");
}

function ganttItemTitle(span: TraceSpan): string {
  return [
    span.label,
    `${laneLabels[span.lane]} · ${formatSpanStatus(span.status)} · ${formatSpanDuration(span)}`,
    ganttIdentifierLine(span),
    span.summary,
  ]
    .filter(Boolean)
    .join("\n");
}

function ganttItemMeta(span: TraceSpan): string {
  const request = networkRequestFromPayload(span.payload);
  if (request) {
    return [formatNetworkStatus(request), formatDuration(request.durationMs)].join(" · ");
  }

  return [formatSpanStatus(span.status), formatSpanDuration(span)].join(" · ");
}

function ganttIdentifierLine(span: TraceSpan): string {
  return [
    span.traceId ? `trace ${span.traceId}` : "",
    span.sessionId ? `session ${span.sessionId}` : "",
    span.turnId ? `turn ${span.turnId}` : "",
    span.toolCallId ? `tool ${span.toolCallId}` : "",
    span.spanId ? `span ${span.spanId}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function networkRequestFromPayload(payload: unknown): NetworkRequestRecord | null {
  if (!isPlainObject(payload)) return null;
  if (typeof payload.id !== "string") return null;
  if (typeof payload.startedAt !== "string") return null;
  if (typeof payload.method !== "string") return null;
  if (typeof payload.url !== "string") return null;
  if (typeof payload.status !== "string") return null;
  return payload as unknown as NetworkRequestRecord;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function ganttOptions(isFullscreen: boolean): TimelineOptions {
  return {
    stack: true,
    autoResize: true,
    selectable: true,
    showCurrentTime: false,
    horizontalScroll: true,
    verticalScroll: true,
    zoomKey: "ctrlKey",
    orientation: { axis: "top", item: isFullscreen ? "top" : "bottom" },
    margin: { item: { horizontal: 8, vertical: 8 }, axis: 12 },
    groupHeightMode: "fitItems",
    height: isFullscreen ? "100%" : undefined,
    minHeight: isFullscreen ? "0" : "320px",
    maxHeight: isFullscreen ? undefined : "560px",
  };
}

function escapeTimelineContent(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function formatSpanStatus(value: TraceSpan["status"]): string {
  switch (value) {
    case "running":
      return "进行中";
    case "ok":
      return "完成";
    case "error":
      return "错误";
    case "cancelled":
      return "已取消";
    case "unknown":
      return "未知";
  }
}

export function formatSpanDuration(span: TraceSpan): string {
  if (!span.endAt) return span.status === "running" ? "进行中" : "未结束";
  const start = new Date(span.startAt).getTime();
  const end = new Date(span.endAt).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return "未知耗时";
  return formatDuration(end - start);
}

export function formatObservationLevel(value: ContextSnapshotView["observationLevel"]): string {
  switch (value) {
    case "full":
      return "完整";
    case "metadata":
      return "元数据";
    case "inferred":
      return "推断";
  }
}

export function formatTokenMethod(value?: TokenMethod): string {
  switch (value) {
    case "provider_count":
      return "模型计数";
    case "provider_usage":
      return "模型用量";
    case "proportional_estimate":
      return "按比例估算";
    case "estimated":
      return "本地估算";
    default:
      return "未知来源";
  }
}

export function formatConfidence(value?: TokenConfidence): string {
  switch (value) {
    case "high":
      return "可信度高";
    case "medium":
      return "可信度中";
    case "low":
      return "可信度低";
    default:
      return "可信度未知";
  }
}

export function formatCacheStatus(value: CacheReport["segments"][number]["status"]): string {
  switch (value) {
    case "hit":
      return "命中";
    case "miss":
      return "未命中";
    case "unknown":
      return "未知";
  }
}

export function formatSegmentLabel(value?: string): string {
  switch (value) {
    case "system_prompt":
      return "系统";
    case "skills":
      return "技能";
    case "tools":
      return "工具";
    case "other":
      return "其他";
    case "message":
      return "消息";
    case "system":
      return "system 消息";
    case "user":
      return "user 消息";
    case "assistant":
      return "assistant 消息";
    case "tool":
      return "tool 消息";
    default:
      return value ?? "片段";
  }
}

export function formatNetworkStatus(request: NetworkRequestRecord): string {
  if (request.status === "pending") return "进行中";
  if (request.status === "error") return "错误";
  return request.statusCode ? String(request.statusCode) : "完成";
}

export function formatDuration(value?: number): string {
  if (value === undefined) return "-- ms";
  if (value < 1000) return `${value} ms`;
  return `${(value / 1000).toFixed(1)} s`;
}

export function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

export function formatTime(value?: string): string {
  if (!value) return "--:--:--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function compareDateDesc(left?: string, right?: string): number {
  return new Date(right ?? 0).getTime() - new Date(left ?? 0).getTime();
}

export function compareDateAsc(left?: string, right?: string): number {
  return new Date(left ?? 0).getTime() - new Date(right ?? 0).getTime();
}
