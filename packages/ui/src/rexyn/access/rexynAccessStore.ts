import { create } from "zustand";

export type AccessHandoff = {
  projectId: string;
  environmentId: string;
  entryId: string;
  leaseId: string;
  generation: number;
  handoffId: string;
  expiresAt: string;
};
export type StartAccessVibe = (handoff: AccessHandoff) => Promise<void>;

export type AccessFocus = {
  source?: "dashboard" | "capability" | "ops" | "deploys" | "recovery" | "vault" | "chat";
  chatId?: string;
  operationId?: string;
  leaseId?: string;
  generation?: number;
  showHistory?: boolean;
  projectId: string;
  environmentId: string;
  entryId?: string;
  approvalId?: string;
  previewId?: string;
  resourceId?: string;
};
export type WriterOwner = { name: string; fields: string[] };
export interface Candidate {
  controlMode?: "bridge" | "external";
  writers?: WriterOwner[];
  debugEnabled?: boolean;
  facts?: { field: string; sources: string[]; observedAt?: string; conflict?: boolean }[];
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
  batchId?: string;
}
export interface Preview extends Candidate {
  previewId: string;
  networkChange: boolean;
  networkOwner?: "temporary" | "external" | "held";
  networkObservedAt?: string;
  networkExpiresAt?: string;
  networkRevision?: string;
  rule?: {
    provider: string;
    identity: string;
    accountId: string;
    networkId: string;
    instanceId: string;
    targetIp: string;
    source: string;
    region: string;
    group: string;
    port: number;
  };
  grantRef?: string;
  approvalId?: string;
  expiresAt: string;
  scope: { portPolicy?: { mode: string; preferred?: number }; sessionId?: string; purpose: string; ttlSeconds: number };
}
export interface AccessEvent {
  entryId?: string;
  generation?: number;
  reason?: string;
  seq: number;
  operationId: string;
  leaseId?: string;
  actor: string;
  action: string;
  state: string;
  occurredAt: string;
}
export interface Control {
  problem?: string;
  inFlight: number;
  fence?: number;
  expiresAt: string;
  liveUntil?: string;
  observedAt?: string;
  operationId?: string;
  recoveryPlan?: string;
  pendingAction?: string;
  writerScope?: { resourceId: string; owners: WriterOwner[] };
  changes?: { field: string; before: string; after: string }[];
  entryId: string;
  state: string;
  controlId: string;
  epoch: number;
  currentRevision?: string;
  initialRevision: string;
}
export interface AccessSnapshot {
  projectId: string;
  environmentId: string;
  externalWriters?: boolean;
  desktopClients?: string[];
  draining?: boolean;
  suspended?: boolean;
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
  revision: number;
  invalidate: () => void;
  focus?: AccessFocus;
  returnVaultId?: string;
  returnToChat?: (chatId: string) => void;
  navigate?: (focus: AccessFocus) => void;
  setFocus: (focus?: AccessFocus) => void;
}
export const useAccessNavigation = create<Navigation>((set) => ({
  revision: 0,
  invalidate: () => set((state) => ({ revision: state.revision + 1 })),
  setFocus: (focus) => set({ focus }),
}));
