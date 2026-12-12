// YA · Vigia — roda a cada 10 minutos, 24h por dia, e confere se tudo está de pé.
//
// Planilha do interno (Apps Script):
//   - toda leitura boa vira cópia de segurança no KV (a última boa, uma por hora por 3 dias, uma por dia por 35 dias);
//   - se a leitura vier quebrada, vazia ou "encolhida" (bem menos demandas que antes), ela é RESTAURADA sozinha:
//     junta a última cópia boa com o que houver de novo (registro a registro, vence o mais recente) e grava de volta;
//   - a planilha corta o que passa de ~520 mil caracteres (foi o que apagou tudo em 01/12/2026): perto disso,
//     o histórico das demandas finalizadas há mais de 10 dias é enxugado (fica quem aprovou/postou e quando).
// Além da planilha: site, interno, app, painel de tráfego, robô do Trello e token do Meta.
// Problema novo ou resolvido vira aviso no sino do interno (para os gestores). Situação atual em GET /vigia.

const ENXUGAR = 440000, LIMITE = 490000;
const UA_CEL = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 YAMB-vigia";

const P = (env) => env.VIGIA_PREFIXO || "vigia:";
const brasilia = () => new Date(Date.now() - 3 * 3600e3);
const tam = (o) => JSON.stringify(o).length;

// mesma junção do app (grava.js): união por chave, vence o _u mais novo
function uneLista(l, r, chave) {
  const m = new Map();
  (r || []).forEach((x) => x && m.set(x[chave], x));
  (l || []).forEach((x) => { if (!x) return; const o = m.get(x[chave]); if (!o || (x._u || 0) > (o._u || 0)) m.set(x[chave], x); });
  const ordem = [], visto = new Set();
  [...(l || []), ...(r || [])].forEach((x) => { if (x && !visto.has(x[chave])) { visto.add(x[chave]); ordem.push(m.get(x[chave])); } });
  return ordem;
}
export function uneBanco(l, r) {
  l = l || {}; r = r || {};
  const notifs = uneLista(l.notifs, r.notifs, "id").sort((a, b) => (parseFloat(String(b.id).slice(1)) || 0) - (parseFloat(String(a.id).slice(1)) || 0)).slice(0, 30);
  return { ...l, ...r, items: uneLista(l.items, r.items, "id"), planos: uneLista(l.planos, r.planos, "cliente"), stories: uneLista(l.stories, r.stories, "cliente"),
    storiesFeitos: uneLista(l.storiesFeitos, r.storiesFeitos, "id"), avaliacoes: uneLista(l.avaliacoes, r.avaliacoes, "id"), pagosVideos: uneLista(l.pagosVideos, r.pagosVideos, "id"), notifs };
}

// mesmo enxugamento do app; "dias" = só mexe em demandas finalizadas há mais que isso
export function enxuga(db, dias = 10) {
  const corte = Date.now() - dias * 864e5, agora = Date.now(), fim = ["Aprovado", "Postado", "Não postado"];
  const dia = (s) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s || ""); return m ? new Date(+m[3], m[2] - 1, +m[1]).getTime() : Infinity; };
  let n = 0;
  for (const i of db.items || []) {
    const finalizada = i.excluido || ((i.status === "Postado" || i.status === "Não postado") && dia(i.data) < corte);
    if (!finalizada || !i.historico) continue;
    const h = {};
    (i.excluido ? [] : fim).forEach((k) => { const e = i.historico[k]; if (e) h[k] = { por: e.por, ts: e.ts }; });
    if (JSON.stringify(h) !== JSON.stringify(i.historico)) { i.historico = h; i._u = agora; n++; }
  }
  return n;
}

