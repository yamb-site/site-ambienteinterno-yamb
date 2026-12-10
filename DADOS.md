# Dados do interno: da planilha (Apps Script) para o D1

Plano da fase 1 escrito em 2026-12-07 e aprovado pelo dono em 2026-12-10. **Fase 2 feita em 2026-12-10** (ver "Registro" no fim). Cada fase só começa com o OK do dono.

## Resumo para o dono

- Hoje tudo do interno (demandas, planejamento, stories, avaliações, pagamentos de vídeo, avisos) mora num único texto JSON numa planilha do Google. Cada gravação lê o texto inteiro, junta e grava o texto inteiro de volta. A planilha só aguenta cerca de 520 mil caracteres. Ela também não pede senha: qualquer pessoa com o endereço pode ler e apagar tudo.
- A proposta é passar os dados para um banco **D1** da Cloudflare, na conta da diretoria, a mesma que já guarda os Quadros. Cada demanda vira uma linha. Uma gravação mexe só na linha que mudou. Não existe mais limite de tamanho que apague tudo, e só quem entrou no interno lê ou grava.
- A equipe não percebe a troca: as telas continuam iguais e o login é o mesmo. A regra "a mudança mais nova vence" também continua.
- Na volta para trás, a planilha segue recebendo uma cópia por algumas semanas. Se algo der errado, o interno volta para ela em minutos.
- Cada demanda continua tendo uma linha só, mesmo depois de finalizada. Com isso, o arquivo mensal do vigia deixa de ser necessário.

## Como está hoje (levantado em 07/12/2026)

Planilha (rev 1796641393132), depois do arquivo do vigia de hoje às 08:03:

| Parte | Registros | Caracteres | Chave |
|---|---|---|---|
| items (demandas) | 475 | 225 mil | `id` |
| storiesFeitos | 393 | 26 mil | `id` (`CLIENTE\|dd/mm/aaaa`) |
| pagosVideos | 6 | 49 mil | `id` (`aaaa-mm`) |
| notifs | 30 | 7 mil | `id` (`n<hora><aleatório>`) |
| planos | 30 | 3 mil | `cliente` |
| stories | 30 | 2 mil | `cliente` |
| avaliacoes | 5 | 1 mil | `id` (`pessoa\|dd/mm/aaaa`) |
| **total** | | **313 mil** | |

Outras 401 demandas ficam no arquivo do vigia (KV `vigia:arquivo`, GET `/arquivo`). Todos os registros têm `_u`, menos `planos` e `notifs`. Nenhum `id` se repete.

**Quem lê ou grava a planilha hoje.** Todos esses pontos precisam mudar:

| Onde | Lê | Grava | Observação |
|---|---|---|---|
| `interno/base.js` (`carrega`) | sim | – | leitura das telas |
| `interno/grava.js` (computador e celular) | sim | sim, inteira | lê, junta pelo `_u` e grava `{data}` |
| `interno/index.html` e `interno/app/index.html` (script no fim) | sim | – | constante `SHEET` |
| `interno/antigo/` e `interno/antigo/app/` | sim | sim, inteira | interno antigo, junção própria |
| Worker `yamb-trafego` · vigia | sim | sim | cópias, arquivo, enxugar, restaurar, avisos no sino |
| Worker `yamb-trafego` · robô de artes do Trello | sim | sim, inteira | **lê e grava sem juntar**: se alguém gravar no meio, essa gravação se perde |
| Worker `yamb-trafego` · avisos das 8h | sim | – | |
| Worker `yamb-quadros` | sim | – | clientes e demandas para ligar aos cards |
| Worker `yamb-videos` | sim | – | lista de clientes |
| `yamb-backup/backup.sh` (de hora em hora) | sim | – | |
| `scripts/piloto_confere.py`, `gera_piloto.py`, `novo_antigo_teste.py`, `teste-gravacao/` | sim | – | ferramentas da troca, já usadas |

## O que vai ser construído

### Worker `yamb-interno` + D1 `yamb-interno` (conta diretoria)

