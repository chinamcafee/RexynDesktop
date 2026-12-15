import {
  parseRemoteWorkspaceIdentity,
  type IZCodeTaskService,
  type ProjectTask,
  type ProjectTaskRef,
} from "@/project-sidebar/contract.js";
import {
  mutateProjectTask,
  permanentlyDeleteProjectTask,
  previewProjectTaskDeletions,
  readProjectTaskMeta,
} from "@/project-sidebar/task-mutation.js";
import { bridge } from "../bridge.js";
import type { DeploymentProject } from "../useDeploymentProjects.js";

type Mode = "archive" | "delete";
const route = "/api/v2/access/workspace/finish";
type Receipt = {
  deploymentId: string;
  projectId: string;
  environmentId: string;
  digest: string;
  retirementId: string;
  session: string;
  workspaceDigest: string;
  state: "ready" | "submitted" | "deleted" | "archived" | "blocked";
  version: number;
  mode: Mode;
  operationId: string;
  proof: string;
  expiresAt: string;
  sessionVault?: string;
  preserveDebugLog: boolean;
  cloudWrite: boolean;
};
export type SessionPorts = {
  project: DeploymentProject;
  tasks: ProjectTask[];
  service: IZCodeTaskService;
  // No remote controller address or path may come from an editable field.
};
export type FinishPlan = {
  ticket: Receipt;
  address: ProjectTaskRef;
  title?: string;
  mode?: Mode;
  proof?: string;
  state:
    | "active"
    | "archived"
    | "deleted"
    | "running"
    | "ambiguous"
    | "unknown"
    | "incomplete"
    | "review"
    | "recover";
  report?: "deleted" | "archived" | "blocked";
  files?: number;
  retained?: number;
  others: number;
};
export class FinishChanged extends Error {}
function changed(): never {
  throw new FinishChanged("finish_changed");
}
async function digest(value: string) {
  const raw = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(raw), (n) => n.toString(16).padStart(2, "0")).join("");
}
function same(value: Receipt, other: Receipt) {
  return (
    value.deploymentId === other.deploymentId &&
    value.session === other.session &&
    value.projectId === other.projectId &&
    value.environmentId === other.environmentId &&
    value.retirementId === other.retirementId &&
    value.workspaceDigest === other.workspaceDigest
  );
}
function validate(p: Receipt, project: DeploymentProject) {
  if (
    !p ||
    !project.source_session_id ||
    !project.source_workspace_path ||
    p.deploymentId !== project.id ||
    p.session !== project.source_session_id ||
    !p.projectId ||
    !p.environmentId ||
    !p.retirementId ||
    !p.preserveDebugLog ||
    p.cloudWrite !== false ||
    !Number.isSafeInteger(p.version) ||
    !p.digest
  )
    changed();
}
type LocalMeta = Awaited<ReturnType<IZCodeTaskService["listTasks"]>>[number];
function local(t: LocalMeta, ref: ProjectTaskRef) {
  return (
    t.taskId === ref.taskId &&
    t.workspacePath === ref.workspacePath &&
    !t.sourceServerId &&
    !parseRemoteWorkspaceIdentity(t.workspaceIdentity ?? "") &&
    (!t.workspaceIdentity || t.workspaceIdentity === ref.workspacePath)
  );
}
async function inspect({ service }: SessionPorts, ref: ProjectTaskRef) {
  const workspace = { workspacePath: ref.workspacePath };
  const [active, open, pinned, hidden, gone] = await Promise.all([
    service.listActiveTaskIds(workspace),
    service.listTasks(workspace),
    service.listPinnedTasks(workspace),
    service.listArchivedTasks(workspace),
    service.listPermanentlyDeletedTaskIds?.(workspace),
  ]);
  const records = [...open, ...pinned, ...hidden];
  const matches = records.filter((t) => t.taskId === ref.taskId);
  const others = new Set(
    [...records.map((t) => t.taskId), ...active].filter((id) => id !== ref.taskId),
  ).size;
  return {
    active: active.includes(ref.taskId),
    gone: !!gone?.includes(ref.taskId),
    archived: hidden.some((t) => local(t, ref)),
    matches,
    others,
  };
}

