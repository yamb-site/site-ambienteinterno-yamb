-- Cofre YAMB: o servidor só guarda texto embaralhado. Quem tranca e destranca é o navegador.
CREATE TABLE IF NOT EXISTS config (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS clientes (nome TEXT PRIMARY KEY, criado_em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS membros (email TEXT PRIMARY KEY, nome TEXT NOT NULL DEFAULT '', admin INTEGER NOT NULL DEFAULT 0, clientes TEXT NOT NULL DEFAULT '[]', criado_em TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS entradas (
  id TEXT PRIMARY KEY, cliente TEXT NOT NULL, ferramenta TEXT NOT NULL,
  dado TEXT NOT NULL,           -- {usuario, senha, link, obs} trancado no navegador (AES-GCM)
  criado_em TEXT NOT NULL, criado_por TEXT NOT NULL, mudado_em TEXT NOT NULL, mudado_por TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS entradas_cliente ON entradas(cliente);
CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY AUTOINCREMENT, quando TEXT NOT NULL, email TEXT NOT NULL, acao TEXT NOT NULL, cliente TEXT, entrada TEXT, detalhe TEXT);
CREATE INDEX IF NOT EXISTS log_quando ON log(quando);
