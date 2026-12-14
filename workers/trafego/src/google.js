// Perfil da Empresa no Google (Google Business Profile) — Fase 1: SÓ LEITURA.
//
// Dormente por padrão: sem o banco D1 (binding TRAFEGO_DB) ou sem os três segredos
// GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET e GOOGLE_REFRESH_TOKEN, a sincronização não faz nada
// e as rotas respondem { configurado: false }.
//
// Para o Google, só pedidos GET às APIs do Perfil. O único POST é a renovação do acesso no
// servidor de OAuth (oauth2.googleapis.com/token), que não muda nada em nenhum Perfil.
// O refresh token fica só no segredo do Worker; o access token (vale ~1 h) fica na memória e
// no KV por no máximo 50 min ("gtoken"). Nenhum token é escrito em log, D1 ou resposta.
//
// CPU (plano grátis, 10 ms): o JSON que vem do Google é passado COMO TEXTO para o D1 e desmontado
// lá dentro (json_each / json_extract). O Worker não percorre listas grandes.
//
// Sincronização: no cron de 15 min que já existe, só entre 3h e 6h (Brasília), até 2 Perfis por vez.
//   1ª rodada da noite: lista as contas e os Perfis (descoberta).
//   Cada Perfil, uma vez por dia: estado (Voice of Merchant), mudanças do Google, métricas dos últimos
//   10 dias, palavras de busca (um mês por vez, até 6 meses), avaliações, posts, fotos e atributos.
//   Histórico de métricas: blocos de 90 dias para trás até 18 meses (um bloco por vez).

const OAUTH = "https://oauth2.googleapis.com/token";
const API_CONTAS = "https://mybusinessaccountmanagement.googleapis.com/v1";
const API_INFO = "https://mybusinessbusinessinformation.googleapis.com/v1";
const API_VERIF = "https://mybusinessverifications.googleapis.com/v1";
const API_DESEMP = "https://businessprofileperformance.googleapis.com/v1";
const API_V4 = "https://mybusiness.googleapis.com/v4";

const VISUALIZACOES = ["BUSINESS_IMPRESSIONS_MOBILE_SEARCH", "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH", "BUSINESS_IMPRESSIONS_MOBILE_MAPS", "BUSINESS_IMPRESSIONS_DESKTOP_MAPS"];
const ACOES = ["CALL_CLICKS", "BUSINESS_DIRECTION_REQUESTS", "WEBSITE_CLICKS", "MESSAGING_CLICKS", "BUSINESS_BOOKINGS", "BUSINESS_FOOD_MENU_CLICKS"];
const METRICAS_GBP = [...VISUALIZACOES, ...ACOES];
const READMASK = "name,title,storefrontAddress,phoneNumbers,categories,websiteUri,regularHours,specialHours,moreHours,serviceArea,profile,openInfo,metadata,serviceItems,labels";

const RECENTES = 10;        // dias regravados todo dia (o Google corrige os dias recentes)
const HIST_DIAS = 540;      // ~18 meses de histórico
const BLOCO_HIST = 90;      // dias por bloco de histórico
const POR_RODADA = 2;       // Perfis por execução do cron
const ORCAMENTO = 40;       // pedidos ao Google por execução (o plano grátis permite 50)
const MESES_BUSCAS = 6;

// ---------------------------------------------------------------- datas (Brasília)
const agoraBR = () => new Date(Date.now() - 3 * 3600e3);
const isoDia = (d) => d.toISOString().slice(0, 10);
const somaDias = (iso, n) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return isoDia(d); };
const difDias = (a, b) => Math.round((new Date(a + "T00:00:00Z") - new Date(b + "T00:00:00Z")) / 864e5);
const partes = (iso) => iso.split("-").map(Number);

// ---------------------------------------------------------------- estado
export function estadoGBP(env) {
  const d1 = !!env.TRAFEGO_DB;
  const segredos = !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_REFRESH_TOKEN);
  return { d1, segredos, configurado: d1 && segredos };
}
const MSG_DORMENTE = "Aguardando aprovação do Google. O painel começa a mostrar os Perfis depois que o acesso à API for liberado e a conta da YAMB for conectada (./google.sh).";

async function lerMeta(db, chave) {
  const r = await db.prepare("SELECT valor, em FROM gbp_meta WHERE chave = ?1").bind(chave).first();
  if (!r) return null;
  try { return { ...JSON.parse(r.valor), em: r.em }; } catch { return { valor: r.valor, em: r.em }; }
}
const gravarMeta = (db, chave, valor, em) => db.prepare("INSERT INTO gbp_meta (chave, valor, em) VALUES (?1, ?2, ?3) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor, em = excluded.em")
  .bind(chave, typeof valor === "string" ? valor : JSON.stringify(valor), em);

// ---------------------------------------------------------------- OAuth (renovação do acesso)
let tokenMem = null; // { t, exp } — só na memória desta instância
async function tokenGoogle(s, forcar) {
  if (!forcar && tokenMem && tokenMem.exp > Date.now() + 60e3) return tokenMem.t;
  if (!forcar) {
    const kv = await s.env.YAMB_TRAFEGO.get("gtoken", "json").catch(() => null);
    if (kv && kv.t && kv.exp > Date.now() + 60e3) { tokenMem = kv; return kv.t; }
  }
  s.pedidos++;
  const corpo = new URLSearchParams({ client_id: s.env.GOOGLE_CLIENT_ID, client_secret: s.env.GOOGLE_CLIENT_SECRET, refresh_token: s.env.GOOGLE_REFRESH_TOKEN, grant_type: "refresh_token" });
  const r = await fetch(OAUTH, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: corpo });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) {
    const e = new Error(j.error === "invalid_grant"
      ? "Google desconectado: a autorização da conta da YAMB venceu ou foi revogada. Rode ./google.sh de novo."
      : `O Google recusou a renovação do acesso (${String(j.error || r.status).slice(0, 60)}).`);
    e.parar = true; e.desconectado = true;
    throw e;
  }
  const seg = Math.min(Number(j.expires_in) || 3600, 3600);
  tokenMem = { t: j.access_token, exp: Date.now() + Math.min(seg - 300, 3000) * 1000 };
  await s.env.YAMB_TRAFEGO.put("gtoken", JSON.stringify(tokenMem), { expirationTtl: 3000 }).catch(() => {});
  return tokenMem.t;
}

