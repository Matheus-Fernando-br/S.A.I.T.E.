-- Aba Aprender: em vez de guardar o arquivo/página inteiros, a IA lê a fonte,
-- gera um resumo em Markdown e só esse resumo é salvo e indexado.
-- subject = assunto; summary = frase-resumo; content_md = conhecimento condensado.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS subject TEXT NOT NULL DEFAULT '';
ALTER TABLE documents ADD COLUMN IF NOT EXISTS summary TEXT NOT NULL DEFAULT '';
ALTER TABLE documents ADD COLUMN IF NOT EXISTS content_md TEXT;
