import type { ReviewTicket } from "../consoleWorkflows.js";

type Binding = { id: string; name: string; version?: string };
export type RoleDirectory = {
  roleState: "verified" | "permission_denied";
  permissionState: "verified" | "permission_denied";
  bindings: Binding[] | null;
  policyState?: "verified" | "absent" | "permission_denied";
  policyId?: string;
  document?: string;
};
export type AuthorityObservation = {
  operatorProof?: string;
  passive?: boolean;
  sdkBindings?: boolean;
  account: string;
  role: string;
  roleId: string;
  complete: true;
  bindings: Binding[];
  policy?: Binding;
  document?: string;
  relations: string[];
};
export interface AuthorityTicket extends ReviewTicket {
  deploymentId: string;
  driver: string;
  roleId?: string;
  closing?: boolean;
  delegated?: boolean;
  /** 授权来源：retirement 表示操作员在退役对话框中直接确认的专用补权。 */
  trigger?: string;
  directory?: RoleDirectory | null;
  operatorProof?: string;
  initial?: boolean;
  owned: Binding;
  policy: { account: string; role: string; name: string; document: string; until: string };
}
export type AuthorityReport = {
  result: string;
  readbackIssue?: string;
  observation?: AuthorityObservation;
};
export type AuthorityPort = {
  navigate(url: string): Promise<void>;
  evaluate<T>(code: string, readinessOnly?: boolean): Promise<T>;
  enter(): Promise<void>;
  replace(text: string): Promise<void>;
  readEditor(): Promise<string>;
  readOnlyTab(point: { x: number; y: number }, verify: () => Promise<boolean>): Promise<void>;
  check(): void;
  dispatch(before: AuthorityObservation): Promise<void>;
};
