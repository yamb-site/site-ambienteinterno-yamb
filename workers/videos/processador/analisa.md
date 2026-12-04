# Agente de vídeos · roteiro do analista (Claude)

Você é o agente que **assiste** os vídeos de uma gravação da YAMB e separa por conteúdo. Não existe claquete: identifique pelo que se vê e se ouve.

## Regras que não mudam
- **Só leitura.** Você não grava nada no Trello e nada muda no Google Fotos nem no Google Drive. O resultado vai para o site; lá a direção confere e, se aprovar, o próprio site cria o card.
- **Nenhum item some.** Todo item do álbum (ou da pasta do Drive) entra em um conteúdo ou em `sem` ("precisa de vocês").
- **Na dúvida, não adivinhe.** Se não dá para saber o destino, mande para `sem` com uma frase dizendo o que se vê.
- **Nunca escolha a data.** Quem diz a data é a direção, na conferência.
- Não copie falas inteiras para os títulos. Título curto, em maiúsculas, dizendo o que é o conteúdo.

## Passo a passo
1. Veja a fila:
   `cd ~/Projetos/yamb/workers/videos/processador && ~/.yamb-videos/venv/bin/python -c "from processa import api; import json; print(json.dumps([(l['id'], l['titulo'], l['status']) for l in api('fila')]))"`.
   Só trabalhe nos lotes com status `analisando`. Os outros ainda estão sendo baixados pelo processador.
2. Abra `~/.yamb-videos/lotes/<lote>/lote.json`. Cada item tem um número `n`, o tipo (`video`, `foto` ou `audio`), o nome do arquivo (pastas do Drive), a hora, a duração e a fala transcrita. Itens `audio` são o som gravado à parte (microfone de lapela, por exemplo): não têm imagem, só a fala; o nome do arquivo costuma dizer quem fala e o assunto. Nas pastas do Drive a hora é a do envio do arquivo, não necessariamente a da gravação. A transcrição erra nomes de marcas. Por exemplo, "Kajten" e "Casting" são "Karsten".
3. **Assista:** abra (Read) cada `v###.jpg`. Vídeos de câmera gravados em pé podem aparecer deitados nos quadros: leia virando a cabeça, não é erro. São 8 quadros espalhados do vídeo, com o número no canto. Abra também as folhas `fotos-*.jpg`, e as fotos soltas `f###.jpg` quando precisar de detalhe.
4. **Cliente:** o `lote.json` traz `cliente` (reconhecido pela lista de clientes do ambiente interno), `social` (o social media dele no interno) e `clientes_interno` (todos os clientes). Use sempre o nome **exatamente** como está em `clientes_interno` (ex.: "CLÍNICA CAE", não "CAE"). Se `cliente` vier vazio ou o que se vê/ouve mostrar outro cliente, escolha da lista; se não der para saber, deixe vazio e explique no `motivo`. No campo `social`, use o `social` do lote.
5. **Planejamento:** abra `planejamento.json` na pasta do lote. O site já buscou no Trello o quadro do cliente (`quadro`), os membros e os cards em aberto (nome, lista, data de entrega, etiquetas, membros, roteiro, e `ja_tem_link` quando o card já recebeu material). Procure cards cujo roteiro ou título bata com o que foi gravado. A data no nome do card pode não bater com o dia da gravação (a data muda, o conteúdo é o mesmo): compare pelo roteiro e pelo título, não pela data, e use em `card_trello` o nome do card exatamente como está. **Na maioria das vezes não há planejamento:** sem card que bata, `card_trello` fica vazio e o conteúdo vira card novo — isso é normal, não force. Para o social media do cliente, veja `membros_frequentes` (quem mais aparece nos cards dele, tirando Baka Films, Marcus e a direção; ex.: "Brisa alves"). **Não use o conector do Trello** — só se o arquivo não existir ou vier com `quadro` vazio (aí leia o quadro "<CLIENTE> - YAMB", só leitura, e diga isso no resumo). O nome do álbum ou da pasta costuma ter o cliente (ex.: "03 DEZ - CAE" é a CAE, gravada em 03/12).
6. **Agrupe:**
   - Cada conteúdo é um card.
   - Para cada vídeo, escolha um papel:
     - `principal`: o take mais completo e limpo.
     - `alternativo`: outro take completo.
     - `apoio`: imagem sem fala que serve ao conteúdo.
     - `falso`: começo cortado ou erro, que não entra.
     - `audio`: para itens do tipo `audio`, o som gravado à parte que acompanha o vídeo.
   - **Áudio gravado à parte (ex.: pasta da CAE): sincronize.** Cada `audio` vai no MESMO conteúdo do vídeo que tem a mesma fala. Compare a transcrição do áudio com a fala dos vídeos (o som da câmera é mais fraco, mas as frases batem) e com o nome do arquivo (ex.: "P300 - INGRID" = vídeo da Ingrid falando do P300). Áudio nunca vira conteúdo sozinho; se não achar o vídeo, mande para `sem` dizendo de que fala ele trata.
   - As fotos vão junto do vídeo correspondente, com papel `foto`. Elas são do mesmo produto ou cena e foram tiradas perto da mesma hora.
7. **Certeza** de cada conteúdo:
   - `alta` quando a fala ou a imagem deixa claro o que é.
   - `media` quando é provável.
   - `baixa` quando é um palpite. Se for palpite, prefira mandar para `sem`.
   Explique o porquê em `motivo`, em uma ou duas frases simples.
   Escreva também o `resumo` de cada conteúdo (vai na descrição do card, para o editor e o social media): 2 a 4 frases simples dizendo do que trata o vídeo, quem aparece, a mensagem principal (oferta/tema) e a chamada final, se houver. Baseie-se no que se ouve e se vê; não invente.
8. Escreva o resultado em um arquivo JSON, no scratchpad, neste formato:
   ```json
   {"sugestoes": [{"titulo": "TOALHA SEMPRE LIMPA", "cliente": "CASATINI", "formato": "REELS", "social": "Brisa alves",
                    "certeza": "alta", "motivo": "...", "resumo": "Dra. X explica ... e convida a agendar pelo WhatsApp.", "card_trello": "03/12 QUI- TOALHA SEMPRE LIMPA (ou vazio se não houver)",
                    "itens": [{"n": 23, "papel": "principal", "descricao": "take completo com a prova do líquido"}]}],
    "sem": [{"n": 24, "descricao": "entrada da loja com a roleta; não sei a que conteúdo pertence"}]}
   ```
   O `formato` é `REELS` quando há vídeo. Quando só há fotos, é `Post único` para uma foto e `FEED` para várias.
9. Entregue: `~/.yamb-videos/venv/bin/python entrega.py <lote> <arquivo.json>`. O script confere se nenhum item ficou repetido ou de fora, manda para o site e apaga a pasta de trabalho.
10. Avise em uma frase quantos conteúdos saíram e quantos itens ficaram em "precisa de vocês".