// Só GET. Devolve o TEXTO da resposta (quem precisa de JSON desmonta no D1).
async function gget(s, url) {
  if (s.pedidos >= ORCAMENTO) { const e = new Error("limite de pedidos desta rodada"); e.parar = true; e.orcamento = true; throw e; }
  s.pedidos++;
  let r = await fetch(url, { method: "GET", headers: { Authorization: "Bearer " + (await tokenGoogle(s)) } });
  if (r.status === 401) { s.pedidos++; r = await fetch(url, { method: "GET", headers: { Authorization: "Bearer " + (await tokenGoogle(s, true)) } }); }
  const texto = await r.text();
  if (r.ok) return texto || "{}";
  throw erroGoogle(r.status, texto);
}
function erroGoogle(status, texto) {
  let msg = "", motivo = "";
  try { const j = JSON.parse(texto.slice(0, 4000)).error || {}; msg = j.message || ""; motivo = JSON.stringify(j.details || "").match(/"reason":"([A-Z_]+)"/)?.[1] || j.status || ""; } catch { /* resposta sem JSON */ }
  const cota = status === 429 || /quota|RATE_LIMIT|RESOURCE_EXHAUSTED/i.test(msg + motivo);
  const desligada = /SERVICE_DISABLED|accessNotConfigured|has not been used/i.test(msg + motivo);
  const e = new Error(cota ? "Google: cota de consultas zerada ou esgotada (antes da aprovação a cota é 0)."
    : desligada ? "Google: uma das APIs do Perfil não está habilitada no projeto do Google Cloud."
    : `Google ${status}: ${msg.slice(0, 160) || "erro sem detalhes"}`);
  e.status = status; e.parar = cota || desligada;
  return e;
}
const proxima = (texto) => (texto.match(/"nextPageToken"\s*:\s*"([^"]+)"/) || [])[1] || null;

// ---------------------------------------------------------------- SQL (o D1 desmonta o JSON)
const SQL_LOCAIS = `INSERT INTO gbp_locais (local, conta_google, nome, endereco, categoria, site, telefone, maps_uri, novo_review_uri, place_id, info, visto_em, pendente_desde, ativo)
SELECT json_extract(value, '$.name'), ?1, json_extract(value, '$.title'),
  replace(trim(COALESCE(json_extract(value, '$.storefrontAddress.addressLines[0]'), '') || ' ' || COALESCE(json_extract(value, '$.storefrontAddress.sublocality'), '') || ' ' || COALESCE(json_extract(value, '$.storefrontAddress.locality'), '')), '  ', ' '),
  json_extract(value, '$.categories.primaryCategory.displayName'), json_extract(value, '$.websiteUri'), json_extract(value, '$.phoneNumbers.primaryPhone'),
  json_extract(value, '$.metadata.mapsUri'), json_extract(value, '$.metadata.newReviewUri'), json_extract(value, '$.metadata.placeId'),
  value, ?2, CASE WHEN json_extract(value, '$.metadata.hasPendingEdits') THEN ?2 END, 1
FROM json_each(?3, '$.locations') WHERE json_extract(value, '$.name') LIKE 'locations/%'
ON CONFLICT(local) DO UPDATE SET conta_google = excluded.conta_google, nome = excluded.nome, endereco = excluded.endereco, categoria = excluded.categoria,
  site = excluded.site, telefone = excluded.telefone, maps_uri = excluded.maps_uri, novo_review_uri = excluded.novo_review_uri, place_id = excluded.place_id,
  info = excluded.info, visto_em = excluded.visto_em, ativo = 1,
  pendente_desde = CASE WHEN excluded.pendente_desde IS NULL THEN NULL ELSE COALESCE(gbp_locais.pendente_desde, excluded.pendente_desde) END`;

const SQL_METRICAS = `INSERT INTO gbp_metricas_diarias (local, dia, metrica, valor)
SELECT ?1, printf('%04d-%02d-%02d', json_extract(d.value, '$.date.year'), json_extract(d.value, '$.date.month'), json_extract(d.value, '$.date.day')),
  json_extract(s.value, '$.dailyMetric'), CAST(COALESCE(json_extract(d.value, '$.value'), '0') AS INTEGER)
FROM json_each(?2, '$.multiDailyMetricTimeSeries') m, json_each(m.value, '$.dailyMetricTimeSeries') s, json_each(s.value, '$.timeSeries.datedValues') d
WHERE json_extract(s.value, '$.dailyMetric') IS NOT NULL AND json_extract(d.value, '$.date.year') IS NOT NULL
ON CONFLICT(local, dia, metrica) DO UPDATE SET valor = excluded.valor`;

const SQL_BUSCAS = `INSERT INTO gbp_buscas_mensais (local, mes, palavra, valor, limite)
SELECT ?1, ?2, json_extract(value, '$.searchKeyword'), CAST(json_extract(value, '$.insightsValue.value') AS INTEGER), CAST(json_extract(value, '$.insightsValue.threshold') AS INTEGER)
FROM json_each(?3, '$.searchKeywordsCounts') WHERE json_extract(value, '$.searchKeyword') IS NOT NULL
ON CONFLICT(local, mes, palavra) DO UPDATE SET valor = excluded.valor, limite = excluded.limite`;

const SQL_AVALIACOES = `INSERT INTO gbp_avaliacoes (id, local, autor, estrelas, comentario, criada, atualizada, resposta, resposta_em, visto_em)
SELECT json_extract(value, '$.reviewId'), ?1, json_extract(value, '$.reviewer.displayName'),
  CASE json_extract(value, '$.starRating') WHEN 'ONE' THEN 1 WHEN 'TWO' THEN 2 WHEN 'THREE' THEN 3 WHEN 'FOUR' THEN 4 WHEN 'FIVE' THEN 5 END,
  json_extract(value, '$.comment'), json_extract(value, '$.createTime'), json_extract(value, '$.updateTime'),
  json_extract(value, '$.reviewReply.comment'), json_extract(value, '$.reviewReply.updateTime'), ?2
FROM json_each(?3, '$.reviews') WHERE json_extract(value, '$.reviewId') IS NOT NULL
ON CONFLICT(id) DO UPDATE SET autor = excluded.autor, atualizada = excluded.atualizada, resposta = excluded.resposta, resposta_em = excluded.resposta_em,
  editada_em = CASE WHEN excluded.comentario IS NOT gbp_avaliacoes.comentario OR excluded.estrelas IS NOT gbp_avaliacoes.estrelas THEN ?2 ELSE gbp_avaliacoes.editada_em END,
  comentario = excluded.comentario, estrelas = excluded.estrelas`;

const SQL_NOTA = `INSERT INTO gbp_nota (local, dia, media, total)
SELECT ?1, ?2, json_extract(?3, '$.averageRating'), json_extract(?3, '$.totalReviewCount') WHERE json_extract(?3, '$.totalReviewCount') IS NOT NULL
ON CONFLICT(local, dia) DO UPDATE SET media = excluded.media, total = excluded.total`;

