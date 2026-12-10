/* Agente de vídeos YAMB — servidor (Worker yamb-videos, videos.yamb.com.br).
   Recebe o link de um álbum compartilhado do Google Fotos (ou de uma pasta compartilhada do Google Drive), lê os itens e guarda tudo como texto no D1.
   O trabalho pesado (baixar, ouvir, tirar quadros) roda no Mac (processador/), e quem assiste e separa é o Claude.
   Fase 1: SÓ CONFERÊNCIA. Nada é gravado no Trello e nada é alterado no Google Fotos.
   Login: mesmo usuário e senha do interno, mas só a direção (Gabriel, Yasmim, Vitória). */
import { EQUIPE, GESTAO } from '../../quadros/src/equipe.js';
import { trelloLigado, enviaCard, desfazCard, planejamento, partesCard, quadros, escolheQuadro, poeAudio, anexa } from './trello.js';

const DIA = 864e5, SESSAO_DIAS = 30;
const PAPEIS = ['principal', 'alternativo', 'apoio', 'falso', 'foto', 'audio'];
const FORMATOS = ['REELS', 'Post único', 'STORY', 'FEED'];


const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha = async (t) => hex(await crypto.subtle.digest('SHA-256', enc.encode(t)));
const novoId = () => crypto.randomUUID().replace(/-/g, '').slice(0, 16);
const agora = () => Date.now();
const txt = (v, max = 5000) => String(v == null ? '' : v).trim().slice(0, max);

async function hmac(segredo, dado) {
  const k = await crypto.subtle.importKey('raw', enc.encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(dado)));
}
async function criaSessao(env, quem) { const exp = agora() + SESSAO_DIAS * DIA, d = quem + '.' + exp; return d + '.' + (await hmac(env.SESSAO_SEGREDO, d)); }
async function leSessao(env, req) {
  const m = /(?:^|;\s*)vs=([^;]+)/.exec(req.headers.get('cookie') || '');
  if (!m || !env.SESSAO_SEGREDO) return null;
  const [quem, exp, sig] = decodeURIComponent(m[1]).split('.');
  if (!GESTAO.includes(quem) || !EQUIPE[quem] || !(+exp > agora())) return null;
  return (await hmac(env.SESSAO_SEGREDO, quem + '.' + exp)) === sig ? quem : null;
}
const cookie = (v, dias) => `vs=${encodeURIComponent(v)}; Path=/; Max-Age=${Math.round(dias * 86400)}; HttpOnly; Secure; SameSite=Strict`;

const json = (dado, status = 200, extra = {}) => new Response(JSON.stringify(dado), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra } });
const erro = (msg, status = 400) => json({ erro: msg }, status);

const um = (env, sql, ...p) => env.DB.prepare(sql).bind(...p).first();
const todos = async (env, sql, ...p) => (await env.DB.prepare(sql).bind(...p).all()).results;
const roda = (env, sql, ...p) => env.DB.prepare(sql).bind(...p).run();
const hist = (env, lote, quem, acao) => env.DB.prepare('INSERT INTO historico (lote_id, quem, acao, em) VALUES (?,?,?,?)').bind(lote, quem, acao, agora());

/* ---------- conexão com o Trello colada no site (fica cifrada no D1; nunca volta para a tela) ---------- */
const b64 = (b) => btoa(String.fromCharCode(...new Uint8Array(b))), deB64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
const chaveCifra = async (env) => crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode(env.SESSAO_SEGREDO + '|trello')), 'AES-GCM', false, ['encrypt', 'decrypt']);
async function cifra(env, txt0) { const iv = crypto.getRandomValues(new Uint8Array(12)), ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await chaveCifra(env), enc.encode(txt0)); return b64(iv) + '.' + b64(ct); }
async function decifra(env, v) { const [iv, ct] = v.split('.'); return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deB64(iv) }, await chaveCifra(env), deB64(ct))); }
async function trelloSalvo(env) {
  const r = await um(env, "SELECT valor, atualizado_por FROM config WHERE chave='trello'").catch(() => null);
  if (!r || !r.valor) return null;
  try { return { ...JSON.parse(await decifra(env, r.valor)), por: r.atualizado_por }; } catch (e) { return null; }
}
async function trelloConta(key, token) { // confere a chave e o token antes de guardar
  const r = await fetch(`https://api.trello.com/1/members/me?fields=username,fullName&key=${encodeURIComponent(key)}&token=${encodeURIComponent(token)}`);
  return r.ok ? r.json() : null;
}

/* ---------- clientes do ambiente interno (planilha do interno, só leitura; guardado 1 h) ---------- */
const INTERNO = 'https://script.google.com/macros/s/AKfycbyPxkrBAfkxtYeqvce4heiS6zqFl6J702Ab_qR2k3EdYooglJ9ZInXmlY4Md2K4JJXi/exec';
const normN = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const GENERICO = new Set(['clinica', 'dra', 'dr', 'colegio', 'centro', 'automotivo', 'lavanderia', 'beauty', 'nutri', 'sorvetes', 'acai', 'dos', 'das', 'shop', 'sex']);
const palavras = (t) => normN(t).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
/* acha na lista o nome que aparece no texto: "03 DEZ - CAE" → "CLÍNICA CAE"; empate ou nada → null */
function casaNome(nomes, texto) {
  const tw = palavras(texto), tp = new Set(tw), tj = ' ' + tw.join(' ') + ' ';
  const c = nomes.map((n) => { const pw = palavras(n); return { n, nota: pw.length && tj.includes(' ' + pw.join(' ') + ' ') ? 100 + pw.length : pw.filter((w) => w.length >= 3 && !GENERICO.has(w) && tp.has(w)).length }; })
    .filter((x) => x.nota > 0).sort((a, b) => b.nota - a.nota);
  return c.length && !(c[1] && c[1].nota === c[0].nota) ? c[0].n : null;
}
async function clientesInterno(env) {
  const r = await um(env, "SELECT valor, atualizado_em FROM config WHERE chave='clientes'").catch(() => null);
  if (r && r.valor && agora() - r.atualizado_em < 3600e3) return JSON.parse(r.valor);
  try {
    const x = await (await fetch(INTERNO + '?t=' + agora(), { redirect: 'follow' })).json();
    const d = typeof x.data === 'string' ? JSON.parse(x.data) : x.data || x;
    const soc = {}; (d.items || []).forEach((i) => { const c = String(i.cliente || '').toUpperCase(); if (i.social) { soc[c] = soc[c] || {}; soc[c][i.social] = (soc[c][i.social] || 0) + 1; } });
    const lista = [...new Set((d.planos || []).map((p0) => String(p0.cliente || '').trim().toUpperCase()).filter(Boolean))].sort().map((nome) => {
      const k = Object.entries(soc[nome] || {}).sort((a, b) => b[1] - a[1])[0];
      return { nome, social: k ? (EQUIPE[k[0]] ? EQUIPE[k[0]].nome : k[0]) : null };
    });
    if (lista.length) await roda(env, "INSERT INTO config (chave, valor, atualizado_em, atualizado_por) VALUES ('clientes', ?, ?, 'sistema') ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=excluded.atualizado_em", JSON.stringify(lista), agora());
    return lista;
  } catch (e) { return r && r.valor ? JSON.parse(r.valor) : []; }
}

