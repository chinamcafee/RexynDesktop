import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useMemo, useState, type JSX } from "react";
import { KnowledgeView, VaultView } from "./vault-knowledge.js";

interface ConsoleBridge {
  request(input: { path: string; method?: "GET" | "POST"; body?: unknown }): Promise<{
    status: number;
    body: string;
    error?: string;
  }>;
}

declare global {
  interface Window {
    rexynConsole?: ConsoleBridge;
  }
}

interface Cluster {
  id: string;
  name: string;
  provider?: string;
  region?: string;
  environment?: string;
  status?: string;
}

interface Incident {
  id: string;
  cluster_id: string;
  fingerprint?: string;
  severity: string;
  state: string;
  title: string;
  summary?: string;
  service?: string;
  owner?: string;
  opened_at?: string;
  labels?: Record<string, string>;
}

interface Plan {
  id: string;
  cluster_id: string;
  goal: string;
  risk: string;
  state: string;
  created_by?: string;
  created_at?: string;
}

interface Evidence {
  id: string;
  incident_id?: string;
  type: string;
  path: string;
  sha256: string;
  size_bytes: number;
  summary?: string;
  created_at?: string;
}

interface CostData {
  planned_changes: number;
  by_currency_cents: Record<string, number>;
  by_cluster_cents: Record<string, number>;
  note: string;
}

interface Runbook {
  id: string;
  title: string;
  severity: string;
  owner?: string;
}

interface SyncStatus {
  hub?: string;
  last_sync?: string;
  pending?: number;
  [key: string]: unknown;
}

interface TodayData {
  clusters: Cluster[];
  incidents: Incident[];
  plans: Plan[];
  runbooks: Runbook[];
  sync: SyncStatus;
}

interface TopologyNamespace {
  name: string;
  workloads: string[];
}

interface TopologyData {
  name: string;
  provider?: string;
  region?: string;
  clusters: { name: string; namespaces: TopologyNamespace[] }[];
  error?: string;
}

interface ModelEndpoint {
  id: string;
  name: string;
  model: string;
  protocol: string;
  group: string;
}

interface SettingsData {
  models: { builtin: ModelEndpoint[]; user: ModelEndpoint[] };
  sessionSync: { policy: string; default?: boolean };
  adapters: Record<string, { available?: boolean; mode?: string; note?: string }>;
}

interface StatusData {
  bridge?: Record<string, unknown>;
  cua?: { available?: boolean; note?: string };
  browser?: { available?: boolean; note?: string };
  fallback?: boolean;
}

interface AgentMessage {
  role: string;
  content: string;
}

interface AgentResult {
  plan?: Plan;
  transcript?: AgentMessage[];
  steps?: number;
  tool_calls?: number;
  estimated_tokens?: number;
  stopped_reason?: string;
  evidence_id?: string;
}

interface ApprovalResult {
  plan: Plan;
  approval: { id: string };
}

const TABS = [
  ["today", "今日运维"],
  ["topology", "拓扑"],
  ["incidents", "事件"],
  ["plans", "计划 / 审批"],
  ["vault", "项目文件"],
  ["knowledge", "知识库"],
  ["evidence", "证据"],
  ["cost", "成本"],
  ["agent", "AI 运维"],
  ["settings", "设置"],
] as const;

type Tab = (typeof TABS)[number][0];

async function api<T>(path: string, method: "GET" | "POST" = "GET", body?: unknown): Promise<T> {
  let response: { status: number; body: string; error?: string };
  if (window.rexynConsole) {
    response = await window.rexynConsole.request({ path, method, body });
  } else {
    const raw = await fetch(`http://127.0.0.1:8787${path}`, {
      method,
      headers: method === "POST" ? { "Content-Type": "application/json" } : undefined,
      body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
    });
    response = { status: raw.status, body: await raw.text() };
  }
  if (response.status < 200 || response.status >= 300) {
    let detail = response.body;
    try {
      const parsed = JSON.parse(response.body) as { error?: string | { message?: string } };
      detail = typeof parsed.error === "string" ? parsed.error : parsed.error?.message ?? detail;
    } catch {
      // Non-JSON errors keep the raw body.
    }
    throw new Error(response.error || detail || `Bridge 返回 ${response.status}`);
  }
  return JSON.parse(response.body) as T;
}

