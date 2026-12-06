import {
  applyEarlyDataBaseDirBootstrap,
  migrateLegacyAgentConfig,
  resolveBootstrapRexynRootDir,
} from "./desktopDataBaseDirBootstrap.js";

applyEarlyDataBaseDirBootstrap();

// 先把上游目录里的 CLI 配置搬过来，再让任何 MCP/插件读取逻辑跑起来。
// 必须在最早期执行：设置页与会话共用同一个文件，晚一步就会出现"设置里有、会话里没有"。
migrateLegacyAgentConfig({
  log: (message) => {
    try {
      // 启动日志目录可能还没就绪，失败就退回 stderr，不能因此阻断启动。
      process.stderr.write(`${message}\n`);
    } catch {
      // 忽略
    }
  },
});

// 让宿主进程的 agent 读到同一份配置（CLI 侧读这个变量）。
if (!process.env.REXYN_AGENT_CONFIG_DIR) {
  process.env.REXYN_AGENT_CONFIG_DIR = `${resolveBootstrapRexynRootDir()}/cli`;
}