// ARQUIVO (07/12/2026): a planilha só cabe ~520 mil caracteres. Demandas finalizadas (postadas, não postadas ou excluídas)
// de antes do mês passado saem da planilha e ficam no KV (vigia:arquivo). O interno lê o arquivo em GET /arquivo para
// continuar mostrando essas demandas, e não as grava de volta. Se um interno antigo as trouxer, o vigia arquiva de novo.
const ARQ = (env) => P(env) + "arquivo";
export async function lerArquivo(env) {
  const t = await env.YAMB_TRAFEGO.get(ARQ(env));
  return t ? JSON.parse(t) : { itens: [], em: null };
}
function corteArquivo() { const b = brasilia(); return Date.UTC(b.getUTCFullYear(), b.getUTCMonth() - 1, 1); } // 1º dia do mês passado
const diaUTC = (s) => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s || ""); return m ? Date.UTC(+m[3], m[2] - 1, +m[1]) : Infinity; };
const arquivavel = (i, corte) => (i.excluido || i.status === "Postado" || i.status === "Não postado") && diaUTC(i.data) < corte;

async function arquivar(env, r, st) {
  const kv = env.YAMB_TRAFEGO, p = P(env), corte = corteArquivo(), db = r.data;
  const sai = db.items.filter((i) => arquivavel(i, corte));
  if (!sai.length) return null;
  const arq = await lerArquivo(env);
  await kv.put(p + "antes-arquivo:" + Date.now(), r.texto, { expirationTtl: 120 * 86400 }); // planilha inteira de antes, por garantia
  const novo = { itens: uneLista(sai, arq.itens, "id"), em: Date.now(), corte: new Date(corte).toISOString().slice(0, 10) };
  await kv.put(ARQ(env), JSON.stringify(novo)); // primeiro guarda; só depois tira da planilha
  const confere = await lerArquivo(env), ids = new Set(confere.itens.map((i) => i.id));
  if (!sai.every((i) => ids.has(i.id))) { st.acoes.push("Arquivo: não consegui confirmar a cópia no arquivo; nada saiu da planilha."); return null; }
  const fica = { ...db, items: db.items.filter((i) => !(arquivavel(i, corte) && ids.has(i.id))) };
  const g = await gravarPlanilha(env, fica);
  if (!g.ok) { st.acoes.push("Arquivo: as demandas foram copiadas, mas a planilha não confirmou a gravação (" + g.erro + ")."); return null; }
  await kv.put(p + "boa", g.lido.texto, { metadata: { rev: String(g.lido.rev) } });
  await kv.put(p + "minItens", String(g.lido.data.items.length)); // menos demandas aqui é o arquivo, não um problema
  await kv.put("artes:minItens", String(g.lido.data.items.length)); // o robô Trello → interno tem a mesma trava (parou de 07 a 10/12 por isso)
  st.acoes.push(`Arquivo: ${sai.length} demandas finalizadas de antes de ${novo.corte.split("-").reverse().join("/")} foram para o arquivo (planilha com ${tam(g.lido.data)} caracteres; ${novo.itens.length} no arquivo).`);
  return g.lido;
}

async function lerPlanilha(env) {
  try {
    const r = await fetch(env.SHEET_URL + "?t=" + Date.now(), { redirect: "follow", headers: { "User-Agent": "Mozilla/5.0 YAMB-vigia" } });
    const texto = await r.text();
    let j = null; try { j = JSON.parse(texto); } catch (e) { return { ok: false, erro: "resposta não é JSON (" + r.status + ")" }; }
    if (!j || j.ok === false || !j.data || !Array.isArray(j.data.items) || !Array.isArray(j.data.planos)) return { ok: false, erro: String((j && j.erro) || "sem dados").slice(0, 200) };
    return { ok: true, texto, rev: j.rev, data: j.data };
  } catch (e) { return { ok: false, erro: "não respondeu: " + e.message }; }
}

// grava e confere lendo de volta (só conta como gravado se a leitura voltar inteira)
async function gravarPlanilha(env, data) {
  if (tam(data) > LIMITE) return { ok: false, erro: "grande demais (" + tam(data) + ")" };
  const r = await fetch(env.SHEET_URL, { method: "POST", redirect: "follow", headers: { "Content-Type": "text/plain;charset=utf-8", "User-Agent": "Mozilla/5.0 YAMB-vigia" }, body: JSON.stringify({ data }) });
  const o = await r.json().catch(() => null);
  if (!o || !o.ok) return { ok: false, erro: "planilha não confirmou" };
  const v = await lerPlanilha(env);
  if (!v.ok || v.data.items.length < data.items.length) return { ok: false, erro: "gravou, mas a leitura de volta falhou: " + (v.erro || v.data.items.length + " demandas") };
  return { ok: true, rev: o.rev, lido: v };
}

