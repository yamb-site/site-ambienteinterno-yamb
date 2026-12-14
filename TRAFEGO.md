# Tráfego — registro

Memória do **YA - Tráfego**. Mais recente primeiro. **Sem tokens e sem dados de clientes** — este repositório é público.

## 2026-12-14 — Token novo do Meta; retrato e aviso de seguidores corrigidos
- **Token novo** (gravado pelo dono com `./token.sh`, não vence): agora tem `instagram_basic`, `instagram_manage_insights` e outras `instagram_*`. **Falta só `read_insights`** — o Explorador não oferece para este app (provável: acrescentar ao app "YAMB Painel de Trafego" um caso de uso de Páginas; não conferido). Com isso os 10 perfis do Instagram (inclusive São Bento, Lito, Caju 10 e Erica, que entram pelo perfil que assina os anúncios) têm ganhos, alcance, visitas e cliques. Página do Facebook: só o total (`followers_count`/`fan_count`); os ganhos saem do retrato `segdia:` (7 dias a partir de ~22/12/2026; 30 dias a partir de ~14/01/2027).
- **`token.sh`** passou a exportar `CLOUDFLARE_ACCOUNT_ID` da diretoria e `CLOUDFLARE_API_TOKEN` de `~/.cf-yamb-token` (sem isso o wrangler usava outro login: "Authentication error").
- **`retratoSeguidores`:** se o `segdia:<hoje>` já existe, completa só os IDs que faltam, lendo o `segcache:` (até 1 h) — sem chamar o Meta e sem sobrescrever. Perfil que aparece no meio do dia entra no mesmo dia (se alguém abriu o painel na última hora).
- **Aviso de permissão:** saiu a faixa do topo do cartão "Perfil e seguidores". No Instagram, linha pequena só se faltar `instagram_*`; na Página, linha "Seguidores ganhos da Página: o Meta não informa para este app, então saem do retrato diário do painel (neste período, a partir de DD/MM/AAAA)". O navegador busca os seguidores de novo a cada 15 min (antes guardava na memória da aba sem prazo).

## 2026-12-14 — Perfil da Empresa no Google: Fase 1 (só leitura, dormente)
- **Plano aprovado pelo dono** (com a revisão do YA - SEO). Fase 0 (aprovação da API no Google, OAuth, convites de Gerente) **ainda não feita**: o código fica **dormente** — sem o D1 `TRAFEGO_DB` ou sem os segredos `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`/`GOOGLE_REFRESH_TOKEN`, o cron não faz nada e as rotas respondem `{configurado:false}` ("Aguardando aprovação do Google").
- **Código:** `workers/trafego/src/google.js` (OAuth → access token na memória/KV `gtoken` por até 50 min, nunca logado; só GET às APIs do Perfil; JSON desmontado no D1 com `json_each`), rotas `GET /gbp`, `/gbp/local`, `/gbp/status` (admin e equipe), `GET /gbp/locais` + `POST /gbp/vincular` (só admin; a ligação Perfil ↔ `act_` fica só no D1). Cliente não entra (fora de `ROTAS_CLIENTE`).
- **Banco:** D1 novo `yamb-trafego` (binding `TRAFEGO_DB`), migração `workers/trafego/migrations/0001_gbp.sql` aplicada (remoto). Nomes e ids de Perfis ficam só no D1.
- **Sincronização:** no cron `*/15` que já existe, só entre 3h e 6h (Brasília), até 2 Perfis por execução, até 40 pedidos ao Google. 1ª rodada da noite lista contas e Perfis; cada Perfil 1×/dia: estado (Voice of Merchant), mudanças do Google, métricas dos últimos 10 dias, palavras (1 mês por vez, até 6), avaliações v4.9, posts, fotos, atributos; histórico de métricas em blocos de 90 dias até 18 meses.
- **Tela** (`interno/trafego/index.html`): item **Google** no menu geral, sub-aba **Google** no painel do cliente, cartão no Resumo (só quando ligado), alertas do Google na aba Alertas e linha no resumo das 8h (só quando ligado e houver urgente). Rótulo "visualizações" (não "pessoas"); "Mensagens" = `MESSAGING_CLICKS`.
- **Alertas de leitura:** 1–3★ sem resposta 24 h (atenção) / 48 h (urgente); 4–5★ sem resposta 7 dias; avaliação editada; Perfil suspenso/sem verificação/duplicado; mudança feita pelo Google; edição em análise há 7+ dias; sem post 30 dias; sem foto 60 dias; feriado nos próximos 7 dias sem horário especial (nacionais + Aracaju/SE); Google desconectado ou cota zerada.
- **Para ligar (depois da Fase 0, com OK do dono):** deploy do Worker; `./google.sh` (OAuth uma vez, grava os 3 segredos sem mostrar); conferir com `/gbp/status?rodar=1` (admin); ligar Perfis às contas na aba Google.
- **Atenção:** o cache do wrangler nesta pasta aponta para outra conta Cloudflare; para comandos use `CLOUDFLARE_ACCOUNT_ID` da conta da diretoria (o `google.sh` já faz isso).

