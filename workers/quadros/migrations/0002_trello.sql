-- Cópia do Trello: liga cada quadro ao quadro de origem no Trello.
-- Colunas, etiquetas, cards e comentários copiados usam id "t" + id do Trello (não precisam de coluna nova).
ALTER TABLE quadros ADD COLUMN trello_id TEXT;
CREATE UNIQUE INDEX quadros_trello ON quadros(trello_id);