- Endereço: **`dados.yamb.com.br`** (domínio próprio, como `quadros.yamb.com.br`). Fica no mesmo site que `yamb.com.br` e `app.yamb.com.br`, então o cookie de login funciona nos dois sem truque.
- Código em `workers/interno/`, no mesmo formato de `workers/quadros/`. O repositório é público: segredos ficam só no cofre da Cloudflare (`wrangler secret put`) e os dados só no D1.

### Tabelas

Cada parte do JSON vira uma tabela. O registro inteiro fica guardado como está na coluna `dado`: assim nenhum campo se perde e o interno continua recebendo o mesmo formato de hoje. As outras colunas são cópias de campos do `dado`, só para buscar e ordenar.

```sql
-- demandas
CREATE TABLE items (
  id TEXT PRIMARY KEY,
  cliente TEXT, status TEXT, data TEXT,      -- data no formato aaaa-mm-dd (para ordenar e filtrar)
  excluido INTEGER NOT NULL DEFAULT 0,
  u INTEGER NOT NULL DEFAULT 0,              -- o _u do registro (mais novo vence)
  rev INTEGER NOT NULL,                      -- número da gravação que mexeu por último (para "o que mudou desde…")
  quem TEXT,                                 -- quem gravou por último (do login, não do navegador)
  dado TEXT NOT NULL                         -- o registro inteiro, em JSON
);
CREATE INDEX items_rev ON items(rev);
CREATE INDEX items_data ON items(data, status);

-- mesmas colunas-base (chave, u, rev, quem, dado) para:
CREATE TABLE planos        (cliente TEXT PRIMARY KEY, ordem REAL NOT NULL, u, rev, quem, dado);  -- ordem = ordem da lista de clientes
CREATE TABLE stories       (cliente TEXT PRIMARY KEY, u, rev, quem, dado);
CREATE TABLE storiesFeitos (id TEXT PRIMARY KEY, cliente TEXT, dia TEXT, u, rev, quem, dado);
CREATE TABLE avaliacoes    (id TEXT PRIMARY KEY, u, rev, quem, dado);
CREATE TABLE pagosVideos   (id TEXT PRIMARY KEY, u, rev, quem, dado);
CREATE TABLE notifs        (id TEXT PRIMARY KEY, n REAL NOT NULL, rev, quem, dado);              -- n = número do id (ordem); só entra, nunca muda

-- histórico de toda gravação: o que era antes (permite desfazer um registro e saber quem mudou o quê)
CREATE TABLE versoes (rev INTEGER, tabela TEXT, chave TEXT, quem TEXT, em INTEGER, antes TEXT, depois TEXT);
CREATE INDEX versoes_chave ON versoes(tabela, chave);

-- contador de gravações e estado da cópia para a planilha
CREATE TABLE meta (chave TEXT PRIMARY KEY, valor TEXT);
```

- As **401 demandas do arquivo do vigia** entram na mesma tabela `items`, porque o D1 não tem o limite da planilha. O interno pede por padrão só as demandas abertas e as do mês passado para cá (o mesmo corte do arquivo de hoje). O resto vem quando alguém olha meses antigos. O campo `arquivado` das telas continua valendo, calculado pela data.
- `notifs`: a tabela guarda todas as notificações, e a resposta da API leva as 30 mais novas, como hoje.
- `versoes` guarda 120 dias. A limpeza é automática, uma vez por dia.
- Tamanho: o banco inteiro tem menos de 1 MB. O plano grátis do D1 vai até 5 GB por banco, 5 milhões de linhas lidas e 100 mil gravadas por dia, e o interno usa uma fração disso (estimativa abaixo).

### API

Toda rota exige login, menos `/api/saude`.

