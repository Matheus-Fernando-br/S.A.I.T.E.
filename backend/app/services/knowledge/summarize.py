"""Resume uma fonte (arquivo ou página) em Markdown para a aba Aprender.

O S.A.I.T.E. não guarda o original: a IA lê o texto extraído e devolve
título, assunto, uma frase-resumo e o conteúdo condensado em Markdown, que é
o que fica no banco e é indexado para consulta antes das respostas.
"""

import json
import re

from app.llm.base import GenerationOptions, LLMError
from app.llm.registry import get_provider
from app.services.knowledge.extract import Section
from app.services.settings import get_settings


# Limite de texto enviado ao modelo (o Gemini aceita contextos grandes; fontes maiores são cortadas).
MAX_SOURCE_CHARS = 120_000

PROMPT = """Você vai transformar a fonte abaixo em uma nota de conhecimento para a base pessoal do S.A.I.T.E.

Responda SOMENTE com um objeto JSON válido, sem texto antes ou depois, neste formato:
{{"titulo": "...", "assunto": "...", "frase": "...", "resumo_md": "..."}}

Regras:
- "titulo": título curto e claro da fonte (até 80 caracteres).
- "assunto": tema principal em poucas palavras (ex.: "Programação / Python", "Finanças pessoais").
- "frase": uma única frase resumindo do que se trata (até 200 caracteres).
- "resumo_md": o conhecimento útil da fonte condensado em Markdown, em português, com seções (## ...),
  listas, fatos, números, definições, passos e exemplos de código importantes. Preserve informação concreta
  que alguém precisaria para responder perguntas sobre a fonte; corte enfeites, repetições e propaganda.
  Não invente nada que não esteja na fonte.

Origem: {origem}
{aviso}
--- INÍCIO DA FONTE ---
{texto}
--- FIM DA FONTE ---"""


class SummaryError(ValueError):
    pass


def sections_to_text(sections: list[Section]) -> tuple[str, bool]:
    parts = []
    for section in sections:
        if section.location:
            parts.append(f"[{section.location}]\n{section.text}")
        else:
            parts.append(section.text)
    text = "\n\n".join(parts).strip()
    truncated = len(text) > MAX_SOURCE_CHARS
    return text[:MAX_SOURCE_CHARS], truncated


def _parse(content: str) -> dict:
    content = content.strip()
    content = re.sub(r"^```(?:json)?\s*|\s*```$", "", content)
    start, end = content.find("{"), content.rfind("}")
    if start == -1 or end <= start:
        raise SummaryError("A IA não devolveu um resumo no formato esperado. Tente novamente.")
    try:
        # strict=False aceita quebras de linha "cruas" dentro das strings, comuns em respostas de LLM.
        data = json.loads(content[start : end + 1], strict=False)
    except ValueError as exc:
        raise SummaryError("A IA devolveu um resumo inválido. Tente novamente.") from exc
    title = str(data.get("titulo") or "").strip()[:200]
    subject = str(data.get("assunto") or "").strip()[:200]
    summary = str(data.get("frase") or "").strip()[:500]
    content_md = str(data.get("resumo_md") or "").strip()
    if not content_md:
        raise SummaryError("A IA não conseguiu resumir esta fonte.")
    return {"title": title or "Sem título", "subject": subject, "summary": summary, "content_md": content_md}


async def summarize(sections: list[Section], origin: str) -> dict:
    text, truncated = sections_to_text(sections)
    if not text:
        raise SummaryError("Nenhum texto aproveitável encontrado na fonte.")
    settings = get_settings()
    provider = get_provider(settings)
    aviso = "(A fonte era longa e foi cortada; resuma o que está disponível.)" if truncated else ""
    messages = [
        {"role": "system", "content": "Você resume fontes com precisão e responde apenas JSON."},
        {"role": "user", "content": PROMPT.format(origem=origin, aviso=aviso, texto=text)},
    ]
    options = GenerationOptions(temperature=0.2, num_ctx=int(settings.get("num_ctx") or 8192), max_tokens=8192)
    try:
        result = await provider.chat(messages, settings["chat_model"], options)
    except LLMError:
        raise
    data = _parse(result.content)
    data["truncated"] = truncated
    data["source_chars"] = len(text)
    return data


def markdown_sections(content_md: str) -> list[Section]:
    """Divide o resumo em seções pelos títulos Markdown (cada título vira a 'localização' do trecho)."""
    sections: list[Section] = []
    heading, buffer = "", []
    for line in content_md.splitlines():
        match = re.match(r"^#{1,6}\s+(.*)", line)
        if match:
            if "\n".join(buffer).strip():
                sections.append(Section("\n".join(buffer).strip(), heading))
            heading, buffer = match.group(1).strip()[:120], [line]
        else:
            buffer.append(line)
    if "\n".join(buffer).strip():
        sections.append(Section("\n".join(buffer).strip(), heading))
    return sections
