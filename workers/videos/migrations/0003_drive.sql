-- Fase 2b: pastas compartilhadas do Google Drive (além dos álbuns do Google Fotos)
ALTER TABLE lotes ADD COLUMN origem TEXT NOT NULL DEFAULT 'fotos';
ALTER TABLE itens ADD COLUMN nome TEXT;
