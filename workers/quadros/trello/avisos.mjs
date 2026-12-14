#!/usr/bin/env node
/* Liga/confere/desliga os avisos (webhooks) do Trello que mandam cada mudança para quadros.yamb.com.br em tempo real.
   Uso:  node trello/avisos.mjs listar | ligar | desligar
   Lê a chave e o token de ~/.yamb-trello-key e ~/.yamb-trello-token (nunca imprime). Liga um aviso por quadro do mapa.json sem "pular". */
import fs from 'node:fs';
import os from 'node:os';
import { MAPA } from '../src/trello.mjs';
import { CALLBACK } from '../src/webhook.mjs';

const le = (n) => fs.readFileSync(os.homedir() + '/.yamb-trello-' + n, 'utf8').trim();
const KEY = le('key'), TOKEN = le('token'), cmd = process.argv[2] || 'listar';
const api = async (metodo, caminho, corpo) => {
  const u = new URL('https://api.trello.com/1' + caminho); u.searchParams.set('key', KEY); u.searchParams.set('token', TOKEN);
  const r = await fetch(u, { method: metodo, headers: corpo ? { 'content-type': 'application/json' } : {}, body: corpo ? JSON.stringify(corpo) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(metodo + ' ' + caminho + ' -> ' + r.status + ' ' + t.slice(0, 200));
  return t ? JSON.parse(t) : null;
};

const atuais = (await api('GET', '/tokens/' + TOKEN + '/webhooks')).filter((w) => w.callbackURL === CALLBACK);
const quadros = Object.entries(MAPA.quadros).filter(([, c]) => !c.pular);
if (cmd === 'listar') {
  console.table(quadros.map(([id, c]) => { const w = atuais.find((x) => x.idModel === id); return { quadro: c.nome || c.cliente, ligado: !!w, ativo: w ? w.active : '', falhas: w ? w.consecutiveFailures : '' }; }));
} else if (cmd === 'ligar') {
  for (const [id, c] of quadros) {
    if (atuais.find((x) => x.idModel === id)) { console.log('já ligado:', c.nome || c.cliente); continue; }
    try { await api('POST', '/webhooks', { callbackURL: CALLBACK, idModel: id, description: 'Quadros YAMB: ' + (c.nome || c.cliente) }); console.log('ligado:', c.nome || c.cliente); }
    catch (e) { console.log('ERRO em', c.nome || c.cliente, '-', e.message); }
  }
} else if (cmd === 'desligar') {
  for (const w of atuais) { await api('DELETE', '/webhooks/' + w.id); console.log('desligado:', w.description); }
} else console.log('use: listar | ligar | desligar');
