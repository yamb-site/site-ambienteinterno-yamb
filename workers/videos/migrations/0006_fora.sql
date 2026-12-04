-- Itens que a direção tirou do álbum (o X na tela): o Mac não baixa e o agente não usa
ALTER TABLE itens ADD COLUMN fora INTEGER NOT NULL DEFAULT 0;
