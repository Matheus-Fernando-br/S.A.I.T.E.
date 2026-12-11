"use client";

import { RefreshCw, Search } from "lucide-react";
import { FormEvent, useCallback, useEffect, useState } from "react";

import KnowledgeManager from "@/components/KnowledgeManager";
import Button from "@/components/ui/Button";
import { Card, inputClass } from "@/components/ui/States";
import { useToast } from "@/components/ui/Toast";
import { errorMessage } from "@/lib/format";
import { Citation, getKnowledgeStats, KnowledgeStats, reindexKnowledge, searchKnowledge } from "@/services/api";

/** Tudo do aprendizado global: números, importar, editar/remover, reindexar e testar a busca. */
export default function LearningPanel() {
  const { notify } = useToast();
  const [stats, setStats] = useState<KnowledgeStats | null>(null);
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<(Citation & { content: string })[] | null>(null);
  const [reindexing, setReindexing] = useState(false);

  const loadStats = useCallback(async () => {
    try {
      setStats(await getKnowledgeStats());
    } catch {
      setStats(null);
    }
  }, []);

  useEffect(() => {
    const first = window.setTimeout(() => void loadStats(), 0);
    return () => window.clearTimeout(first);
  }, [loadStats]);

  async function runSearch(event: FormEvent) {
    event.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    try {
      setResults((await searchKnowledge(query.trim())).results);
    } catch (error) {
      notify("error", errorMessage(error));
    } finally {
      setSearching(false);
    }
  }

  async function reindex() {
    setReindexing(true);
    try {
      const { scheduled } = await reindexKnowledge();
      notify("success", `${scheduled} item(ns) enviados para reindexação.`);
      await loadStats();
    } catch (error) {
      notify("error", errorMessage(error));
    } finally {
      setReindexing(false);
    }
  }

  return (
    <>
      {stats && (
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {[
            { label: "Conteúdos", value: stats.documents },
            { label: "Prontos", value: stats.ready },
            { label: "Trechos indexados", value: stats.chunks },
            { label: "Com erro", value: stats.errors },
          ].map((tile) => (
            <div key={tile.label} className="rounded-2xl border border-[var(--border)] bg-[var(--background-secondary)] p-4">
              <dt className="text-xs text-[var(--foreground-muted)]">{tile.label}</dt>
              <dd className="mt-1 text-2xl font-semibold tabular-nums text-[var(--foreground)]">{tile.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {stats && stats.stale > 0 && (
        <Card>
          <p className="text-sm text-[var(--foreground)]">
            {stats.stale} conteúdo(s) foram indexados com outro modelo de embeddings e só aparecem na busca por palavras.
          </p>
          <Button className="mt-3" size="sm" variant="primary" loading={reindexing} onClick={() => void reindex()}>
            <RefreshCw size={13} /> Reindexar tudo
          </Button>
        </Card>
      )}
      <KnowledgeManager scope="global" showInputs editable onChanged={loadStats} />
      <Card>
        <h3 className="flex items-center gap-2 text-sm font-semibold text-[var(--foreground)]">
          <Search size={15} className="text-[var(--accent)]" aria-hidden /> Testar o que a IA consulta
        </h3>
        <form onSubmit={runSearch} className="mt-3 flex gap-2">
          <input
            aria-label="Pergunta de teste"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Ex.: como funciona o deploy?"
            className={inputClass}
          />
          <Button type="submit" loading={searching} disabled={!query.trim()}>
            Buscar
          </Button>
        </form>
        {results && (
          <ol className="mt-3 flex flex-col gap-2">
            {results.length === 0 && <p className="text-sm text-[var(--foreground-secondary)]">Nada relevante encontrado.</p>}
            {results.map((result) => (
              <li key={result.chunk_id} className="rounded-xl border border-[var(--border)] p-3 text-xs">
                <p className="font-medium text-[var(--foreground)]">
                  [{result.n}] {result.document_name}
                  {result.location && <span className="font-normal text-[var(--foreground-muted)]"> · {result.location}</span>}
                </p>
                <p className="mt-1 line-clamp-3 leading-5 text-[var(--foreground-secondary)]">{result.content}</p>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </>
  );
}
