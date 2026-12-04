CREATE TABLE lotes (id TEXT PRIMARY KEY, album_id TEXT NOT NULL, chave TEXT NOT NULL, url TEXT NOT NULL, titulo TEXT, criado_por TEXT, criado_em INTEGER,
  status TEXT NOT NULL DEFAULT 'na_fila', etapa TEXT, feitos INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0, erro TEXT,
  incompleto INTEGER NOT NULL DEFAULT 0, atualizado_em INTEGER, arquivado INTEGER NOT NULL DEFAULT 0);
CREATE INDEX lotes_status ON lotes(status, arquivado);
CREATE TABLE itens (id TEXT NOT NULL, lote_id TEXT NOT NULL, ordem INTEGER NOT NULL, tipo TEXT NOT NULL, em INTEGER, hora TEXT, dur REAL, base TEXT,
  larg INTEGER, alt INTEGER, fala TEXT, descricao TEXT, sugestao_id TEXT, papel TEXT, PRIMARY KEY (lote_id, id));
CREATE TABLE sugestoes (id TEXT PRIMARY KEY, lote_id TEXT NOT NULL, ordem INTEGER NOT NULL, cliente TEXT, titulo TEXT, formato TEXT, social TEXT,
  certeza TEXT, motivo TEXT, card_trello TEXT, data TEXT, status TEXT NOT NULL DEFAULT 'sugerida', atualizado_em INTEGER, atualizado_por TEXT);
CREATE INDEX sugestoes_lote ON sugestoes(lote_id);
CREATE TABLE historico (id INTEGER PRIMARY KEY AUTOINCREMENT, lote_id TEXT, quem TEXT, acao TEXT NOT NULL, em INTEGER NOT NULL);
CREATE INDEX historico_lote ON historico(lote_id);
