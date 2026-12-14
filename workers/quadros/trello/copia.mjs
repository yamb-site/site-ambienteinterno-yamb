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
import { MAPA, oid, corDe, coluna, converteCard, comentario } from '../src/trello.mjs';
const TOKEN = SIMULAR ? '' : fs.readFileSync(opt('--token-arquivo'), 'utf8').trim();

const le = (d, f, vazio) => { try { return JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')); } catch (e) { return vazio; } };
// várias páginas: cards.json, cards-2.json, cards-3.json... (o mesmo para listas e comentarios)
const paginas = (d, base) => fs.readdirSync(d).filter((f) => new RegExp('^' + base + '(-\\d+)?\\.json$').test(f)).map((f) => le(d, f, null)).filter(Boolean);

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

  const cards = [], vistos = new Set();
  for (const c of paginas(dir, 'cards').flatMap(cardsDe)) {
    if (vistos.has(c.id) || c.closed) continue; vistos.add(c.id);
    const r = converteCard(c, { etqs, anexos: anexos[oid(c.id)] || [] });
    if (r.pular === 'senha') pulados.senha++; else if (r.pular) pulados.antigos++;
    else { if (r.tirouSenha) pulados.linhas = (pulados.linhas || 0) + 1; cards.push(r.card); }
  }
  const ordemNaLista = {};
  cards.forEach((c) => { ordemNaLista[c.coluna_id] = (ordemNaLista[c.coluna_id] || 0) + 1; c.ordem = ordemNaLista[c.coluna_id]; });

  const usadas = new Set(cards.flatMap((c) => c.etiquetas));
  const etiquetas = etqs.filter((e) => usadas.has('t' + e.objectId)).map((e) => ({ id: 't' + e.objectId, nome: e.name || e.color, cor: corDe(e.color) }));
  // só as listas que têm card copiado; a ordem segue a posição no Trello, então uma lista que ganhar card depois entra no lugar certo
  const comCard = new Set(cards.map((c) => c.coluna_id));
  const colunas = listas.map((l, k) => coluna(l.objectId, l.name, k)).filter((k) => comCard.has(k.id));
  const ids = new Set(cards.map((c) => c.id));
  const comentarios = comsBrutos.map((a) => comentario(a.card && (a.card.id || a.card), a.creator && a.creator.fullName, a.commentText, a.date, a.id))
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
