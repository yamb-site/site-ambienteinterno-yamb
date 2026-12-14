# Cópia diária Trello → Quadros

Enquanto a equipe ainda usa o Trello, os Quadros (quadros.yamb.com.br) recebem uma cópia por dia.
Quando o Trello for desligado: rodar a cópia uma última vez e desligar a tarefa agendada "Cópia Trello → Quadros".

## Onde fica cada coisa (fora deste repositório público)
- Dados brutos do Trello: `~/.yamb-trello-dados/<id do quadro no Trello>/` (nunca dentro do repositório)
- Token da rota de importação: `~/.yamb-quadros-import-token` (nunca imprimir)
- Quais quadros entram e como casam com os clientes: `trello/mapa.json` (`"pular"` = fica de fora)

## Passo a passo
1. Para cada quadro de `trello/mapa.json` que não tem `"pular"`, com o conector do Trello (**só leitura**), salve na pasta do quadro:
   - `listas.json`: trelloReadList list_by_board (limit 50)
   - `etiquetas.json`: trelloReadBoard list_labels (limit 100)
   - `cards.json`: trelloReadCard list_by_board, filter "open", limit 50 (páginas extras: `cards-2.json`...)
   - `comentarios.json`: trelloReadBoard list_activity, type ["COMMENT"], limit 100 (só a 1ª página basta no dia a dia)
   - `anexos.json`: `{ "<id do card>": [ {name, url, fileName, isMalicious} ] }` só para cards abertos com `lastActivityAt` nos últimos 3 dias
     (trelloReadCard list_attachments). **Junte** com o que já estava no arquivo, em vez de apagar o que já existe.
   - Respostas grandes vêm salvas num arquivo: copie com `cp`. As pequenas: grave o JSON como veio.
   - O ARI do quadro é `ari:cloud:trello::board/workspace/<WS>/<id>`; a lista de quadros com o WS sai de trelloReadBoard action "list".
   - Se aparecer quadro novo no Trello que não está no `mapa.json`, não copie: avise no resumo.
2. Simule: `node trello/copia.mjs ~/.yamb-trello-dados --simular`
3. Copie: `node trello/copia.mjs ~/.yamb-trello-dados --url https://quadros.yamb.com.br --token-arquivo ~/.yamb-quadros-import-token`
4. Confira `curl -s https://quadros.yamb.com.br/api/saude` e resuma: cards por quadro, erros, quadros novos fora do mapa.

## Regras
- Nunca escrever no Trello. Nunca mostrar senhas, tokens ou o conteúdo de cards com senha.
- Só entra card de dezembro/2026 em diante (`"desde"` no mapa). Repetir não duplica.
- Um card mudado nos Quadros só é sobrescrito se mudar de novo no Trello depois. Não use `--forcar` na rotina.

## Tempo real (desde 14/12/2026)
A cópia diária foi pausada: agora cada mudança no Trello chega aos Quadros em segundos, por avisos (webhooks) do Trello para `POST /api/trello-webhook`.
- Chave, secret e token do Trello (app "YAMB", token só de leitura) ficam em `~/.yamb-trello-key|secret|token` (chmod 600) e como segredos do Worker TRELLO_KEY, TRELLO_SECRET, TRELLO_TOKEN.
- Ver se os avisos estão ativos: `node trello/avisos.mjs listar`. Religar os que faltarem: `node trello/avisos.mjs ligar`. Desligar todos (quando o Trello for desligado): `node trello/avisos.mjs desligar`.
- Quadro novo no Trello: põe no `mapa.json`, roda a cópia em lote dele uma vez e depois `avisos.mjs ligar`.
- Log ao vivo: `npx wrangler@4 tail yamb-quadros` (linhas "trello ...").