export async function readFinish(ports: SessionPorts): Promise<FinishPlan> {
  const { project, tasks, service } = ports;
  const ticket = await bridge<Receipt>(
    route + "?" + new URLSearchParams({ deploymentId: project.id }),
  );
  validate(ticket, project);
  const address = { workspacePath: project.source_workspace_path!, taskId: ticket.session };
  if (
    ticket.workspaceDigest !== (await digest(address.workspacePath)) ||
    !/^([A-Za-z0-9_-]+)$/.test(ticket.session)
  )
    changed();
  const pending = ticket.state === "submitted";
  const result: FinishPlan = { ticket, address, state: "unknown", others: 0 };
  const stale = (): FinishPlan =>
    pending && Date.parse(ticket.expiresAt) <= Date.now()
      ? { ...result, state: "review", mode: ticket.mode, proof: ticket.proof, report: "blocked" }
      : { ...result, state: "review" };
  const union = tasks.filter((t) => t.taskId === ticket.session);
  if (union.length > 1 || union.some((t) => !local(t, address)))
    return { ...result, state: "ambiguous" };
  const live = await inspect(ports, address);
  result.others = live.others;
  if (live.active) return { ...result, state: "running" };
  if (live.gone && !live.matches.length) {
    if (pending && ticket.mode === "delete")
      return {
        ...result,
        state: "recover",
        mode: "delete",
        proof: ticket.proof,
        report: "deleted",
      };
    return { ...result, state: "deleted" };
  }
  if (live.gone || live.matches.length > 1 || live.matches.some((t) => !local(t, address)))
    return { ...result, state: "ambiguous" };
  if (!live.matches.length || ticket.state === "deleted") return result;
  const meta = await readProjectTaskMeta({ service }, address);
  if (!meta || !local(meta, address)) return result;
  if (meta.status === "running" || meta.pendingInteraction) return { ...result, state: "running" };
  result.title = meta.title;
  if (!live.archived) {
    const proof = await digest(
      JSON.stringify([
        ticket.workspaceDigest,
        ticket.session,
        meta.createdAt,
        meta.updatedAt,
        meta.traceId,
      ]),
    );
    if (pending && (ticket.mode !== "archive" || ticket.proof !== proof)) return stale();
    return { ...result, state: "active", proof, mode: "archive" };
  }
  if (pending && ticket.mode === "archive")
    return {
      ...result,
      state: "recover",
      proof: ticket.proof,
      mode: "archive",
      report: "archived",
    };
  const { results } = await previewProjectTaskDeletions({ service }, [{ task: address }]);
  const first = results[0];
  if (results.length !== 1 || !first || !("preview" in first)) return result;
  const p = first.preview;
  if (
    p.sessionId !== ticket.session ||
    p.sessionIds.length !== 1 ||
    p.sessionIds[0] !== ticket.session
  )
    return { ...result, state: "ambiguous" };
  if (p.blockedReason)
    return {
      ...result,
      state: ["running", "in-use"].includes(p.blockedReason) ? "running" : "review",
    };
  if (p.completed)
    return pending
      ? { ...result, state: "incomplete", mode: "delete", proof: ticket.proof }
      : { ...result, state: "review" };
  if ((p.incomplete && !pending) || (!p.incomplete && pending && ticket.proof !== p.revision))
    return stale();
  if (!/^[0-9a-f]{64}$/.test(p.revision)) return result;
  return {
    ...result,
    state: p.incomplete ? "incomplete" : "archived",
    proof: pending ? ticket.proof : p.revision,
    mode: "delete",
    files: p.deletedFiles,
    retained: p.retainedArtifacts.length,
  };
}

export async function finishSession(ports: SessionPorts, approved: FinishPlan) {
  const plan = await readFinish(ports);
  if (
    plan.mode !== approved.mode ||
    !plan.mode ||
    !plan.proof ||
    approved.proof !== plan.proof ||
    approved.state !== plan.state ||
    approved.report !== plan.report ||
    plan.ticket.digest !== approved.ticket.digest ||
    !same(plan.ticket, approved.ticket)
  )
    changed();
  const { address, mode, proof } = plan;
  let current = plan.ticket;
  const post = async (
    action: "begin" | "report" | "renew",
    outcome?: "archived" | "deleted" | "blocked",
    lastInWorkspace = false,
  ) => {
    const p = await bridge<Receipt>(route, "POST", {
      deploymentId: current.deploymentId,
      projectId: current.projectId,
      environmentId: current.environmentId,
      digest: current.digest,
      session: current.session,
      mode,
      proof,
      confirmName: ports.project.name,
      confirm: true,
      action,
      ...(action === "begin" ? {} : { operationId: current.operationId }),
      outcome,
      lastInWorkspace,
    });
    validate(p, ports.project);
    if (
      !same(p, current) ||
      p.proof !== proof ||
      p.mode !== mode ||
      !p.operationId ||
      p.version !== current.version + 1 ||
      p.state !== (outcome ?? "submitted") ||
      (action !== "begin" && p.operationId !== current.operationId)
    )
      changed();
    current = p;
  };
  const report = async (state: "archived" | "deleted" | "blocked") => {
    const local = await inspect(ports, address);
    if (
      (state === "deleted" && (!local.gone || local.matches.length !== 0)) ||
      (state === "archived" && (!local.archived || local.matches.length !== 1))
    )
      changed();
    await post("report", state, state === "deleted" && local.others === 0);
    return state;
  };
  if (plan.report) return report(plan.report);
  if (current.state !== "submitted") await post("begin");
  else if (Date.parse(current.expiresAt) <= Date.now()) await post("renew");
  if (!(Date.now() < Date.parse(current.expiresAt))) changed();
  const { service } = ports;
  const fresh = await readFinish(ports);
  if (
    fresh.ticket.operationId !== current.operationId ||
    fresh.ticket.digest !== current.digest ||
    fresh.state !== plan.state ||
    fresh.proof !== proof ||
    fresh.report
  ) {
    if (fresh.ticket.digest === current.digest && fresh.report) return report(fresh.report);
    if (fresh.ticket.digest === current.digest && !["unknown", "incomplete"].includes(fresh.state))
      await post("report", "blocked");
    changed();
  }
  if (mode === "archive") {
    const result = await mutateProjectTask({ service }, address, {
      kind: "archive",
      archived: true,
    });
    if (!result || !local(result, address)) changed();
    return report("archived");
  }
  const result = await permanentlyDeleteProjectTask(
    { service },
    address,
    proof,
    current.operationId,
  );
  if (result.sessionId !== current.session) changed();
  if (result.status === "blocked") {
    await post("report", "blocked");
    changed();
  }
  if (
    result.status !== "deleted" ||
    result.sessionIds.length !== 1 ||
    result.sessionIds[0] !== current.session
  )
    changed();
  return report("deleted");
}
