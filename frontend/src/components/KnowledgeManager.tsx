"use client";

import {
  Check,
  CircleAlert,
  CircleCheck,
  FileText,
  Globe,
  Link2,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  UploadCloud,
  X,
} from "lucide-react";
import { DragEvent, FormEvent, useCallback, useEffect, useRef, useState } from "react";

import Button from "@/components/ui/Button";
import Dialog, { ConfirmDialog } from "@/components/ui/Dialog";
import Markdown from "@/components/ui/Markdown";
import { EmptyState, ErrorState, inputClass, SkeletonRows } from "@/components/ui/States";
import { useToast } from "@/components/ui/Toast";
import { cx, errorMessage, formatBytes, formatDateTime, formatRelative } from "@/lib/format";
import {
  cancelDocument,
  createLearned,
  deleteDocument,
  DocumentChunk,
  getDocument,
  getDocuments,
  KnowledgeDocument,
  LearnPreview,
  previewFile,
  previewUrl,
  reprocessDocument,
  Scope,
  updateLearned,
} from "@/services/api";

const ACCEPT = ".pdf,.txt,.md,.markdown,.csv,.html,.htm,.docx,.xlsx";

/** O pop-up de importação fica pelo menos este tempo na tela, para dar retorno visual. */
const MIN_POPUP_MS = 3000;
/** Tempo máximo esperando a indexação terminar antes de fechar o pop-up (segue em segundo plano). */
const MAX_WAIT_MS = 120_000;

const STATUS = {
  pending: { label: "Na fila", tone: "text-[var(--foreground-muted)]" },
  processing: { label: "Processando", tone: "text-[var(--accent)]" },
  ready: { label: "Aprendido", tone: "text-[var(--success)]" },
  error: { label: "Erro", tone: "text-[var(--danger)]" },
};

interface KnowledgeManagerProps {
  scope: Exclude<Scope, "conversation">;
  projectId?: string | null;
  onChanged?: () => void;
  /** Mostra a área de importar arquivo/link (Aprender e Projetos). */
  showInputs?: boolean;
  /** Permite editar, reprocessar e remover (Configurações e Projetos). */
  editable?: boolean;
}

