import { useCallback, useEffect, useState, type ReactElement } from "react";
import { BookOpen, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge.js";
import { Button } from "@/components/ui/button.js";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog.js";
import { Input } from "@/components/ui/input.js";
import { Textarea } from "@/components/ui/textarea.js";
import { cn } from "@/components/lib/utils.js";
import { bridge, errorText, formatTime } from "./bridge.js";
import { Empty, Field, Notice, Panel } from "./ui.js";

/**
 * Team knowledge base panel.
 *
 * Search and writes both go through the Bridge (`/local/knowledge/*`), which is
 * the only component holding a server token. The panel shows what the server
 * actually did — keyword vs hybrid, how many hits each side produced, and how
 * long the round trip took — because "no results" and "index is cold" look the
 * same to an operator otherwise.
 */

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

export function RexynKnowledgePanel(props: {
  project?: { name: string; environment: string; cluster_id?: string };
}): ReactElement {
  const defaultScope = props.project?.cluster_id ? `project:${props.project.cluster_id}` : "global";
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [entries, setEntries] = useState<KbEntry[]>([]);
  const [error, setError] = useState("");
  const [signedOut, setSignedOut] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<KbEntry | null>(null);
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState({ title: "", scope: defaultScope, markdown: "", tags: "" });
  const [notice, setNotice] = useState("");
  const [serverUrl, setServerUrl] = useState("http://127.0.0.1:41488");
  const [loginError, setLoginError] = useState("");

  const loadRecent = useCallback(async () => {
    try {
      const list = await bridge<{ entries: KbEntry[] }>("/local/knowledge/entries?limit=30");
      setEntries(list.entries ?? []);
      setSignedOut(false);
      setError("");
    } catch (cause) {
      const message = errorText(cause);
      if (message.includes("not_signed_in") || message.includes("not signed in")) {
        setSignedOut(true);
        try {
          const session = await bridge<{ serverUrl?: string }>("/local/session");
          if (session.serverUrl) setServerUrl(session.serverUrl);
        } catch {
          // Logged out and no remembered server: keep the default.
        }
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
      const found = await bridge<SearchResult>(`/local/knowledge/search?q=${encodeURIComponent(trimmed)}&limit=10`);
      setResult(found);
      setError("");
    } catch (cause) {
      setError(errorText(cause));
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
      const saved = await bridge<{ entry: KbEntry; created: boolean; chunks: number }>(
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
      setNotice(`${saved.created ? "已新建" : "已更新"}「${saved.entry.title}」，切分 ${saved.chunks} 块并建索引。`);
      setDraft({ title: "", scope: defaultScope, markdown: "", tags: "" });
      setComposing(false);
      await loadRecent();
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setBusy(false);
    }
  };

  if (signedOut) {
    return (
      <Panel title="知识库" description="知识库与跨设备流转都在服务端，当前 Bridge 尚未登录。">
        <div className="mx-auto flex max-w-md flex-col gap-2 py-6">
          <Field label="服务端地址">
            <Input value={serverUrl} onChange={(event) => setServerUrl(event.target.value)} />
          </Field>
          <Button
            size="sm"
            onClick={() =>
              void startLogin(serverUrl).catch((cause) => setLoginError(errorText(cause)))
            }
          >
            打开浏览器登录
          </Button>
          {loginError ? <Notice tone="error">{loginError}</Notice> : null}
          <p className="text-[11px] leading-relaxed text-foreground-subtle">
            登录在系统浏览器完成，令牌只保存在本机 Bridge；主窗口拿不到它。
          </p>
        </div>
      </Panel>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <Panel
        title="知识库"
        description={
          result
            ? "混合检索：关键词 + 向量，RRF 融合后按覆盖度重排"
            : `混合检索：关键词 + 向量；默认 scope ${defaultScope}`
        }
        actions={
          <Button variant="outline" size="sm" onClick={() => setComposing((value) => !value)}>
            {composing ? "收起" : "沉淀一条"}
          </Button>
        }
      >
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void search(query);
          }}
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-foreground-subtle" />
            <Input
              className="pl-8"
              placeholder="例如：NodePort 不通 / 镜像 404 / CAM 权限"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          <Button size="sm" type="submit" disabled={busy}>
            {busy ? "检索中…" : "检索"}
          </Button>
        </form>

        {notice ? (
          <div className="mt-3">
            <Notice>{notice}</Notice>
          </div>
        ) : null}
        {error ? (
          <div className="mt-3">
            <Notice tone="error">{error}</Notice>
          </div>
        ) : null}

        {composing ? (
          <div className="mt-3 flex flex-col gap-2 rounded-lg border border-border bg-background p-3">
            <div className="grid gap-2 md:grid-cols-2">
              <Field label="标题">
                <Input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} />
              </Field>
              <Field label="scope">
                <Input value={draft.scope} onChange={(event) => setDraft({ ...draft, scope: event.target.value })} />
              </Field>
            </div>
            <Field label="正文（Markdown，只写已验证的事实）">
              <Textarea
                rows={7}
                className="font-mono text-[12px]"
                placeholder={"## 问题描述\n\n…\n\n## 解决方案\n\n…"}
                value={draft.markdown}
                onChange={(event) => setDraft({ ...draft, markdown: event.target.value })}
              />
            </Field>
            <div className="grid items-end gap-2 md:grid-cols-[1fr_auto]">
              <Field label="标签（逗号分隔）">
                <Input value={draft.tags} onChange={(event) => setDraft({ ...draft, tags: event.target.value })} />
              </Field>
              <Button size="sm" disabled={busy} onClick={() => void submit()}>
                保存并索引
              </Button>
            </div>
            <p className="text-[11px] text-foreground-subtle">
              必须写成「问题描述 / 解决方案」两节；猜测会被服务端规则拒绝。
            </p>
          </div>
        ) : null}

        {result ? (
          <div className="mt-4">
            <div className="flex flex-wrap items-center gap-3 border-b border-border pb-2 text-[11px] text-foreground-subtle">
              <Badge variant="outline" className={result.mode === "hybrid" ? "border-primary/40 text-primary" : ""}>
                {result.mode === "hybrid" ? "混合" : "关键词"}
              </Badge>
              <span>
                命中 {result.count} · 关键词 {result.keywordHits} · 向量 {result.vectorHits} · {result.elapsedMs}ms
              </span>
              {result.variants && result.variants.length > 1 ? (
                <span>改写：{result.variants.slice(1).join(" / ")}</span>
              ) : null}
            </div>
            {result.hits.length === 0 ? (
              <Empty>没有命中。换个说法，或先沉淀一条经验。</Empty>
            ) : (
              <ol className="mt-3 flex flex-col gap-2.5">
                {result.hits.map((hit) => (
                  <li key={hit.entryId} className="rounded-lg border border-border bg-background p-3">
                    <div className="flex items-center gap-3">
                      <strong className="text-[13px] text-foreground">{hit.title}</strong>
                      <span className="h-1 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                        <span
                          className="block h-full bg-primary"
                          style={{ width: `${Math.min(100, Math.max(6, hit.score * 100))}%` }}
                        />
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-foreground-subtle">
                      <Badge variant="outline">{hit.scope}</Badge>
                      <span>{hit.source === "keyword" ? "关键词" : "融合"}</span>
                      <span className="tabular-nums">{hit.score.toFixed(4)}</span>
                    </div>
                    <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-foreground-subtle">{hit.snippet}</p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        ) : (
          <div className="mt-4">
            <div className="flex items-baseline justify-between border-b border-border pb-2 text-[11px] text-foreground-subtle">
              <strong className="text-xs text-foreground">最近更新</strong>
              <span>{entries.length} 条</span>
            </div>
            {entries.length === 0 ? (
              <Empty>还没有知识条目。点「沉淀一条」开始。</Empty>
            ) : (
              <ul className="mt-2 flex flex-col gap-1.5">
                {entries.map((entry) => (
                  <li key={entry.id}>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2.5 text-left hover:bg-selected"
                      onClick={() => setOpen(entry)}
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-xs font-medium text-foreground">{entry.title}</span>
                        <span className="mt-0.5 block text-[11px] text-foreground-subtle">
                          {entry.scope} · {formatTime(entry.updatedAt)}
                        </span>
                      </span>
                      <span className="flex shrink-0 gap-1">
                        {entry.tags.slice(0, 3).map((tag) => (
                          <Badge key={tag} variant="outline">
                            {tag}
                          </Badge>
                        ))}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Panel>

      <Dialog open={open !== null} onOpenChange={(value) => (value ? undefined : setOpen(null))}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BookOpen className="size-4" aria-hidden="true" />
              {open?.title}
            </DialogTitle>
            <DialogDescription>
              {open?.scope} · {open?.status} · 更新于 {formatTime(open?.updatedAt)}
            </DialogDescription>
          </DialogHeader>
          {open ? (
            <div className="flex flex-col gap-3">
              {open.tags.length > 0 ? (
                <div className="flex flex-wrap gap-1">
                  {open.tags.map((tag) => (
                    <Badge key={tag} variant="outline">
                      {tag}
                    </Badge>
                  ))}
                </div>
              ) : null}
              <pre className="max-h-[55vh] overflow-auto rounded-lg border border-border bg-background p-3 font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap">
                {open.markdown}
              </pre>
              {open.originDevice ? (
                <p className={cn("text-[11px] text-foreground-subtle")}>来源设备：{open.originDevice}</p>
              ) : null}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

async function startLogin(serverUrl: string): Promise<void> {
  const started = await bridge<{ authorizeUrl: string }>("/local/auth/login/start", "POST", {
    serverUrl: serverUrl.trim() || undefined,
  });
  window.open(started.authorizeUrl, "_blank", "noopener,noreferrer");
}
