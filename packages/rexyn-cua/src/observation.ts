/**
 * 观察账本：把"截图/取状态"与"随后的动作"绑定起来。
 *
 * 设计目标（不改调用方式，只加安全网）：
 * 1. 每次观察分配递增编号，保留最近的视口元数据，便于回答"这次点击基于哪次观察"；
 * 2. 动作携带的 capture_id 必须来自本会话签发的观察，否则拒绝（防跨会话/幻觉 id）；
 * 3. 坐标必须落在最近观察的视口内，否则拒绝并给出合法范围（防越界点空）；
 * 4. 绑定的是更早的观察时标记 stale，交回调用方决定是否重试，不直接阻断。
 *
 * 这里的视口来自 cua-driver 的 screenshot_width/height/scale 与 window_bounds，
 * 不引入额外的感知模型，也不改变"截图 → 外部视觉模型"的既有链路。
 */

export interface ObservationViewport {
  /** 动作坐标空间的宽高：窗口相对坐标用 window_bounds，桌面坐标用 screen_*。 */
  width: number;
  height: number;
  scale?: number;
  /** 截图实际像素尺寸，仅作溯源；截图被缩略时与动作坐标空间不同。 */
  imageWidth?: number;
  imageHeight?: number;
  windowBounds?: { x: number; y: number; width: number; height: number };
}

export interface Observation {
  id: string;
  captureId: string | null;
  snapshotId: string | null;
  app: string | null;
  window: string | null;
  viewport: ObservationViewport | null;
  observedAt: number;
  actions: number;
}

export type ObservationRejection = {
  ok: false;
  code: "UNKNOWN_CAPTURE" | "COORDINATE_OUT_OF_BOUNDS";
  message: string;
};

export type ObservationAdmission =
  | { ok: true; observationId: string | null; captureId?: string; stale: boolean }
  | ObservationRejection;

export interface ActionIntent {
  tool: string;
  captureId?: string;
  x?: number;
  y?: number;
}

const DEFAULT_LIMIT = 20;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function normalizeViewport(input: ObservationViewport | null | undefined): ObservationViewport | null {
  if (!input) return null;
  const width = isFiniteNumber(input.width) ? input.width : 0;
  const height = isFiniteNumber(input.height) ? input.height : 0;
  if (width <= 0 || height <= 0) return null;
  const viewport: ObservationViewport = { width, height };
  if (isFiniteNumber(input.scale) && input.scale > 0) viewport.scale = input.scale;
  if (isFiniteNumber(input.imageWidth) && input.imageWidth > 0) viewport.imageWidth = input.imageWidth;
  if (isFiniteNumber(input.imageHeight) && input.imageHeight > 0) viewport.imageHeight = input.imageHeight;
  if (
    input.windowBounds &&
    isFiniteNumber(input.windowBounds.x) &&
    isFiniteNumber(input.windowBounds.y) &&
    isFiniteNumber(input.windowBounds.width) &&
    isFiniteNumber(input.windowBounds.height)
  ) {
    viewport.windowBounds = { ...input.windowBounds };
  }
  return viewport;
}

export class ObservationLedger {
  private sequence = 0;
  private records: Observation[] = [];
  private readonly limit: number;

  constructor(limit: number = DEFAULT_LIMIT) {
    this.limit = Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_LIMIT;
  }

  observe(input: {
    captureId?: string | null;
    snapshotId?: string | null;
    app?: string | null;
    window?: string | null;
    viewport?: ObservationViewport | null;
    now?: number;
  }): Observation {
    const observation: Observation = {
      id: `obv-${++this.sequence}`,
      captureId: input.captureId ?? null,
      snapshotId: input.snapshotId ?? null,
      app: input.app ?? null,
      window: input.window ?? null,
      viewport: normalizeViewport(input.viewport),
      observedAt: input.now ?? Date.now(),
      actions: 0,
    };
    this.records.push(observation);
    if (this.records.length > this.limit) {
      this.records.splice(0, this.records.length - this.limit);
    }
    return observation;
  }

  latest(): Observation | undefined {
    return this.records[this.records.length - 1];
  }

  byCapture(captureId: string): Observation | undefined {
    for (let index = this.records.length - 1; index >= 0; index -= 1) {
      if (this.records[index]!.captureId === captureId) return this.records[index];
    }
    return undefined;
  }

  /**
   * 动作前的准入判断。只处理"该不该让它发出去"，不决定业务语义。
   * - 显式 capture_id 必须能在账本里找到；
   * - 坐标必须在最近一次观察的视口内；
   * - 绑定非最新观察时只标记 stale，不阻断。
   */
  admit(intent: ActionIntent): ObservationAdmission {
    const latest = this.latest();
    const explicit = intent.captureId?.trim();

    if (explicit) {
      const record = this.byCapture(explicit);
      if (!record) {
        return {
          ok: false,
          code: "UNKNOWN_CAPTURE",
          message:
            `capture_id ${explicit} was not issued by an observation in this session; ` +
            `re-observe before acting, or omit capture_id to bind the latest observation`,
        };
      }
      const bounds = this.checkBounds(record, intent);
      if (bounds) return bounds;
      return { ok: true, observationId: record.id, captureId: explicit, stale: record !== latest };
    }

    const bounds = this.checkBounds(latest, intent);
    if (bounds) return bounds;
    return {
      ok: true,
      observationId: latest?.id ?? null,
      ...(latest?.captureId ? { captureId: latest.captureId } : {}),
      stale: false,
    };
  }

  markAction(observationId?: string | null): void {
    const record = observationId
      ? this.records.find((candidate) => candidate.id === observationId)
      : this.latest();
    if (record) record.actions += 1;
  }

  view(): readonly Observation[] {
    return this.records;
  }

  /** 清空观察记录，但保留编号序列：同一会话内 obv-N 永不重复，便于日志对齐。 */
  reset(): void {
    this.records = [];
  }

  private checkBounds(record: Observation | undefined, intent: ActionIntent): ObservationRejection | null {
    const viewport = record?.viewport;
    if (!viewport) return null;
    const { width, height } = viewport;
    const x = intent.x;
    const y = intent.y;
    if (x === undefined && y === undefined) return null;
    const xBad = x !== undefined && (!isFiniteNumber(x) || x < 0 || x >= width);
    const yBad = y !== undefined && (!isFiniteNumber(y) || y < 0 || y >= height);
    if (!xBad && !yBad) return null;
    return {
      ok: false,
      code: "COORDINATE_OUT_OF_BOUNDS",
      message:
        `${intent.tool} target (${x ?? "-"}, ${y ?? "-"}) is outside the observed viewport ` +
        `${width}x${height}; re-observe before using pixels, or act through element_token`,
    };
  }
}
