"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { useApp } from "@/components/AppProvider";
import { cx } from "@/lib/format";
import { AIUsage, getUsage } from "@/services/api";

const REFRESH_MS = 60_000;

function resetLabel(iso: string) {
  const minutes = Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** Anel que enche conforme os pedidos do dia se aproximam do limite configurado. */
export default function UsageRing({ size = 30 }: { size?: number }) {
  const { connection, historyVersion } = useApp();
  const [usage, setUsage] = useState<AIUsage | null>(null);
  const online = connection.state === "online";

  useEffect(() => {
    if (!online) return;
    let cancelled = false;
    const load = () =>
      getUsage()
        .then((value) => !cancelled && setUsage(value))
        .catch(() => undefined);
    void load();
    const timer = window.setInterval(load, REFRESH_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
    // historyVersion muda a cada mensagem enviada: atualiza o anel na hora.
  }, [online, historyVersion]);

  const ratio = usage ? Math.min(1, usage.requests / Math.max(1, usage.limit)) : 0;
  const percent = Math.round(ratio * 100);
  const color = ratio >= 0.9 ? "var(--danger, #ef4444)" : ratio >= 0.7 ? "var(--warning, #f59e0b)" : "var(--accent)";
  const stroke = 3;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const title = usage
    ? `Uso da IA hoje: ${usage.requests} de ${usage.limit} pedidos (${percent}%). Zera em ${resetLabel(usage.resets_at)}.`
    : "Uso da IA indisponível";

  return (
    <Link
      href="/configuracoes"
      title={title}
      aria-label={title}
      className="relative flex shrink-0 items-center justify-center rounded-full transition-transform hover:scale-105"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--sidebar-border)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - ratio)}
          className="transition-[stroke-dashoffset] duration-700 ease-out"
        />
      </svg>
      <span className={cx("absolute text-[9px] font-semibold tabular-nums", usage ? "text-[var(--foreground-secondary)]" : "text-[var(--foreground-muted)]")}>
        {usage ? percent : "–"}
      </span>
    </Link>
  );
}