const resumo = (d) => ({ demandas: d.items.length, ativas: d.items.filter((i) => !i.excluido).length, clientes: d.planos.length, tamanho: tam(d) });

async function cuidarPlanilha(env, st) {
  const kv = env.YAMB_TRAFEGO, p = P(env);
  const minimo = Number((await kv.get(p + "minItens")) || 0);
  let r = await lerPlanilha(env);
  const encolheu = r.ok && r.data.items.length < Math.max(50, minimo * 0.8);
  if (r.ok && !encolheu) {
    // demandas finalizadas antigas vão para o arquivo (todo mês, e de novo se algum interno antigo as trouxer de volta)
    const a = await arquivar(env, r, st).catch((e) => { st.acoes.push("Arquivo falhou: " + e.message); return null; });
    if (a) r = a;
    // perto do limite de tamanho: enxuga e grava (junta com uma leitura fresca para não perder nada)
    if (tam(r.data) > ENXUGAR) {
      const db = r.data; let n = enxuga(db, 10); if (tam(db) > ENXUGAR) n += enxuga(db, 5);
      const g = n ? await gravarPlanilha(env, db) : { ok: false, erro: "nada para enxugar" };
      st.acoes.push(g.ok ? `Planilha perto do limite: histórico de ${n} demandas antigas enxugado (${resumo(db).tamanho} caracteres).` : "Planilha perto do limite e não consegui enxugar: " + g.erro);
      if (g.ok) r = g.lido;
    }
    const d = r.data;
    // cópias de segurança (só regrava quando mudou)
    const marca = (await kv.list({ prefix: p + "boa" })).keys.find((k) => k.name === p + "boa");
    if (!marca || !marca.metadata || marca.metadata.rev !== String(r.rev)) await kv.put(p + "boa", r.texto, { metadata: { rev: String(r.rev) } });
    const b = brasilia(), hora = b.toISOString().slice(0, 13).replace(/\D/g, ""), dia = hora.slice(0, 8);
    if (!(await kv.get(p + "hora:" + hora, { cacheTtl: 3600 }))) await kv.put(p + "hora:" + hora, r.texto, { expirationTtl: 3 * 86400 });
    if (!(await kv.get(p + "dia:" + dia, { cacheTtl: 3600 }))) await kv.put(p + "dia:" + dia, r.texto, { expirationTtl: 35 * 86400 });
    if (String(d.items.length) !== String(minimo)) await kv.put(p + "minItens", String(d.items.length));
    st.planilha = { ok: true, ...resumo(d), limite: 520000 };
    if (tam(d) > ENXUGAR) st.problemas.push("Planilha perto do limite de tamanho (" + tam(d) + " de ~520 mil caracteres)");
    return;
  }
  // quebrada ou encolhida: restaura da última cópia boa
  const motivo = r.ok ? `encolheu para ${r.data.items.length} demandas (eram ${minimo})` : "leitura com erro: " + r.erro;
  const boaTxt = await kv.get(p + "boa");
  if (!boaTxt) { st.planilha = { ok: false, erro: motivo }; st.problemas.push("Planilha com problema e sem cópia boa para restaurar: " + motivo); return; }
  const boa = JSON.parse(boaTxt).data;
  const db = r.ok ? uneBanco(r.data, boa) : boa; // o que entrou depois da cópia também fica
  const arqIds = new Set((await lerArquivo(env)).itens.map((i) => i.id)); // o que já está no arquivo não volta para a planilha
  db.items = db.items.filter((i) => !(arqIds.has(i.id) && arquivavel(i, corteArquivo())));
  if (tam(db) > ENXUGAR) { enxuga(db, 10); if (tam(db) > ENXUGAR) enxuga(db, 5); }
  const g = await gravarPlanilha(env, db);
  if (g.ok) {
    await kv.put(p + "boa", g.lido.texto, { metadata: { rev: String(g.lido.rev) } }); await kv.put(p + "minItens", String(g.lido.data.items.length));
    st.acoes.push(`Planilha RESTAURADA sozinha (${motivo}). Voltou com ${g.lido.data.items.length} demandas.`);
    st.planilha = { ok: true, restaurada: true, ...resumo(g.lido.data) };
  } else {
    st.planilha = { ok: false, erro: motivo };
    st.problemas.push(`Planilha com problema (${motivo}) e a restauração falhou: ${g.erro}`);
  }
}

