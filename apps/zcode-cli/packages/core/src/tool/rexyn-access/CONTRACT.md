# 本机受托访问

工作台主会话通过六个 `rexyn_access_*` 工具向本机 Bridge 提交限定意图。输入只含注册范围，不执行任意 TCP、URL、命令或 SQL。由主进程启动的受信环境决定本机端点，工具不能选择认证材料。读取状态和批准后的诊断限本次委托，申请只创建待审项，释放仅影响本会话或明确获准关闭的单一租约。

生命周期、跨端限制与错误见 [CLI 规格](../../../../../docs/design/v2/tool/rexyn-access.md)。核心包依赖公开的 `@zcode/contracts` schema，所有 I/O 经 adapter。使用登记与运行时双重检查，调用链保留已有 trace 和取消信号。未知结果不自动重发写入。

本机建项复用同一个受限适配器读取回环通道令牌。`createLocalProject` 只提交已通过 schema 校验的项目元数据和宿主生成的请求摘要。它不暴露通道令牌、签名材料或任意请求能力，不取得访问授权。

独立云计划与执行只复用 `postLocalCloud` 的令牌读取和回环请求。操作只能是 `plan` 或 `execute`，主体限本机主会话；审批权和身份解析始终在 Bridge。服务端费用卡的 `request_id` 与 `approval_id` 语义不同。详见[采购工具](../../../../../docs/design/v2/tool/rexyn-cloud.md)。
