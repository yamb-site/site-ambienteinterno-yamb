// Cofre YAMB — tudo que é segredo é trancado e destrancado aqui, no navegador.
// A frase-chave nunca sai desta aba: dela sai a chave AES-GCM (PBKDF2-SHA256), que nem pode ser exportada.
// O servidor só recebe e devolve texto embaralhado.
(() => {
  'use strict';
  const enc = new TextEncoder(), dec = new TextDecoder();
  const b64 = (u) => { let s = ''; new Uint8Array(u).forEach((c) => (s += String.fromCharCode(c))); return btoa(s); };
  const ub = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const ITER = 600000;
  const TRANCA_MIN = 15; // tranca sozinho depois de 15 min parado

  // ---------- teste local: ?como=email (só funciona no 127.0.0.1 com DEV=1 no servidor) ----------
  const devEmail = new URLSearchParams(location.search).get('como');

  // ---------- estado ----------
  let eu = null, chave = null, clienteAtual = null, entradas = [], abertos = {}, editando = null, aba = 'acessos', paradoDesde = Date.now();

  // ---------- utilidades ----------
  const $ = (id) => document.getElementById(id);
  function h(tag, attrs, ...filhos) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'class') e.className = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    filhos.flat().forEach((f) => { if (f == null || f === false) return; e.append(f instanceof Node ? f : document.createTextNode(String(f))); });
    return e;
  }
  let toastT = null;
  function toast(t) { const e = $('toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => e.classList.remove('on'), 2600); }
  async function api(caminho, corpo) {
    const op = { method: corpo ? 'POST' : 'GET', headers: {}, credentials: 'same-origin' };
    if (corpo) { op.headers['content-type'] = 'application/json'; op.body = JSON.stringify(corpo); }
    if (devEmail) op.headers['x-dev-email'] = devEmail;
    const r = await fetch(caminho, op);
    let j = {}; try { j = await r.json(); } catch {}
    if (!r.ok) throw new Error(j.erro || ('Erro ' + r.status));
    return j;
  }
  const tela = (...filhos) => { const t = $('tela'); t.replaceChildren(...filhos); };
  const dataBR = (s) => { try { return new Date(s).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return s; } };
  const linkSeguro = (u) => { try { const x = new URL(/^https?:\/\//i.test(u) ? u : 'https://' + u); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; } };

  // ---------- criptografia ----------
  async function derivar(frase, sal, iter) {
    const base = await crypto.subtle.importKey('raw', enc.encode(frase.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: ub(sal), iterations: iter, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  // "amarra" o texto trancado ao id do acesso: o servidor não consegue trocar um pelo outro sem a tranca falhar
  async function tranca(k, obj, amarra) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(amarra) }, k, enc.encode(JSON.stringify(obj)));
    return b64(iv) + '.' + b64(ct);
  }
  async function abre(k, s, amarra) {
    const [iv, ct] = s.split('.');
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ub(iv), additionalData: enc.encode(amarra) }, k, ub(ct));
    return JSON.parse(dec.decode(pt));
  }

  // ---------- início ----------
  async function inicio() {
    try { eu = await api('/api/eu'); }
    catch (e) { tela(h('div', { class: 'caixa' }, h('h1', {}, 'Sem acesso'), h('p', { class: 'mut' }, e.message))); return; }
    $('quem').textContent = eu.nome ? eu.nome + ' · ' + eu.email : eu.email;
    if (devEmail) $('sair').hidden = true;
    if (!eu.config) return eu.admin ? telaCriarFrase() : tela(h('div', { class: 'caixa' }, h('h1', {}, 'Cofre ainda não configurado'), h('p', { class: 'mut' }, 'A diretoria precisa criar a frase-chave da equipe primeiro.')));
    telaFrase();
  }

  function telaCriarFrase() {
    const f1 = h('input', { type: 'password', autocomplete: 'new-password', id: 'f1' });
    const f2 = h('input', { type: 'password', autocomplete: 'new-password', id: 'f2' });
    const err = h('div', { class: 'erro' });
    const bt = h('button', { class: 'botao', type: 'submit' }, 'Criar frase-chave');
    tela(h('form', { class: 'caixa', onsubmit: async (ev) => {
      ev.preventDefault(); err.textContent = '';
      const a = f1.value, b = f2.value;
      if (a.length < 20 || a.trim().split(/\s+/).length < 4) return (err.textContent = 'Use pelo menos 4 palavras e 20 letras (ex.: uma frase que só a equipe sabe).');
      if (a !== b) return (err.textContent = 'As duas não são iguais.');
      bt.disabled = true; bt.textContent = 'Criando…';
      try {
        const sal = b64(crypto.getRandomValues(new Uint8Array(16)));
        const k = await derivar(a, sal, ITER);
        const verif = await tranca(k, { ok: 'cofre-yamb' }, 'verif');
        await api('/api/config', { sal, iter: ITER, verif });
        f1.value = f2.value = '';
        chave = k; eu.config = { sal, iter: ITER, verif };
        toast('Frase-chave criada. Guarde em papel!');
        await api('/api/log', { acao: 'abriu' });
        painel();
      } catch (e) { err.textContent = e.message; bt.disabled = false; bt.textContent = 'Criar frase-chave'; }
    } },
      h('h1', {}, 'Criar a frase-chave da equipe'),
      h('p', { class: 'mut' }, 'É ela que tranca e destranca todas as senhas, aqui no navegador. Nem o servidor nem ninguém de fora consegue abrir sem ela.'),
      h('div', { class: 'aviso' }, h('b', {}, 'Não tem recuperação. '), 'Se a frase for perdida, as senhas guardadas se perdem junto. Anote em papel e guarde num lugar seguro. Passe para a equipe pessoalmente, nunca por WhatsApp ou e-mail.'),
      h('label', { for: 'f1' }, 'Frase-chave (4 palavras ou mais)'), f1,
      h('label', { for: 'f2' }, 'Repita a frase-chave'), f2,
      err, h('div', { class: 'acoes' }, bt)));
    f1.focus();
  }

  function telaFrase() {
    const f = h('input', { type: 'password', autocomplete: 'current-password', id: 'fr' });
    const err = h('div', { class: 'erro' });
    const bt = h('button', { class: 'botao', type: 'submit' }, 'Abrir o cofre');
    tela(h('form', { class: 'caixa', onsubmit: async (ev) => {
      ev.preventDefault(); err.textContent = ''; bt.disabled = true; bt.textContent = 'Conferindo…';
      try {
        const k = await derivar(f.value, eu.config.sal, eu.config.iter);
        await abre(k, eu.config.verif, 'verif'); // se a frase estiver errada, falha aqui
        f.value = ''; chave = k;
        api('/api/log', { acao: 'abriu' }).catch(() => {});
        painel();
      } catch { err.textContent = 'Frase-chave errada.'; bt.disabled = false; bt.textContent = 'Abrir o cofre'; f.select(); }
    } },
      h('h1', {}, 'Abrir o cofre'),
      h('p', { class: 'mut' }, 'Digite a frase-chave da equipe. Ela fica só nesta aba e some quando você fecha ou tranca.'),
      h('label', { for: 'fr' }, 'Frase-chave'), f, err, h('div', { class: 'acoes' }, bt)));
    f.focus();
  }

  function trancar(msg) {
    chave = null; entradas = []; abertos = {}; editando = null;
    $('trancar').hidden = true;
    if (eu && eu.config) telaFrase();
    if (msg) toast(msg);
  }
  $('trancar').addEventListener('click', () => trancar('Cofre trancado.'));
  ['click', 'keydown', 'pointermove', 'scroll'].forEach((t) => addEventListener(t, () => (paradoDesde = Date.now()), { passive: true }));
  setInterval(() => { if (chave && Date.now() - paradoDesde > TRANCA_MIN * 60e3) trancar('Cofre trancado por inatividade.'); }, 20e3);

  // ---------- painel ----------
  async function painel() {
    $('trancar').hidden = false;
    try { eu = await api('/api/eu'); } catch (e) { toast(e.message); }
    const busca = h('input', { type: 'search', placeholder: 'Buscar cliente…', 'aria-label': 'Buscar cliente' });
    const lista = h('div', {});
    const pintaLista = () => {
      const q = busca.value.trim().toLowerCase();
      lista.replaceChildren(...eu.clientes.filter((c) => !q || c.nome.toLowerCase().includes(q)).map((c) =>
        h('button', { class: 'cli' + (c.nome === clienteAtual && aba === 'acessos' ? ' on' : ''), onclick: () => { aba = 'acessos'; abreCliente(c.nome); } }, h('span', {}, c.nome), h('span', { class: 'n' }, c.n))));
      if (!eu.clientes.length) lista.append(h('p', { class: 'mut' }, eu.admin ? 'Nenhum cliente ainda. Crie o primeiro abaixo.' : 'Nenhum cliente liberado para você.'));
    };
    busca.addEventListener('input', pintaLista);
    const lado = h('aside', { class: 'lado' }, busca, lista);
    if (eu.admin) {
      lado.append(h('div', { class: 'abas' },
        h('button', { class: 'chip', onclick: novoCliente }, '+ Cliente'),
        h('button', { class: 'chip', onclick: () => { aba = 'equipe'; clienteAtual = null; painelCorpo(); pintaLista(); } }, 'Equipe'),
        h('button', { class: 'chip', onclick: () => { aba = 'registro'; clienteAtual = null; painelCorpo(); pintaLista(); } }, 'Registro')));
    }
    corpoEl = h('section', { class: 'corpo' });
    tela(h('div', { class: 'grade' }, lado, corpoEl));
    pintaListaRef = pintaLista;
    pintaLista();
    if (clienteAtual) abreCliente(clienteAtual); else painelCorpo();
  }
  let corpoEl = null, pintaListaRef = () => {};

  async function novoCliente() {
    const nome = prompt('Nome do cliente (igual ao do interno):');
    if (!nome || !nome.trim()) return;
    try { const r = await api('/api/clientes', { nome }); clienteAtual = r.nome; aba = 'acessos'; await painel(); }
    catch (e) { toast(e.message); }
  }

  async function painelCorpo() {
    if (!corpoEl) return;
    if (aba === 'equipe') return telaEquipe();
    if (aba === 'registro') return telaRegistro();
    if (!clienteAtual) return corpoEl.replaceChildren(h('p', { class: 'mut centro' }, 'Escolha um cliente ao lado.'));
  }

  async function abreCliente(nome) {
    clienteAtual = nome; abertos = {}; editando = null; pintaListaRef();
    corpoEl.replaceChildren(h('p', { class: 'mut' }, 'Abrindo…'));
    try {
      const r = await api('/api/entradas?cliente=' + encodeURIComponent(nome));
      entradas = [];
      for (const e of r.entradas) {
        try { entradas.push({ ...e, d: await abre(chave, e.dado, e.id) }); }
        catch { entradas.push({ ...e, d: null }); }
      }
      pintaCliente();
    } catch (e) { corpoEl.replaceChildren(h('p', { class: 'erro' }, e.message)); }
  }

  function pintaCliente() {
    const itens = entradas.map((e) => e.id === editando ? formAcesso(e) : linhaAcesso(e));
    corpoEl.replaceChildren(
      h('h2', {}, clienteAtual),
      h('p', { class: 'mut' }, entradas.length ? entradas.length + ' acesso(s)' : 'Nenhum acesso guardado ainda.'),
      h('div', { class: 'acoes' },
        h('button', { class: 'botao', onclick: () => { editando = 'novo'; pintaCliente(); } }, '+ Novo acesso'),
        h('button', { class: 'botao sec', onclick: importar }, 'Importar planilha (CSV)')),
      h('div', {}, editando === 'novo' ? formAcesso(null) : null),
      h('div', { class: 'lista' }, itens));
  }

  async function copiar(texto, acao, id) {
    try {
      await navigator.clipboard.writeText(texto);
      toast('Copiado. Some da área de transferência em 30 s.');
      api('/api/log', { acao, entrada: id }).catch(() => {});
      setTimeout(() => { if (document.hasFocus()) navigator.clipboard.writeText('').catch(() => {}); }, 30e3);
    } catch { toast('Não consegui copiar.'); }
  }

  function linhaAcesso(e) {
    if (!e.d) return h('div', { class: 'ent' }, h('div', { class: 'f' }, e.ferramenta), h('div', { class: 'erro' }, 'Não abre com esta frase-chave (ou foi mexido).'), h('div', { class: 'v' }, h('button', { class: 'mini perigo', onclick: () => apagar(e) }, 'Apagar')));
    const d = e.d, aberto = !!abertos[e.id], lk = linkSeguro(d.link || '');
    return h('div', { class: 'ent' },
      h('div', { class: 'f' }, e.ferramenta),
      h('div', { class: 'c' }, h('small', {}, 'Usuário / login'),
        h('div', { class: 'v' }, h('code', {}, d.usuario || '—'), d.usuario ? h('button', { class: 'mini', onclick: () => copiar(d.usuario, 'copiou_usuario', e.id) }, 'Copiar') : null)),
      h('div', { class: 'c' }, h('small', {}, 'Senha'),
        h('div', { class: 'v' }, h('code', {}, d.senha ? (aberto ? d.senha : '••••••••') : '—'),
          d.senha ? h('button', { class: 'mini', onclick: () => { abertos[e.id] = !aberto; if (!aberto) { api('/api/log', { acao: 'viu', entrada: e.id }).catch(() => {}); setTimeout(() => { if (abertos[e.id]) { abertos[e.id] = false; if (clienteAtual === e.cliente && editando == null) pintaCliente(); } }, 20e3); } pintaCliente(); } }, aberto ? 'Esconder' : 'Mostrar') : null,
          d.senha ? h('button', { class: 'mini', onclick: () => copiar(d.senha, 'copiou', e.id) }, 'Copiar') : null)),
      h('div', { class: 'v' },
        h('button', { class: 'mini', onclick: () => { editando = e.id; pintaCliente(); } }, 'Editar'),
        h('button', { class: 'mini perigo', onclick: () => apagar(e) }, 'Apagar')),
      lk ? h('div', { class: 'lk' }, h('a', { href: lk, target: '_blank', rel: 'noopener noreferrer' }, d.link)) : null,
      d.obs ? h('div', { class: 'obs' }, d.obs) : null,
      h('div', { class: 'obs' }, 'Mudado ' + dataBR(e.mudado_em) + ' por ' + e.mudado_por));
  }

  function formAcesso(e) {
    const d = (e && e.d) || {};
    const fer = h('input', { value: e ? e.ferramenta : '', list: 'ferr', placeholder: 'Instagram, Facebook, Gerenciador de Anúncios…', required: true, maxlength: 80 });
    const usu = h('input', { value: d.usuario || '', autocomplete: 'off', maxlength: 300 });
    const sen = h('input', { value: d.senha || '', type: 'password', autocomplete: 'new-password', maxlength: 500 });
    const ver = h('button', { type: 'button', class: 'mini', onclick: () => { sen.type = sen.type === 'password' ? 'text' : 'password'; } }, 'Ver');
    const lnk = h('input', { value: d.link || '', autocomplete: 'off', maxlength: 500, placeholder: 'https://…' });
    const obs = h('textarea', { maxlength: 2000 }, d.obs || '');
    const err = h('div', { class: 'erro' });
    const bt = h('button', { class: 'botao', type: 'submit' }, 'Salvar');
    const dl = h('datalist', { id: 'ferr' }, ['Instagram', 'Facebook', 'TikTok', 'YouTube', 'LinkedIn', 'Threads', 'Pinterest', 'Google Meu Negócio', 'Google Ads', 'Gerenciador de Anúncios (Meta)', 'Business Manager', 'Gmail', 'Site / Hospedagem', 'WhatsApp Business', 'Canva'].map((x) => h('option', { value: x })));
    return h('form', { class: 'form', onsubmit: async (ev) => {
      ev.preventDefault(); err.textContent = '';
      if (!fer.value.trim()) return (err.textContent = 'Diga de qual ferramenta é.');
      bt.disabled = true;
      try {
        const id = e ? e.id : crypto.randomUUID();
        const dado = await tranca(chave, { usuario: usu.value.trim(), senha: sen.value, link: lnk.value.trim(), obs: obs.value.trim() }, id);
        await api('/api/entradas', { id, cliente: clienteAtual, ferramenta: fer.value.trim(), dado });
        sen.value = ''; editando = null; toast('Acesso salvo (trancado).');
        abreCliente(clienteAtual); painelEu();
      } catch (x) { err.textContent = x.message; bt.disabled = false; }
    } },
      dl,
      h('div', { class: 'duas' },
        h('div', {}, h('label', {}, 'Ferramenta'), fer),
        h('div', {}, h('label', {}, 'Link (opcional)'), lnk),
        h('div', {}, h('label', {}, 'Usuário / login'), usu),
        h('div', {}, h('label', {}, 'Senha'), h('div', { class: 'v', style: null }, sen, ver))),
      h('label', {}, 'Observação (opcional)'), obs, err,
      h('div', { class: 'acoes' }, bt, h('button', { type: 'button', class: 'botao sec', onclick: () => { editando = null; pintaCliente(); } }, 'Cancelar')));
  }

  async function apagar(e) {
    if (!confirm('Apagar o acesso "' + e.ferramenta + '" de ' + clienteAtual + '? Não tem como desfazer.')) return;
    try { await api('/api/entradas/apagar', { id: e.id }); toast('Apagado.'); abreCliente(clienteAtual); painelEu(); }
    catch (x) { toast(x.message); }
  }

  async function painelEu() { try { eu = await api('/api/eu'); pintaListaRef(); } catch {} }

  // ---------- importar CSV (Arquivo › Fazer download › CSV, na planilha de acessos) ----------
  function lerCSV(t) {
    const linhas = []; let lin = [], campo = '', q = false;
    const l1 = t.split('\n').find((l) => /senha/i.test(l)) || t.split('\n')[0] || '';
    const sep = (l1.split(';').length > l1.split(',').length) ? ';' : ','; // Google exporta com vírgula; Excel em português, com ponto e vírgula
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { campo += '"'; i++; } else q = false; } else campo += c; }
      else if (c === '"' && campo === '') q = true;
      else if (c === sep) { lin.push(campo); campo = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; lin.push(campo); linhas.push(lin); lin = []; campo = ''; }
      else campo += c;
    }
    if (campo || lin.length) { lin.push(campo); linhas.push(lin); }
    return linhas.map((l) => l.map((c) => c.trim()));
  }

  function importar() {
    const arq = h('input', { type: 'file', accept: '.csv,text/csv' });
    arq.addEventListener('change', async () => {
      const f = arq.files[0]; if (!f) return;
      const linhas = lerCSV(await f.text());
      const ih = linhas.findIndex((l) => l.some((c) => /^senha/i.test(c)) && l.some((c) => /^(ferramenta|plataforma|rede)/i.test(c)));
      if (ih < 0) return toast('Não achei as colunas FERRAMENTA e SENHA no arquivo.');
      const cab = linhas[ih].map((c) => c.toLowerCase());
      const col = (re) => cab.findIndex((c) => re.test(c));
      const iF = col(/^(ferramenta|plataforma|rede)/), iL = col(/^link/), iU = col(/^(usu[aá]rio|login|e-?mail)/), iS = col(/^senha/), iO = col(/^obs/);
      const itens = linhas.slice(ih + 1).filter((l) => (l[iF] || '').trim() && ((iU >= 0 && l[iU]) || (iS >= 0 && l[iS]) || (iL >= 0 && l[iL])));
      if (!itens.length) return toast('O arquivo não tem nenhum acesso preenchido.');
      if (!confirm('Importar ' + itens.length + ' acesso(s) para ' + clienteAtual + '? Eles são trancados aqui antes de sair do navegador.')) return;
      try {
        const lote = [];
        for (const l of itens) {
          const id = crypto.randomUUID();
          lote.push({ id, cliente: clienteAtual, ferramenta: l[iF].slice(0, 80), dado: await tranca(chave, { usuario: iU >= 0 ? l[iU] : '', senha: iS >= 0 ? l[iS] : '', link: iL >= 0 ? l[iL] : '', obs: iO >= 0 ? l[iO] : '' }, id) });
        }
        await api('/api/entradas', { itens: lote });
        toast(lote.length + ' acesso(s) importado(s).');
        abreCliente(clienteAtual); painelEu();
      } catch (x) { toast(x.message); }
    });
    arq.click();
  }

  // ---------- equipe (só diretoria) ----------
  async function telaEquipe() {
    corpoEl.replaceChildren(h('p', { class: 'mut' }, 'Carregando…'));
    let ms = [];
    try { ms = (await api('/api/membros')).membros; } catch (e) { return corpoEl.replaceChildren(h('p', { class: 'erro' }, e.message)); }
    const email = h('input', { type: 'email', placeholder: 'email@…', required: true });
    const nome = h('input', { placeholder: 'Nome' });
    const adm = h('input', { type: 'checkbox' });
    const marcas = h('div', { class: 'marcas' }, eu.clientes.map((c) => h('label', {}, h('input', { type: 'checkbox', value: c.nome }), c.nome)));
    const err = h('div', { class: 'erro' });
    const preenche = (m) => { email.value = m.email; nome.value = m.nome; adm.checked = m.admin; marcas.querySelectorAll('input').forEach((i) => (i.checked = m.clientes.includes(i.value))); email.focus(); };
    corpoEl.replaceChildren(
      h('h2', {}, 'Equipe'),
      h('p', { class: 'mut' }, 'Quem pode entrar no cofre e quais clientes cada pessoa vê. O e-mail também precisa estar liberado no Cloudflare Access.'),
      h('form', { class: 'form', onsubmit: async (ev) => {
        ev.preventDefault(); err.textContent = '';
        try {
          await api('/api/membros', { email: email.value, nome: nome.value, admin: adm.checked, clientes: [...marcas.querySelectorAll('input:checked')].map((i) => i.value) });
          toast('Salvo.'); telaEquipe();
        } catch (x) { err.textContent = x.message; }
      } },
        h('div', { class: 'duas' }, h('div', {}, h('label', {}, 'E-mail'), email), h('div', {}, h('label', {}, 'Nome'), nome)),
        h('label', { class: 'marcas' }, adm, ' Diretoria (vê todos os clientes e cuida da equipe)'),
        h('label', {}, 'Clientes que essa pessoa vê'), marcas, err,
        h('div', { class: 'acoes' }, h('button', { class: 'botao', type: 'submit' }, 'Salvar pessoa'))),
      h('table', { class: 'tab' },
        h('tr', {}, h('th', {}, 'Pessoa'), h('th', {}, 'Vê'), h('th', {}, '')),
        ms.map((m) => h('tr', {},
          h('td', {}, h('b', {}, m.nome || '—'), h('br'), h('span', { class: 'mut' }, m.email)),
          h('td', {}, m.admin ? 'Tudo (diretoria)' : (m.clientes.join(', ') || 'Nada')),
          h('td', {}, h('button', { class: 'mini', onclick: () => preenche(m) }, 'Editar'), ' ',
            h('button', { class: 'mini perigo', onclick: async () => { if (!confirm('Tirar ' + m.email + ' do cofre?')) return; try { await api('/api/membros/remover', { email: m.email }); telaEquipe(); } catch (x) { toast(x.message); } } }, 'Tirar'))))));
  }

  async function telaRegistro() {
    corpoEl.replaceChildren(h('p', { class: 'mut' }, 'Carregando…'));
    try {
      const { log } = await api('/api/log');
      corpoEl.replaceChildren(h('h2', {}, 'Registro'), h('p', { class: 'mut' }, 'Últimas 300 ações: quem abriu, mostrou, copiou ou mudou cada acesso.'),
        h('table', { class: 'tab' }, h('tr', {}, h('th', {}, 'Quando'), h('th', {}, 'Quem'), h('th', {}, 'O quê')),
          log.map((l) => h('tr', {}, h('td', {}, dataBR(l.quando)), h('td', {}, l.email), h('td', {}, l.acao + (l.cliente ? ' · ' + l.cliente : '') + (l.detalhe ? ' · ' + l.detalhe : ''))))));
    } catch (e) { corpoEl.replaceChildren(h('p', { class: 'erro' }, e.message)); }
  }

  inicio();
})();
