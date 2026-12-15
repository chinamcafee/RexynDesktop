# Rexyn 项目创建必须领域中立

## 规则

RexynDesktop/RexynOps 是通用 AI 原生运维系统，不得预置或感知具体业务领域。创建 DeploymentProject 时：

- 不提供任何内置应用名、服务名、组件名或部署 Profile 选项，包括但不限于 `Link-U`、`RTD`、`link-u`、`rtd`。
- 初始选项卡片只询问与 Rexyn 自身能力有关的边界（表单创建已移除）：
  1. 环境：`dev` / `test` / `staging` / `prod`。
  2. 云厂商：来自当前 Provider catalog，未 available 的厂商不可选。
  3. 计算资源来源：`new` / `import` / `existing`；项目可先为空，后续再通过 Vibe 添加任意资源形态。
- `application_name` 使用用户输入；用户未区分时使用项目名称。
- `profile` 是可选的用户供给字段：只有用户明确提供自己的 Profile 文件或名称时才写入；否则留空。Rexyn 不根据内置字典猜测、补全或推荐 Profile。
- 用户需要部署哪些服务、组件和中间件，由用户的目标仓库、工作区或 Profile 决定；Rexyn 只提供兼容的部署与运维能力。

## 界面

- 「新建部署项目」表单的项目名称占位使用通用示例（如 `my-app · Test`）。
- 应用字段为可选，留空使用项目名。
- 部署 Profile 字段为可选，明确提示「由你提供，Rexyn 不预置任何应用或组件」。
- Vibe 创建任务的预填提示只要求询问环境、云厂商、集群来源，并显式禁止预置应用/Profile。

## 验收

1. Vibe 创建流程的 AskUserQuestion 不出现 `Link-U`、`RTD` 或任何内置应用/Profile 选项。
2. 表单初始值与占位不包含业务领域名称。
3. 不填写应用与 Profile 时，仍可创建 DRAFT 项目，`application_name` 回退为项目名，`profile` 为空。
4. 用户提供自己的 Profile 路径/名称时，字段原样写入，Rexyn 不解释其服务组成。
5. 内置技能、工具描述和 UI 文案均不得重新引入业务领域预设。

## 非目标

- 不改变 DeploymentProject 的通用 `profile` 字段。
- 不限制用户在自己的 Profile 中定义任意服务与组件。
- 不迁移或删除用户已创建的项目。
## 新购需求回执

采用新购的受管模板走 `RexynProjectCreate(collect_compute=true)`。在真实写入前，桌面以同一来源会话接收 Bridge 的选择卡。计费方式在预算前，月单价和时长互相约束。身份、地域、可用区与 SSH 采用能力目录的当前事实，已有公钥只传候选编号。确认回执与建项幂等键绑定，提交范围和费用单独审批。已有项目复用同一选择卡，有可复用资源时优先核对已有机器和安装。

新购开始前核对当前云、环境和绑定可用的身份。`identity_required` 提示在原会话核对已有身份，必要时按本人授权接管。`identity_inventory_unavailable` 只提示先恢复原清单。两者都不能创建新需求卡、项目或采购单，界面不等待一张空卡。未确认、取消与已过期的需求不得复用。
