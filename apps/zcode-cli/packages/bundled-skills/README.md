# bundled-skills

Skills that ship with the ZCode CLI as a built-in capability, outside the plugin system.

A skill lives here when a product feature depends on it: the feature's tools are registered
by the runtime, so the skill that teaches the model how to use them must be just as
unremovable. Unlike an official plugin, this pack is never listed in the plugin store, has no
enable/disable switch, cannot be uninstalled, and does not appear in the Settings skill list
or the composer's `$` skill picker. The runtime discovers its `skills/` directory as a
`source: "bundled"`, `scope: "system"` skill root on every start.

| Skill                    | Feature                                                    | Contract                                      |
| ------------------------ | ---------------------------------------------------------- | --------------------------------------------- |
| `dynamic-workflows`      | dynamic workflows (`/workflow`, `CreateWorkflow`)          | `docs/dynamic-workflow/authoring.md`          |
| `rexyn-project-create`   | RexynOps 部署项目元数据（`RexynProjectCreate`）             | `docs/RexynOps-DevDocs/22-project-vault`      |
| `rexyn-compute-provision`| 计算资源开通与集群引导（`RexynCloudPlan`/`RexynCloudExecute`）| `docs/RexynOps-DevDocs/19-provisioning`       |

Rexyn 的两个技能曾经住在 `browser-use` 插件的 `skills/` 里。那是一个可停用、可卸载的官方
插件，用户关掉它就会连建项目、开通资源的入口一起消失——和 2026-09-19 `/workflow` 消失是
同一种事故形态。它们的产品工具由 CLI runtime 注册（`RexynProjectCreate` 等，见
`desktopRuntimeEnv.ts`），所以技能正文也必须跟 runtime 同生命周期，放在这里。

## How it reaches users

- **Development and Electron desktop**: the directory is resolved on disk next to the CLI entry
  (`packages/bundled-skills` relative to the entry, the same candidate walk official plugins
  use) and read in place; nothing is copied.
- **SEA binaries**: `scripts/sea-bundled-skill-assets.mjs` embeds `skills/**` under the
  `zcode-bundled-skills/` asset prefix. On start the CLI extracts them once into
  `~/.zcode/cli/bundled-skills/<content-hash>/` and reads from there.
- **Remote hosts**: `scripts/prepare-prebuilds.mjs` stages the directory next to the remote
  `zcode.cjs`, like the official plugin packages.

The resolver is `apps/zcode-cli/packages/bootstrap/src/app/bundled-skills.ts`. Every file
under `skills/dynamic-workflows/` is a required asset: a stage or seed that loses one refuses
the whole pack and logs a warning instead of shipping a skill with a missing reference file.
