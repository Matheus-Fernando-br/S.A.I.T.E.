"""Conta os pedidos feitos ao provedor de IA por dia, para o indicador de uso.

O dia segue o fuso do Pacífico, o mesmo em que a cota gratuita do Gemini zera.
Falhas na contagem nunca interrompem o chat.
"""

import asyncio
import logging
from collections.abc import AsyncIterator
from datetime import date, datetime, timedelta, timezone
from typing import Any

from app.db.database import get_conn


logger = logging.getLogger(__name__)

try:
    from zoneinfo import ZoneInfo

    _QUOTA_TZ: Any = ZoneInfo("America/Los_Angeles")
except Exception:  # pragma: no cover - sem base de fusos no sistema
    _QUOTA_TZ = timezone(timedelta(hours=-8))


def quota_day(now: datetime | None = None) -> date:
    return (now or datetime.now(timezone.utc)).astimezone(_QUOTA_TZ).date()


def next_reset(now: datetime | None = None) -> datetime:
    local = (now or datetime.now(timezone.utc)).astimezone(_QUOTA_TZ)
    midnight = datetime.combine(local.date() + timedelta(days=1), datetime.min.time(), tzinfo=_QUOTA_TZ)
    return midnight.astimezone(timezone.utc)


def _record(kind: str) -> None:
    try:
        with get_conn() as conn:
            conn.execute(
                "INSERT INTO llm_usage (day, kind, requests) VALUES (?, ?, 1)"
                " ON CONFLICT (day, kind) DO UPDATE SET requests = llm_usage.requests + 1",
                (quota_day(), kind),
            )
    except Exception:  # noqa: BLE001 - contagem é auxiliar
        logger.warning("Falha ao registrar uso da IA", exc_info=True)


async def record(kind: str) -> None:
    await asyncio.to_thread(_record, kind)


def today_usage() -> dict[str, int]:
    with get_conn() as conn:
        rows = conn.execute(
            "SELECT kind, requests FROM llm_usage WHERE day = ?", (quota_day(),)
        ).fetchall()
    return {row["kind"]: int(row["requests"]) for row in rows}


class CountingProvider:
    """Envolve um provedor e conta cada pedido de geração ou de embeddings."""

    def __init__(self, inner: Any):
        self._inner = inner

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    async def chat(self, *args: Any, **kwargs: Any):
        await record("chat")
        return await self._inner.chat(*args, **kwargs)

    async def stream_chat(self, *args: Any, **kwargs: Any) -> AsyncIterator[str]:
        await record("chat")
        async for piece in self._inner.stream_chat(*args, **kwargs):
            yield piece

    async def embed(self, *args: Any, **kwargs: Any):
        await record("embed")
        return await self._inner.embed(*args, **kwargs)
