# RexynDesktop

完整 ZCode v3.18.2 fork，用于 RexynOps 桌面端。

## 我们增加的

- `vendor/cua-driver`：MIT cua-driver 源码（35MB）。
- `packages/rexyn-cua`：ZCode `ComputerUseRuntime` 适配包，调用 cua-driver MCP。
- `apps/zcode-cli/packages/node-repl-host/src/server.ts`：默认选择 `@rexynops/cua`；`REXYN_CUA_MODE=placeholder` 显式回退。
- `REXYN_INTEGRATION.md`：集成边界。

## 构建

```bash
cd RexynDesktop
pnpm install
pnpm typecheck
pnpm build
pnpm bundle:desktop
```

Node 24.14.0 / pnpm 10.33.2。Electron 44.7.0。

## 运行

```bash
REXYN_CUA_MODE=driver pnpm dev:desktop
# 需要跨重编译保留模型供应商等用户配置时，使用固定数据根：
REXYN_HOME="$HOME/.RexynDesktop/dev" REXYN_CUA_MODE=driver pnpm dev:desktop
```

`cua-driver` 必须在 PATH，或设置 `REXYN_CUA_DRIVER`。

本地运维控制台：先启动 `RexynControlPlane` 的 Bridge，再使用菜单 **帮助 → RexynOps 控制台** 打开内置 Electron 窗口。窗口加载包内的原生 React 控制台（`rexyn-console.html`），通过受限 preload/IPC 访问本机 Bridge，不加载远程页面或外部浏览器。

## 未完成

- Helper/TCC/frame 契约未重写。
- 真实 cua-driver 动作、Browser Use IAB/headless、macOS 签名/公证未验收。

## 本地数据隔离

RexynDesktop 使用独立数据根 `~/.RexynDesktop`（可由 `REXYN_HOME` 覆盖为任意持久目录），设置、凭据、日志、任务索引、CLI 配置、用户指令与受管项目工作区都在此根下。模型设置中的自定义供应商保存于 `<数据根>/v2/provider_config.json`，重编译应用产物不会删除该文件。RexynDesktop 不读取、不迁移、不回退到 `~/.zcode` 或任何 ZCode 用户数据。