## 2026-12-14 — Perfil e seguidores por cliente; alertas repetidos viram um só
- **Pedido do dono:** "no painel de cada cliente precisa mostrar quantos seguidores ganhou". No Resumo de cada cliente entrou o bloco **Perfil e seguidores** (mesmo período do painel, comparado com o anterior): Instagram (seguidores, seguidores ganhos = novos menos quem deixou, pessoas alcançadas, visitas ao perfil, cliques no link e botões), Página do Facebook (seguidores, curtidas, ganhos) e **Ganhos com anúncio** (actions das campanhas: `like` = curtidas/seguidores da Página; qualquer action com `follow`, se o Meta passar a informar). Na Visão geral, coluna **Seguidores (período)** com o saldo do Instagram e o total.
- **Rota** `GET /seguidores?periodo=…[&id=act_…]` (liberada ao cliente, filtrada pelas contas dele; o diagnóstico técnico nunca sai do Worker). Resultado guardado no KV `segcache:<período>` por 15 min (o Cache API não segura em workers.dev).
- **De onde vem cada perfil:** Instagram ligado à conta de anúncio (`instagram_accounts`); se não houver, o perfil que assina os anúncios da própria conta (`creative.instagram_user_id`) ou o da Página. Página = a que assina os anúncios da conta (`creative.actor_id`) — nunca a lista de todas as Páginas do token, para um cliente não ver Página de outro. Conta sem perfil: "Perfil não ligado à conta de anúncio" (só a equipe vê o texto).
- **Ganhos no período:** Instagram por `follows_and_unfollows` (quebra `follow_type`), senão a série `follower_count` (só últimos 30 dias, perfil com 100+ seguidores); Página por `page_daily_follows_unique` − `page_daily_unfollows_unique` (com a chave da Página, que fica só dentro do Worker). Se o Meta não der, **retrato diário** no KV `segdia:<data>` (gravado pelo cron uma vez por dia, guarda 400 dias): ganhos = seguidores de hoje − seguidores do dia antes do período. O retrato começou em 14/12/2026, então essa conta só fecha depois que o período inteiro tiver retrato (7 dias → a partir de ~22/12).
- **Permissões conferidas em 14/12 (debug_token, só os nomes):** o token tem `ads_read`, `ads_management`, `business_management`, `pages_show_list`, `pages_read_engagement`, `public_profile`. **Faltam `instagram_basic`, `instagram_manage_insights` e `read_insights`.** Sem elas: perfis do Instagram usados só nos anúncios não abrem; ganhos, alcance, visitas e cliques do Instagram não vêm; números da Página voltam vazios (sem erro). Seguidores atuais dos perfis ligados à conta e da Página já aparecem. O painel mostra à equipe o aviso com o que falta. Os "Relatórios do Instagram" de 04/11 também dependem dessas permissões.
- **Pendente (dono):** gerar o token de novo com as permissões acima marcadas (Explorador da Graph API → app "YAMB Painel de Trafego" → marcar `instagram_basic`, `instagram_manage_insights`, `read_insights`, além das atuais → Generate Access Token → Depurador → Estender → `./token.sh` dentro de `workers/trafego`). Depois, conferir no painel se os ganhos aparecem.
- **Conferência sem login:** `GET /conferir?n=<chave>` devolve o mesmo resultado com diagnóstico, só se existir no KV a chave `conferir:<n>` (32+ caracteres hex; gravar com `wrangler kv key put --remote --ttl 1800`). Só leitura; quem grava a chave já tem acesso à Cloudflare.
- **Alertas repetidos (pedido do dono, "Sim, juntar"):** na visão geral, a mesma regra em 2+ campanhas da mesma conta vira **um alerta da conta** ("6 campanhas com orçamento total quase no fim: A, B, C e mais 3"). Vale para qualquer alerta de campanha com texto igual (orçamento total no fim, gastando sem resultado, problema no Meta, frequência alta, CTR baixo, termina em N dias). As campanhas continuam com a etiqueta (marcada `agrupado`), mas Visão geral, aba Alertas, resumo das 8h e `trafego:estado` contam uma vez. A nota de saúde não mudou (já tinha teto por tipo).

