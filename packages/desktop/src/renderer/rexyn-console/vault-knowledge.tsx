import { useCallback, useEffect, useMemo, useState, type JSX } from "react";

/**
 * Project vault and knowledge panels.
 *
 * They live in their own module because main.tsx is already large, and because
 * both panels talk to the Bridge only — never to the server directly. The desktop
 * does not hold a server token (DevDocs 21/08 §4), so every read goes through
 * /local/*, which is guarded by the loopback token the main process injects.
 */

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

async function call<T>(path: string, method: "GET" | "POST" = "GET", body?: unknown): Promise<T> {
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
      const parsed = JSON.parse(response.body) as { error?: string; message?: string };
      detail = parsed.message || parsed.error || detail;
    } catch {
      // Non-JSON bodies are surfaced as-is; a proxy error is not JSON.
    }
    throw new Error(response.error || detail || `Bridge 返回 ${response.status}`);
  }
  return JSON.parse(response.body) as T;
}

// ---------------------------------------------------------------------------
// project vault
// ---------------------------------------------------------------------------

interface VaultEntry {
  id: string;
  relPath: string;
  kind: string;
  label: string;
  purpose: string;
  sensitivity: string;
  aiAccess: string;
  regenerable: boolean;
  checksum?: string;
  sizeBytes: number;
  fileMode?: string;
  status: string;
  tags: string[];
  sceneAction?: string;
  sceneTrigger?: string;
  createdAt: string;
}

interface VaultScan {
  scanned: number;
  registered: number;
  untracked: string[];
  modified: string[];
  missing: string[];
  symlinks: string[];
  tooLarge: string[];
  durationMs: number;
  scannedAt: string;
}

interface VaultSummary {
  root: string;
  project: { name?: string; projectId?: string; clusterId?: string; env?: string };
  counts: { total: number; full: number; metadataOnly: number; denied: number };
  lastScanAt: string;
}

const ACCESS_LABEL: Record<string, string> = {
  full: "AI 可读全文",
  "metadata-only": "仅元数据",
  deny: "完全禁止",
};

const ACCESS_HINT: Record<string, string> = {
  full: "模型可以读取内容，用于排障推理",
  "metadata-only": "模型只知道存在与用途，读不到字节",
  deny: "模型连存在都不可见",
};

const GROUP_ORDER = ["credentials", "artifacts", "notes", "logs"] as const;
const GROUP_LABEL: Record<string, string> = {
  credentials: "凭据",
  artifacts: "产物",
  notes: "笔记",
  logs: "日志",
};

type AnomalyKind = "untracked" | "modified" | "missing" | "symlinks";

