/* Tempo real: o Trello avisa POST /api/trello-webhook a cada mudança num quadro ligado.
   O aviso é conferido pela assinatura (HMAC-SHA1 com o secret do app do Trello), e o card é lido de novo
   pela API do Trello (TRELLO_KEY + TRELLO_TOKEN, segredos do Worker) e gravado com as mesmas regras da cópia em lote. */
import { oid, quadroDoTrello, converteCard, coluna, corDe, comentario } from './trello.mjs';

export const CALLBACK = 'https://quadros.yamb.com.br/api/trello-webhook';

export async function assinaturaOk(env, corpo, assinatura) {
  if (!env.TRELLO_SECRET || !assinatura) return false;
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.TRELLO_SECRET), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(corpo + CALLBACK)));
  return btoa(String.fromCharCode(...sig)) === assinatura;
}

const trello = async (env, caminho) => {
  const r = await fetch('https://api.trello.com/1' + caminho + (caminho.includes('?') ? '&' : '?') + 'key=' + env.TRELLO_KEY + '&token=' + env.TRELLO_TOKEN);
  if (!r.ok) throw new Error('Trello respondeu ' + r.status + ' em ' + caminho.split('?')[0]);
  return r.json();
};

// tipos de aviso que mudam um card (o card é lido de novo inteiro)
const DE_CARD = new Set(['createCard', 'updateCard', 'copyCard', 'moveCardToBoard', 'convertToCardFromCheckItem', 'emailCard', 'addLabelToCard', 'removeLabelFromCard',
  'addMemberToCard', 'removeMemberFromCard', 'addChecklistToCard', 'removeChecklistFromCard', 'updateChecklist', 'createCheckItem', 'updateCheckItem', 'deleteCheckItem',
  'updateCheckItemStateOnCard', 'addAttachmentToCard', 'deleteAttachmentFromCard', 'commentCard', 'updateComment']);

/* db = { um, roda }, importa = importaTrello(env, payload). Devolve um texto curto do que foi feito (vai para o log). */
export async function processaAviso(env, acao, db, importa) {
  const t = acao.type, d = acao.data || {}, board = d.board && d.board.id, q = board && quadroDoTrello(board);
  if (!q) return 'quadro fora do mapa';
  if (t === 'deleteCard' && d.card) { await db.roda('UPDATE cards SET arquivado=1, atualizado_em=? WHERE id=?', Date.now(), 't' + d.card.id); return 'card apagado no Trello -> arquivado'; }
  if (t === 'deleteComment' && d.action) { await db.roda('DELETE FROM comentarios WHERE id=?', 't' + d.action.id); return 'comentário apagado'; }
  if (t === 'updateList' && d.list && d.list.name) { await db.roda('UPDATE colunas SET nome=? WHERE id=?', String(d.list.name).slice(0, 40), 't' + d.list.id); return 'lista renomeada'; }
  if ((t === 'updateLabel' || t === 'createLabel') && d.label) { await db.roda('UPDATE etiquetas SET nome=?, cor=? WHERE id=?', String(d.label.name || d.label.color || 'Etiqueta').slice(0, 30), corDe(d.label.color), 't' + d.label.id); return 'etiqueta atualizada'; }
  if (!DE_CARD.has(t) || !d.card || !d.card.id) return 'ignorado: ' + t;

  const c = await trello(env, '/cards/' + d.card.id + '?fields=name,desc,idList,idBoard,closed,due,dateLastActivity,url,labels&members=true&member_fields=fullName&checklists=all&checklist_fields=name'
    + '&attachments=true&attachment_fields=name,url&actions=commentCard&actions_limit=50&action_memberCreator_fields=fullName');
  if (c.idBoard !== board) return 'card mudou de quadro';
  const existe = await db.um('SELECT coluna_id, ordem FROM cards WHERE id=?', 't' + c.id);
  const bruto = { id: c.id, name: c.name, desc: c.desc, closed: c.closed, due: c.due, lastActivityAt: c.dateLastActivity, url: c.url, list: { id: c.idList },
    labels: c.labels, members: c.members, checklists: c.checklists };
  let r = converteCard(bruto, { anexos: c.attachments || [] });
  if (r.pular === 'senha') { if (existe) await db.roda('UPDATE cards SET arquivado=1 WHERE id=?', 't' + c.id); return 'card com senha: não copiado'; }
  if (r.pular === 'antigo') { if (!existe) return 'card antigo: não copiado'; r = converteCard(bruto, { anexos: c.attachments || [], ignorarData: true }); }

  const listas = (await trello(env, '/boards/' + board + '/lists?fields=name,pos&filter=open')).sort((a, b) => a.pos - b.pos);
  const k = listas.findIndex((l) => l.id === c.idList), lista = listas[k] || { id: c.idList, name: 'Lista' };
  const card = r.card;
  card.ordem = existe && existe.coluna_id === card.coluna_id ? existe.ordem : ((await db.um('SELECT max(ordem) o FROM cards WHERE coluna_id=?', card.coluna_id)) || {}).o + 1 || 1;
  const etiquetas = (c.labels || []).map((l) => ({ id: 't' + l.id, nome: l.name || l.color || 'Etiqueta', cor: corDe(l.color) }));
  const comentarios = (c.actions || []).slice(0, 30).map((a) => comentario(c.id, a.memberCreator && a.memberCreator.fullName, a.data && a.data.text, a.date, a.id)).filter((m) => m.texto);
  const res = await importa({ quadro: q, colunas: [coluna(lista.id, lista.name, Math.max(k, 0))], etiquetas, cards: [card], comentarios, limparPadrao: true });
  return (existe ? 'atualizou' : 'criou') + ' card ' + oid(c.id) + ' (' + t + ')' + (res.novo ? ' em quadro novo' : '');
}
