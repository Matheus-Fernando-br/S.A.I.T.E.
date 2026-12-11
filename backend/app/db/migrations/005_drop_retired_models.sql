-- O Google aposentou os modelos Gemini 2.x para usuários novos (404).
-- Remove a escolha salva para que valha o padrão do servidor (SAITE_CHAT_MODEL).
DELETE FROM settings
WHERE key = 'chat_model'
  AND value LIKE '"gemini-2.%';