export function VaultView(): JSX.Element {
  const [summary, setSummary] = useState<VaultSummary | null>(null);
  const [entries, setEntries] = useState<VaultEntry[]>([]);
  const [scan, setScan] = useState<VaultScan | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<VaultEntry | null>(null);
  const [filter, setFilter] = useState<AnomalyKind | "">("");
  const [query, setQuery] = useState("");
  const [revealed, setRevealed] = useState<{ relPath: string; content: string } | null>(null);
  const [revealError, setRevealError] = useState("");

  const load = useCallback(async () => {
    try {
      const [s, list] = await Promise.all([
        call<VaultSummary>("/local/vault/summary"),
        call<{ entries: VaultEntry[] }>("/local/vault/entries"),
      ]);
      setSummary(s);
      setEntries(list.entries ?? []);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const runScan = async (register: boolean) => {
    setBusy(true);
    try {
      const result = await call<VaultScan>("/local/vault/scan", "POST", {
        register,
        actor: "desktop",
      });
      setScan(result);
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const reveal = async (entry: VaultEntry) => {
    setRevealError("");
    setRevealed(null);
    try {
      const result = await call<{ content: string }>("/local/vault/read", "POST", {
        relPath: entry.relPath,
        actor: "user",
      });
      setRevealed({ relPath: entry.relPath, content: result.content });
    } catch (cause) {
      setRevealError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const anomalyPaths =
      filter && scan ? new Set(scan[filter]) : null;
    return entries.filter((entry) => {
      if (anomalyPaths && !anomalyPaths.has(entry.relPath)) return false;
      if (!needle) return true;
      return (
        entry.relPath.toLowerCase().includes(needle) ||
        entry.purpose.toLowerCase().includes(needle) ||
        entry.kind.toLowerCase().includes(needle)
      );
    });
  }, [entries, filter, query, scan]);

  const grouped = useMemo(() => {
    const map = new Map<string, VaultEntry[]>();
    for (const entry of filtered) {
      const group = entry.relPath.split("/")[0] ?? "其他";
      const list = map.get(group) ?? [];
      list.push(entry);
      map.set(group, list);
    }
    return [...map.entries()].sort(
      (a, b) =>
        (GROUP_ORDER as readonly string[]).indexOf(a[0]) -
        (GROUP_ORDER as readonly string[]).indexOf(b[0]),
    );
  }, [filtered]);

  if (error) {
    return (
      <section className="panel">
        <h2>项目文件</h2>
        <div className="vk-alert">
          <strong>Bridge 未能返回项目文件</strong>
          <p>{error}</p>
          <p className="muted">
            确认 <code>rexyn-bridge</code> 已用 <code>--vault-root</code> 启动，并在设置里填入本地令牌。
          </p>
          <button className="vk-btn" onClick={() => void load()}>
            重试
          </button>
        </div>
      </section>
    );
  }

  if (!summary) {
    return (
      <section className="panel">
        <h2>项目文件</h2>
        <div className="vk-skeleton" aria-busy="true">
          <div className="vk-skeleton-row" />
          <div className="vk-skeleton-row" />
          <div className="vk-skeleton-row" />
        </div>
      </section>
    );
  }

  const anomalies: { kind: AnomalyKind; label: string; tone: string }[] = [
    { kind: "untracked", label: "未登记", tone: "warn" },
    { kind: "modified", label: "已修改", tone: "warn" },
    { kind: "missing", label: "已丢失", tone: "danger" },
    { kind: "symlinks", label: "符号链接", tone: "muted" },
  ];

  return (
    <div className="vk">
      <section className="panel">
        <div className="vk-head">
          <div>
            <h2>项目文件</h2>
            <p className="muted vk-path">
              {summary.project.name || "未命名项目"} · {summary.root}
            </p>
          </div>
          <div className="vk-head-actions">
            <button className="vk-btn" disabled={busy} onClick={() => void runScan(false)}>
              {busy ? "扫描中…" : "扫描"}
            </button>
            <button className="vk-btn primary" disabled={busy} onClick={() => void runScan(true)}>
              扫描并登记
            </button>
          </div>
        </div>

        <div className="vk-stats">
          <Stat label="条目" value={String(summary.counts.total)} hint="登记在案的路径" />
          <Stat label="AI 可读全文" value={String(summary.counts.full)} hint="日志、笔记、产物" />
          <Stat label="仅元数据" value={String(summary.counts.metadataOnly)} hint="凭据默认在此档" />
          <Stat label="完全禁止" value={String(summary.counts.denied)} hint="云子账号等不可导出项" />
        </div>

        <p className="muted vk-note">
          保管箱只在本机；服务端只收到路径、用途与 AI 可读性，<strong>从不上传文件内容</strong>。
          {summary.lastScanAt ? ` 上次扫描：${shortTime(summary.lastScanAt)}` : ""}
        </p>

        {scan ? (
          <div className="vk-anomalies">
            {anomalies.map((item) => (
              <button
                key={item.kind}
                className={`vk-chip ${item.tone} ${filter === item.kind ? "active" : ""}`}
                onClick={() => setFilter(filter === item.kind ? "" : item.kind)}
              >
                {item.label}
                <strong>{scan[item.kind].length}</strong>
              </button>
            ))}
            {scan.tooLarge.length > 0 ? (
              <span className="vk-chip muted">
                过大未校验<strong>{scan.tooLarge.length}</strong>
              </span>
            ) : null}
            <span className="vk-scan-meta">
              {scan.scanned} 个文件 · {scan.durationMs}ms
              {scan.registered > 0 ? ` · 新登记 ${scan.registered}` : ""}
            </span>
          </div>
        ) : null}

        <div className="vk-toolbar">
          <input
            className="vk-input"
            placeholder="按路径 / 用途 / 类型筛选"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {filter ? (
            <button className="vk-btn ghost" onClick={() => setFilter("")}>
              清除筛选
            </button>
          ) : null}
        </div>

        {filtered.length === 0 ? (
          <div className="empty">
            {entries.length === 0
              ? "还没有登记任何文件。点「扫描并登记」把项目目录纳入保管箱。"
              : "当前筛选没有命中。"}
          </div>
        ) : (
          <div className="vk-groups">
            {grouped.map(([group, list]) => (
              <div key={group} className="vk-group">
                <div className="vk-group-head">
                  <span>{GROUP_LABEL[group] ?? group}</span>
                  <span className="muted">{list.length}</span>
                </div>
                <table>
                  <thead>
                    <tr>
                      <th>路径</th>
                      <th>类型</th>
                      <th>AI 可读性</th>
                      <th>敏感度</th>
                      <th>大小</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((entry) => (
                      <tr key={entry.id} className="vk-row" onClick={() => setSelected(entry)}>
                        <td>
                          <strong>{baseName(entry.relPath)}</strong>
                          <div className="muted">{dirName(entry.relPath)}</div>
                        </td>
                        <td>
                          <span className="badge">{entry.label}</span>
                        </td>
                        <td>
                          <span className={`vk-access ${entry.aiAccess}`}>
                            {ACCESS_LABEL[entry.aiAccess] ?? entry.aiAccess}
                          </span>
                        </td>
                        <td>
                          <span className={`vk-sens ${entry.sensitivity}`}>
                            {sensitivityLabel(entry.sensitivity)}
                          </span>
                        </td>
                        <td className="muted">{formatBytes(entry.sizeBytes)}</td>
                        <td className="muted">{entry.status === "active" ? "查看" : entry.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        )}
      </section>

      {selected ? (
        <div className="vk-drawer" role="dialog" aria-label="条目详情">
          <div className="vk-drawer-card">
            <div className="vk-drawer-head">
              <div>
                <h3>{baseName(selected.relPath)}</h3>
                <p className="muted">{selected.relPath}</p>
              </div>
              <button
                className="vk-btn ghost"
                onClick={() => {
                  setSelected(null);
                  setRevealed(null);
                  setRevealError("");
                }}
              >
                关闭
              </button>
            </div>

            <dl className="vk-dl">
              <dt>类型</dt>
              <dd>
                {selected.label} <span className="muted">({selected.kind})</span>
              </dd>
              <dt>用途</dt>
              <dd>{selected.purpose || <span className="muted">未填写</span>}</dd>
              <dt>AI 可读性</dt>
              <dd>
                {ACCESS_LABEL[selected.aiAccess]}
                <div className="muted">{ACCESS_HINT[selected.aiAccess]}</div>
              </dd>
              <dt>敏感度</dt>
              <dd>{sensitivityLabel(selected.sensitivity)}</dd>
              <dt>可重建</dt>
              <dd>{selected.regenerable ? "是（删了能重来）" : "否（删了就是事故）"}</dd>
              <dt>文件权限</dt>
              <dd className="muted">{selected.fileMode || "—"}</dd>
              <dt>校验值</dt>
              <dd className="muted vk-mono">{selected.checksum || "未计算"}</dd>
              {selected.sceneAction ? (
                <>
                  <dt>产生动作</dt>
                  <dd className="muted">{selected.sceneAction}</dd>
                </>
              ) : null}
              <dt>登记时间</dt>
              <dd className="muted">{shortTime(selected.createdAt)}</dd>
              {selected.tags.length > 0 ? (
                <>
                  <dt>标签</dt>
                  <dd>
                    {selected.tags.map((tag) => (
                      <span key={tag} className="badge" style={{ marginRight: 6 }}>
                        {tag}
                      </span>
                    ))}
                  </dd>
                </>
              ) : null}
            </dl>

            <div className="vk-drawer-actions">
              <button className="vk-btn" onClick={() => void reveal(selected)}>
                以我的身份查看内容
              </button>
              <span className="muted">
                以 Agent 身份读取时，仅 AI 可读全文的条目会成功。
              </span>
            </div>

            {revealError ? <div className="vk-alert">{revealError}</div> : null}
            {revealed && revealed.relPath === selected.relPath ? (
              <pre className="vk-content">{revealed.content}</pre>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Stat(props: { label: string; value: string; hint: string }): JSX.Element {
  return (
    <div className="vk-stat">
      <div className="vk-stat-label">{props.label}</div>
      <div className="vk-stat-value">{props.value}</div>
      <div className="vk-stat-hint">{props.hint}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// knowledge
// ---------------------------------------------------------------------------

interface SearchHit {
  entryId: string;
  title: string;
  scope: string;
  snippet: string;
  score: number;
  source: string;
}

interface SearchResult {
  query: string;
  mode: string;
  hits: SearchHit[];
  count: number;
  keywordHits: number;
  vectorHits: number;
  elapsedMs: number;
  variants?: string[];
}

interface KbEntry {
  id: string;
  title: string;
  scope: string;
  markdown: string;
  tags: string[];
  status: string;
  updatedAt: string;
  originDevice?: string;
}

export function KnowledgeView(): JSX.Element {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [entries, setEntries] = useState<KbEntry[]>([]);
  const [error, setError] = useState("");
  const [signedOut, setSignedOut] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<KbEntry | null>(null);
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState({ title: "", scope: "global", markdown: "", tags: "" });
  const [notice, setNotice] = useState("");

  const loadRecent = useCallback(async () => {
    try {
      const list = await call<{ entries: KbEntry[] }>("/local/knowledge/entries?limit=30");
      setEntries(list.entries ?? []);
      setSignedOut(false);
      setError("");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      if (message.includes("not_signed_in") || message.includes("not signed in")) {
        setSignedOut(true);
        return;
      }
      setError(message);
    }
  }, []);

  useEffect(() => {
    void loadRecent();
  }, [loadRecent]);

  const search = async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setResult(null);
      return;
    }
    setBusy(true);
    try {
      const found = await call<SearchResult>(
        `/local/knowledge/search?q=${encodeURIComponent(trimmed)}&limit=10`,
      );
      setResult(found);
      setError("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (!draft.title.trim() || !draft.markdown.trim()) {
      setError("标题与正文都不能为空");
      return;
    }
    setBusy(true);
    try {
      const tags = draft.tags
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean);
      const saved = await call<{ entry: KbEntry; created: boolean; chunks: number }>(
        "/local/knowledge/entries",
        "POST",
        {
          title: draft.title.trim(),
          scope: draft.scope.trim() || "global",
          markdown: draft.markdown,
          tags,
          dedupeKey: `desktop-${Date.now()}`,
        },
      );
      setNotice(
        `${saved.created ? "已新建" : "已更新"}「${saved.entry.title}」，切分 ${saved.chunks} 块并建索引。`,
      );
      setDraft({ title: "", scope: "global", markdown: "", tags: "" });
      setComposing(false);
      await loadRecent();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  if (signedOut) {
    return (
      <section className="panel">
        <h2>知识库</h2>
        <div className="empty">
          知识库在服务端，当前 Bridge 尚未登录。
          <div style={{ marginTop: 12 }}>
            <button className="vk-btn primary" onClick={() => void startLogin()}>
              打开浏览器登录
            </button>
          </div>
          <p className="muted" style={{ marginTop: 10, fontSize: 12 }}>
            登录在系统浏览器完成，令牌只保存在本机 Bridge。
          </p>
        </div>
      </section>
    );
  }

  return (
    <div className="vk">
      <section className="panel">
        <div className="vk-head">
          <div>
            <h2>知识库</h2>
            <p className="muted vk-path">混合检索：关键词 + 向量（RRF 融合后再排序）</p>
          </div>
          <div className="vk-head-actions">
            <button className="vk-btn" onClick={() => setComposing((v) => !v)}>
              {composing ? "收起" : "沉淀一条"}
            </button>
          </div>
        </div>

        <form
          className="vk-toolbar"
          onSubmit={(event) => {
            event.preventDefault();
            void search(query);
          }}
        >
          <input
            className="vk-input"
            placeholder="例如：NodePort 不通 / 镜像 404 / CAM 权限"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button className="vk-btn primary" type="submit" disabled={busy}>
            {busy ? "检索中…" : "检索"}
          </button>
        </form>

        {notice ? <div className="vk-notice">{notice}</div> : null}
        {error ? <div className="vk-alert">{error}</div> : null}

        {composing ? (
          <div className="vk-compose">
            <div className="vk-compose-row">
              <input
                className="vk-input"
                placeholder="标题"
                value={draft.title}
                onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              />
              <input
                className="vk-input"
                placeholder="scope，如 project:cls_linku_test"
                value={draft.scope}
                onChange={(event) => setDraft({ ...draft, scope: event.target.value })}
              />
            </div>
            <textarea
              className="vk-textarea"
              rows={8}
              placeholder={"# 问题描述\n\n…\n\n# 解决方案\n\n…"}
              value={draft.markdown}
              onChange={(event) => setDraft({ ...draft, markdown: event.target.value })}
            />
            <div className="vk-compose-row">
              <input
                className="vk-input"
                placeholder="标签，逗号分隔"
                value={draft.tags}
                onChange={(event) => setDraft({ ...draft, tags: event.target.value })}
              />
              <button className="vk-btn primary" disabled={busy} onClick={() => void submit()}>
                保存并索引
              </button>
            </div>
            <p className="muted vk-note">
              必须写成「问题描述 / 解决方案」两节，且只写已经验证过的事实——猜测会被服务端规则拒绝。
            </p>
          </div>
        ) : null}

        {result ? (
          <div className="vk-results">
            <div className="vk-result-meta">
              <span className={`vk-mode ${result.mode}`}>{result.mode === "hybrid" ? "混合" : "关键词"}</span>
              <span className="muted">
                命中 {result.count} · 关键词 {result.keywordHits} · 向量 {result.vectorHits} ·{" "}
                {result.elapsedMs}ms
              </span>
              {result.variants && result.variants.length > 1 ? (
                <span className="muted">改写：{result.variants.slice(1).join(" / ")}</span>
              ) : null}
            </div>
            {result.hits.length === 0 ? (
              <div className="empty">没有命中。换个说法，或先沉淀一条经验。</div>
            ) : (
              <ol className="vk-hit-list">
                {result.hits.map((hit) => (
                  <li key={hit.entryId} className="vk-hit">
                    <div className="vk-hit-head">
                      <strong>{hit.title}</strong>
                      <span className="vk-score" title={`融合分数 ${hit.score.toFixed(4)}`}>
                        <span style={{ width: `${Math.min(100, Math.max(6, hit.score * 100))}%` }} />
                      </span>
                    </div>
                    <div className="vk-hit-meta">
                      <span className="badge">{hit.scope}</span>
                      <span className="muted">{hit.source === "keyword" ? "关键词" : "融合"}</span>
                      <span className="muted">{hit.score.toFixed(4)}</span>
                    </div>
                    <p className="vk-snippet">{hit.snippet}</p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        ) : (
          <div className="vk-results">
            <div className="vk-result-meta">
              <strong>最近更新</strong>
              <span className="muted">{entries.length} 条</span>
            </div>
            {entries.length === 0 ? (
              <div className="empty">还没有知识条目。点「沉淀一条」开始。</div>
            ) : (
              <ul className="vk-entry-list">
                {entries.map((entry) => (
                  <li key={entry.id} className="vk-entry" onClick={() => setOpen(entry)}>
                    <div>
                      <strong>{entry.title}</strong>
                      <div className="muted">
                        {entry.scope} · {shortTime(entry.updatedAt)}
                      </div>
                    </div>
                    <div className="vk-entry-tags">
                      {entry.tags.slice(0, 3).map((tag) => (
                        <span key={tag} className="badge">
                          {tag}
                        </span>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {open ? (
        <div className="vk-drawer" role="dialog" aria-label="知识条目">
          <div className="vk-drawer-card">
            <div className="vk-drawer-head">
              <div>
                <h3>{open.title}</h3>
                <p className="muted">
                  {open.scope} · {open.status} · 更新于 {shortTime(open.updatedAt)}
                </p>
              </div>
              <button className="vk-btn ghost" onClick={() => setOpen(null)}>
                关闭
              </button>
            </div>
            {open.tags.length > 0 ? (
              <div className="vk-entry-tags" style={{ marginBottom: 12 }}>
                {open.tags.map((tag) => (
                  <span key={tag} className="badge">
                    {tag}
                  </span>
                ))}
              </div>
            ) : null}
            <pre className="vk-content">{open.markdown}</pre>
            {open.originDevice ? (
              <p className="muted vk-note">来源设备：{open.originDevice}</p>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

async function startLogin(): Promise<void> {
  try {
    const started = await call<{ authorizeUrl: string }>("/local/auth/login/start", "POST", {});
    window.open(started.authorizeUrl, "_blank", "noopener,noreferrer");
  } catch (cause) {
    // Surfacing this in the console is enough: the user is already looking at it.
    console.error("start login failed", cause);
  }
}

// ---------------------------------------------------------------------------

function baseName(path: string): string {
  const index = path.lastIndexOf("/");
  return index >= 0 ? path.slice(index + 1) : path;
}

function dirName(path: string): string {
  const index = path.lastIndexOf("/");
  return index >= 0 ? path.slice(0, index) : "";
}

function sensitivityLabel(value: string): string {
  switch (value) {
    case "public":
      return "公开";
    case "internal":
      return "内部";
    case "secret":
      return "机密";
    case "secret-non-exportable":
      return "不可导出";
    default:
      return value;
  }
}

function formatBytes(value: number): string {
  if (!value) return "—";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function shortTime(value?: string): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("zh-CN", { hour12: false });
}
