import type { AccessPort, AccessCaller } from "./contract.js";
export function inspectDelegation(
  port: AccessPort,
  caller: AccessCaller,
  project: string,
  environment: string,
) {
  return port.run("list", { project_id: project, environment_id: environment }, caller);
}