/* ---------- Google Fotos: leitura do álbum compartilhado (só leitura, sem login) ---------- */
function linkValido(u) {
  try { const x = new URL(u); return x.protocol === 'https:' && (x.hostname === 'photos.app.goo.gl' || (x.hostname === 'photos.google.com' && x.pathname.startsWith('/share/'))); } catch (e) { return false; }
}
/* ---------- Google Drive: pasta compartilhada por link (só leitura, sem login) ---------- */
function pastaDrive(u) { // devolve o id da pasta, ou null
  try {
    const x = new URL(u); if (x.protocol !== 'https:' || x.hostname !== 'drive.google.com') return null;
    const m = /\/folders\/([A-Za-z0-9_-]{10,})/.exec(x.pathname); if (m) return m[1];
    const id = x.searchParams.get('id'); return x.pathname === '/open' && /^[A-Za-z0-9_-]{10,}$/.test(id || '') ? id : null;
  } catch (e) { return null; }
}
const TZ_BR = -3 * 3600e3;
function leDrive(html) {
  const m = /window\['_DRIVE_ivd'\] = '((?:[^'\\]|\\.)*)'/.exec(html); if (!m) return null;
  let d; try { d = JSON.parse(m[1].replace(/\\x([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\\//g, '/')); } catch (e) { return null; }
  const titulo = ((/<title>([^<]*)<\/title>/.exec(html) || [])[1] || '').replace(/ - Google Drive$/, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
  return { titulo, arquivos: (d[0] || []).map((it) => ({ id: it[0], nome: it[2], tipo: it[3], em: it[9] })), incompleto: !!d[1] };
}
async function buscaDrive(pid) {
  const pega = async (id) => {
    const r = await fetch('https://drive.google.com/drive/folders/' + id, { headers: { 'user-agent': 'Mozilla/5.0', 'accept-language': 'pt-BR,pt;q=0.9' } });
    return r.ok && /^https:\/\/drive\.google\.com\//.test(r.url || 'https://drive.google.com/') ? leDrive(await r.text()) : null;
  };
  const raiz = await pega(pid);
  if (!raiz) return { erro: 'Não consegui abrir essa pasta do Drive. Compartilhe como "Qualquer pessoa com o link".' };
  let arqs = raiz.arquivos, incompleto = raiz.incompleto, sub = 0;
  for (let k = 0; k < arqs.length && sub < 15; k++) { // entra nas subpastas (até 15)
    const a = arqs[k]; if (a.tipo !== 'application/vnd.google-apps.folder') continue;
    sub++; const f = await pega(a.id); if (!f) continue;
    incompleto = incompleto || f.incompleto;
    arqs.push(...f.arquivos.map((x) => ({ ...x, nome: a.nome + ' / ' + x.nome })));
  }
  const tipo = (t) => (/^video\//.test(t) ? 'V' : /^image\//.test(t) ? 'F' : /^audio\//.test(t) ? 'A' : null);
  const itens = arqs.filter((x) => x.id && tipo(x.tipo)).map((x) => ({ id: x.id, tipo: tipo(x.tipo), nome: x.nome, em: x.em || 0, hora: horaLocal(x.em || 0, TZ_BR), dur: null, base: 'https://lh3.googleusercontent.com/d/' + x.id }));
  if (!itens.length) return { erro: 'A pasta não tem vídeos, fotos nem áudios.' };
  itens.sort((x, y) => x.em - y.em || String(x.nome).localeCompare(y.nome)).forEach((x, k) => { x.ordem = k + 1; });
  return { albumId: pid, chave: '', titulo: raiz.titulo, itens, incompleto, origem: 'drive' };
}
/* arquivo solto do Drive (drive.google.com/file/d/ID/...): id e nome (da página do arquivo) */
function arquivoDrive(u) {
  try { const x = new URL(u); if (x.protocol !== 'https:' || x.hostname !== 'drive.google.com') return null; const m = /\/file\/d\/([A-Za-z0-9_-]{10,})/.exec(x.pathname); return m ? m[1] : null; } catch (e) { return null; }
}
async function nomeArquivoDrive(id) {
  try {
    const r = await fetch('https://drive.google.com/file/d/' + id + '/view', { headers: { 'user-agent': 'Mozilla/5.0', 'accept-language': 'pt-BR,pt;q=0.9' } });
    if (!r.ok) return null;
    const t = ((/<title>([^<]*)<\/title>/.exec(await r.text()) || [])[1] || '').replace(/ - Google Drive$/, '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();
    return t && !/^(Google Drive|Entrar|Sign in)/i.test(t) ? t : null;
  } catch (e) { return null; }
}
const horaLocal = (ms, tz) => new Date(ms + (tz || 0)).toISOString().slice(11, 19);

function leAlbum(html, urlFinal) {
  const i = html.indexOf("AF_initDataCallback({key: 'ds:1'");
  if (i < 0) return null;
  const a = html.indexOf('data:', i), b = html.indexOf(', sideChannel', a);
  if (a < 0 || b < 0) return null;
  let d; try { d = JSON.parse(html.slice(a + 5, b)); } catch (e) { return null; }
  const info = d[3] || [], albumId = info[0], titulo = info[1] || '';
  const chave = new URL(urlFinal).searchParams.get('key') || '';
  if (!albumId || !chave || !Array.isArray(d[1])) return null;
  const itens = d[1].map((it, k) => {
    const extra = it.find((x) => x && typeof x === 'object' && !Array.isArray(x)) || {};
    const v = extra['76647426'];
    return { id: it[0], ordem: k + 1, tipo: v ? 'V' : 'F', em: it[2], hora: horaLocal(it[2], it[4]), dur: v && v[0] ? Math.round(v[0] / 100) / 10 : null,
      base: it[1] && it[1][0], larg: it[1] && it[1][1], alt: it[1] && it[1][2] };
  }).filter((x) => x.id && x.base && /^https:\/\/lh3\.googleusercontent\.com\//.test(x.base));
  itens.sort((x, y) => x.em - y.em).forEach((x, k) => { x.ordem = k + 1; });
  return { albumId, chave, titulo, itens, incompleto: !!d[2] };
}
async function buscaAlbum(url) {
  const pega = (u) => fetch(u, { redirect: 'follow', headers: { 'user-agent': 'Mozilla/5.0', 'accept-language': 'pt-BR,pt;q=0.9' } });
  let r = await pega(url);
  if (!r.ok) return { erro: 'O Google Fotos respondeu ' + r.status + '. Confira se o álbum está compartilhado por link.' };
  let final = r.url || url, html = await r.text();
  if (!/^https:\/\/photos\.google\.com\/share\//.test(final)) { // o link curto às vezes responde com uma página em vez de redirecionar
    const m = /https:\/\/photos\.google\.com\/share\/[A-Za-z0-9_-]+\?key=[A-Za-z0-9_-]+/.exec(html);
    if (!m) return { erro: 'Esse link não abriu um álbum compartilhado.' };
    r = await pega(m[0]); if (!r.ok) return { erro: 'O Google Fotos respondeu ' + r.status + '.' };
    final = r.url || m[0]; html = await r.text();
  }
  const al = leAlbum(html, final);
  if (!al) return { erro: 'Não consegui ler o álbum. Confira se o link é de um álbum compartilhado.' };
  if (!al.itens.length) return { erro: 'O álbum está vazio.' };
  return al;
}
/* x.fonte: o item veio de outro lugar que não o álbum (ex.: áudio do Drive adicionado depois a um álbum do Google Fotos) */
const origemItem = (l, x) => x.fonte || l.origem;
const linkItem = (l, x) => (origemItem(l, x) === 'drive' ? `https://drive.google.com/file/d/${x.id}/view` : `https://photos.google.com/share/${l.album_id}/photo/${x.id}?key=${l.chave}`);
/* de onde o Mac baixa cada item (vídeo inteiro / áudio inteiro / foto pequena) */
const baixarItem = (l, x) => (origemItem(l, x) === 'drive' ? (x.tipo === 'F' ? x.base + '=w480-h480' : `https://drive.usercontent.google.com/download?id=${x.id}&export=download&confirm=t`) : x.base + (x.tipo === 'V' ? '=dv' : '=w480-h480'));

async function loteCompleto(env, id) {
  const l = await um(env, 'SELECT * FROM lotes WHERE id=?', id);
  if (!l) return null;
  const [itens, sugestoes, historico] = await Promise.all([
    todos(env, 'SELECT * FROM itens WHERE lote_id=? ORDER BY ordem', id),
    todos(env, 'SELECT * FROM sugestoes WHERE lote_id=? ORDER BY ordem', id),
    todos(env, 'SELECT quem, acao, em FROM historico WHERE lote_id=? ORDER BY id DESC LIMIT 30', id),
  ]);
  return { lote: l, itens: itens.map((x) => ({ ...x, link: linkItem(l, x) })), sugestoes, historico };
}

async function novoLote(env, url0, quem, cliEscolhido) {
  const pid = pastaDrive(url0);
  if (!pid && !linkValido(url0)) return { erro: 'Cole o link de um álbum compartilhado do Google Fotos (photos.app.goo.gl/…) ou de uma pasta compartilhada do Google Drive (drive.google.com/drive/folders/…).' };
  const al = pid ? await buscaDrive(pid) : await buscaAlbum(url0);
  if (al.erro) return al;
  const ja = await um(env, 'SELECT id FROM lotes WHERE album_id=? AND arquivado=0', al.albumId);
  if (ja) return { id: ja.id, ja_existia: true };
  const id = novoId(), t = agora();
  const nomes = (await clientesInterno(env)).map((c) => c.nome);
  const cliente = nomes.includes(cliEscolhido) ? cliEscolhido : casaNome(nomes, al.titulo || '');
  const st = [env.DB.prepare('INSERT INTO lotes (id, album_id, chave, url, titulo, criado_por, criado_em, total, incompleto, atualizado_em, origem, cliente) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id, al.albumId, al.chave, url0, txt(al.titulo, 200), quem, t, al.itens.filter((x) => x.tipo !== 'F').length, al.incompleto ? 1 : 0, t, al.origem || 'fotos', cliente),
    hist(env, id, quem, 'enviou o álbum (' + al.itens.length + ' itens)')];
  al.itens.forEach((x) => st.push(env.DB.prepare('INSERT INTO itens (id, lote_id, ordem, tipo, em, hora, dur, base, larg, alt, nome) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .bind(x.id, id, x.ordem, x.tipo, x.em, x.hora, x.dur, x.base, x.larg || null, x.alt || null, x.nome ? txt(x.nome, 200) : null)));
  await env.DB.batch(st);
  return { id };
}

/* ---------- áudios gravados à parte, adicionados depois ao álbum ---------- */
const EXT_AUDIO = /\.(m4a|mp3|wav|aac|ogg|opus|flac|aif|aiff|amr|3gp|wma)$/i;
async function novosAudios(env, l, url0, quem) {
  const pid = pastaDrive(url0), fid = pid ? null : arquivoDrive(url0);
  if (!pid && !fid) return { erro: 'Cole o link de uma pasta do Google Drive (drive.google.com/drive/folders/…) ou de um arquivo de áudio do Drive (drive.google.com/file/d/…), compartilhados como "Qualquer pessoa com o link".' };
  let novos;
  if (pid) {
    const al = await buscaDrive(pid); if (al.erro) return al;
    novos = al.itens.filter((x) => x.tipo === 'A' || (x.tipo !== 'F' && EXT_AUDIO.test(x.nome || '')));
    if (!novos.length) return { erro: 'Essa pasta não tem áudios.' };
  } else {
    const nome = await nomeArquivoDrive(fid);
    if (!nome) return { erro: 'Não consegui abrir esse arquivo do Drive. Compartilhe como "Qualquer pessoa com o link".' };
    novos = [{ id: fid, nome, em: agora(), hora: horaLocal(agora(), TZ_BR) }];
  }
  const ja = new Set((await todos(env, 'SELECT id FROM itens WHERE lote_id=?', l.id)).map((x) => x.id));
  novos = novos.filter((x) => !ja.has(x.id));
  if (!novos.length) return { erro: 'Esses áudios já estão neste álbum.' };
  const mx = await um(env, 'SELECT max(ordem) o FROM itens WHERE lote_id=?', l.id);
  let o = (mx && mx.o) || 0;
  const st = novos.map((x) => env.DB.prepare("INSERT INTO itens (id, lote_id, ordem, tipo, em, hora, dur, base, nome, fonte) VALUES (?,?,?,'A',?,?,NULL,?,?,'drive')")
    .bind(x.id, l.id, ++o, x.em || agora(), x.hora || null, 'https://lh3.googleusercontent.com/d/' + x.id, txt(x.nome, 200) || null));
  st.push(env.DB.prepare('UPDATE lotes SET audios_pend=1, atualizado_em=? WHERE id=?').bind(agora(), l.id), hist(env, l.id, quem, 'adicionou ' + novos.length + ' áudio(s) gravado(s) à parte'));
  await env.DB.batch(st);
  return { ok: true, n: novos.length };
}

/* Áudio num conteúdo que já está no Trello: anexo + linha ÁUDIO no card. Devolve o erro (texto) ou null. */
async function audioNoCard(env, l, s, x, quem) {
  if (s.status !== 'enviada' || !s.trello_id) return null;
  if (!trelloLigado(env)) return 'o Trello não está conectado';
  try {
    const r = await poeAudio(env, s.trello_id, linkItem(l, x), x.nome || 'Áudio nº ' + x.ordem);
    let ax = []; try { ax = JSON.parse(s.anexos || '[]'); } catch (e) {}
    ax.push(r.anexo); s.anexos = JSON.stringify(ax);
    await env.DB.batch([env.DB.prepare('UPDATE sugestoes SET envio_desc=?, anexos=?, atualizado_em=? WHERE id=?').bind(r.desc, s.anexos, agora(), s.id),
      hist(env, l.id, quem, 'colocou o áudio nº ' + x.ordem + ' no card do Trello "' + (s.envio_nome || s.titulo) + '"')]);
    return null;
  } catch (e) { return e.message; }
}

/* Junta cada áudio novo ao conteúdo do vídeo com a mesma fala (pares de palavras em comum; sem Claude).
   Um conteúdo só → entra nele (e, se já está no Trello, vai para o card). Nenhum ou vários → "precisa de vocês". */
const pares = (t) => { const w = palavras(t), s = new Set(); for (let i = 0; i + 1 < w.length; i++) s.add(w[i] + ' ' + w[i + 1]); return s; };
async function juntaAudios(env, l) {
  const its = await todos(env, 'SELECT * FROM itens WHERE lote_id=? AND fora=0', l.id), sugs = await todos(env, 'SELECT * FROM sugestoes WHERE lote_id=?', l.id);
  const pend = its.filter((x) => x.tipo === 'A' && x.fala != null && !x.sugestao_id && !x.descricao);
  const vids = its.filter((x) => x.tipo === 'V' && x.sugestao_id && x.fala).map((x) => ({ ...x, p: pares(x.fala) })).filter((x) => x.p.size >= 4);
  const out = { juntos: 0, sem: 0, trello: 0, falhas: [] };
  for (const a of pend) {
    const A = pares(a.fala), notas = {};
    if (A.size >= 3) vids.forEach((v) => { let c = 0; v.p.forEach((w) => A.has(w) && c++); const n = c / v.p.size; if (c >= 4 && n > (notas[v.sugestao_id] || { n: 0 }).n) notas[v.sugestao_id] = { n, v }; });
    const bons = Object.entries(notas).filter(([, z]) => z.n >= 0.25).sort((x, y) => y[1].n - x[1].n);
    const trecho = '"' + String(a.fala || '').slice(0, 140) + (String(a.fala || '').length > 140 ? '…' : '') + '"';
    if (bons.length !== 1) {
      const d = !String(a.fala || '').trim() ? 'Não consegui ouvir este áudio (sem fala ou não baixou).'
        : bons.length ? 'Áudio longo: tem a fala de ' + bons.length + ' conteúdos (' + bons.map(([id]) => '"' + (sugs.find((s) => s.id === id) || {}).titulo + '"').join(', ') + '). Escolha onde entra. Fala: ' + trecho
        : 'Não achei o vídeo com a mesma fala. O áudio diz: ' + trecho;
      await roda(env, 'UPDATE itens SET descricao=? WHERE lote_id=? AND id=?', txt(d, 400), l.id, a.id); out.sem++; continue;
    }
    const [sid, z] = bons[0], s = sugs.find((x) => x.id === sid);
    await roda(env, "UPDATE itens SET sugestao_id=?, papel='audio', descricao=? WHERE lote_id=? AND id=?", sid, 'Juntado pela fala: bate ' + Math.round(z.n * 100) + '% com o vídeo nº ' + z.v.ordem + '.', l.id, a.id);
    out.juntos++;
    const e = await audioNoCard(env, l, s, a, 'agente');
    if (s.status === 'enviada') { if (e) { out.falhas.push(a.ordem); await roda(env, 'UPDATE sugestoes SET envio_erro=? WHERE id=?', txt('Atenção: o áudio nº ' + a.ordem + ' não entrou no card do Trello (' + e + '). Use Copiar e cole o link.', 400), s.id); } else out.trello++; }
  }
  await env.DB.batch([env.DB.prepare('UPDATE lotes SET audios_pend=0, atualizado_em=? WHERE id=?').bind(agora(), l.id),
    hist(env, l.id, 'agente', 'juntou ' + out.juntos + ' áudio(s) aos vídeos' + (out.trello ? ' (' + out.trello + ' direto no Trello)' : '') + (out.sem ? '; ' + out.sem + ' em "precisa de vocês"' : ''))]);
  return out;
}

const PALAVRA_VAZIA = new Set(['para', 'como', 'mais', 'esse', 'essa', 'isso', 'aqui', 'voce', 'voces', 'gente', 'entao', 'porque', 'quando', 'muito', 'muita', 'tambem', 'ainda', 'agora', 'depois', 'sobre', 'pela', 'pelo', 'nossa', 'nosso', 'seus', 'suas', 'esta', 'estao', 'link', 'editar', 'video', 'reels', 'post', 'story', 'feed', 'card', 'roteiro', 'legenda', 'cliente', 'yamb']);

/* ---------- processador (Mac) e analista (Claude): só com o PROC_TOKEN ---------- */
async function proc(req, env, p) {
  if (!env.PROC_TOKEN || req.headers.get('authorization') !== 'Bearer ' + env.PROC_TOKEN) return erro('sem acesso', 403);
  const m = req.method, corpo = m === 'POST' ? await req.json().catch(() => ({})) : null;
  if (p[1] === 'lote' && p[2] && p[3] === 'planejamento' && m === 'GET') { // cards do cliente no Trello, para o agente (só leitura)
    const l = await um(env, 'SELECT titulo, cliente FROM lotes WHERE id=?', p[2]); if (!l) return erro('lote não encontrado', 404);
    const tz = env.TRELLO_KEY ? null : await trelloSalvo(env);
    const e2 = tz ? { ...env, TRELLO_KEY: tz.key, TRELLO_TOKEN: tz.token } : env;
    if (!trelloLigado(e2)) return json({ quadro: null, erro: 'Trello não conectado' });
    try { return json(await planejamento(e2, l.cliente || l.titulo || '')); } catch (e) { return json({ quadro: null, erro: e.message }); }
  }
  if (p[1] === 'lote' && p[2] && p[3] === 'fora' && m === 'GET') return json((await todos(env, 'SELECT id FROM itens WHERE lote_id=? AND fora=1', p[2])).map((x) => x.id));
  if (p[1] === 'quadros' && m === 'GET') { // conferência: cada cliente do interno → quadro do Trello (só leitura)
    const tz = env.TRELLO_KEY ? null : await trelloSalvo(env), e2 = tz ? { ...env, TRELLO_KEY: tz.key, TRELLO_TOKEN: tz.token } : env;
    const qs = await quadros(e2), cls = await clientesInterno(env);
    return json(cls.map((c) => { const e = escolheQuadro(qs, c.nome); return { cliente: c.nome, quadro: e.quadro ? e.quadro.name : null, parecidos: e.quadro ? undefined : (e.quadros || []).slice(0, 4) }; }));
  }
  if (p[1] === 'fila' && m === 'GET') {
    const ls = await todos(env, "SELECT * FROM lotes WHERE arquivado=0 AND (status IN ('na_fila','preparando','analisando','erro') OR audios_pend=1) ORDER BY criado_em"); // 'erro': o Mac guarda o que já fez, para continuar de onde parou
    const cls = ls.length ? await clientesInterno(env) : [];
    ls.forEach((l) => { const c = cls.find((x) => x.nome === l.cliente); l.social = c ? c.social : null; l.clientes_interno = cls.map((x) => x.nome); });
    const out = [];
    for (const l of ls) out.push({ ...l, itens: (await todos(env, 'SELECT id, ordem, tipo, hora, dur, base, fala, nome, fonte FROM itens WHERE lote_id=? AND fora=0 ORDER BY ordem', l.id)).map((x) => ({ ...x, link: linkItem(l, x), baixar: baixarItem(l, x) })) });
    return json(out);
  }
  if (p[1] === 'novo' && m === 'POST') { // o Claude também pode enviar um álbum colado no chat
    const r = await novoLote(env, txt(corpo.url, 500), GESTAO.includes(corpo.quem) ? corpo.quem : 'gabriel');
    return r.erro ? erro(r.erro) : json(r);
  }
  const l = p[1] === 'lote' && p[2] ? await um(env, 'SELECT * FROM lotes WHERE id=?', p[2]) : null;
  if (!l) return erro('lote não encontrado', 404);
  if (p[3] === 'estado' && m === 'POST') {
    const st = ['na_fila', 'preparando', 'analisando', 'pronto', 'erro'].includes(corpo.status) ? corpo.status : l.status;
    await roda(env, 'UPDATE lotes SET status=?, etapa=?, feitos=?, total=?, erro=?, atualizado_em=? WHERE id=?', st, txt(corpo.etapa, 200) || null,
      Number.isFinite(corpo.feitos) ? corpo.feitos : l.feitos, Number.isFinite(corpo.total) ? corpo.total : l.total, st === 'erro' ? txt(corpo.erro, 500) : null, agora(), l.id);
    return json({ ok: true });
  }
  if (p[3] === 'itens' && m === 'POST') {
    const st = (Array.isArray(corpo.itens) ? corpo.itens : []).slice(0, 2000).map((x) => env.DB.prepare('UPDATE itens SET dur=coalesce(?, dur), fala=coalesce(?, fala) WHERE lote_id=? AND id=?')
      .bind(Number.isFinite(x.dur) ? x.dur : null, x.fala == null ? null : txt(x.fala, 4000), l.id, txt(x.id, 120)));
    if (st.length) await env.DB.batch(st);
    return json({ ok: true, n: st.length });
  }
  if (p[3] === 'junta-audios' && m === 'POST') { // o Mac já ouviu os áudios novos: junta cada um ao vídeo da mesma fala
    const tz = env.TRELLO_KEY ? null : await trelloSalvo(env), e2 = tz ? { ...env, TRELLO_KEY: tz.key, TRELLO_TOKEN: tz.token } : env;
    if (l.status !== 'pronto') { await roda(env, 'UPDATE lotes SET audios_pend=0 WHERE id=?', l.id); return json({ ok: true, juntos: 0, nota: 'lote ainda sendo analisado: o agente junta os áudios' }); }
    return json({ ok: true, ...(await juntaAudios(e2, l)) });
  }
  if (p[3] === 'sugestoes' && m === 'POST') { // o analista entrega o resultado: substitui as sugestões do lote
    const sug = (Array.isArray(corpo.sugestoes) ? corpo.sugestoes : []).slice(0, 300), ids = new Set((await todos(env, 'SELECT id FROM itens WHERE lote_id=? AND fora=0', l.id)).map((x) => x.id));
    const st = [env.DB.prepare('DELETE FROM sugestoes WHERE lote_id=?').bind(l.id), env.DB.prepare('UPDATE itens SET sugestao_id=NULL, papel=NULL, descricao=NULL WHERE lote_id=?').bind(l.id)];
    sug.forEach((s, k) => {
      const sid = novoId(), ct = txt(s.card_trello, 300), pc = partesCard(ct); // card do planejamento: já vem com a data e o título de lá (dá para trocar)
      st.push(env.DB.prepare('INSERT INTO sugestoes (id, lote_id, ordem, cliente, titulo, formato, social, certeza, motivo, card_trello, atualizado_em, resumo, data) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind(sid, l.id, k + 1, l.cliente || txt(s.cliente, 80).toUpperCase() || null, (pc ? pc.titulo : txt(s.titulo, 160)).toUpperCase(), FORMATOS.includes(s.formato) ? s.formato : null, txt(s.social, 80) || null,
          ['alta', 'media', 'baixa'].includes(s.certeza) ? s.certeza : 'media', txt(s.motivo, 1500), ct || null, agora(), txt(s.resumo, 1200) || null, pc ? pc.data : null));
      (Array.isArray(s.itens) ? s.itens : []).filter((x) => ids.has(x.id)).forEach((x) => st.push(env.DB.prepare('UPDATE itens SET sugestao_id=?, papel=?, descricao=? WHERE lote_id=? AND id=?')
        .bind(sid, PAPEIS.includes(x.papel) ? x.papel : 'apoio', txt(x.descricao, 400) || null, l.id, x.id)));
    });
    (Array.isArray(corpo.sem) ? corpo.sem : []).filter((x) => ids.has(x.id)).forEach((x) => st.push(env.DB.prepare('UPDATE itens SET descricao=? WHERE lote_id=? AND id=?').bind(txt(x.descricao, 400) || null, l.id, x.id)));
    st.push(env.DB.prepare("UPDATE lotes SET status='pronto', etapa=NULL, erro=NULL, atualizado_em=? WHERE id=?").bind(agora(), l.id), hist(env, l.id, 'agente', 'separou ' + sug.length + ' conteúdo(s)'));
    await env.DB.batch(st);
    return json({ ok: true, sugestoes: sug.length });
  }
  return erro('não encontrado', 404);
}

async function desfaz(env, s, quem) {
  if (s.status !== 'enviada') return null;
  try { await desfazCard(env, s); } catch (e) { return e.message; }
  await env.DB.batch([env.DB.prepare("UPDATE sugestoes SET status='sugerida', trello_id=NULL, trello_url=NULL, trello_novo=NULL, desc_anterior=NULL, anexos=NULL, envio_erro=NULL, enviado_em=NULL, enviado_por=NULL, atualizado_em=?, atualizado_por=? WHERE id=?").bind(agora(), quem, s.id),
    hist(env, s.lote_id, quem, (s.trello_novo ? 'arquivou no Trello' : 'tirou o link do card') + ' "' + (s.envio_nome || s.titulo) + '"')]);
  return null;
}

async function api(req, env, url) {
  const p = url.pathname.replace(/^\/api/, '').split('/').filter(Boolean), m = req.method;
  if (p[0] === 'saude') { const r = await um(env, "SELECT count(*) n, sum(status IN ('na_fila','preparando','analisando')) f FROM lotes WHERE arquivado=0"); return json({ ok: true, lotes: r.n, na_fila: r.f || 0, em: new Date().toISOString() }); }
  if (p[0] === 'proc') return proc(req, env, p);
  if (p[0] === 'entrar' && m === 'POST') {
    const b = await req.json().catch(() => ({}));
    const u = txt(b.usuario, 80).toLowerCase().replace(/@yamb\.com\.br$/, '');
    const quem = Object.keys(EQUIPE).find((k) => EQUIPE[k].login === u || k === u);
    const certo = quem && (await sha(EQUIPE[quem].login + '|' + String(b.senha || ''))) === EQUIPE[quem].hash;
    if (!certo) { await new Promise((r) => setTimeout(r, 600)); return erro('Usuário ou senha incorretos.', 401); }
    if (!GESTAO.includes(quem)) return erro('Esta área é só da direção (Gabriel, Yasmim e Vitória).', 403);
    return json({ quem, nome: EQUIPE[quem].nome }, 200, { 'set-cookie': cookie(await criaSessao(env, quem), SESSAO_DIAS) });
  }
  if (p[0] === 'sair') return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });

  const quem = await leSessao(env, req);
  if (!quem) return erro('Entre com seu usuário do interno.', 401);
  if (m !== 'GET' && req.headers.get('x-v') !== '1') return erro('pedido recusado', 403);
  const corpo = m === 'POST' || m === 'PATCH' ? await req.json().catch(() => ({})) : null;

  const tz = env.TRELLO_KEY ? null : await trelloSalvo(env);
  if (tz) env = { ...env, TRELLO_KEY: tz.key, TRELLO_TOKEN: tz.token };
  if (p[0] === 'eu') return json({ quem, nome: EQUIPE[quem].nome, foto: EQUIPE[quem].foto, trello: trelloLigado(env), trello_conta: tz ? tz.conta : null, trello_fixo: !tz && trelloLigado(env) });
  if (p[0] === 'trello' && m === 'POST') { // colar a chave e o token do Trello pelo site
    const key = txt(corpo.key, 100), token = txt(corpo.token, 300);
    if (!/^[0-9a-f]{32}$/i.test(key)) return erro('A chave de API do Trello tem 32 letras e números. Confira se copiou a "Chave de API" (não o "Segredo").');
    if (!/^[A-Za-z0-9]{40,}$/.test(token)) return erro('O token parece incompleto. Copie o token inteiro que o Trello mostrou depois de clicar em Permitir.');
    const c = await trelloConta(key, token);
    if (!c) return erro('O Trello não aceitou essa chave com esse token. Gere o token de novo com o botão "Gerar token" e cole aqui.');
    const conta = c.fullName ? c.fullName + ' (@' + c.username + ')' : '@' + c.username;
    await env.DB.batch([env.DB.prepare("INSERT INTO config (chave, valor, atualizado_em, atualizado_por) VALUES ('trello', ?, ?, ?) ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor, atualizado_em=excluded.atualizado_em, atualizado_por=excluded.atualizado_por")
      .bind(await cifra(env, JSON.stringify({ key, token, conta })), agora(), quem)]);
    return json({ ok: true, conta });
  }
  if (p[0] === 'trello' && m === 'DELETE') { await roda(env, "DELETE FROM config WHERE chave='trello'"); return json({ ok: true }); }

  if (p[0] === 'lotes' && !p[1] && m === 'GET') {
    return json(await todos(env, `SELECT l.*, (SELECT count(*) FROM itens i WHERE i.lote_id=l.id AND i.tipo='V' AND i.fora=0) AS videos, (SELECT count(*) FROM itens i WHERE i.lote_id=l.id AND i.tipo='A' AND i.fora=0) AS audios, (SELECT count(*) FROM itens i WHERE i.lote_id=l.id AND i.tipo='F' AND i.fora=0) AS fotos,
      (SELECT count(*) FROM sugestoes s WHERE s.lote_id=l.id) AS conteudos, (SELECT count(*) FROM itens i WHERE i.lote_id=l.id AND i.sugestao_id IS NULL AND i.fora=0) AS soltos
      FROM lotes l WHERE l.arquivado=0 ORDER BY l.criado_em DESC LIMIT 100`));
  }
  if (p[0] === 'clientes' && m === 'GET') return json(await clientesInterno(env));
  if (p[0] === 'lotes' && !p[1] && m === 'POST') { const r = await novoLote(env, txt(corpo.url, 500), quem, txt(corpo.cliente, 80).toUpperCase()); return r.erro ? erro(r.erro) : json(r); }
  if (p[0] === 'lotes' && p[1] && !p[2] && m === 'GET') { const d = await loteCompleto(env, p[1]); return d ? json(d) : erro('Lote não encontrado.', 404); }
  if (p[0] === 'lotes' && p[1] && p[2] === 'audios' && m === 'POST') { // áudios gravados à parte, depois do álbum
    const l = await um(env, 'SELECT * FROM lotes WHERE id=?', p[1]); if (!l) return erro('Lote não encontrado.', 404);
    const r = await novosAudios(env, l, txt(corpo.url, 500), quem); return r.erro ? erro(r.erro) : json(r);
  }
  if (p[0] === 'lotes' && p[1] && !p[2] && m === 'PATCH') {
    const l = await um(env, 'SELECT * FROM lotes WHERE id=?', p[1]); if (!l) return erro('Lote não encontrado.', 404);
    if (corpo.acao === 'cliente') { // troca o cliente do álbum (e dos conteúdos que ainda não foram ao Trello)
      const c = txt(corpo.cliente, 80).toUpperCase(); if (!(await clientesInterno(env)).some((x) => x.nome === c)) return erro('Escolha um cliente da lista do interno.');
      await env.DB.batch([env.DB.prepare('UPDATE lotes SET cliente=?, atualizado_em=? WHERE id=?').bind(c, agora(), l.id),
        env.DB.prepare("UPDATE sugestoes SET cliente=? WHERE lote_id=? AND status NOT IN ('enviada','enviando')").bind(c, l.id), hist(env, l.id, quem, 'definiu o cliente: ' + c)]);
      return json({ ok: true });
    }
    if (corpo.acao === 'arquivar') { await env.DB.batch([env.DB.prepare('UPDATE lotes SET arquivado=1, atualizado_em=? WHERE id=?').bind(agora(), l.id), hist(env, l.id, quem, 'arquivou o lote')]); return json({ ok: true }); }
    if (corpo.acao === 'continuar') { // depois de um erro: o Mac só refaz o que faltou (vídeos já baixados e ouvidos ficam)
      if (l.status !== 'erro') return erro('Este álbum não está com erro.');
      await env.DB.batch([env.DB.prepare("UPDATE lotes SET status='preparando', etapa='Continuando de onde parou', erro=NULL, atualizado_em=? WHERE id=?").bind(agora(), l.id), hist(env, l.id, quem, 'pediu para continuar de onde parou')]);
      return json({ ok: true });
    }
    if (corpo.acao === 'refazer' && (await um(env, "SELECT id FROM sugestoes WHERE lote_id=? AND status='enviada'", l.id))) return erro('Há cards deste álbum no Trello. Desfaça o envio antes de mandar o agente assistir de novo.');
    if (corpo.acao === 'refazer') { // manda o agente assistir de novo (apaga as sugestões, mantém as falas já transcritas)
      await env.DB.batch([env.DB.prepare('DELETE FROM sugestoes WHERE lote_id=?').bind(l.id), env.DB.prepare('UPDATE itens SET sugestao_id=NULL, papel=NULL, descricao=NULL WHERE lote_id=?').bind(l.id),
        env.DB.prepare("UPDATE lotes SET status='na_fila', etapa=NULL, erro=NULL, atualizado_em=? WHERE id=?").bind(agora(), l.id), hist(env, l.id, quem, 'pediu para o agente assistir de novo')]);
      return json({ ok: true });
    }
    return erro('Ação desconhecida.');
  }

  /* Procurar de novo no planejamento (cada conteúdo): cards em aberto do quadro do cliente, os mais parecidos primeiro.
     Sem Claude: compara as palavras do título, do resumo e das falas com o nome e o roteiro de cada card. */
  if (p[0] === 'sugestoes' && p[1] && p[2] === 'procurar' && m === 'GET') {
    const s = await um(env, 'SELECT * FROM sugestoes WHERE id=?', p[1]); if (!s) return erro('Conteúdo não encontrado.', 404);
    if (!trelloLigado(env)) return erro('O Trello ainda não está conectado ao site.');
    const l = await um(env, 'SELECT * FROM lotes WHERE id=?', s.lote_id);
    const pl = await planejamento(env, s.cliente || l.cliente || l.titulo);
    if (!pl.quadro) return json({ quadro: null, quadros: pl.quadros || [] });
    const falas = (await todos(env, 'SELECT fala FROM itens WHERE sugestao_id=? AND fora=0', s.id)).map((x) => x.fala || '').join(' ');
    const ws = (x) => new Set(String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !PALAVRA_VAZIA.has(w)));
    const tit = ws(s.titulo), tudo = ws([s.titulo, s.resumo, falas].join(' '));
    const cards = pl.cards.map((c) => {
      const nome = ws((partesCard(c.nome) || { titulo: c.nome }).titulo), rot = ws(c.roteiro);
      let nota = 0;
      nome.forEach((w) => { if (tit.has(w)) nota += 3; else if (tudo.has(w)) nota += 2; });
      rot.forEach((w) => { if (tudo.has(w)) nota += 1; });
      return { nome: c.nome, lista: c.lista, entrega: c.entrega, ja_tem_link: c.ja_tem_link, nota };
    }).sort((a, b) => b.nota - a.nota || String(a.nome).localeCompare(String(b.nome)));
    return json({ quadro: pl.quadro, cards });
  }
  if (p[0] === 'sugestoes' && p[1] && m === 'PATCH') {
    const s = await um(env, 'SELECT * FROM sugestoes WHERE id=?', p[1]); if (!s) return erro('Conteúdo não encontrado.', 404);
    if (['enviada', 'enviando'].includes(s.status)) return erro('Este card já está no Trello. Use "Desfazer envio" antes de mudar.');
    // escolheu um card do planejamento: a data e o título vêm dele (dá para trocar depois)
    const ct = 'card_trello' in corpo ? txt(corpo.card_trello, 300) || null : s.card_trello, pc = ct !== s.card_trello ? partesCard(ct) : null;
    if (pc) { if (!('data' in corpo)) corpo.data = pc.data; if (!('titulo' in corpo)) corpo.titulo = pc.titulo; }
    const d = 'data' in corpo ? txt(corpo.data, 5) : s.data;
    if (d && !/^\d{2}\/\d{2}$/.test(d)) return erro('Data no formato DD/MM.');
    const n = {
      titulo: 'titulo' in corpo ? txt(corpo.titulo, 160).toUpperCase() : s.titulo,
      cliente: 'cliente' in corpo ? txt(corpo.cliente, 80).toUpperCase() || null : s.cliente,
      formato: 'formato' in corpo ? (FORMATOS.includes(corpo.formato) ? corpo.formato : null) : s.formato,
      social: 'social' in corpo ? txt(corpo.social, 80) || null : s.social,
      resumo: 'resumo' in corpo ? txt(corpo.resumo, 1200) || null : s.resumo,
      status: 'status' in corpo ? (['sugerida', 'descartada'].includes(corpo.status) ? corpo.status : s.status) : s.status,
      data: d || null,
      card_trello: ct,
    };
    const mud = Object.keys(n).filter((k) => n[k] !== s[k]);
    if (!mud.length) return json({ ok: true });
    await env.DB.batch([env.DB.prepare('UPDATE sugestoes SET titulo=?, cliente=?, formato=?, social=?, status=?, data=?, resumo=?, card_trello=?, atualizado_em=?, atualizado_por=? WHERE id=?')
      .bind(n.titulo, n.cliente, n.formato, n.social, n.status, n.data, n.resumo, n.card_trello, agora(), quem, s.id),
      hist(env, s.lote_id, quem, (n.status !== s.status ? (n.status === 'aprovada' ? 'aprovou' : n.status === 'descartada' ? 'descartou' : 'reabriu') : 'mudou ' + mud.join(', ') + ' de') + ' "' + (n.titulo || 'sem título') + '"')]);
    return json({ ok: true });
  }
  /* ---------- Fase 2: enviar ao Trello (só com aprovação de alguém da direção) ---------- */
  if (p[0] === 'sugestoes' && p[1] && p[2] === 'enviar' && m === 'POST') {
    const s = await um(env, 'SELECT * FROM sugestoes WHERE id=?', p[1]); if (!s) return erro('Conteúdo não encontrado.', 404);
    if (s.status === 'enviada') return json({ ok: true, url: s.trello_url });
    if (!trelloLigado(env)) return erro('O Trello ainda não está conectado ao site.');
    const l = await um(env, 'SELECT * FROM lotes WHERE id=?', s.lote_id);
    const nome = txt(corpo.nome, 300), desc = txt(corpo.desc, 15000), formato = FORMATOS.includes(corpo.formato) ? corpo.formato : null;
    const membros = (Array.isArray(corpo.membros) ? corpo.membros : []).map((x) => txt(x, 80)).filter(Boolean).slice(0, 6);
    // o que vai para o Trello tem de ser exatamente o que foi conferido: data, título e links deste álbum
    if (!s.data || !nome.startsWith(s.data + ' ') || !nome.endsWith(s.titulo || '')) return erro('Digite a data antes de aprovar.');
    const pri = (/^LINK PARA EDITAR - (\S+)/.exec(desc) || [])[1], ids = await todos(env, 'SELECT id, fonte FROM itens WHERE lote_id=?', l.id);
    if (!pri || !ids.some((x) => linkItem(l, x) === pri)) return erro('A descrição não bate com este álbum.');
    if (!s.cliente) return erro('Diga o cliente antes de aprovar.');
    if (!formato) return erro('Escolha o formato.');
    // trava: se duas pessoas aprovarem ao mesmo tempo, só um card é criado
    const trava = await env.DB.prepare("UPDATE sugestoes SET status='enviando', atualizado_em=?, atualizado_por=? WHERE id=? AND (status IN ('sugerida','aprovada') OR (status='enviando' AND atualizado_em<?))").bind(agora(), quem, s.id, agora() - 120000).run();
    if (!trava.meta.changes) return erro('Este conteúdo já está sendo enviado. Espere um pouco e atualize a página.', 409);
    try {
      const r = await enviaCard(env, { cliente: s.cliente, nome, desc, formato, membros, card_trello: s.card_trello });
      await env.DB.batch([env.DB.prepare("UPDATE sugestoes SET status='enviada', formato=?, envio_nome=?, envio_desc=?, envio_membros=?, envio_erro=?, trello_id=?, trello_url=?, trello_novo=?, desc_anterior=?, enviado_em=?, enviado_por=?, atualizado_em=?, atualizado_por=? WHERE id=?")
        .bind(formato, nome, desc, JSON.stringify(membros), r.avisos.length ? 'Atenção: ' + r.avisos.join('; ') + '.' : null, r.id, r.url, r.novo ? 1 : 0, r.desc_anterior, agora(), quem, agora(), quem, s.id),
        hist(env, s.lote_id, quem, (r.novo ? 'enviou ao Trello (' + r.quadro + ' · ' + r.lista + ')' : 'colocou o link no card existente de ' + r.quadro) + ' "' + nome + '"')]);
      // áudios gravados à parte também vão como anexo do card (a linha ÁUDIO já está na descrição)
      const auds = await todos(env, "SELECT id, ordem, nome, fonte FROM itens WHERE sugestao_id=? AND tipo='A' AND fora=0 AND coalesce(papel,'')<>'falso' ORDER BY ordem", s.id), ax = [];
      for (const a of auds) { try { ax.push((await anexa(env, r.id, linkItem(l, a), a.nome || 'Áudio nº ' + a.ordem)).id); } catch (e) { r.avisos.push('o áudio nº ' + a.ordem + ' não entrou como anexo'); } }
      if (ax.length) await roda(env, 'UPDATE sugestoes SET anexos=? WHERE id=?', JSON.stringify(ax), s.id);
      return json({ ok: true, url: r.url, avisos: r.avisos });
    } catch (e) {
      await roda(env, "UPDATE sugestoes SET status='aprovada', envio_erro=?, atualizado_em=?, atualizado_por=? WHERE id=?", txt(e.message, 400), agora(), quem, s.id);
      return erro('Não consegui enviar: ' + e.message, 502);
    }
  }
  if (p[0] === 'sugestoes' && p[1] && p[2] === 'desfazer' && m === 'POST') {
    const s = await um(env, 'SELECT * FROM sugestoes WHERE id=?', p[1]); if (!s) return erro('Conteúdo não encontrado.', 404);
    const r = await desfaz(env, s, quem); return r ? erro(r, 502) : json({ ok: true });
  }
  if (p[0] === 'lotes' && p[1] && p[2] === 'desfazer' && m === 'POST') { // desfazer lote: tira do Trello tudo o que este álbum enviou
    const ss = await todos(env, "SELECT * FROM sugestoes WHERE lote_id=? AND status='enviada'", p[1]), falhas = [];
    for (const s of ss) { const r = await desfaz(env, s, quem); if (r) falhas.push(s.envio_nome + ': ' + r); }
    await roda(env, 'INSERT INTO historico (lote_id, quem, acao, em) VALUES (?,?,?,?)', p[1], quem, 'desfez o lote no Trello (' + (ss.length - falhas.length) + ' de ' + ss.length + ')', agora());
    return falhas.length ? erro('Alguns não deu para desfazer: ' + falhas.join(' · '), 502) : json({ ok: true, desfeitos: ss.length });
  }
  if (p[0] === 'sugestoes' && !p[1] && m === 'POST') { // conteúdo novo, criado na conferência
    const l = await um(env, 'SELECT * FROM lotes WHERE id=?', txt(corpo.lote_id, 40)); if (!l) return erro('Lote não encontrado.', 404);
    const mx = await um(env, 'SELECT max(ordem) o FROM sugestoes WHERE lote_id=?', l.id), id = novoId();
    await env.DB.batch([env.DB.prepare("INSERT INTO sugestoes (id, lote_id, ordem, titulo, certeza, motivo, atualizado_em, atualizado_por) VALUES (?,?,?,?, 'alta', 'Criado na conferência.', ?, ?)")
      .bind(id, l.id, ((mx && mx.o) || 0) + 1, txt(corpo.titulo, 160).toUpperCase() || 'NOVO CONTEÚDO', agora(), quem), hist(env, l.id, quem, 'criou um conteúdo na conferência')]);
    return json({ id });
  }
  if (p[0] === 'itens' && p[1] && p[2] && m === 'PATCH') { // mover item: /api/itens/<lote>/<item>
    const x = await um(env, 'SELECT * FROM itens WHERE lote_id=? AND id=?', p[1], p[2]); if (!x) return erro('Item não encontrado.', 404);
    if ('fora' in corpo) { // o X: tira (ou devolve) o item do álbum
      const o = x.sugestao_id ? await um(env, 'SELECT status FROM sugestoes WHERE id=?', x.sugestao_id) : null;
      if (o && ['enviada', 'enviando'].includes(o.status)) return erro('Esse item está num card que já foi ao Trello. Use "Desfazer envio" antes.');
      await env.DB.batch([env.DB.prepare('UPDATE itens SET fora=?, sugestao_id=NULL, papel=NULL WHERE lote_id=? AND id=?').bind(corpo.fora ? 1 : 0, p[1], p[2]),
        hist(env, p[1], quem, (corpo.fora ? 'tirou' : 'devolveu') + ' o item ' + x.ordem)]);
      return json({ ok: true });
    }
    if (x.fora) return erro('Esse item foi tirado do álbum. Devolva antes de mover.');
    const sid = corpo.sugestao_id ? txt(corpo.sugestao_id, 40) : null;
    const destino = sid ? await um(env, 'SELECT id, status FROM sugestoes WHERE id=? AND lote_id=?', sid, p[1]) : null;
    if (sid && !destino) return erro('Conteúdo não encontrado.', 404);
    const origem = x.sugestao_id ? await um(env, 'SELECT status FROM sugestoes WHERE id=?', x.sugestao_id) : null;
    const audioNoEnviado = x.tipo === 'A' && destino && destino.status === 'enviada' && !(origem && ['enviada', 'enviando'].includes(origem.status)); // áudio que chegou depois: vai direto para o card
    if (!audioNoEnviado && [destino, origem].some((q) => q && ['enviada', 'enviando'].includes(q.status))) return erro('Esse conteúdo já está no Trello. Use "Desfazer envio" antes de mexer nos itens.');
    if (audioNoEnviado) {
      const l = await um(env, 'SELECT * FROM lotes WHERE id=?', p[1]), s = await um(env, 'SELECT * FROM sugestoes WHERE id=?', sid);
      const e = await audioNoCard(env, l, s, x, quem); if (e) return erro('Não consegui pôr o áudio no card do Trello: ' + e, 502);
      await roda(env, "UPDATE itens SET sugestao_id=?, papel='audio' WHERE lote_id=? AND id=?", sid, p[1], p[2]);
      return json({ ok: true, trello: true });
    }
    const papel = sid ? (PAPEIS.includes(corpo.papel) ? corpo.papel : x.tipo === 'F' ? 'foto' : x.tipo === 'A' ? 'audio' : 'apoio') : null;
    await env.DB.batch([env.DB.prepare('UPDATE itens SET sugestao_id=?, papel=? WHERE lote_id=? AND id=?').bind(sid, papel, p[1], p[2]),
      hist(env, p[1], quem, 'moveu o item ' + x.ordem + (sid ? '' : ' para "precisa de vocês"'))]);
    return json({ ok: true });
  }
  return erro('Não encontrado.', 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await api(req, env, url); } catch (e) { return erro('Erro no servidor: ' + (e && e.message ? e.message : e), 500); }
    }
    return env.ASSETS.fetch(req);
  },
};