## 2026-12-12 — saúde das contas, anúncios reprovados e resumo das 8h
- **Anúncios parados pelo Meta.** A lista de anúncios do cliente agora traz também os reprovados (`DISAPPROVED`), em análise (`PENDING_REVIEW`) e aguardando pagamento (`PENDING_BILLING_INFO`), com o motivo (`ad_review_feedback`). Os totais não mudam (vêm das campanhas). Na visão geral, cada conta busca os anúncios com problema das campanhas e conjuntos no ar: reprovado, com problema ou aguardando pagamento = alerta **urgente**; em análise há mais de 24h = **atenção** (conta a partir do `updated_time`, a última edição do anúncio, porque o Meta não informa quando a análise começou).
- **Saúde da conta.** `me/adaccounts` passou a pedir `spend_cap`, `amount_spent`, `min_daily_budget` e `funding_source` (se o Meta recusar, volta para os campos antigos e esses alertas somem). Alertas da conta (`avisos`): pagamento pendente, análise de risco, liquidação, período de carência, em fechamento, desativada com o motivo em português (`disable_reason`; "fechada de vez" e "sem uso" só aparecem na lista, sem alerta), limite de gastos em 90% (atenção) ou 100% (urgente) e conta sem forma de pagamento. Contas em período de carência continuam sendo lidas (ainda veiculam).
- **Sem acesso.** Conta que o Meta não deixa ler (ex.: pede autenticação de segurança) não some mais: aparece com o selo "Sem acesso" e o link "abrir no Gerenciador", e vira alerta urgente. Limite de consultas do Meta vira só "atenção". Conta que nem aparece em `me/adaccounts` (foi o caso de uma conta que pede autenticação de segurança) entra pelo segredo `CONTAS_EXTRAS` (IDs `act_…` separados por vírgula, fora do repositório): o Worker lê cada uma direto e, se o Meta recusar, mostra como "Sem acesso". "Conta sem forma de pagamento" só vira alerta em conta com campanha no ar.
- **Orçamento abaixo do mínimo.** Campanha (CBO) ou conjunto no ar com orçamento diário menor que o `min_daily_budget` da conta vira alerta de atenção. É o piso da conta; o Meta pode exigir mais conforme a otimização, e isso a API não informa.
- **Visão geral.** A tabela de clientes agora mostra: campanhas no ar, gasto hoje, gasto 7 dias (sempre, qualquer que seja o período), orçamento por dia somado (da campanha ou dos conjuntos), investimento do período (quando não é hoje nem 7 dias), resultados do tipo principal com custo, próxima campanha a terminar ("Termina em X dias", contando a data dos conjuntos quando a campanha não tem) e o selo de alertas na cor do mais grave. Abaixo, o cartão **Contas fora do ar** com situação, motivo e link para o Gerenciador. O painel do cliente mostra os alertas da conta no topo. Cliente (papel `cliente`) não recebe nenhum desses alertas.
- **Resumo das 8h.** No mesmo cron de 15 min, às 8h de Brasília (uma vez por dia, chave `trafresumo:<data>`): gasto de ontem, resultados por tipo, alertas abertos (urgentes por conta), campanhas que terminam em até 3 dias e contas sem acesso. Vai para o **sino do interno** pelo mesmo caminho do vigia (`avisar` em `vigia.js`, tipo "YA · Tráfego") e para o **celular** de quem ativou os avisos do tráfego (`push:`, respeita o liga/desliga da aba Avisos). Último resumo no KV `trafego:resumo`; prévia de hora em hora em `trafego:resumo-previa`.
- **Conferência sem abrir o painel.** A cada checagem (6h–23h) o Worker grava no KV `trafego:estado` um retrato de cada conta (status, motivo, campanhas no ar, gasto hoje/7 dias, orçamento, próxima a terminar, contagem de alertas). Ler com `npx wrangler@4 kv key get --remote --namespace-id 14ec801dab234cbdacf3df9434f18ae3 trafego:estado` (com as variáveis da conta da diretoria).
- Técnica: a visão geral faz 8 consultas por conta (antes 5) em lotes de 50, agora em paralelo; cache `painel5:` e `cliente4:`. Pedidos iguais no mesmo instante esperam pela mesma consulta. Atenção: o Cache API não funciona em `*.workers.dev`, então o cache de 5 min na prática não segura; se o Meta começar a limitar, pôr o Worker num domínio próprio ou guardar no KV.