function badgeClass(value: string): string {
  return value.replace(/[^A-Za-z0-9_-]/g, "") || "unknown";
}

function shortTime(value?: string): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", { hour12: false });
}

function App(): JSX.Element {
  const [tab, setTab] = useState<Tab>("today");
  const [today, setToday] = useState<TodayData | null>(null);
  const [topology, setTopology] = useState<TopologyData | null>(null);
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [status, setStatus] = useState<StatusData | null>(null);
  const [evidence, setEvidence] = useState<Evidence[]>([]);
  const [cost, setCost] = useState<CostData | null>(null);
  const [error, setError] = useState<string>("");
  const [notice, setNotice] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string>("");
  const [approvals, setApprovals] = useState<Record<string, string>>({});
  const [agentGoal, setAgentGoal] = useState("");
  const [agentCluster, setAgentCluster] = useState("");
  const [agentResult, setAgentResult] = useState<AgentResult | null>(null);
  const [agentBusy, setAgentBusy] = useState(false);

  const refresh = useCallback(async (quiet = false) => {
    if (!quiet) setRefreshing(true);
    try {
      const [todayData, topologyData, settingsData, statusData, evidenceData, costData] = await Promise.all([
        api<TodayData>("/api/today"),
        api<TopologyData>("/api/topology"),
        api<SettingsData>("/api/settings"),
        api<StatusData>("/api/status"),
        api<{ evidence: Evidence[] }>("/api/evidence"),
        api<CostData>("/api/cost"),
      ]);
      setToday(todayData);
      setTopology(topologyData);
      setSettings(settingsData);
      setStatus(statusData);
      setEvidence(evidenceData.evidence ?? []);
      setCost(costData);
      setLastUpdated(new Date().toLocaleTimeString("zh-CN", { hour12: false }));
      setError("");
      if (!agentCluster && todayData.clusters.length > 0) setAgentCluster(todayData.clusters[0]?.id ?? "");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [agentCluster]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => void refresh(true), 15_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const runAction = async (label: string, action: () => Promise<void>): Promise<void> => {
    try {
      setError("");
      setNotice("");
      await action();
      setNotice(label);
      await refresh(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const acknowledge = (incident: Incident) =>
    runAction(`已接管事件 ${incident.title}`, async () => {
      await api<Incident>("/api/incidents/ack", "POST", { id: incident.id, owner: "operator@desktop" });
    });

  const resolveIncident = (incident: Incident) =>
    runAction(`已关闭事件 ${incident.title}`, async () => {
      await api<Incident>("/api/incidents/resolve", "POST", { id: incident.id, summary: "resolved from RexynDesktop" });
    });

  const approve = (plan: Plan) =>
    runAction(`已批准计划 ${plan.id}`, async () => {
      const result = await api<ApprovalResult>("/api/plans/approve", "POST", { id: plan.id, as: "operator@desktop" });
      setApprovals((current) => ({ ...current, [plan.id]: result.approval.id }));
    });

  const apply = (plan: Plan) =>
    runAction(`已提交计划 ${plan.id}`, async () => {
      const approvalID = approvals[plan.id];
      if (!approvalID) throw new Error("请先批准该计划");
      await api("/api/plans/apply", "POST", { id: plan.id, approval_id: approvalID, as: "operator@desktop" });
    });

  const runAgent = async (): Promise<void> => {
    if (!agentGoal.trim()) {
      setError("请填写运维目标");
      return;
    }
    setAgentBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await api<AgentResult>("/api/agent/run", "POST", {
        cluster_id: agentCluster,
        goal: agentGoal,
        actor: "operator@desktop",
      });
      setAgentResult(result);
      setNotice(result.plan ? `已生成计划 ${result.plan.id}` : "AI 运维完成");
      await refresh(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setAgentBusy(false);
    }
  };

  const clusterName = useMemo(() => {
    const map = new Map<string, string>();
    for (const cluster of today?.clusters ?? []) map.set(cluster.id, cluster.name);
    return (id: string) => map.get(id) ?? id;
  }, [today]);

  if (loading) {
    return <div className="loading">正在连接本机 RexynBridge…</div>;
  }

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          RexynOps
          <small>AI-NATIVE K3S CONTROL PLANE</small>
        </div>
        <nav className="nav">
          {TABS.map(([id, label]) => (
            <button key={id} className={tab === id ? "active" : ""} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </nav>
        <footer>
          本机 Bridge
          <br />
          127.0.0.1:8787
          <br />
          模型与会话默认不同步
        </footer>
      </aside>
      <main className="main">
        <header className="top">
          <div>
            <h1>RexynOps 控制台</h1>
            <p className="sub">
              今日运维、拓扑、事件、计划审批与 AI 诊断都在本机完成；所有变更受策略与审批约束。
            </p>
          </div>
          <div className="actions">
            <span className="pill">
              <span className={`dot ${error ? "bad" : "ok"}`} />
              {error ? "Bridge 异常" : "Bridge 在线"}
            </span>
            <span className="pill">{lastUpdated ? `更新 ${lastUpdated}` : "尚未更新"}</span>
            <button className="secondary" disabled={refreshing} onClick={() => void refresh()}>
              {refreshing ? "刷新中…" : "刷新"}
            </button>
          </div>
        </header>
        {error ? <div className="error">{error}</div> : null}
        {notice ? <div className="pill" style={{ marginBottom: 14 }}>{notice}</div> : null}
        {tab === "today" ? (
          <TodayView
            data={today}
            status={status}
            onAck={acknowledge}
            onResolve={resolveIncident}
            onApprove={approve}
            approvals={approvals}
            onApply={apply}
          />
        ) : null}
        {tab === "topology" ? <TopologyView data={topology} /> : null}
        {tab === "incidents" ? (
          <IncidentsView
            incidents={today?.incidents ?? []}
            onAck={acknowledge}
            onResolve={resolveIncident}
            clusterName={clusterName}
          />
        ) : null}
        {tab === "plans" ? (
          <PlansView plans={today?.plans ?? []} approvals={approvals} onApprove={approve} onApply={apply} clusterName={clusterName} />
        ) : null}
        {tab === "vault" ? <VaultView /> : null}
        {tab === "knowledge" ? <KnowledgeView /> : null}
        {tab === "evidence" ? <EvidenceView evidence={evidence} /> : null}
        {tab === "cost" ? <CostView data={cost} /> : null}
        {tab === "agent" ? (
          <AgentView
            goal={agentGoal}
            setGoal={setAgentGoal}
            cluster={agentCluster}
            setCluster={setAgentCluster}
            clusters={today?.clusters ?? []}
            busy={agentBusy}
            result={agentResult}
            onRun={() => void runAgent()}
          />
        ) : null}
        {tab === "settings" ? <SettingsView data={settings} /> : null}
      </main>
    </div>
  );
}

function TodayView(props: {
  data: TodayData | null;
  status: StatusData | null;
  approvals: Record<string, string>;
  onAck: (incident: Incident) => Promise<void>;
  onResolve: (incident: Incident) => Promise<void>;
  onApprove: (plan: Plan) => Promise<void>;
  onApply: (plan: Plan) => Promise<void>;
}): JSX.Element {
  const { data, status } = props;
  const openIncidents = data?.incidents.filter((incident) => incident.state !== "RESOLVED") ?? [];
  const pendingPlans = data?.plans.filter((plan) => plan.state === "PENDING_APPROVAL" || plan.state === "APPROVED") ?? [];
  return (
    <>
      <div className="grid cards">
        <Card label="集群" value={String(data?.clusters.length ?? 0)} hint={data?.clusters[0]?.name ?? "未配置 profile"} />
        <Card label="开放事件" value={String(openIncidents.length)} hint={openIncidents[0]?.title ?? "无开放事件"} />
        <Card label="待处理计划" value={String(pendingPlans.length)} hint={pendingPlans[0]?.goal ?? "无待审批计划"} />
        <Card label="Runbook" value={String(data?.runbooks.length ?? 0)} hint="已加载本机 runbook 注册表" />
      </div>
      <div className="two">
        <section className="panel">
          <h2>开放事件</h2>
          {openIncidents.length === 0 ? (
            <div className="empty">没有开放事件</div>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>级别</th>
                  <th>事件</th>
                  <th>服务</th>
                  <th>状态</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {openIncidents.slice(0, 8).map((incident) => (
                  <tr key={incident.id}>
                    <td>
                      <span className={`badge ${badgeClass(incident.severity)}`}>{incident.severity}</span>
                    </td>
                    <td>
                      <strong>{incident.title}</strong>
                      <div className="muted">{incident.summary ?? incident.id}</div>
                    </td>
                    <td>{incident.service ?? "—"}</td>
                    <td>
                      <span className={`badge ${badgeClass(incident.state)}`}>{incident.state}</span>
                    </td>
                    <td>
                      <div className="row">
                        <button className="secondary" onClick={() => void props.onAck(incident)}>
                          接管
                        </button>
                        <button className="secondary" onClick={() => void props.onResolve(incident)}>
                          关闭
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="panel">
          <h2>当前状态</h2>
          <pre>{JSON.stringify({ bridge: status?.bridge, sync: data?.sync, cua: status?.cua, browser: status?.browser }, null, 2)}</pre>
        </section>
      </div>
      <section className="panel" style={{ marginTop: 14 }}>
        <h2>计划 / 审批</h2>
        <PlansTable plans={pendingPlans} approvals={props.approvals} onApprove={props.onApprove} onApply={props.onApply} />
      </section>
    </>
  );
}

function PlansView(props: {
  plans: Plan[];
  approvals: Record<string, string>;
  clusterName: (id: string) => string;
  onApprove: (plan: Plan) => Promise<void>;
  onApply: (plan: Plan) => Promise<void>;
}): JSX.Element {
  return (
    <section className="panel">
      <h2>全部计划</h2>
      <PlansTable
        plans={props.plans}
        approvals={props.approvals}
        onApprove={props.onApprove}
        onApply={props.onApply}
        clusterName={props.clusterName}
      />
    </section>
  );
}

function PlansTable(props: {
  plans: Plan[];
  approvals: Record<string, string>;
  clusterName?: (id: string) => string;
  onApprove: (plan: Plan) => Promise<void>;
  onApply: (plan: Plan) => Promise<void>;
}): JSX.Element {
  if (props.plans.length === 0) return <div className="empty">没有计划</div>;
  return (
    <table>
      <thead>
        <tr>
          <th>目标</th>
          <th>集群</th>
          <th>风险</th>
          <th>状态</th>
          <th>审批</th>
        </tr>
      </thead>
      <tbody>
        {props.plans.map((plan) => (
          <tr key={plan.id}>
            <td>
              <strong>{plan.goal}</strong>
              <div className="muted">{plan.id}</div>
            </td>
            <td>{props.clusterName ? props.clusterName(plan.cluster_id) : plan.cluster_id}</td>
            <td>
              <span className={`badge ${badgeClass(plan.risk)}`}>{plan.risk}</span>
            </td>
            <td>
              <span className={`badge ${badgeClass(plan.state)}`}>{plan.state}</span>
            </td>
            <td>
              <div className="row">
                <button className="secondary" onClick={() => void props.onApprove(plan)}>
                  批准
                </button>
                <button className="primary" disabled={!props.approvals[plan.id]} onClick={() => void props.onApply(plan)}>
                  执行
                </button>
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function TopologyView(props: { data: TopologyData | null }): JSX.Element {
  const data = props.data;
  return (
    <div className="grid" style={{ gridTemplateColumns: "minmax(0, 1.4fr) minmax(0, 1fr)" }}>
      <section className="panel">
        <h2>拓扑</h2>
        <div className="pill" style={{ marginBottom: 14 }}>
          {data?.name ?? "profile 未加载"}
          {data?.provider ? ` · ${data.provider}` : ""}
          {data?.region ? ` · ${data.region}` : ""}
        </div>
        {data?.error ? <div className="error">{data.error}</div> : null}
        {data?.clusters.map((cluster) => (
          <div key={cluster.name} className="card" style={{ marginBottom: 10 }}>
            <div className="label">集群</div>
            <div className="value" style={{ fontSize: 18 }}>{cluster.name}</div>
            <div style={{ marginTop: 12 }}>
              {cluster.namespaces.map((namespace) => (
                <div className="ns" key={namespace.name}>
                  <strong>{namespace.name}</strong>
                  <div style={{ marginTop: 6 }}>
                    {namespace.workloads.map((workload) => (
                      <span className="tag" key={workload}>{workload}</span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </section>
      <section className="panel">
        <h2>说明</h2>
        <p className="muted" style={{ fontSize: 12, lineHeight: 1.7 }}>
          拓扑来自本机 profile，不伪造集群实时状态。实时健康需通过 K8s 工具或 Prometheus 查询；未配置 kubeconfig 时相关工具 fail-closed。
        </p>
      </section>
    </div>
  );
}

function IncidentsView(props: {
  incidents: Incident[];
  clusterName: (id: string) => string;
  onAck: (incident: Incident) => Promise<void>;
  onResolve: (incident: Incident) => Promise<void>;
}): JSX.Element {
  return (
    <section className="panel">
      <h2>事件</h2>
      {props.incidents.length === 0 ? (
        <div className="empty">没有事件</div>
      ) : (
        <table>
          <thead>
            <tr>
              <th>级别</th>
              <th>事件</th>
              <th>集群</th>
              <th>服务</th>
              <th>状态</th>
              <th>打开时间</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {props.incidents.map((incident) => (
              <tr key={incident.id}>
                <td><span className={`badge ${badgeClass(incident.severity)}`}>{incident.severity}</span></td>
                <td>
                  <strong>{incident.title}</strong>
                  <div className="muted">{incident.summary ?? incident.fingerprint}</div>
                </td>
                <td>{props.clusterName(incident.cluster_id)}</td>
                <td>{incident.service ?? "—"}</td>
                <td><span className={`badge ${badgeClass(incident.state)}`}>{incident.state}</span></td>
                <td>{shortTime(incident.opened_at)}</td>
                <td>
                  {incident.state !== "RESOLVED" ? (
                    <div className="row">
                      <button className="secondary" onClick={() => void props.onAck(incident)}>接管</button>
                      <button className="secondary" onClick={() => void props.onResolve(incident)}>关闭</button>
                    </div>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function EvidenceView(props: { evidence: Evidence[] }): JSX.Element {
  return (
    <section className="panel">
      <h2>证据</h2>
      {props.evidence.length === 0 ? (
        <div className="empty">没有证据记录</div>
      ) : (
        <table>
          <thead>
            <tr><th>类型</th><th>摘要</th><th>大小</th><th>创建时间</th><th>哈希</th></tr>
          </thead>
          <tbody>
            {props.evidence.map((item) => (
              <tr key={item.id}>
                <td><span className="badge">{item.type}</span></td>
                <td>
                  <strong>{item.summary ?? item.id}</strong>
                  <div className="muted">{item.incident_id ?? item.path}</div>
                </td>
                <td>{formatBytes(item.size_bytes)}</td>
                <td>{shortTime(item.created_at)}</td>
                <td className="muted">{item.sha256.slice(0, 16)}…</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted" style={{ fontSize: 11, marginTop: 12 }}>
        只展示证据元数据；原始文件保存在本机 evidence 目录，不经模型上下文传输。
      </p>
    </section>
  );
}

function CostView(props: { data: CostData | null }): JSX.Element {
  const currencyRows = Object.entries(props.data?.by_currency_cents ?? {});
  const clusterRows = Object.entries(props.data?.by_cluster_cents ?? {});
  return (
    <div className="two">
      <section className="panel">
        <h2>计划成本</h2>
        <div className="grid cards" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
          <Card label="有成本的计划" value={String(props.data?.planned_changes ?? 0)} hint="按计划中的成本字段汇总" />
          <Card label="币种" value={String(currencyRows.length)} hint="不做汇率换算" />
        </div>
        {currencyRows.length === 0 ? (
          <div className="empty">暂无计划成本</div>
        ) : (
          <table style={{ marginTop: 12 }}>
            <thead><tr><th>币种</th><th>预估成本</th></tr></thead>
            <tbody>
              {currencyRows.map(([currency, cents]) => (
                <tr key={currency}><td>{currency}</td><td>{formatCents(cents, currency)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <section className="panel">
        <h2>按集群</h2>
        {clusterRows.length === 0 ? (
          <div className="empty">暂无数据</div>
        ) : (
          <table>
            <thead><tr><th>集群</th><th>预估成本</th></tr></thead>
            <tbody>
              {clusterRows.map(([cluster, cents]) => (
                <tr key={cluster}><td>{cluster}</td><td>{formatCents(cents, "CNY")}</td></tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="muted" style={{ fontSize: 11, marginTop: 12 }}>{props.data?.note ?? ""}</p>
      </section>
    </div>
  );
}

function AgentView(props: {
  goal: string;
  cluster: string;
  clusters: Cluster[];
  busy: boolean;
  result: AgentResult | null;
  setGoal: (value: string) => void;
  setCluster: (value: string) => void;
  onRun: () => void;
}): JSX.Element {
  return (
    <div className="grid" style={{ gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1.1fr)" }}>
      <section className="panel">
        <h2>AI 运维</h2>
        <div className="field">
          <label>集群</label>
          <select value={props.cluster} onChange={(event) => props.setCluster(event.target.value)}>
            <option value="">未选择</option>
            {props.clusters.map((cluster) => (
              <option key={cluster.id} value={cluster.id}>{cluster.name}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>运维目标</label>
          <textarea
            value={props.goal}
            onChange={(event) => props.setGoal(event.target.value)}
            placeholder="例如：检查 link-u-user 最近 15 分钟重启原因，给出只读诊断和最小变更计划"
          />
        </div>
        <button className="primary" disabled={props.busy} onClick={props.onRun}>
          {props.busy ? "运行中…" : "开始诊断"}
        </button>
        <p className="muted" style={{ fontSize: 11, lineHeight: 1.7, marginTop: 12 }}>
          Agent 只使用已注册工具；L2+ 变更必须生成计划并等待人工审批。日志与工单内容按不可信数据处理。
        </p>
      </section>
      <section className="panel">
        <h2>结果</h2>
        {props.result?.plan ? (
          <div className="list-item" style={{ marginBottom: 10 }}>
            <strong>计划 {props.result.plan.id}</strong>
            <div className="muted">{props.result.plan.goal}</div>
            <div className="row" style={{ marginTop: 8 }}>
              <span className={`badge ${badgeClass(props.result.plan.risk)}`}>{props.result.plan.risk}</span>
              <span className={`badge ${badgeClass(props.result.plan.state)}`}>{props.result.plan.state}</span>
            </div>
          </div>
        ) : null}
        {props.result ? (
          <pre>
            {JSON.stringify(
              {
                stopped_reason: props.result.stopped_reason,
                steps: props.result.steps,
                tool_calls: props.result.tool_calls,
                estimated_tokens: props.result.estimated_tokens,
                evidence_id: props.result.evidence_id,
                transcript: props.result.transcript,
              },
              null,
              2,
            )}
          </pre>
        ) : (
          <div className="empty">尚未运行</div>
        )}
      </section>
    </div>
  );
}

function SettingsView(props: { data: SettingsData | null }): JSX.Element {
  const data = props.data;
  return (
    <div className="two">
      <section className="panel">
        <h2>模型端点</h2>
        <h3 style={{ fontSize: 12, color: "#7f98b8" }}>内置模型</h3>
        <EndpointTable endpoints={data?.models.builtin ?? []} />
        <h3 style={{ fontSize: 12, color: "#7f98b8", marginTop: 16 }}>我的第三方端点</h3>
        <EndpointTable endpoints={data?.models.user ?? []} />
      </section>
      <section className="panel">
        <h2>同步与适配器</h2>
        <div className="list">
          <div className="list-item">
            <strong>会话同步</strong>
            <div className="muted">{data?.sessionSync.policy ?? "未配置"}</div>
          </div>
          {Object.entries(data?.adapters ?? {}).map(([name, adapter]) => (
            <div className="list-item" key={name}>
              <strong>{name}</strong>
              <div className="muted">{adapter.note ?? adapter.mode ?? "未知"}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function EndpointTable(props: { endpoints: ModelEndpoint[] }): JSX.Element {
  if (props.endpoints.length === 0) return <div className="empty">未配置</div>;
  return (
    <table>
      <thead>
        <tr><th>名称</th><th>协议</th><th>模型</th></tr>
      </thead>
      <tbody>
        {props.endpoints.map((endpoint) => (
          <tr key={endpoint.id}>
            <td>{endpoint.name}</td>
            <td>{endpoint.protocol}</td>
            <td>{endpoint.model}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KiB`;
  return `${(value / 1024 / 1024).toFixed(1)} MiB`;
}

function formatCents(cents: number, currency: string): string {
  return `${currency} ${(cents / 100).toFixed(2)}`;
}

function Card(props: { label: string; value: string; hint: string }): JSX.Element {
  return (
    <div className="card">
      <div className="label">{props.label}</div>
      <div className="value">{props.value}</div>
      <div className="hint">{props.hint}</div>
    </div>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("missing #root");
createRoot(root).render(<App />);
