import assert from "node:assert/strict";
import test from "node:test";
import { ObservationLedger } from "../dist/observation.js";
import { normalizeState } from "../dist/mapping.js";

function observeWindow(ledger, overrides = {}) {
  return ledger.observe({
    captureId: "cap-1",
    snapshotId: "s1234abcd",
    app: "Finder",
    window: "Documents",
    viewport: { width: 800, height: 600, scale: 2, imageWidth: 1600, imageHeight: 1200 },
    now: 1_700_000_000_000,
    ...overrides,
  });
}

test("assigns increasing observation ids and keeps the latest", () => {
  const ledger = new ObservationLedger();
  const first = observeWindow(ledger, { captureId: "cap-1" });
  const second = observeWindow(ledger, { captureId: "cap-2" });
  assert.equal(first.id, "obv-1");
  assert.equal(second.id, "obv-2");
  assert.equal(ledger.latest()?.id, "obv-2");
  assert.equal(ledger.byCapture("cap-1")?.id, "obv-1");
  assert.equal(ledger.byCapture("cap-9"), undefined);
});

test("binds the latest observation when the action carries no capture id", () => {
  const ledger = new ObservationLedger();
  observeWindow(ledger, { captureId: "cap-1" });
  const admission = ledger.admit({ tool: "left_click", x: 100, y: 100 });
  assert.equal(admission.ok, true);
  assert.equal(admission.observationId, "obv-1");
  assert.equal(admission.captureId, "cap-1");
  assert.equal(admission.stale, false);
});

test("rejects capture ids that this session never issued", () => {
  const ledger = new ObservationLedger();
  observeWindow(ledger, { captureId: "cap-1" });
  const admission = ledger.admit({ tool: "left_click", captureId: "cap-ghost", x: 10, y: 10 });
  assert.equal(admission.ok, false);
  assert.equal(admission.code, "UNKNOWN_CAPTURE");
  assert.match(admission.message, /re-observe/);
});

test("marks an older capture as stale without blocking it", () => {
  const ledger = new ObservationLedger();
  observeWindow(ledger, { captureId: "cap-1" });
  observeWindow(ledger, { captureId: "cap-2" });
  const admission = ledger.admit({ tool: "left_click", captureId: "cap-1", x: 10, y: 10 });
  assert.equal(admission.ok, true);
  assert.equal(admission.stale, true);
  assert.equal(admission.observationId, "obv-1");
});

test("rejects coordinates outside the observed action coordinate space", () => {
  const ledger = new ObservationLedger();
  observeWindow(ledger, { captureId: "cap-1" });
  for (const [x, y] of [
    [800, 100],
    [100, 600],
    [-1, 100],
    [Number.NaN, 100],
  ]) {
    const admission = ledger.admit({ tool: "left_click", x, y });
    assert.equal(admission.ok, false, `expected rejection for ${x},${y}`);
    assert.equal(admission.code, "COORDINATE_OUT_OF_BOUNDS");
    assert.match(admission.message, /800x600/);
  }
  assert.equal(ledger.admit({ tool: "left_click", x: 799, y: 599 }).ok, true);
  assert.equal(ledger.admit({ tool: "left_click", x: 0, y: 0 }).ok, true);
});

test("does not gate actions that carry no coordinates", () => {
  const ledger = new ObservationLedger();
  observeWindow(ledger, { captureId: "cap-1" });
  assert.equal(ledger.admit({ tool: "key" }).ok, true);
});

test("allows the first action before any observation", () => {
  const ledger = new ObservationLedger();
  const admission = ledger.admit({ tool: "left_click", x: 10, y: 10 });
  assert.equal(admission.ok, true);
  assert.equal(admission.observationId, null);
  assert.equal(admission.captureId, undefined);
});

test("skips bounds checks when the driver reported no viewport", () => {
  const ledger = new ObservationLedger();
  ledger.observe({ captureId: "cap-1", viewport: null });
  assert.equal(ledger.admit({ tool: "left_click", x: 99_999, y: 99_999 }).ok, true);
});

test("counts actions per observation", () => {
  const ledger = new ObservationLedger();
  const observation = observeWindow(ledger, { captureId: "cap-1" });
  ledger.markAction(observation.id);
  ledger.markAction(observation.id);
  assert.equal(ledger.view()[0].actions, 2);
});

test("trims the ledger to its configured limit", () => {
  const ledger = new ObservationLedger(3);
  for (let index = 0; index < 5; index += 1) {
    observeWindow(ledger, { captureId: `cap-${index}` });
  }
  assert.equal(ledger.view().length, 3);
  assert.equal(ledger.view()[0].captureId, "cap-2");
  assert.equal(ledger.latest()?.captureId, "cap-4");
});

test("reset clears records but keeps ids monotonic", () => {
  const ledger = new ObservationLedger();
  observeWindow(ledger);
  ledger.reset();
  const next = observeWindow(ledger);
  assert.equal(next.id, "obv-2");
  assert.equal(ledger.view().length, 1);
});

test("normalizeState exposes viewport and snapshot metadata", () => {
  const normalized = normalizeState({
    structuredContent: {
      capture_id: "cap-9",
      snapshot_id: "s1234abcd",
      app_name: "Finder",
      window_title: "Documents",
      screenshot_width: 1600,
      screenshot_height: 1200,
      screenshot_scale: 2,
      window_bounds: { x: 10, y: 20, width: 800, height: 600 },
    },
  });
  assert.equal(normalized.snapshot_id, "s1234abcd");
  assert.deepEqual(normalized.viewport, {
    width: 800,
    height: 600,
    scale: 2,
    image_width: 1600,
    image_height: 1200,
    window_bounds: { x: 10, y: 20, width: 800, height: 600 },
  });
});

test("normalizeState falls back to screen size for desktop captures", () => {
  const normalized = normalizeState({
    structuredContent: { screen_width: 2560, screen_height: 1440, scale_factor: 2 },
  });
  assert.deepEqual(normalized.viewport, { width: 2560, height: 1440, scale: 2 });
});

test("normalizeState omits viewport when no geometry is reported", () => {
  const normalized = normalizeState({ structuredContent: { capture_id: "cap-1" } });
  assert.equal(normalized.viewport, null);
});