## 2026-11-28 — visual novo é o único painel de tráfego
- `interno/trafego/index.html` agora é o painel no visual novo (o antigo saiu; está no histórico do git). A prévia `interno/previa/trafego/` foi apagada e redireciona (302) para /interno/trafego/.
- Fim do modo prévia: tudo grava de verdade (sugestões, edição, avisos/push com sw em /interno/trafego/, acessos).
- Todas as telas no layout novo: Visão geral e painel do cliente já tinham; Sugestões, Clientes, Campanhas, Relatórios, Alertas, Avisos e Acessos agora abrem numa "casca" (menu lateral `railGeral` + cabeçalho de vidro). Truque: `$('conteudo')` devolve o miolo da casca enquanto ela estiver na tela.
- Cliente entra em yamb.com.br/trafego/ (rewrite para /interno/trafego/) e só vê Painel, Contas, Campanhas e Relatórios das contas dele; sem menu do interno (`.yr` nunca aparece), sem botão Interno, sem link de volta no login. O interno embute /interno/trafego/?embed=1.

## 2026-11-28 — painel do cliente no visual novo
- Clientes entram em **yamb.com.br/trafego/** (rewrite 200 em `_redirects` para `interno/previa/trafego/`; `X-Robots-Tag: noindex` em `_headers`). No endereço /trafego/ somem os links do interno (classe `cli-end`).
- A aba Acessos agora abre dentro do visual novo (menu lateral + cabeçalho de vidro), sem a barra antiga de abas.
- O painel antigo em /interno/trafego/ continua no ar (acesso antigo da cliente Érica segue funcionando lá e aqui).

## 2026-11-28 — acesso de clientes pela tela Tráfego do interno
- A tela Tráfego do interno (iframe de `interno/previa/trafego/?embed=1`) bloqueava toda gravação e forçava o painel do cliente. Agora o **administrador** do Tráfego tem o botão **Acessos** no menu do painel e pode criar/editar/bloquear/apagar acessos (rotas liberadas na prévia: `/entrar`, `/sair`, `/acessos/salvar`, `/acessos/remover`; o resto segue bloqueado).
- Ao criar, aparece a mensagem pronta (endereço, usuário, senha) com botão **Copiar mensagem**. Endereço do cliente: **yamb.com.br/interno/trafego/** (painel real; o Worker filtra as contas do cliente).
- Em 2026-11-28 só existia 1 usuário no KV (um cliente). O dono entra como `admin` + senha mestra para criar o próprio administrador.

## 2026-11-13 — Worker do tráfego movido para a conta da diretoria
- `yamb-trafego` agora roda em **https://yamb-trafego.diretoria-c5d.workers.dev** (conta da diretoria, id c5df7978…). O da conta gmail ficou parado e pode ser apagado.
- Novo KV `YAMB_TRAFEGO` (14ec801d…) e segredos regravados: META_TOKEN e META_TOKEN_GERENCIAR (token longo, vence 12/01/2027), PAINEL_SENHA (senha mestra do admin), VAPID_PRIVATE_JWK (par novo; chave pública em `wrangler.toml`) e AVISOS_TOKEN. Deploy: dentro de `workers/trafego`, com `CLOUDFLARE_API_TOKEN=$(cat ~/.cf-yamb-token)` e `CLOUDFLARE_ACCOUNT_ID=c5df7978f2050db99ed01c1c92d04ba6`, rode `npx wrangler@4 deploy`. Renovar o token do Meta: `./token.sh` com as mesmas duas variáveis.
- Perdidos na mudança (estavam só no KV antigo): acessos da equipe e dos clientes, histórico de sugestões e de mudanças, preferências de avisos. Só a senha mestra "admin" continua; recriar os demais na aba Acessos.
- O Worker passou a devolver `porTipo` (resultados separados por tipo) no total e em cada dia.

## 2026-11-13 — resultados separados por tipo e Visão geral em dashboard
- Problema: o Worker escolhe um único "resultado" por linha (conversas > leads > compras > cliques no link > engajamento > vídeo) e o painel somava tipos diferentes, misturando conversas iniciadas com cliques no link, leads e engajamento no funil, no cartão de resultados e no custo por resultado.
- Agora o dashboard agrupa as campanhas pelo tipo de resultado e mostra **um funil por tipo** (Conversas iniciadas, Cliques no link, Leads, Engajamento…), o cartão de resultados só com conversas e o custo por conversa separado. A taxa "por clique" só aparece onde o resultado nasce do clique (conversas, leads, compras, cliques no link).
- A Visão geral (todos os clientes) ganhou o mesmo formato: menu lateral, indicadores, funis por tipo, investimento por cliente/objetivo/plataforma e tabela de clientes com conversas e custo por conversa.
- Pendente (precisa do Worker): conversas por dia no gráfico e totais por tipo no mesmo dia (o `diario` do Worker mistura tipos); por isso o gráfico do dia a dia mostra investimento e cliques no link.

## 2026-11-10 — painel do cliente em formato dashboard
- A tela de cada cliente (`#aba=cliente`) agora é um dashboard: menu lateral (Visão geral, Campanhas, Conjuntos, Anúncios, Público, Dia a dia), troca de cliente no topo (busca + setas anterior/próximo), indicadores com minigráficos, funil, medidores de custo, gráfico por dia, rosca dos melhores anúncios e tabela de campanhas.
- Clicar em uma campanha abre um painel flutuante (link direto com `&camp=<id>`; Esc fecha) com indicadores, funil, conjuntos, anúncios e os botões de editar. Botão Exportar baixa as campanhas em CSV.
- Só front-end (`interno/trafego/index.html`); o Worker não mudou. Ainda não há gráfico dia a dia por campanha: precisaria de um parâmetro novo no Worker. Não testado no celular antes de publicar.

## 2026-11-04 — token renovado com as permissões do Instagram (use `workers/trafego/token.sh`)
- Para os relatórios do Instagram, o app "YAMB Painel de Trafego" ganhou o caso de uso "Gerenciar mensagens e conteúdo no Instagram" (20 permissões de Instagram liberadas no app, a pedido do dono). O token só pede as que o painel usa: `instagram_basic` e `instagram_manage_insights`, além de `ads_read`, `ads_management`, `pages_show_list`, `pages_read_engagement` e `business_management`.
- Colar o token à mão no `wrangler secret put` deu "token venceu ou foi revogado" (texto errado colado). Agora: gerar no Explorador → colar no Depurador → "Estender token de acesso" → copiar o token da caixa **abaixo** de "novo token de vida longa" (não o campo do topo) → `./token.sh` na pasta `workers/trafego`. O script lê a área de transferência, confere no Meta (tamanho, validade, permissões; nunca mostra o token) e só então guarda em `META_TOKEN` e `META_TOKEN_GERENCIAR`. Recusa token curto, inválido ou sem as permissões.
- Token atual: 212 caracteres, válido, vence em 03/01/2027.

## 2026-11-04 — Relatórios do Instagram
- Nova aba **Relatórios** (equipe, administrador e cliente): um cartão por perfil de Instagram ligado às contas de anúncio; detalhe com seguidores, pessoas alcançadas, visualizações, visitas ao perfil, interações e taxa de engajamento (com comparação com o período anterior), gráfico de alcance por dia e posts do período do que mais para o que menos gerou interação. Cada número com explicação simples e glossário.
- **Ideias de post da YA** (só equipe e administrador; cliente não vê): regras sobre os posts do período — melhor formato, melhor dia e horário (Brasília), repetir o post que mais funcionou, salvamentos e compartilhamentos, queda de alcance, poucos posts por semana, perda de seguidores. Só sugere, nunca publica.
- Fonte: Graph API do Instagram com o mesmo `META_TOKEN` (decisão do dono: direto do Meta, não pelo Windsor). Rotas `GET /instagram` e `GET /instagram/perfil`, ambas liberadas ao cliente só para os perfis das contas dele. Perfil ↔ conta de anúncio pela edge `act_<id>/instagram_accounts`; contas sem perfil ligado aparecem para a equipe.
- **Precisa de token com as permissões `instagram_basic` e `instagram_manage_insights`** (além de `ads_read`, `ads_management`, `pages_show_list`, `pages_read_engagement`, `business_management`). Sem elas o painel mostra o aviso de permissão. Refazer o processo do token (Explorador → Estender → `wrangler secret put META_TOKEN` e `META_TOKEN_GERENCIAR`).
- Limites: o Instagram aceita no máximo 30 dias por consulta (períodos maiores são cortados nos 30 dias mais recentes); posts lidos entre os 50 mais recentes do perfil; stories não entram. Escrito sem acesso ao token: conferir ao vivo no primeiro uso e ajustar métricas que o Meta recusar.

## 2026-11-04 — token do Meta renovado
- O painel parou de carregar: o Meta derrubou o token ("venceu ou foi revogado") antes da data prevista (27/12). Causas comuns: troca de senha do Facebook ou mudança de permissão do app.
- Renovado pelo dono: Explorador da Graph API (app "YAMB Painel de Trafego", permissões `ads_read` + `ads_management`, "Generate Access Token") → Depurador de Token de Acesso → "Estender token de acesso" (vira longo, ~60 dias) → copiar o token do campo "Token de acesso" do depurador → `wrangler secret put META_TOKEN` e `META_TOKEN_GERENCIAR` no terminal (o dono cola; o token nunca passa pelo chat nem por arquivo).
- Cuidado: o token curto (do Explorador) vale ~1h. Se o painel avisar "vence em 0 dia(s)", foi guardado o curto: repetir com o token estendido. O depurador não mostra mais "Estender" quando o token já é longo.
- Novo token vale até cerca de 03/01/2027. O painel avisa quando faltarem 10 dias ou menos, e agora também mostra o erro quando a chave é recusada (antes o aviso sumia) e quando a chave de gerenciar é inválida.
- Ajustes no painel: aviso único (não repete), nome do administrador sem repetir.
- Lembrete: renovar o token uns dias antes de 03/01/2027.

## 2026-10-29 — números explicados
- Siglas viraram nomes simples, com a sigla pequena ao lado: Taxa de clique (CTR), Custo por clique (CPC), Custo por mil exibições (CPM), Pessoas alcançadas, Exibições, Frequência.
- Cada cartão traz uma frase com o número do período ("Cada clique custou, em média, R$ 0,92") e um "O que é isso?" com a explicação e o que é um número bom.
- Glossário "Como ler estes números" nas telas com cartões e tabelas (abre e fecha; o aparelho lembra). Cabeçalhos das tabelas mostram a explicação ao passar o mouse.
- Textos em `GUIA` no `interno/trafego/index.html`; referências de "bom" usadas: CTR acima de 1% bom e abaixo de 0,6% fraco (mesma regra das sugestões), frequência acima de 3–4 na semana cansa o público.

## 2026-10-29 — um usuário para cada pessoa e cada cliente
- Acabou a senha única. Cada pessoa entra com usuário e senha próprios; o nome no histórico vem do login (sumiu o campo "Seu nome").
- Três tipos de acesso (decisão do dono): **Cliente** só vê os números das contas marcadas para ele — sem sugestões, alertas, nota de saúde, edição, avisos ou histórico; **Equipe YAMB** vê tudo, decide sugestões e edita; **Administrador** faz tudo e tem a aba **Acessos** (criar, editar, trocar senha, bloquear, apagar).
- O filtro do cliente é no Worker: ele nunca recebe dado de outra conta (testado: conta de outro cliente, sugestões, edição, avisos e Acessos devolvem recusa).
- Entrada de emergência: usuário `admin` com a senha mestra (segredo `PAINEL_SENHA`, a mesma senha do painel de antes). Use para criar o seu próprio acesso de Administrador e os da equipe.
- Senhas guardadas só como PBKDF2 (ninguém consegue ler). Sessão de 30 dias no aparelho; trocar senha, tipo ou contas, bloquear ou apagar derruba a sessão na hora. 8 erros seguidos no mesmo usuário → espera 15 min.
- KV: `usr:<login>` (usuários), `ses:<hash do token>` (sessões), `tent:<login>` (tentativas).
- Não testado ainda: a aba Acessos com um administrador de verdade (o teste com usuário temporário de administrador foi bloqueado pelo ambiente). O dono confere no primeiro uso.

## 2026-10-28 — atualização mais frequente
- Dados do Meta guardados no Worker por até 5 min (antes 10). O Meta atualiza o desempenho com ~15 min de atraso; 1 min estouraria o limite de chamadas do app (~65 consultas por atualização).
- Painel aberto se atualiza sozinho a cada 2 min (sem piscar; pula se houver janela aberta, alguém digitando, aba Avisos ou painel em segundo plano).
- Checagem automática a cada 15 min: urgentes avisam na hora (7h–22h); as demais nas horas marcadas em Avisos.

## 2026-10-28 — passo a passo e edição de volta
- Cada sugestão traz "O que fazer" (tarefas) ou "O que a YA vai fazer" (aplicáveis), com o que acompanhar depois.
- Pedido do dono: botão de edição de volta nas campanhas, conjuntos e anúncios (Pausar/Ativar/Orçamento) e "Editar valor" nas sugestões de orçamento, já preenchido com o valor indicado pela YA. O histórico mostra quando o valor foi ajustado.

## 2026-10-28 — só a YA sugere
- Decisão do dono: nenhuma sugestão é feita por pessoas. Removidos a edição manual (ativar/pausar/orçamento) e o ajuste de regras; a equipe só aceita ou recusa. Aba Ajustes virou Avisos (só notificações). Sugestões, histórico e push assinados pela YA.

## 2026-10-28 — ajustes, edição, push e novas regras
- Aba Ajustes: liga/desliga cada regra e muda os limites; horários e nível dos avisos. Salvo no KV (`config`).
- Edição manual (campanha, conjunto, anúncio): ativar, pausar, orçamento diário (limite de 3× para cima ou para baixo de uma vez), com histórico e Desfazer.
- Nota de saúde (0–100) por cliente.
- Regras novas: custo por resultado subiu (vs período anterior), campanha ativa sem entrega, entrega abaixo do orçamento.
- Push no celular: Web Push próprio (sem serviço de terceiros). Cada pessoa ativa em Ajustes › "Receber neste aparelho" (no iPhone, antes adicionar o painel à Tela de Início). Checagem de hora em hora (cron do Worker); avisa só nas horas marcadas e só o que for novo (não repete por 3 dias).

## 2026-10-28 — sugestões com aceitar/recusar
- Aba Sugestões: regras sobre a média de cada conta (pausar campanha sem resultado; +20% de orçamento na mais eficiente; −20% na cara; tarefas: criativo cansado, CTR baixo, problema no Meta, orçamento total no fim).
- Aceitar aplica no Meta com `META_TOKEN_GERENCIAR` (ads_management), conferindo o estado atual; recusar esconde por 7 dias; histórico com Desfazer no KV `YAMB_TRAFEGO`.
- `META_TOKEN_GERENCIAR` configurado em 2026-10-28 (válido até 2026-12-27). Atenção: no Meta as permissões valem por usuário+app, então o `META_TOKEN` (leitura) também passou a ter `ads_management`. A proteção é o código (só escreve via /decidir e /desfazer). Separação real exigiria um segundo app só para gerenciar, ou portfólio da YAMB com usuários do sistema.

## 2026-10-28 — painel com abas e detalhe por cliente
- App do Meta "YAMB Painel de Trafego" (ID 1871489147340430), sem portfólio, acesso pelo token pessoal do dono (`ads_read`, 60 dias — renovar antes de vencer; o painel avisa com 10 dias).
- Worker `yamb-trafego` (https://yamb-trafego.diretoria-c5d.workers.dev): `/painel`, `/cliente`, `/contas`, `/token`; segredos `META_TOKEN` e `PAINEL_SENHA` só no cofre da Cloudflare.
- Painel `/interno/trafego/`: abas Visão geral · Clientes · Campanhas · Alertas; por cliente: Resumo · Campanhas · Conjuntos · Anúncios · Público · Dia a dia; categorias por objetivo e plataforma; comparação com o período anterior (mesmo número de dias, logo antes).
- Limite do Worker gratuito: 50 pedidos externos por chamada. A visão geral usa a API em lote (Graph API batch, 50 consultas por pedido). Com mais de ~12 clientes por lote, ainda cabe (1 pedido por 50 consultas).
- Totais incluem campanhas que gastaram no período e já não estão ativas (aparecem como "Sem veiculação agora"), para bater com o Gerenciador de Anúncios. Conferido em 2026-10-28: últimos 7 dias = R$ 520,71, 19 campanhas ativas, 13 contas.

## 2026-10-28 — início
- Decisão: painel em `/interno/trafego/`, dados pela Meta Marketing API (só leitura) através de um Cloudflare Worker que guarda o token como segredo. Google Ads depois.
- Em andamento: criação do app no Meta for Developers (tipo Empresa) + usuário do sistema com `ads_read`.
