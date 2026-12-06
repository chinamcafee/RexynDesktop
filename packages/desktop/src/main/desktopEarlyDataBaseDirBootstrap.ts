import {
  applyEarlyDataBaseDirBootstrap,
  resolveBootstrapRexynRootDir,
} from "./desktopDataBaseDirBootstrap.js";

applyEarlyDataBaseDirBootstrap();

// 宿主进程与 agent 子进程必须读同一份配置（都在 Rexyn 自己的目录下）。
// 这里只设定路径，不做任何"从旧目录搬数据"的兼容——旧目录是另一个产品的数据。
if (!process.env.REXYN_AGENT_CONFIG_DIR) {
  process.env.REXYN_AGENT_CONFIG_DIR = `${resolveBootstrapRexynRootDir()}/cli`;
}