const SQL_POSTS = `INSERT INTO gbp_posts (id, local, tipo, estado, texto, foto, botao, link, criado, atualizado, inicio, fim)
SELECT json_extract(value, '$.name'), ?1, json_extract(value, '$.topicType'), json_extract(value, '$.state'), substr(json_extract(value, '$.summary'), 1, 1500),
  json_extract(value, '$.media[0].googleUrl'), json_extract(value, '$.callToAction.actionType'), json_extract(value, '$.callToAction.url'),
  json_extract(value, '$.createTime'), json_extract(value, '$.updateTime'),
  CASE WHEN json_extract(value, '$.event.schedule.startDate.year') IS NOT NULL THEN printf('%04d-%02d-%02d', json_extract(value, '$.event.schedule.startDate.year'), json_extract(value, '$.event.schedule.startDate.month'), json_extract(value, '$.event.schedule.startDate.day')) END,
  CASE WHEN json_extract(value, '$.event.schedule.endDate.year') IS NOT NULL THEN printf('%04d-%02d-%02d', json_extract(value, '$.event.schedule.endDate.year'), json_extract(value, '$.event.schedule.endDate.month'), json_extract(value, '$.event.schedule.endDate.day')) END
FROM json_each(?2, '$.localPosts') WHERE json_extract(value, '$.name') IS NOT NULL
ON CONFLICT(id) DO UPDATE SET tipo = excluded.tipo, estado = excluded.estado, texto = excluded.texto, foto = excluded.foto, botao = excluded.botao, link = excluded.link,
  criado = excluded.criado, atualizado = excluded.atualizado, inicio = excluded.inicio, fim = excluded.fim`;

const SQL_FOTOS = `UPDATE gbp_locais SET n_fotos = json_extract(?2, '$.totalMediaItemCount'),
  ultima_foto = (SELECT max(json_extract(value, '$.createTime')) FROM json_each(?2, '$.mediaItems')) WHERE local = ?1`;
const SQL_ATRIBUTOS = `UPDATE gbp_locais SET n_atributos = COALESCE(json_array_length(?2, '$.attributes'), 0) WHERE local = ?1`;
const SQL_MUDOU = `UPDATE gbp_locais SET google_mudou = NULLIF(json_extract(?2, '$.diffMask'), ''), google_mudou_json = json_extract(?2, '$.location') WHERE local = ?1`;

// ---------------------------------------------------------------- sincronização (cron)
export async function sincronizarGBP(env, opcoes = {}) {
  const st = estadoGBP(env);
  if (!st.configurado) return { configurado: false, ...st };
  const db = env.TRAFEGO_DB, s = { env, pedidos: 0 }, agora = Date.now(), hoje = isoDia(agoraBR());
  const feito = { configurado: true, descoberta: false, perfis: [] };
  try {
    const desc = await lerMeta(db, "descoberta");
    if (opcoes.descobrir || !desc || desc.valor !== hoje) { feito.descoberta = await descobrir(s, db, hoje, agora); }
    const limite = somaDias(hoje, -HIST_DIAS);
    const { results: lista } = await db.prepare(`SELECT local, conta_google, hist_desde, sinc_dia, aval_pagina, aval_completa,
        json_extract(info, '$.metadata.hasGoogleUpdated') AS gflag
      FROM gbp_locais WHERE ativo = 1 AND (sinc_dia IS NULL OR sinc_dia <> ?1 OR hist_desde > ?2)
      ORDER BY (sinc_dia IS NOT NULL AND sinc_dia = ?1), sinc_em LIMIT ?3`).bind(hoje, limite, POR_RODADA).all();
    for (const l of lista) {
      if (s.pedidos > ORCAMENTO - 14) break;
      feito.perfis.push(await sincronizarLocal(s, db, l, hoje, agora));
    }
    await gravarMeta(db, "conexao", { ok: true }, agora).run();
  } catch (e) {
    if (!e.orcamento) await gravarMeta(db, "conexao", { ok: false, erro: e.message, desconectado: !!e.desconectado }, agora).run().catch(() => {});
    feito.erro = e.message;
  }
  feito.pedidos = s.pedidos;
  await gravarMeta(db, "ultima_rodada", { pedidos: s.pedidos, perfis: feito.perfis.length, erro: feito.erro || null }, agora).run().catch(() => {});
  return feito;
}

// Lista as contas (e grupos) da YAMB e os Perfis de cada uma.
async function descobrir(s, db, hoje, agora) {
  const texto = await gget(s, `${API_CONTAS}/accounts?pageSize=20`);
  const contas = (JSON.parse(texto).accounts || []).map((a) => a.name).filter((n) => /^accounts\/\d+$/.test(n));
  let completa = true;
  for (const conta of contas) {
    let pagina = null, n = 0;
    do {
      const t = await gget(s, `${API_INFO}/${conta}/locations?pageSize=100&readMask=${encodeURIComponent(READMASK)}` + (pagina ? "&pageToken=" + encodeURIComponent(pagina) : ""));
      await db.prepare(SQL_LOCAIS).bind(conta, agora, t).run();
      pagina = proxima(t);
    } while (pagina && ++n < 5);
    if (pagina) completa = false;
  }
  // Perfil que não veio mais em nenhuma conta = a YAMB perdeu o acesso (só marca se a lista veio inteira).
  const ops = [gravarMeta(db, "descoberta", hoje, agora)];
  if (completa) ops.push(db.prepare("UPDATE gbp_locais SET ativo = 0 WHERE ativo = 1 AND (visto_em IS NULL OR visto_em < ?1)").bind(agora));
  await db.batch(ops);
  return { contas: contas.length, completa };
}

function estadoVoz(j) {
  if (j.complyWithGuidelines) return ["suspenso", j.complyWithGuidelines.recommendationReason || null];
  if (j.resolveOwnershipConflict) return ["conflito", null];
  if (j.verify) return ["sem_verificacao", j.verify.hasPendingVerification ? "verificação iniciada" : null];
  if (j.waitForVoiceOfMerchant) return ["aguardando", null];
  if (j.hasVoiceOfMerchant) return ["ok", null];
  return ["desconhecido", null];
}

function urlMetricas(local, ini, fim) {
  const [a1, m1, d1] = partes(ini), [a2, m2, d2] = partes(fim);
  return `${API_DESEMP}/${local}:fetchMultiDailyMetricsTimeSeries?` + METRICAS_GBP.map((m) => "dailyMetrics=" + m).join("&") +
    `&dailyRange.start_date.year=${a1}&dailyRange.start_date.month=${m1}&dailyRange.start_date.day=${d1}` +
    `&dailyRange.end_date.year=${a2}&dailyRange.end_date.month=${m2}&dailyRange.end_date.day=${d2}`;
}

function mesesBuscas(hoje) {
  const [a, m, d] = partes(hoje), lista = [];
  for (let i = d >= 5 ? 1 : 2; lista.length < MESES_BUSCAS; i++) {
    const x = new Date(Date.UTC(a, m - 1 - i, 1));
    lista.push(x.toISOString().slice(0, 7));
  }
  return lista; // do mais recente para o mais antigo
}