| Rota | O que faz |
|---|---|
| `POST /api/entrar` `{usuario, senha}` | Confere o mesmo resumo SHA-256 de `login\|senha` (lista da equipe igual à dos Quadros, `equipe.js`) e abre a sessão em cookie `HttpOnly` assinado (30 dias). O interno chama isso no login, junto com o dos Quadros. |
| `POST /api/sair` | Encerra a sessão. |
| `GET /api/banco` | `{rev, data:{items, planos, stories, storiesFeitos, avaliacoes, pagosVideos, notifs}}`, **no mesmo formato da planilha**. Por padrão vêm as demandas abertas e as do mês passado para cá. `?tudo=1` traz todas. |
| `GET /api/mudancas?desde=<rev>` | Só os registros que mudaram depois de `rev`. Substitui a releitura do banco inteiro a cada 15 s: são poucos bytes e poucas linhas lidas. |
| `POST /api/gravar` `{registros:[{t:'items', dado:{…,_u}}…]}` | **Gravação por registro.** Para cada registro: grava só se o `_u` que chegou for maior que o guardado (a mesma regra de hoje). O `antes` vai para `versoes`. Notificações só entram. Responde `{rev, perdeu:[…]}`, onde `perdeu` lista os registros em que o servidor já tinha uma versão mais nova, que o interno adota. Uma gravação é uma transação só (`batch`): ou entra tudo ou nada. |
| `GET /api/saude` | `{ok, rev, contagens}` para o vigia. |
| `GET /api/exportar` (token de backup) | Tudo, de todas as tabelas, para o `yamb-backup`. |

**O que a API recusa:**
- tabela fora da lista;
- registro sem chave ou maior que 64 KB;
- `_u` mais de 1 dia no futuro (relógio errado do aparelho);
- registro que apaga outros. Não existe rota de apagar: excluir continua sendo marcar `excluido`, como hoje.

**Workers da casa (`yamb-trafego`, `yamb-quadros`, `yamb-videos`):** falam com a API por *service binding*, uma ligação direta entre Workers da mesma conta, sem endereço público e sem senha a guardar. Gravam como o usuário `ya` (aparece em `versoes`).

### `grava.js` com a API (fase 3)

A lógica de hoje fica, só que menor:
- `ler()` → `GET /api/banco` na primeira vez. Depois, `GET /api/mudancas` a cada 15 s.
- `mudar(fn)` continua igual: aplica, marca `_u` com `stamp` e avisa as telas.
- `gravar()` → manda **só os registros com `_u` novo** para `POST /api/gravar`. Não lê nem grava o banco inteiro. Saem a trava de tamanho, o `enxuga` e o filtro do arquivo, porque deixam de fazer sentido. A trava "nunca gravar menos do que já existe" vira desnecessária, porque não há como apagar.
- As normalizações (status antigos, apelidos de cliente, lista de clientes pelos `planos`) continuam no navegador, iguais.
- Uma chave `FONTE` no topo do arquivo (`'d1'` ou `'planilha'`) permite voltar para a planilha mudando uma linha e publicando.
- Sem login no D1 (sessão vencida), a tela pede o login de novo. Nada se perde: a mudança fica pendente e grava depois.

## O que acontece com cada coisa

- **Interno antigo (`/interno/antigo/` e `/interno/antigo/app/`).** Grava a planilha inteira e não tem como falar com a API. Proposta: **aposentar na fase 3**. Na virada de 25/11 ficou combinado manter o antigo por 2 a 4 semanas, e a fase 3 cai depois disso. Antes, confiro no painel da Cloudflare se alguém ainda abre esses endereços. Na fase 3 eles passam a mandar para `/interno/` (`_redirects`), e os arquivos ficam no repositório para consulta.
- **Planilha.** Na fase 3 passa a receber uma **cópia** a cada 10 minutos, gravada só pelo Worker novo e no mesmo formato de hoje (só as demandas recentes, para caber). Enquanto houver cópia, o Worker também *lê* a planilha antes de copiar e traz para o D1 qualquer registro com `_u` mais novo que tenha chegado por fora. Assim, se alguém ainda usar o antigo, nada se perde. Na fase 4 a cópia passa a ser uma por dia, só para consulta, e para de ser lida. Para fechar a planilha de vez, é preciso mudar o Apps Script no Google (pedir uma senha no `doPost`). Isso fica para o dono, porque o código do script não está em nenhum repositório.
- **Vigia (`yamb-trafego`).** O arquivo mensal e o enxugamento deixam de ser necessários e são desligados na fase 4. O vigia passa a conferir `dados.yamb.com.br/api/saude` (contagens não podem cair) e a postar os avisos do sino pela API. As cópias de segurança no KV continuam, agora do `/api/exportar`. A restauração automática da planilha sai, e voltar uma versão passa a ser pelo `versoes` ou pelo Time Travel do D1.
- **Robô de artes do Trello.** Passa a gravar só as demandas novas pela API. Com isso acaba o risco de hoje, em que ele lê, espera e grava a planilha inteira sem juntar.
- **Avisos das 8h, Quadros e Vídeos.** Só trocam de onde leem: a API, pela ligação entre Workers.
- **Backup (`yamb-backup`).** O `backup.sh` passa a baixar também `GET /api/exportar` com um token (segredo `INTERNO_BACKUP_TOKEN` na Action do GitHub) e a salvar `dados/interno-d1.json` e `.xlsx`, uma aba por tabela, com o arquivo incluído. Enquanto a planilha existir, a cópia dela continua sendo baixada. O D1 tem ainda o Time Travel, que volta o banco a qualquer minuto dos últimos 7 dias no plano grátis (30 no pago).
- **Ferramentas da troca** (`piloto_confere.py`, `gera_piloto.py`, `novo_antigo_teste.py`, `teste-gravacao/`) não mudam; ficam como registro.

