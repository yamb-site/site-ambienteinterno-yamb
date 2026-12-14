/* Quadros YAMB — servidor (Worker yamb-quadros, quadros.yamb.com.br).
   Textos no D1 (env.DB), arquivos no KV (env.ARQ, chave "a:<id>"). A tela fica em public/ (assets do próprio Worker).
   Login: mesmo usuário e senha do interno, conferidos AQUI (SHA-256 de "login|senha"); sessão em cookie HttpOnly assinado. */
import { EQUIPE, GESTAO } from './equipe.js';
import { assinaturaOk, processaAviso } from './webhook.mjs';

const DIA = 864e5, SESSAO_DIAS = 30, MAX_ARQ = 10 * 1024 * 1024;
const ORIGENS = ['https://yamb.com.br', 'https://www.yamb.com.br', 'https://app.yamb.com.br', 'https://quadros.yamb.com.br'];
const COLUNAS_PADRAO = [['A fazer', 0], ['Em desenvolvimento', 0], ['Pronto', 1]];
const ETIQUETAS_PADRAO = [['Urgente', '#F0A594'], ['Cliente', '#B9B2F0'], ['Interno', '#F5C86F'], ['Aguardando', '#9ED6B0']];

const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (t) => hex(await crypto.subtle.digest('SHA-256', enc.encode(t)));
const novoId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 16);
const agora = () => Date.now();
const txt = (v, max = 5000) => String(v == null ? '' : v).trim().slice(0, max);
const lista = (v) => { try { const a = typeof v === 'string' ? JSON.parse(v) : v; return Array.isArray(a) ? a : []; } catch (e) { return []; } };

async function hmac(segredo, dado) {
  const k = await crypto.subtle.importKey('raw', enc.encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(dado)));
}
async function criaSessao(env, quem) { const exp = agora() + SESSAO_DIAS * DIA, d = quem + '.' + exp; return d + '.' + (await hmac(env.SESSAO_SEGREDO, d)); }
async function leSessao(env, req) {
  const m = /(?:^|;\s*)qs=([^;]+)/.exec(req.headers.get('cookie') || '');
  if (!m || !env.SESSAO_SEGREDO) return null;
  const [quem, exp, sig] = decodeURIComponent(m[1]).split('.');
  if (!EQUIPE[quem] || !(+exp > agora())) return null;
  return (await hmac(env.SESSAO_SEGREDO, quem + '.' + exp)) === sig ? quem : null;
}
const cookie = (v, dias) => `qs=${encodeURIComponent(v)}; Path=/; Max-Age=${Math.round(dias * 86400)}; HttpOnly; Secure; SameSite=Lax`;

function cors(req) {
  const o = req.headers.get('origin');
  return o && ORIGENS.includes(o) ? { 'access-control-allow-origin': o, 'access-control-allow-credentials': 'true', 'access-control-allow-headers': 'content-type,x-q', 'access-control-allow-methods': 'GET,POST,PATCH,DELETE', vary: 'origin' } : {};
}
const json = (req, dado, status = 200, extra = {}) => new Response(JSON.stringify(dado), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...cors(req), ...extra } });
const erro = (req, msg, status = 400) => json(req, { erro: msg }, status);

const um = (env, sql, ...p) => env.DB.prepare(sql).bind(...p).first();
const todos = async (env, sql, ...p) => (await env.DB.prepare(sql).bind(...p).all()).results;
const roda = (env, sql, ...p) => env.DB.prepare(sql).bind(...p).run();
const hist = (env, card, quadro, quem, acao) => env.DB.prepare('INSERT INTO historico (card_id, quadro_id, quem, acao, em) VALUES (?,?,?,?,?)').bind(card, quadro, quem, acao, agora());
const aviso = (env, para, quem, card, quadro, texto) => env.DB.prepare('INSERT INTO avisos (para, quem, card_id, quadro_id, texto, em) VALUES (?,?,?,?,?,?)').bind(para, quem, card, quadro, texto, agora());
const nome1 = (k) => (EQUIPE[k] ? EQUIPE[k].nome.split(' ')[0] : k);

const cardSaida = (c) => c && ({ ...c, responsaveis: lista(c.responsaveis), etiquetas: lista(c.etiquetas), checklist: lista(c.checklist) });