function useTicker(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

function seconds(ms: number) {
  return Math.max(0, Math.round(ms / 1000));
}

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

export default function KnowledgeManager({
  scope,
  projectId = null,
  onChanged,
  showInputs = true,
  editable = true,
}: KnowledgeManagerProps) {
  const { notify } = useToast();
  const [documents, setDocuments] = useState<KnowledgeDocument[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [url, setUrl] = useState("");

  // Fila de arquivos aguardando análise e o resumo proposto em revisão.
  const queueRef = useRef<File[]>([]);
  const [queueCount, setQueueCount] = useState(0);
  const [analyzing, setAnalyzing] = useState<{ label: string; startedAt: number } | null>(null);
  const [preview, setPreview] = useState<LearnPreview | null>(null);
  const [showFull, setShowFull] = useState(false);
  const [importing, setImporting] = useState<{ title: string; startedAt: number; estimate: number; done: boolean } | null>(
    null,
  );

  const [viewing, setViewing] = useState<{ document: KnowledgeDocument; chunks: DocumentChunk[] } | null>(null);
  const [editing, setEditing] = useState<KnowledgeDocument | null>(null);
  const [removing, setRemoving] = useState<KnowledgeDocument | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const now = useTicker(Boolean(analyzing || importing));

  const load = useCallback(async () => {
    try {
      setDocuments(await getDocuments({ scope, projectId }));
      setLoadError(null);
    } catch (error) {
      setLoadError(errorMessage(error));
    }
  }, [scope, projectId]);

  useEffect(() => {
    const first = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(first);
  }, [load]);

  const busy = documents?.some((document) => document.status === "pending" || document.status === "processing");
  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => void load(), 2000);
    return () => window.clearInterval(timer);
  }, [busy, load]);

  const previousBusy = useRef(false);
  useEffect(() => {
    if (previousBusy.current && !busy) onChanged?.();
    previousBusy.current = Boolean(busy);
  }, [busy, onChanged]);

  /* ---------------------------------------------------------- análise */

  async function analyze(run: () => Promise<{ preview: LearnPreview }>, label: string) {
    setAnalyzing({ label, startedAt: Date.now() });
    setShowFull(false);
    try {
      const { preview: result } = await run();
      setPreview(result);
      return true;
    } catch (error) {
      notify("error", `${label}: ${errorMessage(error)}`);
      // Falhou: segue para o próximo arquivo da fila, se houver.
      window.setTimeout(startNext, 0);
      return false;
    } finally {
      setAnalyzing(null);
    }
  }

  function startNext() {
    const next = queueRef.current.shift();
    setQueueCount(queueRef.current.length);
    if (next) void analyze(() => previewFile(next), next.name);
  }

  function addFiles(files: File[]) {
    if (!files.length) return;
    queueRef.current.push(...files);
    setQueueCount(queueRef.current.length);
    if (!preview && !analyzing && !importing) startNext();
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    addFiles(Array.from(event.dataTransfer.files));
  }

  async function submitUrl(event: FormEvent) {
    event.preventDefault();
    const target = url.trim();
    if (!target || analyzing || preview) return;
    if (await analyze(() => previewUrl(target), target)) setUrl("");
  }

  /* ---------------------------------------------------------- confirmação */

  async function confirmImport() {
    if (!preview) return;
    const started = Date.now();
    // Estimativa grosseira: indexar ~1 s a cada 2 mil caracteres do resumo, mínimo 3 s.
    const estimate = Math.max(3, Math.round(preview.content_md.length / 2000) + 2);
    setImporting({ title: preview.title, startedAt: started, estimate, done: false });
    try {
      const { document } = await createLearned(preview, scope, { projectId });
      let status = document.status;
      while ((status === "pending" || status === "processing") && Date.now() - started < MAX_WAIT_MS) {
        await sleep(1200);
        status = (await getDocument(document.id)).document.status;
      }
      const remaining = MIN_POPUP_MS - (Date.now() - started);
      if (remaining > 0) await sleep(remaining);
      setImporting((current) => (current ? { ...current, done: true } : current));
      await sleep(700);
      if (status === "ready") notify("success", `"${preview.title}" foi aprendido.`);
      else if (status === "error") notify("error", `"${preview.title}" foi salvo, mas a indexação falhou. Veja em Configurações.`);
      else notify("info", `"${preview.title}" continua sendo indexado em segundo plano.`);
      setPreview(null);
      await load();
      onChanged?.();
    } catch (error) {
      notify("error", errorMessage(error));
    } finally {
      setImporting(null);
    }
    startNext();
  }

  function discard() {
    setPreview(null);
    notify("info", "Importação descartada. Nada foi salvo.");
    startNext();
  }

  /* ---------------------------------------------------------- ações da lista */

  async function act(document: KnowledgeDocument, action: "reprocess" | "cancel") {
    try {
      if (action === "reprocess") await reprocessDocument(document.id);
      else await cancelDocument(document.id);
      await load();
    } catch (error) {
      notify("error", errorMessage(error));
    }
  }

  async function openView(document: KnowledgeDocument) {
    try {
      setViewing(await getDocument(document.id));
    } catch (error) {
      notify("error", errorMessage(error));
    }
  }

  const analyzingSeconds = analyzing ? seconds(now - analyzing.startedAt) : 0;
  const importSeconds = importing ? seconds(now - importing.startedAt) : 0;

  return (
    <div className="flex flex-col gap-4">
      {showInputs && (
        <>
          {/* ENTRADA: ARQUIVOS + LINKS */}
          <div className="grid gap-3 lg:grid-cols-[1.4fr_1fr]">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={cx(
                "group flex min-h-[132px] flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 py-6 text-center transition-[border-color,background-color] duration-200",
                dragging
                  ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                  : "border-[var(--border)] bg-[var(--background-secondary)] hover:border-[var(--accent)]",
              )}
            >
              <UploadCloud
                size={24}
                className="text-[var(--foreground-muted)] transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:text-[var(--accent)]"
                aria-hidden
              />
              <span className="text-sm font-medium text-[var(--foreground)]">Arraste arquivos ou clique para escolher</span>
              <span className="text-xs text-[var(--foreground-muted)]">PDF, DOCX, TXT, MD, CSV, XLSX, HTML · até 15 MB</span>
              {queueCount > 0 && (
                <span className="text-xs text-[var(--accent)]">{queueCount} arquivo(s) aguardando na fila</span>
              )}
            </button>
            <input
              ref={fileRef}
              type="file"
              multiple
              accept={ACCEPT}
              className="hidden"
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                addFiles(files);
              }}
            />

            <form
              onSubmit={submitUrl}
              className="flex flex-col justify-center gap-2.5 rounded-2xl border border-[var(--border)] bg-[var(--background-secondary)] p-4"
            >
              <label htmlFor={`url-${scope}`} className="flex items-center gap-2 text-sm font-medium text-[var(--foreground)]">
                <Link2 size={16} className="text-[var(--accent)]" aria-hidden /> Aprender com um link
              </label>
              <div className="flex gap-2">
                <input
                  id={`url-${scope}`}
                  type="url"
                  inputMode="url"
                  required
                  placeholder="https://…"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  className={inputClass}
                />
                <Button type="submit" variant="primary" disabled={!url.trim() || Boolean(analyzing) || Boolean(preview)}>
                  Ler
                </Button>
              </div>
              <p className="text-xs leading-5 text-[var(--foreground-muted)]">
                Só páginas públicas. A IA lê, resume e você confirma antes de salvar.
              </p>
            </form>
          </div>

          {/* ANALISANDO */}
          {analyzing && (
            <div
              role="status"
              className="animate-fade-up flex items-center gap-3 rounded-2xl border border-[var(--accent)]/30 bg-[var(--accent-soft)] p-4"
            >
              <LoaderCircle size={18} className="shrink-0 animate-spin text-[var(--accent)]" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-[var(--foreground)]">Lendo e resumindo {analyzing.label}…</p>
                <p className="text-xs text-[var(--foreground-muted)]">
                  {analyzingSeconds}s · documentos grandes podem levar até 1 minuto
                </p>
              </div>
            </div>
          )}

          {/* RESUMO PROPOSTO */}
          {preview && !analyzing && (
            <section
              aria-label="Resumo proposto"
              className="animate-fade-up flex flex-col gap-3 rounded-2xl border border-[var(--accent)]/40 bg-[var(--background-secondary)] p-4"
            >
              <p className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide text-[var(--accent)]">
                <Sparkles size={14} aria-hidden /> Resumo da IA · revise antes de importar
              </p>
              <p className="text-sm leading-6 text-[var(--foreground)]">{preview.summary || "—"}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-xs text-[var(--foreground-muted)]">
                  Título
                  <input
                    value={preview.title}
                    maxLength={200}
                    onChange={(event) => setPreview({ ...preview, title: event.target.value })}
                    className={inputClass}
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs text-[var(--foreground-muted)]">
                  Assunto
                  <input
                    value={preview.subject}
                    maxLength={200}
                    onChange={(event) => setPreview({ ...preview, subject: event.target.value })}
                    className={inputClass}
                  />
                </label>
              </div>
              <p className="text-xs text-[var(--foreground-muted)]">
                Origem: {preview.url ?? preview.name} · original {formatBytes(preview.size_bytes)} → resumo{" "}
                {formatBytes(new Blob([preview.content_md]).size)}
                {preview.truncated && " · fonte longa: só o início foi lido"}
              </p>
              <button
                type="button"
                onClick={() => setShowFull((value) => !value)}
                className="self-start text-xs font-medium text-[var(--accent)] hover:underline"
              >
                {showFull ? "Esconder resumo completo" : "Ver resumo completo"}
              </button>
              {showFull && (
                <div className="max-h-80 overflow-y-auto rounded-xl border border-[var(--border)] p-3 text-sm">
                  <Markdown text={preview.content_md} />
                </div>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                <Button variant="ghost" onClick={discard} disabled={Boolean(importing)}>
                  <X size={14} /> Descartar
                </Button>
                <Button
                  variant="primary"
                  onClick={() => void confirmImport()}
                  disabled={!preview.title.trim() || Boolean(importing)}
                >
                  <Check size={14} /> Importar
                </Button>
              </div>
            </section>
          )}
        </>
      )}

      {/* LISTA */}
      {loadError ? (
        <ErrorState message="Não foi possível carregar o conhecimento." hint={loadError} />
      ) : documents === null ? (
        <SkeletonRows rows={3} />
      ) : documents.length === 0 ? (
        <EmptyState
          icon={FileText}
          title="Nada aprendido ainda"
          description={
            scope === "project"
              ? "O que for aprendido aqui só é consultado em conversas deste projeto."
              : "O que for aprendido aqui fica disponível em todas as conversas."
          }
        />
      ) : (
        <ul className="flex flex-col divide-y divide-[var(--border)] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--background-secondary)]">
          {documents.map((document) => {
            const status = STATUS[document.status];
            const inProgress = document.status === "pending" || document.status === "processing";
            const Icon = document.source_type === "url" ? Globe : FileText;
            return (
              <li key={document.id} className="animate-fade-in flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:gap-4">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--background-tertiary)] text-[var(--foreground-secondary)]">
                    <Icon size={17} aria-hidden />
                  </div>
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => void openView(document)}
                      className="block max-w-full truncate text-left text-sm font-medium text-[var(--foreground)] hover:text-[var(--accent)] hover:underline"
                    >
                      {document.name}
                    </button>
                    {document.summary && (
                      <p className="mt-0.5 line-clamp-2 text-xs leading-5 text-[var(--foreground-secondary)]">{document.summary}</p>
                    )}
                    <p className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-[var(--foreground-muted)]">
                      {document.subject && (
                        <span className="rounded bg-[var(--background-tertiary)] px-1.5">{document.subject}</span>
                      )}
                      <span className={cx("inline-flex items-center gap-1 font-medium", status.tone)}>
                        {inProgress && <LoaderCircle size={11} className="animate-spin" aria-hidden />}
                        {document.status === "ready" && <CircleCheck size={11} aria-hidden />}
                        {document.status === "error" && <CircleAlert size={11} aria-hidden />}
                        {status.label}
                      </span>
                      <span title={formatDateTime(document.created_at)}>{formatRelative(document.created_at)}</span>
                    </p>
                    {document.error && editable && (
                      <p
                        className={cx(
                          "mt-1.5 text-xs leading-5",
                          document.status === "error" ? "text-[var(--danger)]" : "text-[var(--warning)]",
                        )}
                      >
                        {document.error}
                      </p>
                    )}
                  </div>
                </div>
                {editable && (
                  <div className="flex shrink-0 gap-1 self-end sm:self-center">
                    {document.content_md && (
                      <Button size="sm" variant="ghost" onClick={() => setEditing(document)} title="Editar">
                        <Pencil size={12} /> Editar
                      </Button>
                    )}
                    {inProgress ? (
                      <Button size="sm" variant="ghost" onClick={() => void act(document, "cancel")} title="Cancelar processamento">
                        <Square size={12} /> Cancelar
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" onClick={() => void act(document, "reprocess")} title="Indexar de novo">
                        <RefreshCw size={12} />
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" onClick={() => setRemoving(document)} aria-label={`Remover ${document.name}`}>
                      <Trash2 size={13} className="text-[var(--danger)]" />
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* POP-UP DE IMPORTAÇÃO */}
      {importing && (
        <div className="animate-fade-in fixed inset-0 z-[90] flex items-center justify-center bg-black/50 p-4" role="alertdialog" aria-modal="true" aria-label="Importando">
          <div className="animate-pop-in flex w-full max-w-sm flex-col items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--background-secondary)] p-6 text-center shadow-[var(--shadow-md)]">
            {importing.done ? (
              <CircleCheck size={34} className="text-[var(--success)]" aria-hidden />
            ) : (
              <LoaderCircle size={34} className="animate-spin text-[var(--accent)]" aria-hidden />
            )}
            <p className="text-sm font-semibold text-[var(--foreground)]">
              {importing.done ? "Importação concluída" : "Importando…"}
            </p>
            <p className="line-clamp-2 text-xs text-[var(--foreground-secondary)]">{importing.title}</p>
            {!importing.done && (
              <>
                <div className="progress-indeterminate h-1 w-full rounded-full bg-[var(--background-tertiary)]" />
                <p className="text-xs text-[var(--foreground-muted)]">
                  {importSeconds}s
                  {importSeconds > 3 &&
                    (importSeconds < importing.estimate
                      ? ` · faltam cerca de ${importing.estimate - importSeconds}s`
                      : " · quase lá, aguardando o servidor")}
                </p>
              </>
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={removing !== null}
        title="Esquecer este conteúdo?"
        description={
          <>
            <strong>{removing?.name}</strong> e seu resumo serão apagados. A IA deixará de usar este conteúdo.
          </>
        }
        confirmLabel="Remover"
        danger
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          try {
            await deleteDocument(removing.id);
            notify("success", "Conteúdo removido.");
            await load();
            onChanged?.();
          } catch (error) {
            notify("error", errorMessage(error));
            throw error;
          }
        }}
      />

      <Dialog
        open={viewing !== null}
        title={viewing?.document.name ?? ""}
        description={
          viewing && (
            <span className="flex flex-wrap gap-x-3 text-xs">
              {viewing.document.subject && <span>{viewing.document.subject}</span>}
              <span>{STATUS[viewing.document.status].label}</span>
              {viewing.document.url && <span className="max-w-[320px] truncate">{viewing.document.url}</span>}
              <span>Aprendido {formatDateTime(viewing.document.created_at)}</span>
            </span>
          )
        }
        onClose={() => setViewing(null)}
        size="lg"
      >
        {viewing?.document.content_md ? (
          <div className="text-sm">
            {viewing.document.summary && (
              <p className="mb-3 text-sm italic text-[var(--foreground-secondary)]">{viewing.document.summary}</p>
            )}
            <Markdown text={viewing.document.content_md} />
          </div>
        ) : viewing && viewing.chunks.length === 0 ? (
          <p className="text-sm text-[var(--foreground-secondary)]">Nenhum trecho indexado.</p>
        ) : (
          <ol className="flex flex-col gap-2">
            {viewing?.chunks.map((chunk) => (
              <li key={chunk.id} className="rounded-xl border border-[var(--border)] p-3">
                <p className="mb-1 text-[11px] font-medium text-[var(--foreground-muted)]">
                  #{chunk.ord + 1} {chunk.location && `· ${chunk.location}`}
                </p>
                <p className="line-clamp-6 whitespace-pre-wrap text-xs leading-5 text-[var(--foreground-secondary)]">{chunk.content}</p>
              </li>
            ))}
          </ol>
        )}
      </Dialog>

      {editing && (
        <EditLearnedDialog
          document={editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null);
            await load();
            onChanged?.();
          }}
        />
      )}
    </div>
  );
}

function EditLearnedDialog({
  document,
  onClose,
  onSaved,
}: {
  document: KnowledgeDocument;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const { notify } = useToast();
  const [title, setTitle] = useState(document.name);
  const [subject, setSubject] = useState(document.subject ?? "");
  const [summary, setSummary] = useState(document.summary ?? "");
  const [content, setContent] = useState(document.content_md ?? "");
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      await updateLearned(document.id, { title, subject, summary, content_md: content });
      notify("success", "Conteúdo atualizado.");
      await onSaved();
    } catch (error) {
      notify("error", errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      open
      title="Editar conteúdo aprendido"
      onClose={onClose}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" loading={saving} disabled={!title.trim() || !content.trim()} onClick={() => void save()}>
            Salvar
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs text-[var(--foreground-muted)]">
            Título
            <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
          </label>
          <label className="flex flex-col gap-1 text-xs text-[var(--foreground-muted)]">
            Assunto
            <input value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} className={inputClass} />
          </label>
        </div>
        <label className="flex flex-col gap-1 text-xs text-[var(--foreground-muted)]">
          Frase-resumo
          <input value={summary} maxLength={500} onChange={(e) => setSummary(e.target.value)} className={inputClass} />
        </label>
        <label className="flex flex-col gap-1 text-xs text-[var(--foreground-muted)]">
          Resumo (Markdown) — alterar reindexa o conteúdo
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={14}
            className={cx(inputClass, "h-auto min-h-[240px] py-2 font-mono text-xs leading-5")}
          />
        </label>
      </div>
    </Dialog>
  );
}
