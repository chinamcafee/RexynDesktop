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

## Build

```bash
pnpm --filter @rexynops/cua build
pnpm --filter @rexynops/cua test
```
