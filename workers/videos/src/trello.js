/* Trello (Fase 2): cria o card aprovado no quadro "<CLIENTE> - YAMB", lista "Feed", com etiqueta e membros.
   Usa a chave e o token do Trello guardados como segredos do Worker (TRELLO_KEY, TRELLO_TOKEN).
   Desfazer: card criado → arquivado (dá para restaurar no Trello); card que já existia → descrição volta a ser a anterior. */
const API = 'https://api.trello.com/1';
/* "03/12 QUI- O TEMPO É IMPLACÁVEL" → { data: "03/12", titulo: "O TEMPO É IMPLACÁVEL" } (null se o nome não começa com data) */
export function partesCard(nome) {
  const m = /^\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*[^\s-]*\s*-\s*(.+)$/.exec(String(nome || ''));
  return m ? { data: m[1].padStart(2, '0') + '/' + m[2].padStart(2, '0'), titulo: m[3].trim() } : null;
}
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

async function t(env, metodo, caminho, corpo) {
  const u = new URL(API + caminho);
  u.searchParams.set('key', env.TRELLO_KEY); u.searchParams.set('token', env.TRELLO_TOKEN);
  const r = await fetch(u, { method: metodo, headers: corpo ? { 'content-type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined });
  if (!r.ok) throw new Error('Trello respondeu ' + r.status + ' (' + (await r.text()).slice(0, 120) + ')');
  return r.json();
}

export const trelloLigado = (env) => !!(env.TRELLO_KEY && env.TRELLO_TOKEN);

/* Acha o quadro "<CLIENTE> - YAMB" pelo nome do cliente ou do álbum, sem depender de espaço, hífen, maiúscula ou acento:
   "LITO LAVANDERIA" → "LITO Lavanderia- YAMB"; "03 DEZ - CAE" → "CLÍNICA CAE - YAMB". Empate entre dois quadros → nenhum (melhor perguntar que errar). */
const GENERICO = new Set(['clinica', 'dra', 'dr', 'colegio', 'centro', 'automotivo', 'lavanderia', 'beauty', 'nutri', 'sorvetes', 'acai', 'dos', 'das', 'de', 'da', 'do', 'e']);
const palavras = (x) => norm(x).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
const cliDoQuadro = (nome) => palavras(String(nome).replace(/\s*-?\s*yamb\s*$/i, ''));
export function escolheQuadro(qs, nome) {
  const yamb = qs.filter((q) => /yamb\s*$/i.test(norm(q.name)));
  const alvo = palavras(nome), alvoS = alvo.join(' '), tp = new Set(alvo);
  const exato = yamb.filter((q) => cliDoQuadro(q.name).join(' ') === alvoS);
  if (exato.length === 1) return { quadro: exato[0] };
  const cand = yamb.map((q) => {
    const pw = cliDoQuadro(q.name), inteiro = pw.length && (' ' + alvoS + ' ').includes(' ' + pw.join(' ') + ' ');
    const pts = pw.filter((w) => w.length >= 3 && !GENERICO.has(w) && tp.has(w)).length;
    return { q, nota: inteiro ? 100 + pw.length : pts };
  }).filter((x) => x.nota > 0).sort((a, b) => b.nota - a.nota);
  if (cand.length && !(cand[1] && cand[1].nota === cand[0].nota)) return { quadro: cand[0].q };
  return { quadro: null, quadros: (cand.length ? cand.map((x) => x.q) : yamb).map((q) => q.name) };
}
export async function quadros(env) { return t(env, 'GET', '/members/me/boards?filter=open&fields=name,url'); }
export async function achaQuadro(env, cliente) { return escolheQuadro(await quadros(env), cliente).quadro; }

/* envio = { cliente, nome, desc, formato, membros: ["Brisa alves", "Baka Films", "Marcus"], card_trello } */
export async function enviaCard(env, envio) {
  const q = await achaQuadro(env, envio.cliente);
  if (!q) throw new Error('Não achei no Trello um quadro que seja do cliente ' + envio.cliente + ' (o nome do quadro precisa ter o nome do cliente e terminar com "YAMB").');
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
    // mesmo card, mesmo que a data tenha mudado no Trello depois da análise: procura também pelo título sem a data
    const tit = (n) => norm((partesCard(n) || { titulo: n }).titulo), alvo = tit(envio.card_trello), mesmos = cards.filter((x) => tit(x.name) === alvo);
    const c = cards.find((x) => norm(x.name) === norm(envio.card_trello)) || (mesmos.length === 1 ? mesmos[0] : null);
    if (c) {
      const novos = [...new Set([...(c.idMembers || []), ...idMembers])], labels = et ? [...new Set([...(c.idLabels || []), et.id])] : c.idLabels;
      // data nova (ou título acertado) → o mesmo card é renomeado; o conteúdo continua o mesmo
      const renomeia = envio.nome && norm(envio.nome) !== norm(c.name);
      await t(env, 'PUT', `/cards/${c.id}`, { desc: envio.desc + (c.desc ? '\n\n' + c.desc : ''), idMembers: novos.join(','), idLabels: (labels || []).join(','), ...(renomeia ? { name: envio.nome } : {}) });
      if (renomeia) avisos.push('o card "' + c.name + '" passou a se chamar "' + envio.nome + '"');
      return { id: c.id, url: c.url, novo: false, desc_anterior: JSON.stringify({ name: c.name, desc: c.desc || '', idMembers: c.idMembers || [], idLabels: c.idLabels || [] }), quadro: q.name, avisos };
    }
    avisos.push('o card "' + envio.card_trello + '" não foi encontrado; criei um card novo');
  }

  const lista = listas.find((l) => norm(l.name) === 'feed') || listas.find((l) => norm(l.name).includes('planejamento'));
  if (!lista) throw new Error('O quadro ' + q.name + ' não tem a lista "Feed".');
  const c = await t(env, 'POST', '/cards', { idList: lista.id, name: envio.nome, desc: envio.desc, pos: 'top', idLabels: et ? et.id : undefined, idMembers: idMembers.join(',') || undefined });
  return { id: c.id, url: c.shortUrl || c.url, novo: true, desc_anterior: null, quadro: q.name, lista: lista.name, avisos };
}

/* Áudio que chegou depois de o card ir ao Trello: anexo no card + linha "ÁUDIO - link" logo abaixo do LINK PARA EDITAR (e dos outros ÁUDIO).
   Devolve { desc, anexo } (anexo = id do anexo criado, para o desfazer tirar). */
export async function poeAudio(env, cardId, link, nome) {
  const c = await t(env, 'GET', `/cards/${cardId}?fields=desc`);
  let desc = c.desc || '';
  if (!desc.includes(link)) {
    const ls = desc.split('\n'); let k = 0;
    while (k < ls.length && /^(LINK PARA EDITAR|ÁUDIO) - /.test(ls[k])) k++;
    ls.splice(k, 0, 'ÁUDIO - ' + link); desc = ls.join('\n');
    await t(env, 'PUT', `/cards/${cardId}`, { desc });
  }
  const a = await anexa(env, cardId, link, nome);
  return { desc, anexo: a.id };
}
export const anexa = (env, cardId, link, nome) => t(env, 'POST', `/cards/${cardId}/attachments`, { url: link, name: nome || 'Áudio' });

export async function desfazCard(env, s) {
  if (!s.trello_id) return;
  let ax = []; try { ax = JSON.parse(s.anexos || '[]'); } catch (e) {}
  if (!s.trello_novo) for (const id of ax) await t(env, 'DELETE', `/cards/${s.trello_id}/attachments/${id}`).catch(() => null); // card do planejamento: tira os anexos que o site pôs
  if (s.trello_novo) await t(env, 'PUT', `/cards/${s.trello_id}`, { closed: true });
  else { // volta descrição, membros e etiquetas ao que eram antes
    let a = {}; try { a = JSON.parse(s.desc_anterior || '{}'); } catch (e) {}
    await t(env, 'PUT', `/cards/${s.trello_id}`, { ...(a.name ? { name: a.name } : {}), desc: a.desc || '', idMembers: (a.idMembers || []).join(','), idLabels: (a.idLabels || []).join(',') });
  }
}

/* Planejamento do cliente para o agente (só leitura): o site busca de graça e o Mac guarda junto do álbum,
   assim o Claude não precisa ler o quadro inteiro pelo conector (economiza uso do Claude). */
const LISTA_FORA = /conclu|postad|publicad|finalizad|arquivad/;
export async function planejamento(env, titulo) {
  const e = escolheQuadro(await quadros(env), titulo);
  if (!e.quadro) return { quadro: null, quadros: e.quadros };
  const q = e.quadro;
  const [listas, membros, cards] = await Promise.all([
    t(env, 'GET', `/boards/${q.id}/lists?filter=open&fields=name`),
    t(env, 'GET', `/boards/${q.id}/members?fields=fullName,username`),
    t(env, 'GET', `/boards/${q.id}/cards?filter=open&fields=name,desc,idList,idMembers,labels,due`),
  ]);
  const nl = Object.fromEntries(listas.map((l) => [l.id, l.name])), nm = Object.fromEntries(membros.map((m) => [m.id, m.fullName]));
  const usa = cards.filter((c) => !LISTA_FORA.test(norm(nl[c.idList]))).slice(0, 150).map((c) => ({
    nome: c.name, lista: nl[c.idList], entrega: c.due ? c.due.slice(0, 10) : null,
    etiquetas: (c.labels || []).map((e) => e.name).filter(Boolean), membros: (c.idMembers || []).map((i) => nm[i]).filter(Boolean),
    ja_tem_link: /LINK PARA EDITAR/i.test(c.desc || ''), roteiro: String(c.desc || '').slice(0, 500),
  }));
  // quem mais aparece nos cards (ajuda a achar o social media do cliente quando não há card que bata com a gravação)
  const freq = {}; cards.forEach((c) => (c.idMembers || []).forEach((i) => nm[i] && (freq[nm[i]] = (freq[nm[i]] || 0) + 1)));
  return { quadro: q.name, membros: membros.map((m) => m.fullName), membros_frequentes: Object.entries(freq).sort((a, b) => b[1] - a[1]).map(([n, k]) => n + ' (' + k + ' cards)'), cards: usa };
}
