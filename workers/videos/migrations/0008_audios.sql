-- Áudios gravados à parte, adicionados depois a um álbum já enviado (link de pasta ou arquivo do Drive)
ALTER TABLE lotes ADD COLUMN audios_pend INTEGER NOT NULL DEFAULT 0;
-- De onde veio o item quando não é da mesma origem do lote (ex.: áudio do Drive num álbum do Google Fotos)
ALTER TABLE itens ADD COLUMN fonte TEXT;
-- Anexos que o site colocou em cards do Trello que já existiam (para o "desfazer" tirar)
ALTER TABLE sugestoes ADD COLUMN anexos TEXT;