async function sincronizarLocal(s, db, l, hoje, agora) {
  const { local } = l, caminhoV4 = `${API_V4}/${l.conta_google}/${local}`;
  if (!/^locations\/\d+$/.test(local) || !/^accounts\/\d+$/.test(l.conta_google)) return { local, erro: "nome inválido" };
  const ops = [], erros = [];
  const passo = async (nome, fn) => { try { await fn(); } catch (e) { if (e.parar) throw e; erros.push(`${nome}: ${e.message}`); } };
  const diario = l.sinc_dia !== hoje;
  let hist = l.hist_desde, aval = { pagina: l.aval_pagina, completa: l.aval_completa };

  if (diario) {
    await passo("estado do Perfil", async () => {
      const [estado, motivo] = estadoVoz(JSON.parse(await gget(s, `${API_VERIF}/${local}/VoiceOfMerchantState`)));
      ops.push(db.prepare("UPDATE gbp_locais SET vom_estado = ?2, vom_motivo = ?3 WHERE local = ?1").bind(local, estado, motivo));
    });
    await passo("mudanças do Google", async () => {
      if (l.gflag) ops.push(db.prepare(SQL_MUDOU).bind(local, await gget(s, `${API_INFO}/${local}:getGoogleUpdated?readMask=${encodeURIComponent(READMASK)}`)));
      else ops.push(db.prepare("UPDATE gbp_locais SET google_mudou = NULL, google_mudou_json = NULL WHERE local = ?1").bind(local));
    });
    await passo("métricas", async () => {
      ops.push(db.prepare(SQL_METRICAS).bind(local, await gget(s, urlMetricas(local, somaDias(hoje, -RECENTES), somaDias(hoje, -1)))));
      if (!hist) hist = somaDias(hoje, -RECENTES);
    });
    await passo("palavras de busca", async () => {
      const { results } = await db.prepare("SELECT chave FROM gbp_coletas WHERE local = ?1 AND tipo = 'buscas'").bind(local).all();
      const tem = new Set(results.map((r) => r.chave)), mes = mesesBuscas(hoje).find((x) => !tem.has(x));
      if (!mes) return;
      const [a, m] = mes.split("-").map(Number);
      const t = await gget(s, `${API_DESEMP}/${local}/searchkeywords/impressions/monthly?monthlyRange.start_month.year=${a}&monthlyRange.start_month.month=${m}&monthlyRange.end_month.year=${a}&monthlyRange.end_month.month=${m}&pageSize=100`);
      ops.push(db.prepare(SQL_BUSCAS).bind(local, mes, t));
      ops.push(db.prepare("INSERT INTO gbp_coletas (local, tipo, chave, em) VALUES (?1, 'buscas', ?2, ?3) ON CONFLICT DO UPDATE SET em = excluded.em").bind(local, mes, agora));
    });
    await passo("avaliações", async () => {
      const base = `${caminhoV4}/reviews?pageSize=50&orderBy=${encodeURIComponent("updateTime desc")}`;
      const t = await gget(s, base);
      ops.push(db.prepare(SQL_AVALIACOES).bind(local, agora, t));
      ops.push(db.prepare(SQL_NOTA).bind(local, hoje, t));
      if (!aval.completa) { // carga inicial: até 3 páginas a mais por rodada, continua na próxima
        let pag = aval.pagina || proxima(t);
        for (let i = 0; pag && i < 3; i++) {
          const tp = await gget(s, base + "&pageToken=" + encodeURIComponent(pag));
          ops.push(db.prepare(SQL_AVALIACOES).bind(local, agora, tp));
          pag = proxima(tp);
        }
        aval = { pagina: pag, completa: pag ? 0 : 1 };
      }
    });
    await passo("posts", async () => { ops.push(db.prepare(SQL_POSTS).bind(local, await gget(s, `${caminhoV4}/localPosts?pageSize=100`))); });
    await passo("fotos", async () => { ops.push(db.prepare(SQL_FOTOS).bind(local, await gget(s, `${caminhoV4}/media?pageSize=500`))); });
    await passo("atributos", async () => { ops.push(db.prepare(SQL_ATRIBUTOS).bind(local, await gget(s, `${API_INFO}/${local}/attributes`))); });
  }

  // Histórico: um bloco de até 90 dias para trás por rodada, até 18 meses.
  const limite = somaDias(hoje, -HIST_DIAS);
  if (hist && hist > limite && s.pedidos < ORCAMENTO - 2) {
    await passo("histórico", async () => {
      const fim = somaDias(hist, -1), ini = [somaDias(hist, -BLOCO_HIST), limite].sort().pop();
      ops.push(db.prepare(SQL_METRICAS).bind(local, await gget(s, urlMetricas(local, ini, fim))));
      hist = ini;
    });
  }

  const erro = erros.length ? erros.join(" · ").slice(0, 500) : null;
  ops.push(db.prepare("UPDATE gbp_locais SET sinc_em = ?2, sinc_dia = ?3, sinc_erro = ?4, hist_desde = ?5, aval_pagina = ?6, aval_completa = ?7 WHERE local = ?1")
    .bind(local, agora, hoje, erro, hist, aval.pagina || null, aval.completa ? 1 : 0));
  try { await db.batch(ops); }
  catch (e) { // algum JSON estranho: grava só o erro, para não travar a fila
    await db.prepare("UPDATE gbp_locais SET sinc_em = ?2, sinc_dia = ?3, sinc_erro = ?4 WHERE local = ?1").bind(local, agora, hoje, ("banco: " + e.message).slice(0, 500)).run();
    return { local, erro: e.message };
  }
  return { local, erro };
}

// ---------------------------------------------------------------- leitura (painel)
const NOME_METRICA = {
  BUSINESS_IMPRESSIONS_MOBILE_SEARCH: "Visualizações na Pesquisa (celular)", BUSINESS_IMPRESSIONS_DESKTOP_SEARCH: "Visualizações na Pesquisa (computador)",
  BUSINESS_IMPRESSIONS_MOBILE_MAPS: "Visualizações no Maps (celular)", BUSINESS_IMPRESSIONS_DESKTOP_MAPS: "Visualizações no Maps (computador)",
  CALL_CLICKS: "Ligações", BUSINESS_DIRECTION_REQUESTS: "Pedidos de rota", WEBSITE_CLICKS: "Cliques no site", MESSAGING_CLICKS: "Mensagens",
  BUSINESS_BOOKINGS: "Reservas", BUSINESS_FOOD_MENU_CLICKS: "Cliques no cardápio",
};
const CAMPO_MUDOU = { title: "nome", categories: "categoria", storefrontAddress: "endereço", phoneNumbers: "telefone", websiteUri: "site", regularHours: "horário",
  specialHours: "horários especiais", moreHours: "outros horários", profile: "descrição", serviceArea: "área de atendimento", openInfo: "situação (aberto/fechado)", serviceItems: "serviços", labels: "marcadores" };