const PAGINAS = [
  { nome: "Site", url: "https://yamb.com.br/", marca: "YAMB" },
  { nome: "Interno (computador)", url: "https://yamb.com.br/interno/", marca: "/interno/grava.js?v=" },
  { nome: "App (celular)", url: "https://app.yamb.com.br/", marca: "/interno/grava.js?v=", ua: UA_CEL },
  { nome: "Painel de tráfego", url: "https://yamb.com.br/trafego/", marca: "Tráfego" },
  { nome: "Quadros", url: "https://quadros.yamb.com.br/api/saude", marca: "\"ok\":true" },
];

async function cuidarPaginas(st) {
  for (const pg of PAGINAS) {
    let ok = false, det = "";
    try {
      const r = await fetch(pg.url + (pg.url.includes("?") ? "&" : "?") + "vigia=" + Date.now(), { headers: { "User-Agent": pg.ua || "Mozilla/5.0 (Macintosh) YAMB-vigia" }, redirect: "follow" });
      const t = await r.text();
      ok = r.ok && t.includes(pg.marca); det = r.ok ? (ok ? "" : "abriu, mas sem o conteúdo esperado") : "respondeu " + r.status;
      // os arquivos do interno precisam abrir também (um .js quebrado deixa a tela em branco)
      if (ok && pg.marca.startsWith("/interno/")) {
        for (const a of [...new Set(t.match(/\/interno\/[a-z]+\.(?:js|css)\?v=[0-9a-z]+/g) || [])]) {
          const ra = await fetch(new URL(a, pg.url), { headers: { "User-Agent": pg.ua || "Mozilla/5.0 YAMB-vigia" } });
          if (!ra.ok) { ok = false; det = a.split("?")[0] + " respondeu " + ra.status; break; }
        }
      }
    } catch (e) { det = "não respondeu"; }
    st.paginas.push({ nome: pg.nome, ok, ...(det ? { det } : {}) });
    if (!ok) st.problemas.push(pg.nome + " fora do ar: " + det);
  }
}

async function cuidarRobo(env, st) {
  const u = JSON.parse((await env.YAMB_TRAFEGO.get("artes:ultima")) || "null");
  const h = brasilia().getUTCHours();
  if (!u) { st.robo = { ok: false }; return; }
  const idadeMin = Math.round((Date.now() - new Date(u.em).getTime()) / 60000);
  const ok = !u.erro && (h < 6 || h > 22 || idadeMin <= 45);
  st.robo = { ok, ultimaRodada: u.em, ...(u.erro ? { erro: u.erro } : {}) };
  if (!ok) st.problemas.push("Robô do Trello: " + (u.erro || "sem rodar há " + idadeMin + " min"));
}

async function cuidarMeta(env, st, statusToken) {
  // uma vez por hora basta
  const p = P(env), ja = JSON.parse((await env.YAMB_TRAFEGO.get(p + "meta")) || "null");
  let m = ja;
  if (!ja || Date.now() - ja.t > 3600e3) {
    try { const s = await statusToken(env); m = { t: Date.now(), valido: s.valido, venceEm: s.venceEm }; } catch (e) { m = { t: Date.now(), valido: false, erro: e.message }; }
    await env.YAMB_TRAFEGO.put(p + "meta", JSON.stringify(m));
  }
  const dias = m.venceEm && m.venceEm !== "sem vencimento" ? Math.floor((new Date(m.venceEm) - Date.now()) / 864e5) : null;
  st.meta = { ok: !!m.valido && (dias === null || dias > 7), venceEm: m.venceEm || null };
  if (!m.valido) st.problemas.push("Token do Meta inválido: o painel de tráfego para de atualizar");
  else if (dias !== null && dias <= 7) st.problemas.push("Token do Meta vence em " + dias + " dia(s)");
}

