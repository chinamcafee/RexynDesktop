import type { ReviewTicket } from "../consoleWorkflows.js";

type Binding = { id: string; name: string; version?: string };
export type AuthorityObservation = {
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
  owned: Binding;
  policy: { account: string; role: string; name: string; document: string; until: string };
}
export type AuthorityReport = { result: string; observation?: AuthorityObservation };
export type AuthorityPort = {
  navigate(url: string): Promise<void>;
  evaluate<T>(code: string): Promise<T>;
  enter(): Promise<void>;
  replace(text: string): Promise<void>;
  readEditor(): Promise<string>;
  hoverAccount(point: { x: number; y: number }, verify: () => Promise<boolean>): Promise<void>;
  readOnlyTab(point: { x: number; y: number }, verify: () => Promise<boolean>): Promise<void>;
  check(): void;
  dispatch(before: AuthorityObservation): Promise<void>;
};