// Período do Google: os dados chegam com dias de atraso e não existem por hora.
// "hoje"/"ontem" viram 7 dias; os períodos móveis terminam no último dia com dados.
function intervaloGBP(periodo, dadosAte) {
  const hoje = isoDia(agoraBR()), ontem = somaDias(hoje, -1);
  const fimDados = dadosAte && dadosAte < ontem ? dadosAte : ontem;
  const [a, m] = partes(hoje);
  let ini, fim, usado = periodo;
  if (periodo === "last_30d") { fim = fimDados; ini = somaDias(fim, -29); }
  else if (periodo === "this_month") { ini = isoDia(new Date(Date.UTC(a, m - 1, 1))); fim = fimDados < ini ? ini : fimDados; }
  else if (periodo === "last_month") { ini = isoDia(new Date(Date.UTC(a, m - 2, 1))); fim = isoDia(new Date(Date.UTC(a, m - 1, 0))); }
  else if (periodo === "tudo") { fim = fimDados; ini = somaDias(fim, -(HIST_DIAS - 1)); }
  else { usado = "last_7d"; fim = fimDados; ini = somaDias(fim, -6); }
  const dias = difDias(fim, ini) + 1;
  return { periodo: usado, pedido: periodo, atual: { since: ini, until: fim }, anterior: { since: somaDias(ini, -dias), until: somaDias(ini, -1) }, dias };
}

function resumoMetricas(m) {
  const v = (k) => (m[k] || 0);
  const r = {
    visualizacoes: VISUALIZACOES.reduce((x, k) => x + v(k), 0),
    pesquisa: v("BUSINESS_IMPRESSIONS_MOBILE_SEARCH") + v("BUSINESS_IMPRESSIONS_DESKTOP_SEARCH"),
    maps: v("BUSINESS_IMPRESSIONS_MOBILE_MAPS") + v("BUSINESS_IMPRESSIONS_DESKTOP_MAPS"),
    celular: v("BUSINESS_IMPRESSIONS_MOBILE_SEARCH") + v("BUSINESS_IMPRESSIONS_MOBILE_MAPS"),
    computador: v("BUSINESS_IMPRESSIONS_DESKTOP_SEARCH") + v("BUSINESS_IMPRESSIONS_DESKTOP_MAPS"),
    ligacoes: v("CALL_CLICKS"), rotas: v("BUSINESS_DIRECTION_REQUESTS"), site: v("WEBSITE_CLICKS"), mensagens: v("MESSAGING_CLICKS"),
    reservas: v("BUSINESS_BOOKINGS"), cardapio: v("BUSINESS_FOOD_MENU_CLICKS"),
  };
  r.acoes = r.ligacoes + r.rotas + r.site + r.mensagens + r.reservas + r.cardapio;
  return r;
}

const SQL_TOTAIS = `SELECT local, metrica,
  SUM(CASE WHEN dia BETWEEN ?1 AND ?2 THEN valor ELSE 0 END) AS atual,
  SUM(CASE WHEN dia BETWEEN ?3 AND ?4 THEN valor ELSE 0 END) AS anterior
FROM gbp_metricas_diarias WHERE dia BETWEEN ?3 AND ?2 AND (?5 IS NULL OR local = ?5) GROUP BY local, metrica`;

const SQL_LOCAIS_LER = `SELECT l.local, l.nome, l.cliente, l.categoria, l.endereco, l.site, l.telefone, l.maps_uri, l.novo_review_uri, l.ativo, l.vom_estado, l.vom_motivo,
  l.google_mudou, l.pendente_desde, l.sinc_em, l.sinc_dia, l.sinc_erro, l.n_fotos, l.ultima_foto, l.n_atributos,
  json_extract(l.info, '$.metadata.duplicateLocation') AS duplicado, json_extract(l.info, '$.openInfo.status') AS aberto,
  json_extract(l.info, '$.regularHours') IS NOT NULL AS tem_horario, json_extract(l.info, '$.specialHours') AS especiais,
  (SELECT json_group_array(conta_act) FROM gbp_vinculos v WHERE v.local = l.local) AS contas,
  (SELECT media FROM gbp_nota n WHERE n.local = l.local ORDER BY dia DESC LIMIT 1) AS nota,
  (SELECT total FROM gbp_nota n WHERE n.local = l.local ORDER BY dia DESC LIMIT 1) AS total_avaliacoes,
  (SELECT count(*) FROM gbp_avaliacoes a WHERE a.local = l.local AND a.resposta IS NULL) AS sem_resposta,
  (SELECT max(criado) FROM gbp_posts p WHERE p.local = l.local) AS ultimo_post
FROM gbp_locais l WHERE (?1 IS NULL OR l.local = ?1) ORDER BY l.ativo DESC, COALESCE(l.cliente, l.nome)`;

// Avaliações sem resposta (só das que mudaram nos últimos 90 dias) e editadas na última semana.
const SQL_ALERTAS_AVAL = `SELECT local,
  SUM(CASE WHEN resposta IS NULL AND estrelas <= 3 AND h >= 48 THEN 1 ELSE 0 END) AS baixas48,
  SUM(CASE WHEN resposta IS NULL AND estrelas <= 3 AND h >= 24 AND h < 48 THEN 1 ELSE 0 END) AS baixas24,
  SUM(CASE WHEN resposta IS NULL AND estrelas >= 4 AND h >= 168 THEN 1 ELSE 0 END) AS altas7d,
  SUM(CASE WHEN editada_em >= ?2 THEN 1 ELSE 0 END) AS editadas
FROM (SELECT local, estrelas, resposta, editada_em, (?1 / 1000.0 - CAST(strftime('%s', COALESCE(atualizada, criada)) AS INTEGER)) / 3600.0 AS h
      FROM gbp_avaliacoes WHERE COALESCE(atualizada, criada) >= ?3 AND (?4 IS NULL OR local = ?4))
GROUP BY local`;