// aviso no sino do interno (só quando um problema aparece ou some; nunca repete)
// Também usado pelo resumo diário do tráfego (kind "YA · Tráfego").
export async function avisar(env, textos, kind = "YA · Vigia") {
  if (!textos.length) return;
  const r = await lerPlanilha(env);
  if (!r.ok) return false; // planilha fora: o aviso fica no /vigia
  const b = brasilia(), ts = String(b.getUTCDate()).padStart(2, "0") + "/" + String(b.getUTCMonth() + 1).padStart(2, "0") + " " + String(b.getUTCHours()).padStart(2, "0") + ":" + String(b.getUTCMinutes()).padStart(2, "0");
  const agora = Date.now();
  const novas = textos.map((t, k) => ({ id: "n" + (agora + k), to: ["indicadores"], kind, by: "gabriel", text: t, ts }));
  const db = { ...r.data, notifs: [...novas, ...(r.data.notifs || [])].slice(0, 30) };
  const g = await gravarPlanilha(env, db).catch(() => null);
  return !!(g && g.ok);
}

export async function vigiar(env, { statusToken } = {}) {
  const st = { em: new Date().toISOString(), problemas: [], acoes: [], paginas: [], planilha: {}, robo: {}, meta: {} };
  await cuidarPlanilha(env, st).catch((e) => st.problemas.push("Vigia da planilha falhou: " + e.message));
  await cuidarPaginas(st).catch((e) => st.problemas.push("Vigia das páginas falhou: " + e.message));
  await cuidarRobo(env, st).catch(() => {});
  if (statusToken && env.META_TOKEN) await cuidarMeta(env, st, statusToken).catch(() => {});
  st.ok = !st.problemas.length;

  // avisa só o que mudou: problema novo, problema resolvido e o que o vigia consertou sozinho
  const p = P(env), antes = JSON.parse((await env.YAMB_TRAFEGO.get(p + "abertos")) || "[]");
  const chave = (t) => t.replace(/\d+/g, "#");
  const novos = st.problemas.filter((t) => !antes.some((a) => chave(a) === chave(t)));
  const resolvidos = antes.filter((a) => !st.problemas.some((t) => chave(a) === chave(t)));
  await avisar(env, [...st.acoes, ...novos.map((t) => "Problema: " + t), ...resolvidos.map((t) => "Resolvido: " + t)]);
  if (JSON.stringify(antes) !== JSON.stringify(st.problemas)) await env.YAMB_TRAFEGO.put(p + "abertos", JSON.stringify(st.problemas));
  await env.YAMB_TRAFEGO.put(p + "status", JSON.stringify(st));
  if (st.acoes.length) {
    const hist = JSON.parse((await env.YAMB_TRAFEGO.get(p + "historico")) || "[]");
    await env.YAMB_TRAFEGO.put(p + "historico", JSON.stringify([...st.acoes.map((a) => ({ em: st.em, a })), ...hist].slice(0, 50)));
  }
  return st;
}

export async function statusVigia(env) {
  const p = P(env);
  const st = JSON.parse((await env.YAMB_TRAFEGO.get(p + "status")) || "null");
  const historico = JSON.parse((await env.YAMB_TRAFEGO.get(p + "historico")) || "[]");
  const copias = (await env.YAMB_TRAFEGO.list({ prefix: p + "hora:" })).keys.length + (await env.YAMB_TRAFEGO.list({ prefix: p + "dia:" })).keys.length;
  return { ...(st || { ok: null, problemas: ["O vigia ainda não rodou."] }), copias, historico };
}