## Fases

Cada fase tem backup antes, conferência depois e caminho de volta.

**Fase 2: Worker + D1, só leitura (a equipe não percebe nada)**
1. Backup (`backup.sh`) e cópia da planilha + arquivo do vigia guardados no `yamb-backup`.
2. Criar o D1 `yamb-interno`, o Worker `yamb-interno` em `dados.yamb.com.br`, as tabelas, o login e as rotas de leitura (`banco`, `mudancas`, `saude`, `exportar`). A rota de gravar ainda não fica ligada.
3. Cópia vinda da planilha uma vez por dia (cron), juntando planilha + arquivo do vigia pelo `_u`, e na hora, por uma rota de admin. Só lê a planilha, nunca grava.
4. Conferência automática depois de cada cópia: mesma quantidade e o mesmo conteúdo, registro a registro, entre planilha + arquivo e D1. O resultado sai em `/api/saude`.
5. Uma prévia só de leitura (`/interno/previa-d1/`, com faixa "teste") lendo do D1, para ver as telas com os dados de lá.
- Voltar: apagar o Worker e o D1. Nada mais depende deles.

**Fase 3: o interno grava no D1, e a planilha recebe uma cópia**
1. Backup. Rota de gravar ligada. Teste na prévia com um banco de teste à parte (`yamb-interno-teste`): edição simultânea de dois aparelhos (o mesmo teste de `scripts/teste-gravacao/`), sessão vencida, gravação sem internet, `_u` mais velho perdendo.
2. Workers da casa passam para a API: robô de artes, avisos, vigia, Quadros, Vídeos.
3. Virada, num horário calmo (à noite): última cópia planilha → D1, conferência, `grava.js` e `base.js` com `FONTE = 'd1'`, interno antigo aposentado, publicar (como no `scripts/virada.sh`: carimbo `?v=` nos dois `index.html`, limpar cache). A cópia D1 → planilha a cada 10 min começa no mesmo momento.
4. Acompanhar 2 semanas: conferência diária D1 × planilha × backup.
- Voltar: `FONTE = 'planilha'` + publicar. A planilha está no máximo 10 min atrás e recebe uma cópia final antes da volta.

**Fase 4: desligar a gravação na planilha**
1. Cópia para a planilha passa a uma vez por dia, só para consulta, e para de ser lida. Arquivo mensal e enxugamento do vigia desligados.
2. `backup.sh` com o `/api/exportar` (se não tiver entrado antes).
3. Sugestão ao dono: senha no `doPost` do Apps Script ou deixar a planilha só para leitura.
- Feito = interno lendo e gravando no D1, planilha só como cópia, backup ajustado.

## Riscos e cuidados

