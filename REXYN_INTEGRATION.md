# RexynDesktop integration

- Base: complete ZCode v3.18.2 fork (not a Node shell).
- Native CUA: vendored `vendor/cua-driver` (MIT).
- Adapter: `packages/rexyn-cua` implements the ZCode `ComputerUseRuntime` contract and calls `cua-driver mcp`.
- Host wiring: `apps/zcode-cli/packages/node-repl-host/src/server.ts` selects the Rexyn runtime by default (`REXYN_CUA_MODE=driver`), with `placeholder` as an explicit fallback.
- Browser Use: ZCode built-in plugin, unchanged.
- Ops bridge: `RexynControlPlane` exposes the local JSON-RPC control plane. UI/plugin wiring is a separate integration layer.

## Build

Use Node 24.14.0 and pnpm 10.33.2 (see `mise.toml`). The repo's `packageManager` is pinned.
