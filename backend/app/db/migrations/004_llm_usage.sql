-- Contador diário de pedidos ao provedor de IA, para o indicador de uso.
CREATE TABLE IF NOT EXISTS llm_usage (
    day DATE NOT NULL,
    kind TEXT NOT NULL,
    requests INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (day, kind)
);

ALTER TABLE llm_usage ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        REVOKE ALL ON TABLE llm_usage FROM anon, authenticated;
    END IF;
END $$;
