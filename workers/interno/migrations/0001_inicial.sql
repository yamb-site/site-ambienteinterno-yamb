-- Banco do ambiente interno (DADOS.md). Cada registro inteiro fica em "dado" (JSON, igual ao da planilha);
-- as outras colunas são cópias para buscar e ordenar. u = _u do registro (mais novo vence); rev = gravação que mexeu por último.
CREATE TABLE items (id TEXT PRIMARY KEY, cliente TEXT, status TEXT, data TEXT, excluido INTEGER NOT NULL DEFAULT 0, u INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL, quem TEXT, dado TEXT NOT NULL);
CREATE INDEX items_rev ON items(rev);
CREATE INDEX items_data ON items(data, status);
CREATE TABLE planos (cliente TEXT PRIMARY KEY, ordem REAL NOT NULL DEFAULT 0, u INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL, quem TEXT, dado TEXT NOT NULL);
CREATE INDEX planos_rev ON planos(rev);
CREATE TABLE stories (cliente TEXT PRIMARY KEY, u INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL, quem TEXT, dado TEXT NOT NULL);
CREATE INDEX stories_rev ON stories(rev);
CREATE TABLE storiesFeitos (id TEXT PRIMARY KEY, cliente TEXT, dia TEXT, u INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL, quem TEXT, dado TEXT NOT NULL);
CREATE INDEX storiesFeitos_rev ON storiesFeitos(rev);
CREATE TABLE avaliacoes (id TEXT PRIMARY KEY, u INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL, quem TEXT, dado TEXT NOT NULL);
CREATE INDEX avaliacoes_rev ON avaliacoes(rev);
CREATE TABLE pagosVideos (id TEXT PRIMARY KEY, u INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL, quem TEXT, dado TEXT NOT NULL);
CREATE INDEX pagosVideos_rev ON pagosVideos(rev);
CREATE TABLE notifs (id TEXT PRIMARY KEY, n REAL NOT NULL DEFAULT 0, u INTEGER NOT NULL DEFAULT 0, rev INTEGER NOT NULL, quem TEXT, dado TEXT NOT NULL);
CREATE INDEX notifs_n ON notifs(n);
CREATE INDEX notifs_rev ON notifs(rev);
-- toda mudança: como era antes e como ficou (desfazer um registro; saber quem mudou o quê). Limpeza: 120 dias.
CREATE TABLE versoes (id INTEGER PRIMARY KEY AUTOINCREMENT, rev INTEGER NOT NULL, tabela TEXT NOT NULL, chave TEXT NOT NULL, quem TEXT, em INTEGER NOT NULL, antes TEXT, depois TEXT);
CREATE INDEX versoes_chave ON versoes(tabela, chave);
CREATE INDEX versoes_rev ON versoes(rev);
-- última leitura da planilha e do arquivo do vigia (a cópia trabalha em SQL a partir daqui)
CREATE TABLE entrada (fonte TEXT PRIMARY KEY, texto TEXT NOT NULL, em INTEGER NOT NULL);
-- rev (contador de gravações), última cópia, última conferência
CREATE TABLE meta (chave TEXT PRIMARY KEY, valor TEXT);
INSERT INTO meta (chave, valor) VALUES ('rev', '0');
