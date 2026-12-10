/* Banco do ambiente interno — Worker yamb-interno (dados.yamb.com.br), D1 yamb-interno. Plano em DADOS.md.
   FASE 2 (só leitura): uma vez por dia (e na hora, com o token) copia a planilha + o arquivo do vigia para o D1 e confere.
   Nunca grava na planilha. A rota de gravar está desligada até a fase 3.
   Login: mesmo usuário e senha do interno (SHA-256 de "login|senha", conferido AQUI); sessão em cookie HttpOnly assinado.
   O plano grátis dá 10 ms de processamento por pedido: o trabalho pesado com JSON é feito pelo próprio D1 (json_each,
   json_group_array), o Worker só passa texto adiante. */
import { EQUIPE } from './equipe.js';

const DIA = 864e5, SESSAO_DIAS = 30, VERSOES_DIAS = 120;
const ORIGENS = ['https://yamb.com.br', 'https://www.yamb.com.br', 'https://app.yamb.com.br'];

const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (t) => hex(await crypto.subtle.digest('SHA-256', enc.encode(t)));
const agora = () => Date.now();
async function hmac(segredo, dado) {
  const k = await crypto.subtle.importKey('raw', enc.encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(dado)));
}
const igual = (a, b) => { a = String(a || ''); b = String(b || ''); if (!a || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };
async function criaSessao(env, quem) { const exp = agora() + SESSAO_DIAS * DIA, d = quem + '.' + exp; return d + '.' + (await hmac(env.SESSAO_SEGREDO, d)); }
async function leSessao(env, req) {
  const m = /(?:^|;\s*)yi=([^;]+)/.exec(req.headers.get('cookie') || '');
  if (!m || !env.SESSAO_SEGREDO) return null;
  const [quem, exp, sig] = decodeURIComponent(m[1]).split('.');
  if (!EQUIPE[quem] || !(+exp > agora())) return null;
  return igual(await hmac(env.SESSAO_SEGREDO, quem + '.' + exp), sig) ? quem : null;
}
const cookie = (v, dias) => `yi=${encodeURIComponent(v)}; Path=/; Max-Age=${Math.round(dias * 86400)}; HttpOnly; Secure; SameSite=Lax`;
const comToken = (env, req) => !!env.BACKUP_TOKEN && igual(req.headers.get('authorization'), 'Bearer ' + env.BACKUP_TOKEN);

let EXTRA = []; // só para teste local (.dev.vars ORIGENS_EXTRA)
function cors(req) {
  const o = req.headers.get('origin');
  return o && (ORIGENS.includes(o) || EXTRA.includes(o)) ? { 'access-control-allow-origin': o, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'content-type,x-q', 'access-control-allow-methods': 'GET,POST,OPTIONS', vary: 'origin' } : {};
}
const cabec = (req, extra = {}) => ({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...cors(req), ...extra });
const json = (req, dado, status = 200, extra = {}) => new Response(JSON.stringify(dado), { status, headers: cabec(req, extra) });
const texto = (req, t, status = 200) => new Response(t, { status, headers: cabec(req) });
const erro = (req, msg, status = 400) => json(req, { ok: false, erro: msg }, status);

// ---------------------------------------------------------------- tabelas
// dd/mm/aaaa → aaaa-mm-dd (para ordenar e filtrar); outro formato fica NULL
const iso = (x) => `CASE WHEN ${x} GLOB '[0-9][0-9]/[0-9][0-9]/[0-9][0-9][0-9][0-9]' THEN substr(${x},7,4)||'-'||substr(${x},4,2)||'-'||substr(${x},1,2) END`;
// extras: colunas copiadas do registro (b.v = registro em JSON, b.k = chave, b.i = posição na lista da planilha)
const T = {
  items: { chave: 'id', extras: { cliente: "json_extract(b.v,'$.cliente')", status: "json_extract(b.v,'$.status')", data: iso("json_extract(b.v,'$.data')"),
    excluido: "CASE WHEN coalesce(json_type(b.v,'$.excluido'),'null') IN ('null','false') THEN 0 ELSE 1 END" }, arquivo: true },
  planos: { chave: 'cliente', extras: { ordem: 'b.i' }, mudaOrdem: true },
  stories: { chave: 'cliente', extras: {} },
  storiesFeitos: { chave: 'id', extras: { cliente: "substr(b.k,1,instr(b.k,'|')-1)", dia: iso("substr(b.k,instr(b.k,'|')+1)") } },
  avaliacoes: { chave: 'id', extras: {} },
  pagosVideos: { chave: 'id', extras: {} },
  notifs: { chave: 'id', extras: { n: "CAST(substr(b.k,2) AS REAL)" }, soEntra: true }, // notificação só entra, nunca muda
};
const NOMES = Object.keys(T);

// registros da planilha (e do arquivo, nas demandas), um por chave: vence o _u mais novo; empate fica a planilha
function fonte(t) {
  const c = T[t].chave, sel = (o) => `SELECT CAST(json_extract(j.value,'$.${c}') AS TEXT) AS k, j.value AS v, coalesce(json_extract(j.value,'$._u'),0) AS u, ${o} AS o, CAST(j.key AS REAL) AS i`;
  let src = `${sel(0)} FROM json_each((SELECT texto FROM entrada WHERE fonte='planilha'),'$.data.${t}') j WHERE j.type='object'`;
  if (T[t].arquivo) src += ` UNION ALL ${sel(1)} FROM json_each((SELECT texto FROM entrada WHERE fonte='arquivo'),'$.itens') j WHERE j.type='object'`;
  return `WITH src AS (${src}), b AS (SELECT k, v, u, o, i FROM (SELECT *, row_number() OVER (PARTITION BY k ORDER BY u DESC, o ASC) AS r FROM src WHERE k IS NOT NULL AND k <> '') WHERE r=1) `;
}
// o que vai mudar no D1 (novo, ou mais novo/igual e diferente)
function condicao(t, x) {
  const c = T[t].chave;
  if (T[t].soEntra) return `${x}.${c} IS NULL`;
  return `${x}.${c} IS NULL OR (b.u >= ${x}.u AND (${x}.dado <> b.v${T[t].mudaOrdem ? ` OR ${x}.ordem <> b.i` : ''}))`;
}
function sqlVersoes(t) {
  const c = T[t].chave;
  return fonte(t) + `INSERT INTO versoes (rev, tabela, chave, quem, em, antes, depois) SELECT ?1, '${t}', b.k, ?2, ?3, x.dado, b.v FROM b LEFT JOIN ${t} x ON x.${c}=b.k WHERE ${condicao(t, 'x')}`;
}
function sqlGrava(t) {
  const c = T[t].chave, ex = Object.keys(T[t].extras), cols = [c, ...ex, 'u', 'rev', 'quem', 'dado'];
  const vals = ['b.k', ...ex.map((k) => T[t].extras[k]), 'b.u', '?1', '?2', 'b.v'];
  const fim = T[t].soEntra ? 'DO NOTHING'
    : `DO UPDATE SET ${[...ex, 'u', 'rev', 'quem', 'dado'].map((k) => `${k}=excluded.${k}`).join(', ')} WHERE excluded.u >= ${t}.u AND (${t}.dado <> excluded.dado${T[t].mudaOrdem ? ` OR ${t}.ordem <> excluded.ordem` : ''})`;
  return fonte(t) + `INSERT INTO ${t} (${cols.join(', ')}) SELECT ${vals.join(', ')} FROM b WHERE true ORDER BY b.o, b.i ON CONFLICT(${c}) ${fim}`;
}
function sqlConfere(t) {
  const c = T[t].chave;
  return fonte(t) + `SELECT '${t}' AS tabela, (SELECT count(*) FROM b) AS fonte, (SELECT count(*) FROM ${t}) AS d1,
    (SELECT count(*) FROM b LEFT JOIN ${t} x ON x.${c}=b.k WHERE x.${c} IS NULL) AS faltam,
    (SELECT count(*) FROM b JOIN ${t} x ON x.${c}=b.k WHERE x.dado <> b.v) AS diferentes`;
}

// ---------------------------------------------------------------- cópia planilha (+ arquivo do vigia) → D1
async function importar(env, quem) {
  const db = env.DB, em = agora();
  const r = await fetch(env.SHEET_URL + '?t=' + em, { redirect: 'follow', headers: { 'User-Agent': 'Mozilla/5.0 YAMB-interno' } });
  const pl = await r.text();
  let arq = null;
  try { const a = await env.TRAFEGO.fetch('https://yamb-trafego/arquivo'); if (a.ok) arq = await a.text(); } catch (e) {}

  // conferência da leitura feita pelo próprio D1 (sem JSON.parse aqui): leitura quebrada ou encolhida nunca entra
  const v = await db.prepare(`SELECT json_valid(?1) AS ok,
      CASE WHEN json_valid(?1) THEN json_extract(?1,'$.ok') END AS okf,
      CASE WHEN json_valid(?1) THEN json_type(?1,'$.data.items') END AS ti, CASE WHEN json_valid(?1) THEN json_type(?1,'$.data.planos') END AS tp,
      CASE WHEN json_valid(?1) AND json_type(?1,'$.data.items')='array' THEN json_array_length(?1,'$.data.items') END AS n,
      CASE WHEN json_valid(?1) THEN json_extract(?1,'$.rev') END AS revp,
      CASE WHEN ?2 IS NOT NULL AND json_valid(?2) AND json_type(?2,'$.itens')='array' THEN json_array_length(?2,'$.itens') END AS na,
      (SELECT valor FROM meta WHERE chave='rev') AS rev,
      (SELECT count(*) FROM items) AS d1items`).bind(pl, arq).first();
  if (!v.ok || v.okf === 0 || v.ti !== 'array' || v.tp !== 'array' || v.n < 50) throw new Error('leitura da planilha veio quebrada (' + r.status + '): nada copiado');
  if (v.na == null && v.d1items > 0) arq = null; // arquivo fora do ar: copia só a planilha (nada é apagado)
  const rev = Number(v.rev || 0) + 1;

  const st = [db.prepare("INSERT INTO entrada (fonte, texto, em) VALUES ('planilha', ?1, ?2) ON CONFLICT(fonte) DO UPDATE SET texto=excluded.texto, em=excluded.em").bind(pl, em)];
  if (v.na != null) st.push(db.prepare("INSERT INTO entrada (fonte, texto, em) VALUES ('arquivo', ?1, ?2) ON CONFLICT(fonte) DO UPDATE SET texto=excluded.texto, em=excluded.em").bind(arq, em));
  for (const t of NOMES) { st.push(db.prepare(sqlVersoes(t)).bind(rev, quem, em)); st.push(db.prepare(sqlGrava(t)).bind(rev, quem)); }
  st.push(db.prepare("UPDATE meta SET valor=?1 WHERE chave='rev' AND EXISTS (SELECT 1 FROM versoes WHERE rev=?1)").bind(String(rev)));
  await db.batch(st); // uma transação: ou entra tudo ou nada

  const conf = (await db.batch([...NOMES.map((t) => db.prepare(sqlConfere(t))), db.prepare('SELECT tabela, count(*) AS n FROM versoes WHERE rev=?1 GROUP BY tabela').bind(rev)])).map((x) => x.results);
  const mud = Object.fromEntries(conf.pop().map((x) => [x.tabela, x.n]));
  const tabelas = conf.map((x) => ({ ...x[0], mudaram: mud[x[0].tabela] || 0, soNoD1: x[0].d1 - (x[0].fonte - x[0].faltam) }));
  // notificações: a planilha guarda só as 30 últimas; as antigas ficam só no D1 (esperado)
  const ok = tabelas.every((x) => !x.faltam && !x.diferentes && (x.tabela === 'notifs' || !x.soNoD1));
  const res = { ok, em: new Date(em).toISOString(), quem, revPlanilha: v.revp, demandasPlanilha: v.n, demandasArquivo: v.na, rev: Object.keys(mud).length ? rev : rev - 1, tabelas };
  await db.prepare("INSERT INTO meta (chave, valor) VALUES ('copia', ?1) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor").bind(JSON.stringify(res)).run();
  return res;
}

// ---------------------------------------------------------------- leitura (mesmo formato da planilha: {ok, rev, data})
function corte() { const b = new Date(agora() - 3 * 3600e3); const d = new Date(Date.UTC(b.getUTCFullYear(), b.getUTCMonth() - 1, 1)); return d.toISOString().slice(0, 10); } // 1º dia do mês passado
async function banco(env, { tudo = false, desde = null } = {}) {
  const db = env.DB, filtro = (t) => (desde != null ? `WHERE rev > ${Number(desde)}` : t === 'items' && !tudo ? "WHERE NOT ((excluido=1 OR status IN ('Postado','Não postado')) AND coalesce(data,'9999') < ?1)" : '');
  const ordem = { items: 'rowid', planos: 'ordem, rowid', stories: 'rowid', storiesFeitos: 'rowid', avaliacoes: 'rowid', pagosVideos: 'rowid', notifs: 'n DESC' };
  const st = NOMES.map((t) => {
    const lim = t === 'notifs' && desde == null ? ' LIMIT 30' : '';
    const q = db.prepare(`SELECT json_group_array(json(dado)) AS j FROM (SELECT dado FROM ${t} ${filtro(t)} ORDER BY ${ordem[t]}${lim})`);
    return t === 'items' && !tudo && desde == null ? q.bind(corte()) : q;
  });
  st.push(db.prepare("SELECT valor FROM meta WHERE chave='rev'"));
  const r = await db.batch(st), rev = r.pop().results[0].valor;
  return `{"ok":true,"rev":${Number(rev)},"fonte":"d1","data":{${NOMES.map((t, k) => JSON.stringify(t) + ':' + r[k].results[0].j).join(',')}}}`;
}

async function exportar(env) {
  const db = env.DB, st = NOMES.map((t) => db.prepare(`SELECT json_group_array(json_object('k', ${T[t].chave}, 'u', u, 'rev', rev, 'quem', quem, 'dado', json(dado))) AS j FROM (SELECT * FROM ${t} ORDER BY rowid)`));
  st.push(db.prepare("SELECT json_group_array(json_object('id', id, 'rev', rev, 'tabela', tabela, 'chave', chave, 'quem', quem, 'em', em, 'antes', antes, 'depois', depois)) AS j FROM versoes"));
  st.push(db.prepare("SELECT json_group_object(chave, valor) AS j FROM meta"));
  const r = (await db.batch(st)).map((x) => x.results[0].j);
  return `{"em":${JSON.stringify(new Date().toISOString())},${NOMES.map((t, k) => JSON.stringify(t) + ':' + r[k]).join(',')},"versoes":${r[NOMES.length]},"meta":${r[NOMES.length + 1]}}`;
}

async function saude(env) {
  const r = await env.DB.prepare(`SELECT (SELECT valor FROM meta WHERE chave='rev') AS rev, (SELECT valor FROM meta WHERE chave='copia') AS copia, ${NOMES.map((t) => `(SELECT count(*) FROM ${t}) AS ${t}`).join(', ')}`).first();
  const copia = r.copia ? JSON.parse(r.copia) : null;
  return { ok: !!(copia && copia.ok && Date.now() - Date.parse(copia.em) < 2 * DIA), fase: 2, gravacao: 'desligada (fase 2: só leitura)', rev: Number(r.rev), contagens: Object.fromEntries(NOMES.map((t) => [t, r[t]])), copia };
}

// ---------------------------------------------------------------- rotas
async function api(req, env, ctx, url) {
  const p = url.pathname.replace(/^\/api/, '').split('/').filter(Boolean), m = req.method;
  if (m === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });

  if (p[0] === 'saude') return json(req, await saude(env));
  if (p[0] === 'entrar' && m === 'POST') {
    const b = await req.json().catch(() => ({}));
    const u = String(b.usuario || '').trim().slice(0, 80).toLowerCase().replace(/@yamb\.com\.br$/, '');
    const quem = Object.keys(EQUIPE).find((k) => EQUIPE[k].login === u || k === u);
    if (!quem || (await sha(EQUIPE[quem].login + '|' + String(b.senha || ''))) !== EQUIPE[quem].hash) { await new Promise((r) => setTimeout(r, 600)); return erro(req, 'Usuário ou senha incorretos.', 401); }
    return json(req, { ok: true, quem, nome: EQUIPE[quem].nome }, 200, { 'set-cookie': cookie(await criaSessao(env, quem), SESSAO_DIAS) });
  }
  if (p[0] === 'sair') return json(req, { ok: true }, 200, { 'set-cookie': cookie('', 0) });
  // com o token (yamb-backup e o dono): exportar tudo e copiar da planilha na hora
  if (p[0] === 'exportar') return comToken(env, req) ? texto(req, await exportar(env)) : erro(req, 'sem acesso', 403);
  if (p[0] === 'importar' && m === 'POST') return comToken(env, req) ? json(req, await importar(env, 'planilha (na hora)')) : erro(req, 'sem acesso', 403);

  const quem = await leSessao(env, req);
  if (!quem) return erro(req, 'Entre com seu usuário do interno.', 401);
  if (p[0] === 'eu') return json(req, { ok: true, quem, nome: EQUIPE[quem].nome });
  if (p[0] === 'banco' && m === 'GET') return texto(req, await banco(env, { tudo: url.searchParams.get('tudo') === '1' }));
  // demandas finalizadas de antes do mês passado (as que o interno marca "arquivado"), no formato do GET /arquivo do vigia
  if (p[0] === 'arquivo' && m === 'GET') {
    const r = await env.DB.prepare("SELECT json_group_array(json(dado)) AS j FROM (SELECT dado FROM items WHERE (excluido=1 OR status IN ('Postado','Não postado')) AND coalesce(data,'9999') < ?1 ORDER BY rowid)").bind(corte()).first();
    return texto(req, `{"itens":${r.j},"corte":${JSON.stringify(corte())},"fonte":"d1"}`);
  }
  if (p[0] === 'mudancas' && m === 'GET') {
    const d = Number(url.searchParams.get('desde'));
    return Number.isFinite(d) ? texto(req, await banco(env, { desde: d })) : erro(req, 'informe desde=<rev>');
  }
  if (p[0] === 'gravar' || m === 'POST') return erro(req, 'Gravação ainda desligada: o banco novo está em teste (só leitura).', 403);
  return erro(req, 'Caminho desconhecido.', 404);
}

export default {
  async fetch(req, env, ctx) {
    EXTRA = String(env.ORIGENS_EXTRA || '').split(',').filter(Boolean);
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await api(req, env, ctx, url); } catch (e) { console.log('erro', e && e.stack); return erro(req, 'Falha no servidor: ' + (e && e.message), 500); }
    }
    return new Response('Banco do ambiente interno da YAMB.', { headers: { 'content-type': 'text/plain; charset=utf-8' } });
  },
  // cópia diária planilha → D1 e limpeza do histórico de versões
  async scheduled(ev, env, ctx) {
    ctx.waitUntil((async () => {
      try { await importar(env, 'planilha (cópia diária)'); }
      catch (e) { await env.DB.prepare("INSERT INTO meta (chave, valor) VALUES ('erroCopia', ?1) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor").bind(JSON.stringify({ em: new Date().toISOString(), erro: e.message })).run(); }
      await env.DB.prepare('DELETE FROM versoes WHERE em < ?1').bind(agora() - VERSOES_DIAS * DIA).run();
    })());
  },
};
