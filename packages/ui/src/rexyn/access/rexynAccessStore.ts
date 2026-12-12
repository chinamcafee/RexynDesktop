import { create } from "zustand";

export type AccessFocus = {
  projectId: string;
  environmentId: string;
  entryId?: string;
  approvalId?: string;
  previewId?: string;
  resourceId?: string;
};
export interface Candidate {
  id: string;
  name: string;
  identity: string;
  protocol: string;
  source: string;
  resourceId?: string;
  sourceRevision: string;
  missing?: string;
  status?: string;
  route: string;
  preferredPort: number;
  revision: number;
}
export interface Binding {
  bindingId: string;
  sessionId?: string;
  clientKind: string;
  allowClose: boolean;
  version: number;
  expiresAt: string;
}
export interface Lease {
  leaseId: string;
  entryId: string;
  state: string;
  generation: number;
  version: number;
  localPort?: number;
  expiresAt: string;
  verifiedLevel?: string;
  verifiedAt?: string;
  purpose: string;
  bindings: Record<string, Binding>;
  cleanup: Record<string, string>;
  reason?: string;
  operationId: string;
}
export interface Preview extends Candidate {
  previewId: string;
  networkChange: boolean;
  rule?: { provider: string; identity: string; source: string; region: string; group: string; port: number };
  grantRef?: string;
  approvalId?: string;
  expiresAt: string;
  scope: { sessionId?: string; purpose: string; ttlSeconds: number };
}
export interface AccessEvent {
  seq: number;
  operationId: string;
  leaseId?: string;
  actor: string;
  action: string;
  state: string;
  occurredAt: string;
}
export interface Control {
  entryId: string;
  state: string;
  controlId: string;
  epoch: number;
  currentRevision?: string;
  initialRevision: string;
}
export interface AccessSnapshot {
  failures?: Record<string, Lease>;
  entries: Candidate[];
  candidates: Candidate[];
  leases: Lease[];
  plans: Preview[];
  events: AccessEvent[];
  sessions: string[];
  controls: Record<string, Control>;
  eventWatermark: number;
}
interface Navigation {
  focus?: AccessFocus;
  navigate?: (focus: AccessFocus) => void;
  setFocus: (focus?: AccessFocus) => void;
}
export const useAccessNavigation = create<Navigation>((set) => ({
  setFocus: (focus) => set({ focus }),
}));
