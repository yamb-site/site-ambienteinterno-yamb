/* Trello (Fase 2): cria o card aprovado no quadro "<CLIENTE> - YAMB", lista "Feed", com etiqueta e membros.
   Usa a chave e o token do Trello guardados como segredos do Worker (TRELLO_KEY, TRELLO_TOKEN).
   Desfazer: card criado → arquivado (dá para restaurar no Trello); card que já existia → descrição volta a ser a anterior. */
const API = 'https://api.trello.com/1';
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

async function t(env, metodo, caminho, corpo) {
  const u = new URL(API + caminho);
  u.searchParams.set('key', env.TRELLO_KEY); u.searchParams.set('token', env.TRELLO_TOKEN);
  const r = await fetch(u, { method: metodo, headers: corpo ? { 'content-type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined });
  if (!r.ok) throw new Error('Trello respondeu ' + r.status + ' (' + (await r.text()).slice(0, 120) + ')');
  return r.json();
}

export const trelloLigado = (env) => !!(env.TRELLO_KEY && env.TRELLO_TOKEN);

export async function achaQuadro(env, cliente) {
  const qs = await t(env, 'GET', '/members/me/boards?filter=open&fields=name,url');
  const alvo = norm(cliente + ' - YAMB');
  return qs.find((q) => norm(q.name) === alvo) || qs.find((q) => norm(q.name).startsWith(norm(cliente) + ' ') && norm(q.name).endsWith('yamb')) || null;
}

/* envio = { cliente, nome, desc, formato, membros: ["Brisa alves", "Baka Films", "Marcus"], card_trello } */
export async function enviaCard(env, envio) {
  const q = await achaQuadro(env, envio.cliente);
  if (!q) throw new Error('Não achei o quadro "' + envio.cliente + ' - YAMB" no Trello.');
  const [listas, etiquetas, membros] = await Promise.all([
    t(env, 'GET', `/boards/${q.id}/lists?filter=open&fields=name`),
    t(env, 'GET', `/boards/${q.id}/labels?fields=name,color&limit=100`),
    t(env, 'GET', `/boards/${q.id}/members?fields=fullName,username`),
  ]);
  const avisos = [];
  const et = etiquetas.find((e) => norm(e.name) === norm(envio.formato));
  if (!et) avisos.push('o quadro não tem a etiqueta ' + envio.formato);
  const idMembers = [];
  for (const nome of envio.membros || []) {
    const p = norm(nome).split(' ')[0];
    const m = membros.find((x) => norm(x.fullName) === norm(nome)) || membros.find((x) => norm(x.fullName).split(' ')[0] === p || norm(x.username).startsWith(p));
    if (m) idMembers.push(m.id); else avisos.push(nome + ' não é membro do quadro');
  }

  // Card que já existe no planejamento: põe o link no topo da descrição (e guarda a anterior para desfazer)
  if (envio.card_trello) {
    const cards = await t(env, 'GET', `/boards/${q.id}/cards?filter=open&fields=name,desc,url,idMembers,idLabels`);
    const c = cards.find((x) => norm(x.name) === norm(envio.card_trello));
    if (c) {
      const novos = [...new Set([...(c.idMembers || []), ...idMembers])], labels = et ? [...new Set([...(c.idLabels || []), et.id])] : c.idLabels;
      await t(env, 'PUT', `/cards/${c.id}`, { desc: envio.desc + (c.desc ? '\n\n' + c.desc : ''), idMembers: novos.join(','), idLabels: (labels || []).join(',') });
      return { id: c.id, url: c.url, novo: false, desc_anterior: JSON.stringify({ desc: c.desc || '', idMembers: c.idMembers || [], idLabels: c.idLabels || [] }), quadro: q.name, avisos };
    }
    avisos.push('o card "' + envio.card_trello + '" não foi encontrado; criei um card novo');
  }

  const lista = listas.find((l) => norm(l.name) === 'feed') || listas.find((l) => norm(l.name).includes('planejamento'));
  if (!lista) throw new Error('O quadro ' + q.name + ' não tem a lista "Feed".');
  const c = await t(env, 'POST', '/cards', { idList: lista.id, name: envio.nome, desc: envio.desc, pos: 'top', idLabels: et ? et.id : undefined, idMembers: idMembers.join(',') || undefined });
  return { id: c.id, url: c.shortUrl || c.url, novo: true, desc_anterior: null, quadro: q.name, lista: lista.name, avisos };
}

export async function desfazCard(env, s) {
  if (!s.trello_id) return;
  if (s.trello_novo) await t(env, 'PUT', `/cards/${s.trello_id}`, { closed: true });
  else { // volta descrição, membros e etiquetas ao que eram antes
    let a = {}; try { a = JSON.parse(s.desc_anterior || '{}'); } catch (e) {}
    await t(env, 'PUT', `/cards/${s.trello_id}`, { desc: a.desc || '', idMembers: (a.idMembers || []).join(','), idLabels: (a.idLabels || []).join(',') });
  }
}
