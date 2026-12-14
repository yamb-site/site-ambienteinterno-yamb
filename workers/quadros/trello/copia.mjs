#!/usr/bin/env node
/* Cópia do Trello para os Quadros.
   Lê os dados brutos do Trello (baixados pelo conector do Trello, uma pasta por quadro) e manda para
   POST /api/importar-trello em pedaços pequenos. Pode rodar quantas vezes quiser: atualiza, não duplica.

   Uso:  node trello/copia.mjs <pasta-dos-dados> --url http://127.0.0.1:8788 --token-arquivo <arquivo> [--quadro <id>] [--simular] [--forcar]
   --forcar: reescreve os cards copiados mesmo se a equipe mexeu neles aqui depois (use só para corrigir a cópia)

   Cada pasta <pasta-dos-dados>/<id do quadro no Trello>/ tem:
     quadro.json   { "name": "...", "url": "..." }
     listas.json   resposta de trelloReadList list_by_board (todas as páginas juntas)
     etiquetas.json resposta de trelloReadBoard list_labels
     cards.json    resposta de trelloReadCard list_by_board (filter=open)
     comentarios.json  resposta de trelloReadBoard list_activity type=COMMENT
     anexos.json   { "<id do card>": [ {name, url}, ... ] }   (opcional)
   Nada de senha ou token vai para a tela: o token é lido do arquivo indicado. */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2), opt = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };
const PASTA = args[0], URL_BASE = opt('--url') || 'http://127.0.0.1:8788', SIMULAR = args.includes('--simular'), FORCAR = args.includes('--forcar'), SO = opt('--quadro');
const MAPA = JSON.parse(fs.readFileSync(new URL('./mapa.json', import.meta.url), 'utf8'));
const DESDE = MAPA.desde; // "2026-12-01": só entra o que é desse mês para frente
const TOKEN = SIMULAR ? '' : fs.readFileSync(opt('--token-arquivo'), 'utf8').trim();

