# @rexynops/cua

ZCode `ComputerUseRuntime` adapter backed by the MIT `cua-driver` MCP process.

## What it does

- Implements `execute` / `closeSession` / `dispose`.
- Maps ZCode's 14 SDK method names and legacy click/type names to cua-driver tools.
- Normalizes `capture_id`/`element_token`/window state into ZCode `state_id`/`elements` shape.
- Enforces `subagent` denial and fail-closed errors.
- Spawns `cua-driver mcp` over stdio; the driver source is vendored at `../../vendor/cua-driver`.

## Not a drop-in replacement for the closed producer

- ZCode's Helper/TCC/broker/frame contract is not reimplemented; this adapter uses cua-driver's own permission/session model.
- `select_text`, arbitrary `perform_action`, and some background actions are explicitly rejected (`ACTION_UNAVAILABLE`).
- macOS signing/notarization and Linux compositor capability probing are deployment work, not hidden here.

## Observation ledger

Every `get_app_state` / `screenshot` / `zoom` records a session-scoped observation
(`obv-N`) carrying the capture id, snapshot id and the action coordinate space.

- An action's `capture_id` must have been issued by an observation in the same
  session; unknown ids fail with `UNKNOWN_CAPTURE` instead of reaching the driver.
- Pixel targets must fall inside the latest observed action coordinate space;
  out-of-range values fail with `COORDINATE_OUT_OF_BOUNDS` and report the valid
  range, so a stale screenshot surfaces as a clear error rather than a misclick.
- Binding an older capture is allowed but reported as `stale`, leaving the
  decision to re-observe with the caller.

The coordinate space prefers `window_bounds` for window targets and `screen_*`
for desktop targets. Screenshot pixel dimensions are kept for provenance only,
because `max_image_dimension` can downscale them.

## Build

```bash
pnpm --filter @rexynops/cua build
pnpm --filter @rexynops/cua test
```