- **Relógio do aparelho errado.** O `_u` vem do aparelho, como hoje. A API recusa `_u` mais de 1 dia no futuro, e `versoes` permite desfazer.
- **Interno aberto numa aba antiga durante a virada.** O `grava.js` velho continua gravando na planilha. A cópia que lê a planilha (fase 3) traz essas mudanças para o D1. Os arquivos levam carimbo `?v=` novo. Na fase 3 também entra um aviso "versão nova, recarregue", porque hoje o interno não recarrega sozinho.
- **Limites do plano grátis.** Estimativa: 9 pessoas × uma leitura do banco por abertura (~1.000 linhas) + `mudancas` a cada 15 s (lê só as linhas mudadas) ≈ menos de 300 mil linhas lidas por dia, de um limite de 5 milhões. Gravações: algumas centenas por dia, de um limite de 100 mil.
- **Celular.** O app usa o mesmo `grava.js`. `app.yamb.com.br` entra na lista de origens do Worker.
- **Repositório público.** Nenhum dado, token ou cópia do banco vai para o `yamb` (só código). As cópias vão para o `yamb-backup`.

## Decisões do dono

1. Aprovar este plano para começar a fase 2.
2. Endereço `dados.yamb.com.br` (ou outro nome).
3. Aposentar o interno antigo na fase 3 (sugestão: sim, depois de conferir que ninguém abre).
4. Fechar a planilha com senha no Apps Script na fase 4 (é preciso mexer no Google; sugestão: sim).

## Registro

### Fase 2 — feita em 2026-12-10 (só leitura; a equipe não percebe nada)
- Backup antes: `yamb-backup/dados/interno-antes-d1-20261210-*.json` (planilha rev 1796878502144 + arquivo do vigia), commit local 43c201f no `yamb-backup`.
- D1 `yamb-interno` (id `0b408344-e775-4c41-a685-147a8a09354f`, conta diretoria) com as tabelas de `workers/interno/migrations/0001_inicial.sql`.
- Worker `yamb-interno` em **https://dados.yamb.com.br** (código `workers/interno/`). Rotas: `/api/saude` (pública), `/api/entrar`, `/api/sair`, `/api/eu`, `/api/banco` (`?tudo=1`), `/api/mudancas?desde=<rev>`, `/api/arquivo` (no formato do GET /arquivo do vigia), `/api/exportar` e `POST /api/importar` (estas duas só com o token). Gravar responde 403.
- Segredos no cofre da Cloudflare: `SESSAO_SEGREDO` e `BACKUP_TOKEN`. O token fica só em `~/.yamb-interno-token` (600), para o dono e para o backup.
- Cópia planilha + arquivo do vigia → D1: todo dia às 06:37 de Brasília (cron) e na hora com `curl -X POST https://dados.yamb.com.br/api/importar -H "Authorization: Bearer $(cat ~/.yamb-interno-token)"`. Só lê a planilha. Mesma regra do interno: por registro, vence o `_u` mais novo; o que muda vai para `versoes`. Nada é apagado do D1.
- O trabalho com JSON é feito dentro do D1 (`json_each`, `json_group_array`), porque o plano grátis dá 10 ms de processamento por pedido.
- Conferência: o Worker confere depois de cada cópia (resultado em `/api/saude` → `copia`), e `python3 scripts/d1_confere.py` confere de fora, registro a registro (planilha + arquivo × `/api/exportar`). Primeira cópia: **893 demandas (492 da planilha + 401 do arquivo), 30 planos, 30 stories, 410 stories marcados, 5 avaliações, 6 pagamentos, 30 notificações — tudo confere, nada faltando nem diferente.**
- Testado no D1 local: cópia repetida não muda nada; registro com `_u` mais velho no D1 volta ao da planilha (e o antigo vai para `versoes`); registro com `_u` mais novo no D1 fica, e a conferência aponta a diferença.
- Prévia só de leitura: **https://yamb.com.br/interno/previa-d1/** (faixa verde "Prévia do banco novo"). Gerada de `interno/` por `python3 scripts/gera_previa_d1.py`: lê `/api/banco` e `/api/arquivo`, o login de sempre abre também a sessão do banco novo, toda ação mostra "só leitura" e nada é gravado. Sem ir para o app no celular e sem o aviso obrigatório das 8h. Testada no navegador com o D1 local (Painel com os números de dezembro, ação barrada). No ar, só confere a tela de login: entrar exige a senha de alguém da equipe.
- Publicado com `wrangler pages deploy` (sem push). `/interno/` não mudou (`grava.js?v=arq20261207`).
- Para conferir: entrar na prévia e comparar com `/interno/` (lembrando que a prévia é a cópia das 06:37 ou da última cópia na hora).