const le = (d, f, vazio) => { try { return JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')); } catch (e) { return vazio; } };
// várias páginas: cards.json, cards-2.json, cards-3.json... (o mesmo para listas e comentarios)
const paginas = (d, base) => fs.readdirSync(d).filter((f) => new RegExp('^' + base + '(-\\d+)?\\.json$').test(f)).map((f) => le(d, f, null)).filter(Boolean);
const oid = (ari) => String(ari || '').split('/').pop();
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const membro = (nome) => MAPA.membros[semAcento(nome)] || null;
// links do Trello vêm como [url](url "smartCard-inline"): fica só a url
// e as marcas de negrito/título do Trello (**x**, __x__, # x) somem, porque os Quadros mostram texto simples
const limpa = (s) => String(s || '').replace(/\[([^\]]+)\]\((https?:[^)\s]+)(?:\s+"[^"]*")?\)/g, (m, t, u) => (t === u ? u : t + ' (' + u + ')'))
  .replace(/\*\*|__/g, '').replace(/^#{1,6}\s+/gm, '').replace(/\n{3,}/g, '\n\n');

const COR = { green: '#4BCE97', yellow: '#F5CD47', orange: '#FEA362', red: '#F87168', purple: '#9F8FEF', blue: '#579DFF', sky: '#6CC3E0', lime: '#94C748', pink: '#E774BB', black: '#8590A2',
  green_light: '#BAF3DB', yellow_light: '#F8E6A0', orange_light: '#FEDEC8', red_light: '#FFD5D2', purple_light: '#DFD8FD', blue_light: '#CCE0FF', sky_light: '#C6EDFB', lime_light: '#D3F1A7', pink_light: '#FDD0EC', black_light: '#DCDFE4',
  green_dark: '#1F845A', yellow_dark: '#946F00', orange_dark: '#C25100', red_dark: '#C9372C', purple_dark: '#6E5DC6', blue_dark: '#0C66E4', sky_dark: '#227D9B', lime_dark: '#5B7F24', pink_dark: '#AE4787', black_dark: '#626F86' };
const FINALIZA = /finaliz|publicad|conclu|entregue|^feito|^pronto/i;

// "17/12 QUI - ..." -> 2026-12-17 (ano mais perto da última mudança do card)
function dataDoTitulo(titulo, ref) {
  const m = /^\s*(\d{1,2})\s*\/\s*(\d{1,2})(?!\s*\/\s*\d)/.exec(titulo || '');
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[1] < 1 || +m[1] > 31) return null;
  const r = new Date(ref || Date.now()), anos = [r.getUTCFullYear() - 1, r.getUTCFullYear(), r.getUTCFullYear() + 1];
  const cand = anos.map((a) => `${a}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
  return cand.sort((a, b) => Math.abs(new Date(a) - r) - Math.abs(new Date(b) - r))[0];
}
const diaBr = (iso) => (iso ? new Date(new Date(iso).getTime() - 3 * 36e5).toISOString().slice(0, 10) : null); // horário de Aracaju

function cardsDe(bruto) {
  if (bruto && bruto.cards && bruto.cards.nodes) return bruto.cards.nodes;
  if (bruto && bruto.lists) return bruto.lists.flatMap((l) => (l.cards || []).map((c) => ({ ...c, list: c.list || { id: l.id, name: l.name } })));
  return Array.isArray(bruto) ? bruto : [];
}

function monta(dir) {
  const id = path.basename(dir), cfg = MAPA.quadros[id];
  if (!cfg || cfg.pular) return { id, pulado: cfg ? cfg.pular : 'fora do mapa' };
  const info = le(dir, 'quadro.json', {});
  const listas = paginas(dir, 'listas').flatMap((p) => p.lists || []).sort((a, b) => a.position - b.position);
  const etqs = paginas(dir, 'etiquetas').flatMap((p) => p.labels || []);
  const comsBrutos = paginas(dir, 'comentarios').flatMap((c) => (Array.isArray(c) ? c : c.activities || []));
  const anexos = le(dir, 'anexos.json', {});
  const pulados = { senha: 0, antigos: 0 };

  const cards = [];
  const vistos = new Set();
  for (let c of paginas(dir, 'cards').flatMap(cardsDe)) {
    if (vistos.has(c.id)) continue; vistos.add(c.id);
    if (c.closed) continue;
    const cid = oid(c.id), titulo = (c.name || '').trim();
    // senha fica no cofre, não nos Quadros: card com senha no título não vem; linha com senha na descrição é trocada por um aviso
    if (/senha|password|\[REDIGIDA\]/i.test(titulo)) { pulados.senha++; continue; }
    if (/senha|password/i.test(c.desc || '')) { pulados.linhas = (pulados.linhas || 0) + 1; c = { ...c, desc: c.desc.split('\n').map((l) => (/senha|password/i.test(l) ? '[linha com senha removida — guarde no cofre.yamb.com.br]' : l)).join('\n') }; }
    const doTitulo = dataDoTitulo(titulo, c.lastActivityAt), prazo = diaBr(c.due) || doTitulo;
    const recente = (c.lastActivityAt || '') >= DESDE || (prazo || '') >= DESDE;
    if (!recente) { pulados.antigos++; continue; }
    const anx = (anexos[cid] || []).filter((a) => a.url && !a.isMalicious);
    const desc = [limpa(c.desc).trim(),
      anx.length ? '📎 Anexos (do Trello):\n' + anx.map((a) => '- ' + (a.name || a.fileName || 'anexo') + ' — ' + a.url).join('\n') : '',
      c.url ? 'Card original no Trello: ' + c.url : ''].filter(Boolean).join('\n\n');
    const checklist = (c.checklists || []).flatMap((l) => (l.checkItems || l.items || []).map((i) => ({ id: 't' + oid(i.id), t: ((c.checklists.length > 1 ? (l.name || '') + ': ' : '') + (i.name || '')).trim(), ok: i.state === 'complete' || i.state === 'COMPLETE' || i.complete === true })));
    cards.push({ id: 't' + cid, coluna_id: 't' + oid(c.list && c.list.id), titulo: limpa(titulo), descricao: desc, prazo,
      responsaveis: [...new Set((c.members || []).map((m) => membro(m.fullName)).filter(Boolean))], etiquetas: (c.labels || []).map((l) => 't' + (l.id ? oid(l.id) : ((etqs.find((e) => e.name === l.name && e.color === l.color) || {}).objectId || ''))).filter((x) => x.length > 1), checklist,
      criado_em: parseInt(cid.slice(0, 8), 16) * 1000, atualizado_em: Date.parse(c.lastActivityAt) || Date.now(), arquivado: false });
  }
  const ordemNaLista = {};
  cards.forEach((c) => { ordemNaLista[c.coluna_id] = (ordemNaLista[c.coluna_id] || 0) + 1; c.ordem = ordemNaLista[c.coluna_id]; });

  const usadas = new Set(cards.flatMap((c) => c.etiquetas));
  const etiquetas = etqs.filter((e) => usadas.has('t' + e.objectId)).map((e) => ({ id: 't' + e.objectId, nome: e.name || e.color, cor: COR[e.color] || '#F5C86F' }));
  // só as listas que têm card copiado; a ordem segue a posição no Trello, então uma lista que ganhar card depois entra no lugar certo
  const comCard = new Set(cards.map((c) => c.coluna_id));
  const colunas = listas.map((l, k) => ({ id: 't' + l.objectId, nome: l.name, ordem: 100 + k, finaliza: FINALIZA.test(l.name) })).filter((k) => comCard.has(k.id));
  const ids = new Set(cards.map((c) => c.id));
  const comentarios = comsBrutos.map((a) => ({ id: 't' + oid(a.id), card_id: 't' + oid(a.card && (a.card.id || a.card)), quem: membro(a.creator && a.creator.fullName) || (a.creator && a.creator.fullName) || 'Trello', texto: limpa(a.commentText), em: Date.parse(a.date) }))
    .filter((m) => ids.has(m.card_id) && m.texto);
  const quadro = { trello_id: id, tipo: cfg.tipo, cliente: cfg.cliente || null, nome: cfg.nome || cfg.cliente || info.name };
  return { id, quadro, colunas, etiquetas, cards, comentarios, pulados, nomeTrello: info.name };
}

async function manda(corpo) {
  const r = await fetch(URL_BASE + '/api/importar-trello', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + TOKEN }, body: JSON.stringify(corpo) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) throw new Error('falhou (' + r.status + '): ' + (j.erro || JSON.stringify(j)));
  return j;
}

const pastas = fs.readdirSync(PASTA).filter((d) => /^[0-9a-f]{24}$/.test(d) && (!SO || d === SO)).map((d) => path.join(PASTA, d));
const resumo = [];
for (const dir of pastas) {
  const b = monta(dir);
  if (b.pulado) { resumo.push({ quadro: b.id, pulado: b.pulado }); continue; }
  const linha = { quadro: b.quadro.nome, trello: b.nomeTrello, colunas: b.colunas.length, etiquetas: b.etiquetas.length, cards: b.cards.length, comentarios: b.comentarios.length, pulados_senha: b.pulados.senha, senha_tirada: b.pulados.linhas || 0, pulados_antigos: b.pulados.antigos };
  if (!SIMULAR && b.cards.length) { // sem card de dezembro: não mexe no quadro (nem cria um vazio)
    const r0 = await manda({ quadro: b.quadro, colunas: b.colunas, etiquetas: b.etiquetas, limparPadrao: true });
    linha.quadro_id = r0.quadro_id; linha.novo = r0.novo;
    // pedaços de até ~40 comandos (cada card = 2, cada comentário = 1)
    let pedaco = { cards: [], comentarios: [] }, custo = 0;
    const envia = async () => { if (pedaco.cards.length) await manda({ quadro: b.quadro, forcar: FORCAR, ...pedaco }); pedaco = { cards: [], comentarios: [] }; custo = 0; };
    for (const c of b.cards) {
      const coms = b.comentarios.filter((m) => m.card_id === c.id), n = 2 + coms.length;
      if (custo + n > 40) await envia();
      pedaco.cards.push(c); pedaco.comentarios.push(...coms); custo += n;
    }
    await envia();
  }
  resumo.push(linha);
}
console.table(resumo);
