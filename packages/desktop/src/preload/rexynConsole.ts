/**
 * RexynOps 原生控制台 preload。只暴露一个受 main 校验的 Bridge 请求方法，
 * 不暴露 ipcRenderer、文件系统或任意 URL 能力。
 */
import { contextBridge, ipcRenderer } from "electron";

export interface RexynConsoleRequest {
  path: string;
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
}

export interface RexynConsoleResponse {
  status: number;
  body: string;
  error?: string;
}

contextBridge.exposeInMainWorld("rexynConsole", {
  request: (input: RexynConsoleRequest): Promise<RexynConsoleResponse> =>
    ipcRenderer.invoke("rexyn:console:request", input),
});
