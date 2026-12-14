/* Regras da cópia Trello → Quadros, usadas pelo Worker (avisos em tempo real) e pelo trello/copia.mjs (cópia em lote).
   Card copiado tem id "t" + id do Trello; o mesmo vale para colunas, etiquetas e comentários. */
import MAPA from '../trello/mapa.json' with { type: 'json' };

export { MAPA };
export const DESDE = MAPA.desde; // só entra o que é desse dia para frente
export const oid = (ari) => String(ari || '').split('/').pop();
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
export const membro = (nome) => MAPA.membros[semAcento(nome)] || null;
export const quadroDoTrello = (boardId) => { const c = MAPA.quadros[boardId]; return c && !c.pular ? { trello_id: boardId, tipo: c.tipo, cliente: c.cliente || null, nome: c.nome || c.cliente } : null; };

// links do Trello vêm como [url](url "smartCard-inline"): fica só a url; marcas de negrito/título (**x**, __x__, # x) somem
export const limpa = (s) => String(s || '').replace(/\[([^\]]+)\]\((https?:[^)\s]+)(?:\s+"[^"]*")?\)/g, (m, t, u) => (t === u ? u : t + ' (' + u + ')'))
  .replace(/\*\*|__/g, '').replace(/^#{1,6}\s+/gm, '').replace(/\n{3,}/g, '\n\n');

export const COR = { green: '#4BCE97', yellow: '#F5CD47', orange: '#FEA362', red: '#F87168', purple: '#9F8FEF', blue: '#579DFF', sky: '#6CC3E0', lime: '#94C748', pink: '#E774BB', black: '#8590A2',
  green_light: '#BAF3DB', yellow_light: '#F8E6A0', orange_light: '#FEDEC8', red_light: '#FFD5D2', purple_light: '#DFD8FD', blue_light: '#CCE0FF', sky_light: '#C6EDFB', lime_light: '#D3F1A7', pink_light: '#FDD0EC', black_light: '#DCDFE4',
  green_dark: '#1F845A', yellow_dark: '#946F00', orange_dark: '#C25100', red_dark: '#C9372C', purple_dark: '#6E5DC6', blue_dark: '#0C66E4', sky_dark: '#227D9B', lime_dark: '#5B7F24', pink_dark: '#AE4787', black_dark: '#626F86' };
export const corDe = (c) => COR[c] || '#F5C86F';
export const FINALIZA = /finaliz|publicad|conclu|entregue|^feito|^pronto/i;
export const coluna = (listaId, nome, k) => ({ id: 't' + listaId, nome, ordem: 100 + k, finaliza: FINALIZA.test(nome || '') });

// "17/12 QUI - ..." -> 2026-12-17 (ano mais perto da última mudança do card)
export function dataDoTitulo(titulo, ref) {
  const m = /^\s*(\d{1,2})\s*\/\s*(\d{1,2})(?!\s*\/\s*\d)/.exec(titulo || '');
  if (!m || +m[2] < 1 || +m[2] > 12 || +m[1] < 1 || +m[1] > 31) return null;
  const r = new Date(ref || Date.now()), anos = [r.getUTCFullYear() - 1, r.getUTCFullYear(), r.getUTCFullYear() + 1];
  const cand = anos.map((a) => `${a}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`);
  return cand.sort((a, b) => Math.abs(new Date(a) - r) - Math.abs(new Date(b) - r))[0];
}
export const diaBr = (iso) => (iso ? new Date(new Date(iso).getTime() - 3 * 36e5).toISOString().slice(0, 10) : null); // horário de Aracaju

const SENHA = /senha|password/i;
/* Card do Trello (formato do conector: name, desc, list{id}, labels[{id|name,color}], members[{fullName}], checklists, lastActivityAt, due, url)
   -> card dos Quadros, ou { pular: motivo }. etqs = etiquetas do quadro (para achar etiqueta sem id); anexos = [{name,url}]. */
export function converteCard(c, { etqs = [], anexos = [], ignorarData = false } = {}) {
  const cid = oid(c.id), titulo = (c.name || '').trim();
  if (SENHA.test(titulo) || /\[REDIGIDA\]/.test(titulo)) return { pular: 'senha' }; // senha fica no cofre, não nos Quadros
  let desc = c.desc || '', tirouSenha = false;
  if (SENHA.test(desc)) { tirouSenha = true; desc = desc.split('\n').map((l) => (SENHA.test(l) ? '[linha com senha removida — guarde no cofre.yamb.com.br]' : l)).join('\n'); }
  const prazo = diaBr(c.due) || dataDoTitulo(titulo, c.lastActivityAt);
  if (!ignorarData && !((c.lastActivityAt || '') >= DESDE || (prazo || '') >= DESDE)) return { pular: 'antigo' };
  const anx = anexos.filter((a) => a.url && !a.isMalicious);
  const descricao = [limpa(desc).trim(),
    anx.length ? '📎 Anexos (do Trello):\n' + anx.map((a) => '- ' + (a.name || a.fileName || 'anexo') + ' — ' + a.url).join('\n') : '',
    c.url ? 'Card original no Trello: ' + c.url : ''].filter(Boolean).join('\n\n');
  const listas = c.checklists || [];
  const checklist = listas.flatMap((l) => (l.checkItems || l.items || []).map((i) => ({ id: 't' + oid(i.id), t: ((listas.length > 1 ? (l.name || '') + ': ' : '') + (i.name || '')).trim(), ok: i.state === 'complete' || i.state === 'COMPLETE' || i.complete === true })));
  const etiquetas = (c.labels || []).map((l) => 't' + (l.id ? oid(l.id) : ((etqs.find((e) => e.name === l.name && e.color === l.color) || {}).objectId || ''))).filter((x) => x.length > 1);
  return { tirouSenha, card: { id: 't' + cid, coluna_id: 't' + oid(c.list && c.list.id), titulo: limpa(titulo), descricao, prazo,
    responsaveis: [...new Set((c.members || []).map((m) => membro(m.fullName)).filter(Boolean))], etiquetas, checklist,
    criado_em: parseInt(cid.slice(0, 8), 16) * 1000, atualizado_em: Date.parse(c.lastActivityAt) || Date.now(), arquivado: !!c.closed } };
}
export const comentario = (cardId, quem, texto, em, id) => ({ id: 't' + oid(id), card_id: 't' + oid(cardId), quem: membro(quem) || quem || 'Trello', texto: limpa(texto), em: Date.parse(em) || Date.now() });