// Feriados nacionais (e os de Sergipe/Aracaju, onde está a maioria dos clientes).
function pascoa(ano) {
  const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return isoDia(new Date(Date.UTC(ano, mes - 1, dia)));
}
function feriados(ano) {
  const p = pascoa(ano), f = (md, nome) => [`${ano}-${md}`, nome];
  return [f("01-01", "Ano-Novo"), [somaDias(p, -48), "Carnaval"], [somaDias(p, -47), "Carnaval"], [somaDias(p, -2), "Sexta-feira Santa"],
    f("03-17", "Aniversário de Aracaju"), f("04-21", "Tiradentes"), f("05-01", "Dia do Trabalho"), [somaDias(p, 60), "Corpus Christi"],
    f("06-24", "São João (SE)"), f("07-08", "Emancipação de Sergipe"), f("09-07", "Independência"), f("10-12", "Nossa Senhora Aparecida"),
    f("11-02", "Finados"), f("11-15", "Proclamação da República"), f("11-20", "Consciência Negra"), f("12-08", "Nossa Senhora da Conceição (Aracaju)"),
    f("12-24", "Véspera de Natal"), f("12-25", "Natal"), f("12-31", "Véspera de Ano-Novo")];
}
function feriadosProximos(hoje, dias = 7) {
  const [a] = partes(hoje), fim = somaDias(hoje, dias);
  return [...feriados(a), ...feriados(a + 1)].filter(([d]) => d >= hoje && d <= fim);
}
function temHorarioEspecial(especiais, dia) {
  let lista = [];
  try { lista = (typeof especiais === "string" ? JSON.parse(especiais) : especiais || {}).specialHourPeriods || []; } catch { return false; }
  return lista.some((x) => {
    const ini = x.startDate && `${x.startDate.year}-${String(x.startDate.month).padStart(2, "0")}-${String(x.startDate.day).padStart(2, "0")}`;
    const fim = x.endDate ? `${x.endDate.year}-${String(x.endDate.month).padStart(2, "0")}-${String(x.endDate.day).padStart(2, "0")}` : ini;
    return ini && ini <= dia && dia <= fim;
  });
}
const diaBR = (iso) => iso.slice(8, 10) + "/" + iso.slice(5, 7);
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

function alertasDoLocal(l, av, conexaoOk, hoje, agora) {
  const a = [], add = (nivel, texto) => a.push({ nivel, texto, local: l.local, perfil: l.cliente || l.nome });
  if (!l.ativo) { add("alto", "A YAMB perdeu o acesso a este Perfil (ele não veio mais na lista do Google). Peça ao proprietário para adicionar a YAMB de novo como Gerente."); return a; }
  if (l.vom_estado === "suspenso") add("alto", "Perfil suspenso ou desativado pelo Google" + (l.vom_motivo === "BUSINESS_LOCATION_DISABLED" ? " (desativado)" : "") + ". Ele some do Maps até ser resolvido.");
  else if (l.vom_estado === "sem_verificacao") add("alto", "Perfil sem verificação" + (l.vom_motivo ? ` (${l.vom_motivo})` : "") + ": as edições não aparecem para o público até verificar.");
  else if (l.vom_estado === "conflito") add("alto", "O Google trata este Perfil como duplicado de outro já verificado.");
  else if (l.vom_estado === "aguardando") add("medio", "Perfil aguardando análise do Google para liberar o controle.");
  if (av) {
    if (av.baixas48) add("alto", `${plural(av.baixas48, "avaliação", "avaliações")} de 1 a 3 estrelas sem resposta há mais de 48 h.`);
    if (av.baixas24) add("medio", `${plural(av.baixas24, "avaliação", "avaliações")} de 1 a 3 estrelas sem resposta há mais de 24 h.`);
    if (av.altas7d) add("baixo", `${plural(av.altas7d, "avaliação", "avaliações")} de 4 ou 5 estrelas sem resposta há mais de 7 dias.`);
    if (av.editadas) add("baixo", `${plural(av.editadas, "avaliação editada", "avaliações editadas")} pelo autor nos últimos 7 dias.`);
  }
  if (l.google_mudou) add("medio", "O Google mudou sozinho: " + [...new Set(String(l.google_mudou).split(",").map((c) => CAMPO_MUDOU[c.trim().split(".")[0]] || c.trim()))].join(", ") + ". Confira e aceite ou corrija no Perfil.");
  if (l.pendente_desde && agora - l.pendente_desde > 7 * 864e5) add("medio", "Há uma edição em análise pelo Google há mais de 7 dias.");
  if (l.duplicado) add("medio", "O Google marca este Perfil como duplicado (divide avaliações e posição).");
  if (l.sinc_dia) { // só depois da 1ª sincronização completa
    const dPost = l.ultimo_post ? difDias(hoje, l.ultimo_post.slice(0, 10)) : null;
    if (dPost == null || dPost >= 30) add("medio", dPost == null ? "Nenhum post publicado no Perfil." : `Sem post no Perfil há ${dPost} dias.`);
    const dFoto = l.ultima_foto ? difDias(hoje, l.ultima_foto.slice(0, 10)) : null;
    if (l.n_fotos != null && (dFoto == null || dFoto >= 60)) add("baixo", dFoto == null ? "Nenhuma foto do proprietário no Perfil." : `Sem foto nova há ${dFoto} dias.`);
  }
  if (l.tem_horario && l.aberto !== "CLOSED_PERMANENTLY" && l.aberto !== "CLOSED_TEMPORARILY") {
    for (const [dia, nome] of feriadosProximos(hoje)) if (!temHorarioEspecial(l.especiais, dia)) add("medio", `Feriado em ${diaBR(dia)} (${nome}) sem horário especial cadastrado.`);
  }
  if (l.sinc_erro && conexaoOk) add("baixo", "Última leitura no Google com erro: " + String(l.sinc_erro).slice(0, 160));
  return a;
}

async function lerBase(env, periodo, local) {
  const db = env.TRAFEGO_DB, agora = Date.now(), hoje = isoDia(agoraBR());
  const [conexao, ultima, dadosAte] = await Promise.all([lerMeta(db, "conexao"), lerMeta(db, "ultima_rodada"),
    db.prepare("SELECT max(dia) AS d FROM gbp_metricas_diarias WHERE valor > 0 AND (?1 IS NULL OR local = ?1)").bind(local).first("d")]);
  const iv = intervaloGBP(periodo, dadosAte);
  const [locs, tots, avs] = await db.batch([
    db.prepare(SQL_LOCAIS_LER).bind(local),
    db.prepare(SQL_TOTAIS).bind(iv.atual.since, iv.atual.until, iv.anterior.since, iv.anterior.until, local),
    db.prepare(SQL_ALERTAS_AVAL).bind(agora, agora - 7 * 864e5, isoDia(new Date(agora - 90 * 864e5)), local),
  ]);
  const porLocal = {};
  for (const t of tots.results) { const x = porLocal[t.local] = porLocal[t.local] || { atual: {}, anterior: {} }; x.atual[t.metrica] = t.atual; x.anterior[t.metrica] = t.anterior; }
  const av = Object.fromEntries(avs.results.map((r) => [r.local, r]));
  const conexaoOk = !conexao || conexao.ok;
  const alertas = [];
  if (conexao && !conexao.ok) alertas.push({ nivel: "alto", texto: conexao.erro || "Falha ao ler o Google.", local: null, perfil: "Google" });
  const perfis = locs.results.map((l) => {
    const m = porLocal[l.local] || { atual: {}, anterior: {} };
    const al = alertasDoLocal(l, av[l.local], conexaoOk, hoje, agora);
    alertas.push(...al);
    let contas = []; try { contas = JSON.parse(l.contas || "[]"); } catch { /* vazio */ }
    return { local: l.local, nome: l.nome, cliente: l.cliente, categoria: l.categoria, endereco: l.endereco, site: l.site, telefone: l.telefone,
      mapsUri: l.maps_uri, avaliarUri: l.novo_review_uri, ativo: !!l.ativo, estado: l.vom_estado, contas,
      nota: l.nota, totalAvaliacoes: l.total_avaliacoes, semResposta: l.sem_resposta, ultimoPost: l.ultimo_post, ultimaFoto: l.ultima_foto,
      nFotos: l.n_fotos, nAtributos: l.n_atributos, googleMudou: l.google_mudou, sincEm: l.sinc_em, sincErro: l.sinc_erro,
      atual: resumoMetricas(m.atual), anterior: resumoMetricas(m.anterior), alertas: al };
  });
  const peso = { alto: 0, medio: 1, baixo: 2 };
  alertas.sort((x, y) => peso[x.nivel] - peso[y.nivel]);
  return { db, iv, dadosAte, conexao, ultima, perfis, alertas };
}