/* Dados do interno (planilha) — SÓ LEITURA, guardados 30 min no cache da Cloudflare. */
async function interno(env, ctx) {
  const cache = caches.default, chave = new Request('https://quadros.yamb.com.br/_cache/interno');
  let r = await cache.match(chave);
  if (!r) {
    const f = await fetch(env.SHEET_URL + '?t=' + agora());
    const j = await f.json();
    const d = (j && j.data) || {};
    const leve = { clientes: (d.planos || []).map((p) => p.cliente).filter(Boolean), items: (d.items || []).filter((i) => !i.excluido).map((i) => ({ id: i.id, cliente: i.cliente, titulo: i.titulo, tipo: i.tipo, data: i.data, status: i.status })) };
    r = new Response(JSON.stringify(leve), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=1800' } });
    ctx.waitUntil(cache.put(chave, r.clone()));
  }
  return r.json();
}

async function quadroComTudo(env, id) {
  const q = await um(env, 'SELECT * FROM quadros WHERE id=?', id);
  if (!q) return null;
  const [colunas, cards, etiquetas, contagens] = await Promise.all([
    todos(env, 'SELECT * FROM colunas WHERE quadro_id=? ORDER BY ordem', id),
    todos(env, 'SELECT id, quadro_id, coluna_id, ordem, titulo, capa, responsaveis, prazo, etiquetas, checklist, demanda, concluido_em, atualizado_em, length(descricao) AS tem_desc FROM cards WHERE quadro_id=? AND arquivado=0 ORDER BY ordem', id),
    todos(env, 'SELECT * FROM etiquetas WHERE quadro_id=? ORDER BY nome', id),
    todos(env, `SELECT c.id, (SELECT count(*) FROM comentarios m WHERE m.card_id=c.id) AS com, (SELECT count(*) FROM arquivos a WHERE a.card_id=c.id AND a.apagado=0) AS arq FROM cards c WHERE c.quadro_id=? AND c.arquivado=0`, id),
  ]);
  const n = Object.fromEntries(contagens.map((x) => [x.id, x]));
  return { quadro: q, colunas, etiquetas, cards: cards.map((c) => ({ ...cardSaida(c), com: n[c.id] ? n[c.id].com : 0, arq: n[c.id] ? n[c.id].arq : 0 })) };
}

async function criaQuadro(env, quem, nome, tipo, cliente) {
  const id = novoId(), t = agora(), st = [env.DB.prepare('INSERT INTO quadros (id, nome, tipo, cliente, criado_por, criado_em) VALUES (?,?,?,?,?,?)').bind(id, nome, tipo, cliente || null, quem, t)];
  COLUNAS_PADRAO.forEach(([n, f], k) => st.push(env.DB.prepare('INSERT INTO colunas (id, quadro_id, nome, ordem, finaliza) VALUES (?,?,?,?,?)').bind(novoId(), id, n, k + 1, f)));
  ETIQUETAS_PADRAO.forEach(([n, c]) => st.push(env.DB.prepare('INSERT INTO etiquetas (id, quadro_id, nome, cor) VALUES (?,?,?,?)').bind(novoId(), id, n, c)));
  await env.DB.batch(st);
  return id;
}

/* Cópia do Trello. Ids copiados = "t" + id do Trello, então repetir a cópia atualiza em vez de duplicar.
   Um card só é sobrescrito se mudou no Trello depois da última mudança feita aqui (vale a mudança mais recente).
   Cada pedido traz o quadro e um pedaço do resto (o script manda poucos cards por vez). */
const tid = (v) => /^t[0-9a-f]{24}$/.test(v || '');
async function importaTrello(env, b) {
  const q = b.quadro || {}, t = agora();
  if (!/^[0-9a-f]{24}$/.test(q.trello_id || '')) throw new Error('quadro sem trello_id');
  const tipo = q.tipo === 'cliente' ? 'cliente' : 'equipe', cliente = tipo === 'cliente' ? txt(q.cliente, 80).toUpperCase() : null, nome = txt(q.nome, 80) || cliente;
  let ql = await um(env, 'SELECT id FROM quadros WHERE trello_id=?', q.trello_id), novo = false;
  if (!ql) ql = cliente ? await um(env, 'SELECT id FROM quadros WHERE cliente=? AND arquivado=0 AND trello_id IS NULL', cliente) : await um(env, "SELECT id FROM quadros WHERE tipo='equipe' AND nome=? AND arquivado=0 AND trello_id IS NULL", nome);
  if (!ql) { ql = { id: await criaQuadro(env, 'Trello', nome, tipo, cliente) }; novo = true; }
  const qid = ql.id, st = [env.DB.prepare('UPDATE quadros SET trello_id=? WHERE id=?').bind(q.trello_id, qid)];
  // quadro criado pela cópia e arquivado por estar vazio volta quando chega card nele
  if ((b.cards || []).length) st.push(env.DB.prepare("UPDATE quadros SET arquivado=0 WHERE id=? AND criado_por='Trello'").bind(qid));
  // colunas e etiquetas: nome e ordem seguem o Trello; "finaliza" só na criação (depois quem manda é a equipe)
  for (const k of b.colunas || []) if (tid(k.id)) st.push(env.DB.prepare('INSERT INTO colunas (id, quadro_id, nome, ordem, finaliza) VALUES (?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET nome=excluded.nome, ordem=excluded.ordem')
    .bind(k.id, qid, txt(k.nome, 40) || 'Lista', +k.ordem || 0, k.finaliza ? 1 : 0));
  for (const e of b.etiquetas || []) if (tid(e.id)) st.push(env.DB.prepare('INSERT INTO etiquetas (id, quadro_id, nome, cor) VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET nome=excluded.nome, cor=excluded.cor')
    .bind(e.id, qid, txt(e.nome, 30) || 'Etiqueta', /^#[0-9a-f]{6}$/i.test(e.cor) ? e.cor : '#F5C86F'));
  // colunas padrão vazias ("A fazer", "Em desenvolvimento", "Pronto") saem quando o quadro ganha as listas do Trello
  if (b.limparPadrao && novo && (b.colunas || []).length) st.push(env.DB.prepare("DELETE FROM colunas WHERE quadro_id=? AND id NOT LIKE 't%' AND NOT EXISTS (SELECT 1 FROM cards c WHERE c.coluna_id=colunas.id)").bind(qid));
  for (const c of b.cards || []) {
    if (!tid(c.id) || !tid(c.coluna_id)) continue;
    const em = +c.atualizado_em || t, prazo = /^\d{4}-\d{2}-\d{2}$/.test(c.prazo || '') ? c.prazo : null;
    st.push(env.DB.prepare(`INSERT INTO cards (id, quadro_id, coluna_id, ordem, titulo, descricao, responsaveis, prazo, etiquetas, checklist, criado_por, criado_em, atualizado_em, concluido_em, arquivado)
      VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,'Trello',?11,?12,(SELECT CASE WHEN finaliza=1 THEN ?12 END FROM colunas WHERE id=?3),?13)
      ON CONFLICT(id) DO UPDATE SET coluna_id=excluded.coluna_id, ordem=excluded.ordem, titulo=excluded.titulo, descricao=excluded.descricao, responsaveis=excluded.responsaveis, prazo=excluded.prazo,
        etiquetas=excluded.etiquetas, checklist=excluded.checklist, atualizado_em=excluded.atualizado_em, concluido_em=excluded.concluido_em, arquivado=excluded.arquivado
      WHERE ?14 = 1 OR excluded.atualizado_em > cards.atualizado_em`)
      .bind(c.id, qid, c.coluna_id, +c.ordem || 0, txt(c.titulo, 200) || '(sem título)', txt(c.descricao, 20000), JSON.stringify(lista(c.responsaveis).filter((r) => EQUIPE[r])), prazo,
        JSON.stringify(lista(c.etiquetas).filter(tid)), JSON.stringify(lista(c.checklist).slice(0, 60).map((i) => ({ id: txt(i.id, 30) || novoId(), t: txt(i.t, 300), ok: !!i.ok })).filter((i) => i.t)), +c.criado_em || em, em, c.arquivado ? 1 : 0, b.forcar ? 1 : 0));
    st.push(env.DB.prepare("INSERT INTO historico (card_id, quadro_id, quem, acao, em) SELECT ?,?,'Trello','copiou do Trello',? WHERE NOT EXISTS (SELECT 1 FROM historico WHERE card_id=? AND acao='copiou do Trello')").bind(c.id, qid, t, c.id));
  }
  for (const m of b.comentarios || []) if (tid(m.id) && tid(m.card_id)) st.push(env.DB.prepare('INSERT INTO comentarios (id, card_id, quem, texto, em) SELECT ?,?,?,?,? WHERE EXISTS (SELECT 1 FROM cards WHERE id=?) ON CONFLICT(id) DO UPDATE SET texto=excluded.texto')
    .bind(m.id, m.card_id, txt(m.quem, 60) || 'Trello', txt(m.texto, 4000), +m.em || t, m.card_id));
  await env.DB.batch(st);
  return { ok: true, quadro_id: qid, novo, comandos: st.length };
}

async function api(req, env, ctx, url) {
  const p = url.pathname.replace(/^\/api/, '').split('/').filter(Boolean), m = req.method;
  if (m === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });

  // públicos
  if (p[0] === 'saude') { const r = await um(env, 'SELECT (SELECT count(*) FROM quadros) q, (SELECT count(*) FROM cards) c'); return json(req, { ok: true, quadros: r.q, cards: r.c, em: new Date().toISOString() }); }
  if (p[0] === 'entrar' && m === 'POST') {
    const b = await req.json().catch(() => ({}));
    const u = txt(b.usuario, 80).toLowerCase().replace(/@yamb\.com\.br$/, '');
    const quem = Object.keys(EQUIPE).find((k) => EQUIPE[k].login === u || k === u);
    if (!quem || (await sha(EQUIPE[quem].login + '|' + String(b.senha || ''))) !== EQUIPE[quem].hash) { await new Promise((r) => setTimeout(r, 600)); return erro(req, 'Usuário ou senha incorretos.', 401); }
    return json(req, { quem, nome: EQUIPE[quem].nome }, 200, { 'set-cookie': cookie(await criaSessao(env, quem), SESSAO_DIAS) });
  }
  if (p[0] === 'sair') return json(req, { ok: true }, 200, { 'set-cookie': cookie('', 0) });
  if (p[0] === 'exportar') { // backup diário (yamb-backup): só com o token de backup
    if (!env.BACKUP_TOKEN || req.headers.get('authorization') !== 'Bearer ' + env.BACKUP_TOKEN) return erro(req, 'sem acesso', 403);
    const t = ['quadros', 'colunas', 'cards', 'etiquetas', 'comentarios', 'arquivos', 'historico', 'avisos'], out = {};
    for (const n of t) out[n] = await todos(env, `SELECT * FROM ${n}`);
    return json(req, { em: new Date().toISOString(), ...out });
  }
  if (p[0] === 'exportar-arquivo') {
    if (!env.BACKUP_TOKEN || req.headers.get('authorization') !== 'Bearer ' + env.BACKUP_TOKEN) return erro(req, 'sem acesso', 403);
    const o = await env.ARQ.getWithMetadata('a:' + p[1], { type: 'arrayBuffer' });
    return o.value ? new Response(o.value, { headers: { 'content-type': (o.metadata && o.metadata.tipo) || 'application/octet-stream' } }) : erro(req, 'não achei', 404);
  }
  if (p[0] === 'trello-webhook') { // avisos do Trello em tempo real (o Trello confere a rota com HEAD ao ligar o aviso)
    if (m === 'HEAD' || m === 'GET') return new Response(null, { status: 200 });
    if (m !== 'POST') return erro(req, 'método', 405);
    const corpo = await req.text();
    if (!(await assinaturaOk(env, corpo, req.headers.get('x-trello-webhook')))) return erro(req, 'assinatura inválida', 401);
    const acao = (JSON.parse(corpo) || {}).action || {};
    const db = { um: (sql, ...v) => um(env, sql, ...v), roda: (sql, ...v) => roda(env, sql, ...v) };
    ctx.waitUntil(processaAviso(env, acao, db, (b) => importaTrello(env, b)).then((r) => console.log('trello', acao.type, r), (e) => console.log('trello erro', acao.type, e && e.message)));
    return json(req, { ok: true });
  }
  if (p[0] === 'importar-trello' && m === 'POST') { // cópia do Trello (trello/copia.mjs): só com o token de importação
    if (!env.IMPORT_TOKEN || req.headers.get('authorization') !== 'Bearer ' + env.IMPORT_TOKEN) return erro(req, 'sem acesso', 403);
    return json(req, await importaTrello(env, await req.json()));
  }

  const quem = await leSessao(env, req);
  if (!quem) return erro(req, 'Entre com seu usuário do interno.', 401);
  // escrita só pela própria tela (cabeçalho que outro site não consegue mandar sem CORS)
  if (m !== 'GET' && req.headers.get('x-q') !== '1') return erro(req, 'pedido recusado', 403);
  const corpo = m === 'POST' || m === 'PATCH' ? (p[0] === 'arquivos' ? null : await req.json().catch(() => ({}))) : null;

  if (p[0] === 'eu') return json(req, { quem, nome: EQUIPE[quem].nome, gestao: GESTAO.includes(quem) });
  if (p[0] === 'equipe') return json(req, Object.entries(EQUIPE).map(([k, v]) => ({ id: k, nome: v.nome, foto: v.foto })));
  if (p[0] === 'clientes') { const d = await interno(env, ctx); return json(req, d.clientes); }
  if (p[0] === 'demandas') { const d = await interno(env, ctx), c = txt(url.searchParams.get('cliente')).toUpperCase(); return json(req, d.items.filter((i) => !c || i.cliente === c).slice(-200).reverse()); }

  /* ---------- quadros ---------- */
  if (p[0] === 'quadros' && !p[1] && m === 'GET') {
    const hoje = new Date(agora() - 3 * 36e5).toISOString().slice(0, 10);
    const qs = await todos(env, `SELECT q.*, (SELECT count(*) FROM cards c JOIN colunas k ON k.id=c.coluna_id WHERE c.quadro_id=q.id AND c.arquivado=0 AND k.finaliza=0) AS abertos,
      (SELECT count(*) FROM cards c JOIN colunas k ON k.id=c.coluna_id WHERE c.quadro_id=q.id AND c.arquivado=0 AND k.finaliza=0 AND c.prazo IS NOT NULL AND c.prazo < ?) AS atrasados,
      (SELECT max(atualizado_em) FROM cards c WHERE c.quadro_id=q.id) AS mexido FROM quadros q WHERE q.arquivado=0 ORDER BY q.tipo DESC, q.nome`, hoje);
    return json(req, qs);
  }
  if (p[0] === 'quadros' && !p[1] && m === 'POST') {
    const tipo = corpo.tipo === 'cliente' ? 'cliente' : 'equipe', cliente = tipo === 'cliente' ? txt(corpo.cliente, 80).toUpperCase() : null;
    const nome = txt(corpo.nome, 80) || (cliente ? cliente : '');
    if (!nome) return erro(req, 'Dê um nome ao quadro.');
    if (cliente && (await um(env, 'SELECT id FROM quadros WHERE cliente=? AND arquivado=0', cliente))) return erro(req, 'Esse cliente já tem quadro.');
    return json(req, { id: await criaQuadro(env, quem, nome, tipo, cliente) });
  }
  if (p[0] === 'quadros' && p[1] && !p[2] && m === 'GET') { const d = await quadroComTudo(env, p[1]); return d ? json(req, d) : erro(req, 'Quadro não encontrado.', 404); }
  if (p[0] === 'quadros' && p[1] && !p[2] && m === 'PATCH') {
    const q = await um(env, 'SELECT * FROM quadros WHERE id=?', p[1]); if (!q) return erro(req, 'Quadro não encontrado.', 404);
    if ('arquivado' in corpo && !GESTAO.includes(quem) && q.criado_por !== quem) return erro(req, 'Só a direção ou quem criou pode arquivar o quadro.', 403);
    await roda(env, 'UPDATE quadros SET nome=?, arquivado=? WHERE id=?', txt(corpo.nome, 80) || q.nome, 'arquivado' in corpo ? (corpo.arquivado ? 1 : 0) : q.arquivado, q.id);
    return json(req, { ok: true });
  }
  if (p[0] === 'quadros' && p[2] === 'relatorio') {
    const q = await um(env, 'SELECT * FROM quadros WHERE id=?', p[1]); if (!q) return erro(req, 'Quadro não encontrado.', 404);
    const dias = Math.min(365, Math.max(7, +url.searchParams.get('dias') || 30)), desde = agora() - dias * DIA, hoje = new Date(agora() - 3 * 36e5).toISOString().slice(0, 10);
    const cards = (await todos(env, 'SELECT c.*, k.finaliza, k.nome AS coluna FROM cards c JOIN colunas k ON k.id=c.coluna_id WHERE c.quadro_id=? AND c.arquivado=0', q.id)).map(cardSaida);
    const feitos = cards.filter((c) => c.finaliza && c.concluido_em >= desde), abertos = cards.filter((c) => !c.finaliza);
    const porPessoa = {};
    cards.forEach((c) => (c.responsaveis.length ? c.responsaveis : ['—']).forEach((r) => { const x = porPessoa[r] || (porPessoa[r] = { abertos: 0, feitos: 0, atrasados: 0 }); if (!c.finaliza) { x.abertos++; if (c.prazo && c.prazo < hoje) x.atrasados++; } else if (c.concluido_em >= desde) x.feitos++; }));
    const tempos = feitos.filter((c) => c.criado_em).map((c) => (c.concluido_em - c.criado_em) / DIA);
    const noPrazo = feitos.filter((c) => c.prazo).filter((c) => new Date(c.concluido_em - 3 * 36e5).toISOString().slice(0, 10) <= c.prazo).length;
    return json(req, { quadro: q, dias, feitos: feitos.length, abertos: abertos.length, atrasados: abertos.filter((c) => c.prazo && c.prazo < hoje).length,
      tempoMedio: tempos.length ? tempos.reduce((a, b) => a + b, 0) / tempos.length : null, noPrazo, comPrazo: feitos.filter((c) => c.prazo).length,
      porColuna: Object.entries(cards.reduce((o, c) => { o[c.coluna] = (o[c.coluna] || 0) + 1; return o; }, {})), porPessoa,
      ultimos: feitos.sort((a, b) => b.concluido_em - a.concluido_em).slice(0, 30).map((c) => ({ id: c.id, titulo: c.titulo, concluido_em: c.concluido_em, responsaveis: c.responsaveis })) });
  }

  /* ---------- colunas ---------- */
  if (p[0] === 'colunas' && !p[1] && m === 'POST') {
    const q = await um(env, 'SELECT id FROM quadros WHERE id=?', corpo.quadro_id); if (!q) return erro(req, 'Quadro não encontrado.', 404);
    const mx = await um(env, 'SELECT max(ordem) o FROM colunas WHERE quadro_id=?', q.id), id = novoId();
    await roda(env, 'INSERT INTO colunas (id, quadro_id, nome, ordem, finaliza) VALUES (?,?,?,?,0)', id, q.id, txt(corpo.nome, 40) || 'Nova coluna', ((mx && mx.o) || 0) + 1);
    return json(req, { id });
  }
  if (p[0] === 'colunas' && p[1]) {
    const k = await um(env, 'SELECT * FROM colunas WHERE id=?', p[1]); if (!k) return erro(req, 'Coluna não encontrada.', 404);
    if (m === 'DELETE') {
      const n = await um(env, 'SELECT count(*) n FROM cards WHERE coluna_id=? AND arquivado=0', k.id);
      if (n.n) return erro(req, 'Tire os cards da coluna antes de apagá-la.');
      await roda(env, 'DELETE FROM colunas WHERE id=?', k.id); return json(req, { ok: true });
    }
    if (m === 'PATCH') {
      await roda(env, 'UPDATE colunas SET nome=?, ordem=?, finaliza=? WHERE id=?', txt(corpo.nome, 40) || k.nome, typeof corpo.ordem === 'number' ? corpo.ordem : k.ordem, 'finaliza' in corpo ? (corpo.finaliza ? 1 : 0) : k.finaliza, k.id);
      return json(req, { ok: true });
    }
  }

  /* ---------- etiquetas ---------- */
  if (p[0] === 'etiquetas') {
    if (m === 'POST') { const id = novoId(); await roda(env, 'INSERT INTO etiquetas (id, quadro_id, nome, cor) VALUES (?,?,?,?)', id, txt(corpo.quadro_id, 40), txt(corpo.nome, 30) || 'Etiqueta', /^#[0-9a-f]{6}$/i.test(corpo.cor) ? corpo.cor : '#F5C86F'); return json(req, { id }); }
    if (m === 'PATCH' && p[1]) { await roda(env, 'UPDATE etiquetas SET nome=coalesce(?, nome), cor=coalesce(?, cor) WHERE id=?', corpo.nome ? txt(corpo.nome, 30) : null, /^#[0-9a-f]{6}$/i.test(corpo.cor || '') ? corpo.cor : null, p[1]); return json(req, { ok: true }); }
    if (m === 'DELETE' && p[1]) { await roda(env, 'DELETE FROM etiquetas WHERE id=?', p[1]); return json(req, { ok: true }); }
  }

  /* ---------- cards ---------- */
  if (p[0] === 'cards' && !p[1] && m === 'POST') {
    const k = await um(env, 'SELECT * FROM colunas WHERE id=?', corpo.coluna_id); if (!k) return erro(req, 'Coluna não encontrada.', 404);
    const titulo = txt(corpo.titulo, 200); if (!titulo) return erro(req, 'Escreva o título do card.');
    const mx = await um(env, 'SELECT max(ordem) o FROM cards WHERE coluna_id=?', k.id), id = novoId(), t = agora();
    const resp = lista(corpo.responsaveis).filter((r) => EQUIPE[r]);
    const st = [env.DB.prepare('INSERT INTO cards (id, quadro_id, coluna_id, ordem, titulo, descricao, responsaveis, prazo, criado_por, criado_em, atualizado_em, concluido_em) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .bind(id, k.quadro_id, k.id, ((mx && mx.o) || 0) + 1, titulo, txt(corpo.descricao, 20000), JSON.stringify(resp), /^\d{4}-\d{2}-\d{2}$/.test(corpo.prazo || '') ? corpo.prazo : null, quem, t, t, k.finaliza ? t : null),
      hist(env, id, k.quadro_id, quem, 'criou o card em ' + k.nome)];
    resp.filter((r) => r !== quem).forEach((r) => st.push(aviso(env, r, quem, id, k.quadro_id, nome1(quem) + ' colocou você no card "' + titulo + '"')));
    await env.DB.batch(st);
    return json(req, { id });
  }
  if (p[0] === 'cards' && p[1] && !p[2]) {
    const c = cardSaida(await um(env, 'SELECT * FROM cards WHERE id=?', p[1])); if (!c) return erro(req, 'Card não encontrado.', 404);
    if (m === 'GET') {
      const [comentarios, arquivos, historico, quadro, colunas] = await Promise.all([
        todos(env, 'SELECT * FROM comentarios WHERE card_id=? ORDER BY em', c.id), todos(env, 'SELECT * FROM arquivos WHERE card_id=? AND apagado=0 ORDER BY em', c.id),
        todos(env, 'SELECT * FROM historico WHERE card_id=? ORDER BY em DESC LIMIT 60', c.id), um(env, 'SELECT * FROM quadros WHERE id=?', c.quadro_id), todos(env, 'SELECT * FROM colunas WHERE quadro_id=? ORDER BY ordem', c.quadro_id)]);
      return json(req, { card: c, comentarios, arquivos, historico, quadro, colunas, etiquetas: await todos(env, 'SELECT * FROM etiquetas WHERE quadro_id=?', c.quadro_id) });
    }
    if (m === 'PATCH') {
      const n = { ...c }, st = [], t = agora(), log = [];
      if ('titulo' in corpo && txt(corpo.titulo, 200) && txt(corpo.titulo, 200) !== c.titulo) { n.titulo = txt(corpo.titulo, 200); log.push('mudou o título'); }
      if ('descricao' in corpo && txt(corpo.descricao, 20000) !== c.descricao) { n.descricao = txt(corpo.descricao, 20000); log.push('editou a descrição'); }
      if ('prazo' in corpo) { const v = /^\d{4}-\d{2}-\d{2}$/.test(corpo.prazo || '') ? corpo.prazo : null; if (v !== c.prazo) { n.prazo = v; log.push(v ? 'definiu o prazo ' + v.split('-').reverse().join('/') : 'tirou o prazo'); } }
      if ('capa' in corpo) n.capa = corpo.capa ? txt(corpo.capa, 40) : null;
      if ('demanda' in corpo) { n.demanda = corpo.demanda ? txt(corpo.demanda, 60) : null; log.push(n.demanda ? 'ligou a uma demanda do interno' : 'desligou a demanda do interno'); }
      if ('etiquetas' in corpo) n.etiquetas = lista(corpo.etiquetas).map((x) => txt(x, 40)).slice(0, 12);
      if ('checklist' in corpo) {
        const novo = lista(corpo.checklist).slice(0, 60).map((i) => ({ id: txt(i.id, 20) || novoId(), t: txt(i.t, 300), ok: !!i.ok })).filter((i) => i.t);
        const feitos = novo.filter((i) => i.ok && !(c.checklist.find((o) => o.id === i.id) || {}).ok);
        feitos.forEach((i) => log.push('concluiu "' + i.t.slice(0, 60) + '"'));
        n.checklist = novo;
      }
      if ('responsaveis' in corpo) {
        const r = lista(corpo.responsaveis).filter((x) => EQUIPE[x]);
        r.filter((x) => !c.responsaveis.includes(x)).forEach((x) => { log.push('colocou ' + nome1(x)); if (x !== quem) st.push(aviso(env, x, quem, c.id, c.quadro_id, nome1(quem) + ' colocou você no card "' + n.titulo + '"')); });
        c.responsaveis.filter((x) => !r.includes(x)).forEach((x) => log.push('tirou ' + nome1(x)));
        n.responsaveis = r;
      }
      if (corpo.coluna_id && corpo.coluna_id !== c.coluna_id) {
        const [k, k0] = await Promise.all([um(env, 'SELECT * FROM colunas WHERE id=? AND quadro_id=?', corpo.coluna_id, c.quadro_id), um(env, 'SELECT * FROM colunas WHERE id=?', c.coluna_id)]);
        if (!k) return erro(req, 'Coluna não encontrada.', 404);
        n.coluna_id = k.id; n.concluido_em = k.finaliza ? t : null;
        log.push('moveu de ' + (k0 ? k0.nome : '?') + ' para ' + k.nome);
        if (k.finaliza) n.responsaveis.concat(c.criado_por ? [c.criado_por] : []).filter((x, i, a) => x !== quem && EQUIPE[x] && a.indexOf(x) === i).forEach((x) => st.push(aviso(env, x, quem, c.id, c.quadro_id, nome1(quem) + ' concluiu "' + n.titulo + '"')));
      }
      if (typeof corpo.ordem === 'number') n.ordem = corpo.ordem;
      if ('arquivado' in corpo) { n.arquivado = corpo.arquivado ? 1 : 0; log.push(n.arquivado ? 'arquivou o card' : 'tirou o card do arquivo'); }
      st.unshift(env.DB.prepare('UPDATE cards SET titulo=?, descricao=?, prazo=?, capa=?, demanda=?, etiquetas=?, checklist=?, responsaveis=?, coluna_id=?, ordem=?, concluido_em=?, arquivado=?, atualizado_em=? WHERE id=?')
        .bind(n.titulo, n.descricao, n.prazo, n.capa, n.demanda, JSON.stringify(n.etiquetas), JSON.stringify(n.checklist), JSON.stringify(n.responsaveis), n.coluna_id, n.ordem, n.concluido_em, n.arquivado, t, c.id));
      log.forEach((a) => st.push(hist(env, c.id, c.quadro_id, quem, a)));
      await env.DB.batch(st);
      return json(req, { ok: true, card: cardSaida(await um(env, 'SELECT * FROM cards WHERE id=?', c.id)) });
    }
  }
  if (p[0] === 'cards' && p[1] && p[2] === 'comentarios' && m === 'POST') {
    const c = cardSaida(await um(env, 'SELECT * FROM cards WHERE id=?', p[1])); if (!c) return erro(req, 'Card não encontrado.', 404);
    const texto = txt(corpo.texto, 4000); if (!texto) return erro(req, 'Escreva o comentário.');
    const id = novoId(), st = [env.DB.prepare('INSERT INTO comentarios (id, card_id, quem, texto, em) VALUES (?,?,?,?,?)').bind(id, c.id, quem, texto, agora()), env.DB.prepare('UPDATE cards SET atualizado_em=? WHERE id=?').bind(agora(), c.id)];
    const citados = Object.keys(EQUIPE).filter((k) => new RegExp('@' + k + '\\b|@' + EQUIPE[k].nome.split(' ')[0] + '\\b', 'i').test(texto));
    [...new Set([...c.responsaveis, ...citados, c.criado_por])].filter((x) => x && x !== quem && EQUIPE[x])
      .forEach((x) => st.push(aviso(env, x, quem, c.id, c.quadro_id, nome1(quem) + (citados.includes(x) ? ' citou você' : ' comentou') + ' em "' + c.titulo + '": ' + texto.slice(0, 90))));
    await env.DB.batch(st);
    return json(req, { id });
  }

  /* ---------- arquivos (imagens já chegam reduzidas pela tela) ---------- */
  if (p[0] === 'arquivos' && !p[1] && m === 'POST') {
    const c = await um(env, 'SELECT id, quadro_id, capa FROM cards WHERE id=?', url.searchParams.get('card') || ''); if (!c) return erro(req, 'Card não encontrado.', 404);
    const tipo = (req.headers.get('content-type') || 'application/octet-stream').slice(0, 100), dado = await req.arrayBuffer();
    if (!dado.byteLength) return erro(req, 'Arquivo vazio.'); if (dado.byteLength > MAX_ARQ) return erro(req, 'Arquivo acima de 10 MB.');
    const id = novoId(), nome = txt(url.searchParams.get('nome'), 120) || 'arquivo';
    await env.ARQ.put('a:' + id, dado, { metadata: { tipo, card: c.id } });
    const st = [env.DB.prepare('INSERT INTO arquivos (id, card_id, nome, tipo, bytes, quem, em) VALUES (?,?,?,?,?,?,?)').bind(id, c.id, nome, tipo, dado.byteLength, quem, agora()), hist(env, c.id, c.quadro_id, quem, (tipo.startsWith('image/') ? 'adicionou a imagem ' : 'anexou ') + nome)];
    if (!c.capa && tipo.startsWith('image/')) st.push(env.DB.prepare('UPDATE cards SET capa=? WHERE id=?').bind(id, c.id));
    st.push(env.DB.prepare('UPDATE cards SET atualizado_em=? WHERE id=?').bind(agora(), c.id));
    await env.DB.batch(st);
    return json(req, { id });
  }
  if (p[0] === 'arquivos' && p[1] && m === 'GET') {
    const a = await um(env, 'SELECT * FROM arquivos WHERE id=? AND apagado=0', p[1]); if (!a) return erro(req, 'Arquivo não encontrado.', 404);
    const v = await env.ARQ.get('a:' + a.id, { type: 'stream', cacheTtl: 3600 }); if (!v) return erro(req, 'Arquivo não encontrado.', 404);
    return new Response(v, { headers: { 'content-type': a.tipo, 'cache-control': 'private, max-age=604800, immutable', 'content-disposition': (a.tipo.startsWith('image/') ? 'inline' : 'attachment') + '; filename*=UTF-8\'\'' + encodeURIComponent(a.nome), 'x-content-type-options': 'nosniff' } });
  }
  if (p[0] === 'arquivos' && p[1] && m === 'DELETE') {
    const a = await um(env, 'SELECT a.*, c.quadro_id, c.capa FROM arquivos a JOIN cards c ON c.id=a.card_id WHERE a.id=?', p[1]); if (!a) return erro(req, 'Arquivo não encontrado.', 404);
    const st = [env.DB.prepare('UPDATE arquivos SET apagado=1 WHERE id=?').bind(a.id), hist(env, a.card_id, a.quadro_id, quem, 'removeu ' + a.nome)];
    if (a.capa === a.id) st.push(env.DB.prepare('UPDATE cards SET capa=(SELECT id FROM arquivos WHERE card_id=? AND apagado=0 AND id<>? AND tipo LIKE \'image/%\' ORDER BY em LIMIT 1) WHERE id=?').bind(a.card_id, a.id, a.card_id));
    await env.DB.batch(st);
    ctx.waitUntil(env.ARQ.delete('a:' + a.id));
    return json(req, { ok: true });
  }

  /* ---------- busca, minhas tarefas, avisos ---------- */
  if (p[0] === 'busca') {
    const q = txt(url.searchParams.get('q'), 80), r = txt(url.searchParams.get('quem'), 20), e = txt(url.searchParams.get('etiqueta'), 40), so = url.searchParams.get('abertos') === '1';
    let sql = 'SELECT c.id, c.titulo, c.prazo, c.responsaveis, c.etiquetas, c.capa, c.quadro_id, q.nome AS quadro, k.nome AS coluna, k.finaliza FROM cards c JOIN quadros q ON q.id=c.quadro_id JOIN colunas k ON k.id=c.coluna_id WHERE c.arquivado=0 AND q.arquivado=0';
    const b = [];
    if (q) { sql += ' AND (c.titulo LIKE ? OR c.descricao LIKE ?)'; b.push('%' + q + '%', '%' + q + '%'); }
    if (r) { sql += ' AND c.responsaveis LIKE ?'; b.push('%"' + r + '"%'); }
    if (e) { sql += ' AND c.etiquetas LIKE ?'; b.push('%"' + e + '"%'); }
    if (so) sql += ' AND k.finaliza=0';
    sql += ' ORDER BY (c.prazo IS NULL), c.prazo, c.atualizado_em DESC LIMIT 100';
    return json(req, (await todos(env, sql, ...b)).map(cardSaida));
  }
  if (p[0] === 'minhas') {
    const r = await todos(env, 'SELECT c.id, c.titulo, c.prazo, c.quadro_id, q.nome AS quadro, k.nome AS coluna FROM cards c JOIN quadros q ON q.id=c.quadro_id JOIN colunas k ON k.id=c.coluna_id WHERE c.arquivado=0 AND q.arquivado=0 AND k.finaliza=0 AND c.responsaveis LIKE ? ORDER BY (c.prazo IS NULL), c.prazo LIMIT 50', '%"' + quem + '"%');
    const n = await um(env, 'SELECT count(*) n FROM avisos WHERE para=? AND lido=0', quem);
    return json(req, { quem, tarefas: r, avisos: n.n });
  }
  if (p[0] === 'avisos' && m === 'GET') return json(req, await todos(env, 'SELECT * FROM avisos WHERE para=? ORDER BY em DESC LIMIT 40', quem));
  if (p[0] === 'avisos' && p[1] === 'lidos' && m === 'POST') { await roda(env, 'UPDATE avisos SET lido=1 WHERE para=? AND lido=0', quem); return json(req, { ok: true }); }

  return erro(req, 'Caminho desconhecido.', 404);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await api(req, env, ctx, url); } catch (e) { console.log('erro', e && e.stack); return erro(req, 'Falha no servidor. Tente de novo.', 500); }
    }
    return env.ASSETS.fetch(req);
  },
  // limpeza diária: avisos lidos com mais de 60 dias
  async scheduled(ev, env) { await roda(env, 'DELETE FROM avisos WHERE lido=1 AND em < ?', agora() - 60 * DIA); },
};
