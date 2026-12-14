-- Perfil da Empresa no Google (GBP) — Fase 1, só leitura.
-- Banco D1 "yamb-trafego" (binding TRAFEGO_DB no Worker yamb-trafego).
-- Aplicar: npx wrangler d1 migrations apply yamb-trafego --remote
-- Nada de dado de cliente neste arquivo: os Perfis entram pelo cron, vindos do Google.

-- Perfis que a conta Google da YAMB gerencia (accounts.locations.list) e o estado de cada um.
CREATE TABLE IF NOT EXISTS gbp_locais (
  local TEXT PRIMARY KEY,              -- 'locations/123…'
  conta_google TEXT NOT NULL,          -- 'accounts/…' (grupo ou conta): a API v4 precisa dele no caminho
  nome TEXT, endereco TEXT, categoria TEXT, site TEXT, telefone TEXT,
  maps_uri TEXT, novo_review_uri TEXT, place_id TEXT,
  cliente TEXT,                        -- nome do cliente para a tela (livre, preenchido pela equipe)
  ativo INTEGER NOT NULL DEFAULT 1,    -- 0 = a YAMB perdeu o acesso / Perfil não veio mais na lista
  info TEXT,                           -- JSON do Perfil no último sync (horários, descrição, metadata…)
  visto_em INTEGER,                    -- última vez que veio na lista do Google (ms)
  pendente_desde INTEGER,              -- metadata.hasPendingEdits desde quando (ms); NULL = nada pendente
  vom_estado TEXT, vom_motivo TEXT,    -- Voice of Merchant: ok | sem_verificacao | aguardando | suspenso | conflito | desconhecido
  google_mudou TEXT,                   -- diffMask do getGoogleUpdated (campos que o Google trocou sozinho); NULL = nada
  google_mudou_json TEXT,              -- versão do Google desses campos
  n_fotos INTEGER, ultima_foto TEXT,   -- fotos do dono (media.list): total e data da mais nova vista
  n_atributos INTEGER,
  hist_desde TEXT,                     -- dia mais antigo de métricas já carregado ('aaaa-mm-dd')
  aval_pagina TEXT,                    -- carga inicial das avaliações: próxima página a buscar
  aval_completa INTEGER NOT NULL DEFAULT 0,
  sinc_dia TEXT,                       -- dia (Brasília) da última sincronização completa
  sinc_em INTEGER, sinc_erro TEXT      -- última sincronização (ms) / último erro
);

-- Perfil ↔ conta de anúncio do painel (act_…). Preenchido pelo admin no painel.
CREATE TABLE IF NOT EXISTS gbp_vinculos (
  local TEXT NOT NULL, conta_act TEXT NOT NULL,
  PRIMARY KEY (local, conta_act)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS gbp_vinculos_act ON gbp_vinculos(conta_act);

-- Uma linha por Perfil, dia e métrica (Performance API, DailyMetric).
CREATE TABLE IF NOT EXISTS gbp_metricas_diarias (
  local TEXT NOT NULL, dia TEXT NOT NULL,   -- 'aaaa-mm-dd'
  metrica TEXT NOT NULL,                    -- 'BUSINESS_IMPRESSIONS_MOBILE_MAPS', 'CALL_CLICKS'…
  valor INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (local, dia, metrica)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS gbp_metricas_dia ON gbp_metricas_diarias(dia);

-- Palavras buscadas, por mês (o Google manda "threshold" = "menos de N" em números baixos).
CREATE TABLE IF NOT EXISTS gbp_buscas_mensais (
  local TEXT NOT NULL, mes TEXT NOT NULL,   -- 'aaaa-mm'
  palavra TEXT NOT NULL,
  valor INTEGER, limite INTEGER,
  PRIMARY KEY (local, mes, palavra)
) WITHOUT ROWID;

-- Marcas de coleta (ex.: palavras de um mês já buscadas, mesmo que o Google não tenha devolvido nada).
CREATE TABLE IF NOT EXISTS gbp_coletas (
  local TEXT NOT NULL, tipo TEXT NOT NULL, chave TEXT NOT NULL, em INTEGER,
  PRIMARY KEY (local, tipo, chave)
) WITHOUT ROWID;

-- Avaliações (v4.9).
CREATE TABLE IF NOT EXISTS gbp_avaliacoes (
  id TEXT PRIMARY KEY,                      -- reviewId
  local TEXT NOT NULL,
  autor TEXT, estrelas INTEGER,             -- 1..5 (o Google manda 'ONE'..'FIVE')
  comentario TEXT, criada TEXT, atualizada TEXT,
  resposta TEXT, resposta_em TEXT,
  visto_em INTEGER,                         -- quando o painel viu pela 1ª vez (ms)
  editada_em INTEGER                        -- quando o painel percebeu texto/estrelas mudados (ms)
);
CREATE INDEX IF NOT EXISTS gbp_avaliacoes_local ON gbp_avaliacoes(local, criada);

-- Retrato diário da nota e do total (gráfico de evolução).
CREATE TABLE IF NOT EXISTS gbp_nota (
  local TEXT NOT NULL, dia TEXT NOT NULL, media REAL, total INTEGER,
  PRIMARY KEY (local, dia)
) WITHOUT ROWID;

-- Posts (localPosts).
CREATE TABLE IF NOT EXISTS gbp_posts (
  id TEXT PRIMARY KEY,                      -- nome do localPost
  local TEXT NOT NULL,
  tipo TEXT, estado TEXT, texto TEXT, foto TEXT, botao TEXT, link TEXT,
  criado TEXT, atualizado TEXT, inicio TEXT, fim TEXT
);
CREATE INDEX IF NOT EXISTS gbp_posts_local ON gbp_posts(local, criado);

-- Estado geral da integração (conexão com o Google, última descoberta de Perfis…).
CREATE TABLE IF NOT EXISTS gbp_meta (
  chave TEXT PRIMARY KEY, valor TEXT, em INTEGER
) WITHOUT ROWID;