function semDados(env, extra) {
  const st = estadoGBP(env);
  return { ...st, motivo: !st.d1 ? "O banco do Google ainda não está ligado a este Worker." : MSG_DORMENTE, perfis: [], alertas: [], ...extra };
}

// GET /gbp?periodo= — todos os Perfis (admin e equipe).
export async function visaoGBP(env, periodo) {
  if (!env.TRAFEGO_DB) return semDados(env);
  const b = await lerBase(env, periodo, null);
  const st = estadoGBP(env);
  const soma = (k) => b.perfis.filter((p) => p.ativo).reduce((x, p) => ({ atual: x.atual + (p.atual[k] || 0), anterior: x.anterior + (p.anterior[k] || 0) }), { atual: 0, anterior: 0 });
  return { ...st, motivo: st.configurado ? null : MSG_DORMENTE, conexao: b.conexao, ultimaRodada: b.ultima, intervalo: b.iv, dadosAte: b.dadosAte,
    perfis: b.perfis, alertas: b.alertas,
    totais: Object.fromEntries(["visualizacoes", "ligacoes", "rotas", "site", "mensagens", "acoes"].map((k) => [k, soma(k)])) };
}

// Palavra da marca (tem um pedaço do nome do Perfil) × descoberta (quem procurou o serviço, não o nome).
const tokensNome = (n) => String(n || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^a-z0-9]+/)
  .filter((t) => t.length >= 4 && !["aracaju", "sergipe", "escola", "colegio", "restaurante", "clinica", "loja", "servicos"].includes(t));
function ehMarca(palavra, tokens) {
  const p = String(palavra).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  return tokens.some((t) => p.includes(t));
}

function completude(info, l, hoje) {
  let i = {}; try { i = JSON.parse(info || "{}"); } catch { /* vazio */ }
  const site = i.websiteUri || "";
  const desc = (i.profile && i.profile.description) || "";
  const dPost = l.ultimoPost ? difDias(hoje, l.ultimoPost.slice(0, 10)) : null;
  const dFoto = l.ultimaFoto ? difDias(hoje, l.ultimaFoto.slice(0, 10)) : null;
  const itens = [
    ["Categoria principal", !!(i.categories && i.categories.primaryCategory)],
    ["Categorias adicionais", !!(i.categories && (i.categories.additionalCategories || []).length)],
    ["Descrição preenchida", desc.length >= 250],
    ["Horário de funcionamento", !!(i.regularHours && (i.regularHours.periods || []).length)],
    ["Telefone", !!(i.phoneNumbers && i.phoneNumbers.primaryPhone)],
    ["Site", !!site],
    ["Site com UTM (utm_source=google)", /utm_source=google/i.test(site)],
    ["Serviços cadastrados", !!(i.serviceItems || []).length],
    ["Atributos", (l.nAtributos || 0) > 0],
    ["10 fotos ou mais", (l.nFotos || 0) >= 10],
    ["Foto nova nos últimos 30 dias", dFoto != null && dFoto <= 30],
    ["Post nos últimos 7 dias", dPost != null && dPost <= 7],
  ];
  return { nota: Math.round(itens.filter((x) => x[1]).length / itens.length * 100), itens: itens.map(([nome, ok]) => ({ nome, ok })) };
}

function horarios(info) {
  let i = {}; try { i = JSON.parse(info || "{}"); } catch { return null; }
  const DIAS = { MONDAY: "seg", TUESDAY: "ter", WEDNESDAY: "qua", THURSDAY: "qui", FRIDAY: "sex", SATURDAY: "sáb", SUNDAY: "dom" };
  const h = (t) => (t ? String(t.hours || 0).padStart(2, "0") + ":" + String(t.minutes || 0).padStart(2, "0") : "00:00");
  const reg = ((i.regularHours && i.regularHours.periods) || []).map((p) => `${DIAS[p.openDay] || p.openDay} ${h(p.openTime)}–${h(p.closeTime)}`);
  const esp = ((i.specialHours && i.specialHours.specialHourPeriods) || []).slice(0, 20).map((p) => {
    const d = p.startDate ? `${String(p.startDate.day).padStart(2, "0")}/${String(p.startDate.month).padStart(2, "0")}` : "?";
    return p.closed ? `${d} fechado` : `${d} ${h(p.openTime)}–${h(p.closeTime)}`;
  });
  return { regular: reg, especiais: esp, descricao: (i.profile && i.profile.description) || "", situacao: (i.openInfo && i.openInfo.status) || null };
}

// GET /gbp/local?id=locations/…&periodo= — detalhe de um Perfil (admin e equipe).
export async function localGBP(env, id, periodo) {
  if (!env.TRAFEGO_DB) return semDados(env);
  const b = await lerBase(env, periodo, id);
  const p = b.perfis[0];
  if (!p) return { ...estadoGBP(env), erro: "Perfil não encontrado." };
  const db = b.db, iv = b.iv, hoje = isoDia(agoraBR());
  const vis = VISUALIZACOES.map((m) => `'${m}'`).join(","), aco = ACOES.map((m) => `'${m}'`).join(",");
  const [dia, busc, aval, nota, posts, info] = await db.batch([
    db.prepare(`SELECT dia, SUM(CASE WHEN metrica IN (${vis}) THEN valor ELSE 0 END) AS visualizacoes, SUM(CASE WHEN metrica IN (${aco}) THEN valor ELSE 0 END) AS acoes,
      SUM(CASE WHEN metrica = 'CALL_CLICKS' THEN valor ELSE 0 END) AS ligacoes, SUM(CASE WHEN metrica = 'BUSINESS_DIRECTION_REQUESTS' THEN valor ELSE 0 END) AS rotas,
      SUM(CASE WHEN metrica = 'WEBSITE_CLICKS' THEN valor ELSE 0 END) AS site, SUM(CASE WHEN metrica = 'MESSAGING_CLICKS' THEN valor ELSE 0 END) AS mensagens
      FROM gbp_metricas_diarias WHERE local = ?1 AND dia BETWEEN ?2 AND ?3 GROUP BY dia ORDER BY dia`).bind(id, iv.atual.since, iv.atual.until),
    db.prepare(`SELECT mes, palavra, valor, limite FROM gbp_buscas_mensais WHERE local = ?1 AND mes = (SELECT max(mes) FROM gbp_buscas_mensais WHERE local = ?1)
      ORDER BY COALESCE(valor, limite) DESC LIMIT 60`).bind(id),
    db.prepare(`SELECT id, autor, estrelas, comentario, criada, atualizada, resposta, resposta_em, editada_em FROM gbp_avaliacoes WHERE local = ?1
      ORDER BY (resposta IS NULL AND estrelas <= 3) DESC, COALESCE(atualizada, criada) DESC LIMIT 40`).bind(id),
    db.prepare("SELECT dia, media, total FROM gbp_nota WHERE local = ?1 AND dia >= ?2 ORDER BY dia").bind(id, somaDias(hoje, -180)),
    db.prepare("SELECT tipo, estado, substr(texto, 1, 300) AS texto, foto, botao, link, criado, inicio, fim FROM gbp_posts WHERE local = ?1 ORDER BY criado DESC LIMIT 10").bind(id),
    db.prepare("SELECT info, google_mudou_json FROM gbp_locais WHERE local = ?1").bind(id),
  ]);
  const inf = info.results[0] || {};
  const tokens = tokensNome(p.nome + " " + (p.cliente || ""));
  const palavras = busc.results.map((r) => ({ palavra: r.palavra, valor: r.valor, limite: r.limite, marca: ehMarca(r.palavra, tokens) }));
  return { ...estadoGBP(env), conexao: b.conexao, intervalo: iv, dadosAte: b.dadosAte, perfil: p, alertas: b.alertas.filter((x) => x.local === id),
    diario: dia.results, buscas: { mes: busc.results[0] ? busc.results[0].mes : null, palavras }, avaliacoes: aval.results, nota: nota.results, posts: posts.results,
    horarios: horarios(inf.info), completude: completude(inf.info, p, hoje), googleMudou: p.googleMudou ? { campos: p.googleMudou, versaoGoogle: inf.google_mudou_json || null } : null,
    nomesMetricas: NOME_METRICA };
}

// GET /gbp/status — conectado? aprovado? última rodada (admin e equipe).
export async function statusGBP(env) {
  const st = estadoGBP(env);
  if (!st.d1) return { ...st, motivo: semDados(env).motivo };
  const db = env.TRAFEGO_DB;
  const [conexao, ultima, desc, cont] = await Promise.all([lerMeta(db, "conexao"), lerMeta(db, "ultima_rodada"), lerMeta(db, "descoberta"),
    db.prepare("SELECT count(*) AS n, SUM(ativo) AS ativos, SUM(sinc_erro IS NOT NULL) AS com_erro, SUM(hist_desde IS NOT NULL AND hist_desde > ?1) AS historico_pendente FROM gbp_locais").bind(somaDias(isoDia(agoraBR()), -HIST_DIAS)).first()]);
  return { ...st, motivo: st.configurado ? null : MSG_DORMENTE, conexao, ultimaRodada: ultima, descoberta: desc, perfis: cont };
}

// GET /gbp/locais — Perfis e as contas ligadas (só admin). As contas do Meta vêm de fora (index.js).
export async function locaisGBP(env, contasMeta) {
  if (!env.TRAFEGO_DB) return semDados(env, { contas: contasMeta });
  const { results } = await env.TRAFEGO_DB.prepare(`SELECT l.local, l.nome, l.endereco, l.cliente, l.ativo,
    (SELECT json_group_array(conta_act) FROM gbp_vinculos v WHERE v.local = l.local) AS contas FROM gbp_locais l ORDER BY l.ativo DESC, l.nome`).all();
  return { ...estadoGBP(env), perfis: results.map((r) => ({ ...r, ativo: !!r.ativo, contas: JSON.parse(r.contas || "[]") })), contas: contasMeta };
}

// POST /gbp/vincular {local, contas:[act_…], cliente} — liga o Perfil às contas do painel. Só no D1 (nada vai ao Google).
export async function vincularGBP(env, corpo) {
  if (!env.TRAFEGO_DB) return { erro: "O banco do Google ainda não está ligado a este Worker." };
  const local = String(corpo.local || "");
  if (!/^locations\/\d+$/.test(local)) return { erro: "Perfil inválido." };
  const db = env.TRAFEGO_DB;
  const atual = await db.prepare("SELECT nome FROM gbp_locais WHERE local = ?1").bind(local).first();
  if (!atual) return { erro: "Esse Perfil não está na lista vinda do Google." };
  const contas = [...new Set((Array.isArray(corpo.contas) ? corpo.contas : []).map(String).filter((c) => /^act_\d+$/.test(c)))].slice(0, 10);
  const cliente = String(corpo.cliente || "").replace(/[^\p{L}\p{N} .,&'()-]/gu, "").trim().slice(0, 80) || null;
  await db.batch([
    db.prepare("DELETE FROM gbp_vinculos WHERE local = ?1").bind(local),
    ...contas.map((c) => db.prepare("INSERT INTO gbp_vinculos (local, conta_act) VALUES (?1, ?2) ON CONFLICT DO NOTHING").bind(local, c)),
    db.prepare("UPDATE gbp_locais SET cliente = ?2 WHERE local = ?1").bind(local, cliente),
  ]);
  return { ok: true, local, nome: atual.nome, contas, cliente };
}

// Uma linha para o resumo das 8h (só quando o Google está ligado e há algo urgente). null = nada a dizer.
export async function resumoGBP(env) {
  if (!estadoGBP(env).configurado) return null;
  const v = await visaoGBP(env, "last_7d");
  const urg = v.alertas.filter((a) => a.nivel === "alto");
  if (!urg.length) return null;
  const nomes = [...new Set(urg.map((a) => a.perfil))];
  return { texto: `Google: ${plural(urg.length, "alerta urgente", "alertas urgentes")} (${nomes.slice(0, 3).join(", ")}${nomes.length > 3 ? ` e mais ${nomes.length - 3}` : ""})`, urgentes: urg.length };
}

// Para testes locais (node): funções puras.
export const _teste = { intervaloGBP, feriados, pascoa, feriadosProximos, temHorarioEspecial, mesesBuscas, estadoVoz, resumoMetricas, ehMarca, tokensNome, alertasDoLocal, proxima, erroGoogle };
