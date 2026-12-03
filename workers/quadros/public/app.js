/* Quadros YAMB — tela. Telas por endereço: #/ (quadros) · #/q/<id> (quadro) · #/q/<id>/c/<card> (card aberto) · #/r/<id> (relatório) · #/busca */
(() => {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const S = (p) => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + p + '"/></svg>';
  const IC = { mais: 'M12 5v14M5 12h14', x: 'M18 6L6 18M6 6l12 12', cal: 'M4 7h16v13H4zM4 11h16M9 3v4M15 3v4', com: 'M21 12a8 8 0 01-11.6 7.1L3 21l1.9-6.4A8 8 0 1121 12z', clip: 'M21 11l-8.5 8.5a5 5 0 01-7-7L14 4a3.5 3.5 0 015 5l-8.5 8.5a2 2 0 01-3-3L15 7', chk: 'M9 11l3 3 8-8M20 12v7a1 1 0 01-1 1H5a1 1 0 01-1-1V5a1 1 0 011-1h11', img: 'M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15 9h.01', txt: 'M4 6h16M4 12h16M4 18h10', gente: 'M16 19a4 4 0 00-8 0M12 11a3 3 0 100-6 3 3 0 000 6zM20 19a3 3 0 00-3-3M17 5a3 3 0 010 6', etq: 'M3 12V4h8l9 9-8 8-9-9zM7.5 7.5h.01', link: 'M10 14a5 5 0 007.5.5l3-3a5 5 0 00-7-7l-1.7 1.7M14 10a5 5 0 00-7.5-.5l-3 3a5 5 0 007 7l1.7-1.7', rel: 'M4 20V10M10 20V4M16 20v-7M22 20H2', hist: 'M12 8v4l3 2M3 12a9 9 0 109-9 9 9 0 00-6.4 2.6L3 8M3 3v5h5', arq: 'M4 7h16v13H4zM2 3h20v4H2zM10 12h4', mais3: 'M5 12h.01M12 12h.01M19 12h.01' };
  const FOTO = (k) => 'https://yamb.com.br/assets/team/' + ((EQ[k] && EQ[k].foto) || 'gabriel-santos') + '.png';
  const av = (k, t) => '<img class="av" src="' + FOTO(k) + '" alt="' + esc(t === false ? '' : nome(k)) + '" title="' + esc(nome(k)) + '" loading="lazy">';
  const nome = (k) => (EQ[k] ? EQ[k].nome : k || '—'), primeiro = (k) => nome(k).split(' ')[0];
  const p2 = (n) => String(n).padStart(2, '0');
  const hojeS = () => { const d = new Date(); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); };
  const dataBr = (s) => s ? s.slice(8, 10) + '/' + s.slice(5, 7) : '';
  const quando = (ms) => { const m = Math.round((Date.now() - ms) / 6e4); return m < 1 ? 'agora' : m < 60 ? 'há ' + m + ' min' : m < 1440 ? 'há ' + Math.round(m / 60) + ' h' : new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' + new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }); };
  const kb = (n) => n > 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  const toast = (t, ruim) => { const el = $('#toast'); el.textContent = t; el.className = 'toast on' + (ruim ? ' ruim' : ''); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('on'), 3200); };

  async function api(caminho, op = {}) {
    const h = { 'x-q': '1' }; let body = op.body;
    if (body && !(body instanceof Blob) && !(body instanceof ArrayBuffer)) { h['content-type'] = 'application/json'; body = JSON.stringify(body); } else if (op.tipo) h['content-type'] = op.tipo;
    const r = await fetch('/api' + caminho, { method: op.method || 'GET', headers: h, body, credentials: 'same-origin' });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && caminho !== '/entrar') { EU = null; mostraLogin(); throw new Error(j.erro || 'Entre de novo.'); }
    if (!r.ok) throw new Error(j.erro || 'Algo deu errado.');
    return j;
  }
  const tenta = async (f, msg) => { try { const r = await f(); if (msg) toast(msg); return r; } catch (e) { toast(e.message, true); return null; } };

  let EU = null, EQ = {}, ATUAL = null, polling = null;

  /* ---------- login ---------- */
  function mostraLogin() {
    $('#topo').hidden = true; fechaModal();
    $('#conteudo').innerHTML = '<div class="login"><form id="fLogin" novalidate><img src="/flor-192.png" alt=""><h1>Quadros</h1><p class="mut" style="margin:0;text-align:center">Entre com o mesmo usuário e senha do interno.</p>' +
      '<div><label class="rot" for="lU">Usuário</label><input class="campo" id="lU" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="ex.: gabriel.santos"></div>' +
      '<div><label class="rot" for="lS">Senha</label><input class="campo" id="lS" type="password" autocomplete="current-password"></div><span class="erro" id="lE" role="alert"></span><button class="botao" type="submit">Entrar</button></form></div>';
    $('#fLogin').onsubmit = async (e) => {
      e.preventDefault(); const b = e.target.querySelector('button'); $('#lE').textContent = '';
      if (!$('#lU').value.trim() || !$('#lS').value) { $('#lE').textContent = 'Informe usuário e senha.'; return; }
      b.disabled = true; b.textContent = 'Entrando…';
      try { await api('/entrar', { method: 'POST', body: { usuario: $('#lU').value, senha: $('#lS').value } }); $('#lS').value = ''; await inicia(); }
      catch (x) { $('#lE').textContent = x.message; b.disabled = false; b.textContent = 'Entrar'; $('#lS').focus(); }
    };
    $('#lU').focus();
  }

  async function inicia() {
    try { EU = await api('/eu'); } catch (e) { return; }
    const eq = await api('/equipe'); EQ = Object.fromEntries(eq.map((p) => [p.id, p]));
    $('#topo').hidden = false; $('#btEu').innerHTML = av(EU.quem);
    sino(); clearInterval(inicia._s); inicia._s = setInterval(sino, 60000);
    rota();
  }

  /* ---------- avisos e conta ---------- */
  async function sino() { const m = await api('/minhas').catch(() => null); if (!m) return; const n = $('#sinoN'); n.hidden = !m.avisos; n.textContent = m.avisos > 99 ? '99+' : m.avisos; }
  $('#btSino').onclick = async (e) => {
    e.stopPropagation(); const p = $('#popSino'); $('#popEu').hidden = true;
    if (!p.hidden) { p.hidden = true; $('#btSino').setAttribute('aria-expanded', 'false'); return; }
    p.hidden = false; $('#btSino').setAttribute('aria-expanded', 'true'); p.innerHTML = '<p class="mut">Carregando…</p>';
    const l = await tenta(() => api('/avisos')); if (!l) return;
    p.innerHTML = '<h2>Avisos</h2>' + (l.map((a) => '<a class="aviso' + (a.lido ? '' : ' novo') + '" href="#/q/' + esc(a.quadro_id) + '/c/' + esc(a.card_id) + '">' + av(a.quem) + '<span>' + esc(a.texto) + '<small>' + quando(a.em) + '</small></span></a>').join('') || '<p class="mut">Nenhum aviso por enquanto.</p>');
    if (l.some((a) => !a.lido)) { await api('/avisos/lidos', { method: 'POST', body: {} }).catch(() => {}); $('#sinoN').hidden = true; }
  };
  $('#btEu').onclick = (e) => {
    e.stopPropagation(); const p = $('#popEu'); $('#popSino').hidden = true; p.hidden = !p.hidden;
    p.innerHTML = '<div style="display:flex;gap:10px;align-items:center;margin-bottom:12px">' + av(EU.quem) + '<b>' + esc(nome(EU.quem)) + '</b></div><a class="chip" href="#/busca?quem=' + EU.quem + '&abertos=1" style="width:100%;margin-bottom:8px">Minhas tarefas</a><button class="botao sec" id="btSair" style="width:100%">Sair</button>';
    $('#btSair').onclick = async () => { await api('/sair', { method: 'POST', body: {} }).catch(() => {}); EU = null; p.hidden = true; mostraLogin(); };
  };
  document.addEventListener('click', (e) => { ['#popSino', '#popEu'].forEach((s) => { const p = $(s); if (!p.hidden && !p.contains(e.target)) p.hidden = true; }); });

  /* ---------- rotas ---------- */
  function trilha(partes) { $('#trilha').innerHTML = partes.map((x, i) => i < partes.length - 1 ? '<a href="' + x[1] + '">' + esc(x[0]) + '</a><span class="mut">›</span>' : '<b>' + esc(x[0]) + '</b>').join(''); }
  async function rota() {
    if (!EU) return;
    const h = location.hash.slice(1) || '/', [cam, qs] = h.split('?'), p = cam.split('/').filter(Boolean), par = new URLSearchParams(qs || '');
    clearInterval(polling); polling = null;
    $$('.pop').forEach((x) => { x.hidden = true; });
    if (p[0] === 'q' && p[1]) { if (!ATUAL || ATUAL.quadro.id !== p[1] || !$('#board')) await telaQuadro(p[1]); if (p[2] === 'c' && p[3]) abreCard(p[3]); else fechaModal(); polling = setInterval(() => { if (!document.hidden && $('#modal').hidden) recarrega(); }, 20000); return; }
    fechaModal(); ATUAL = null;
    if (p[0] === 'r' && p[1]) return telaRelatorio(p[1], +par.get('dias') || 30);
    if (p[0] === 'busca') return telaBusca(par);
    if (p[0] === 'c' && p[1]) { const d = await tenta(() => api('/cards/' + p[1])); if (d) location.replace('#/q/' + d.card.quadro_id + '/c/' + p[1]); return; }
    return telaInicio(par.get('tipo') || 'todos');
  }
  addEventListener('hashchange', rota);

  /* ---------- início: lista de quadros ---------- */
  async function telaInicio(tipo) {
    trilha([['Quadros', '#/']]); document.title = 'Quadros · YAMB';
    const [qs, m] = await Promise.all([tenta(() => api('/quadros')), tenta(() => api('/minhas'))]); if (!qs) return;
    const hoje = hojeS(), f = qs.filter((q) => tipo === 'todos' || q.tipo === tipo);
    const card = (q) => '<a class="qcard" href="#/q/' + q.id + '"><span class="tipo">' + (q.tipo === 'cliente' ? 'Cliente' : 'Equipe') + '</span><h2>' + esc(q.nome) + '</h2><span class="num"><span>' + q.abertos + ' em aberto</span>' + (q.atrasados ? '<span class="bad">' + q.atrasados + ' atrasado' + (q.atrasados > 1 ? 's' : '') + '</span>' : '') + '</span></a>';
    const minhas = (m && m.tarefas) || [];
    $('#conteudo').innerHTML = '<div class="cab"><h1>Quadros</h1><span class="esp"></span>' + ['todos', 'equipe', 'cliente'].map((t) => '<a class="chip' + (t === tipo ? ' on' : '') + '" href="#/?tipo=' + t + '">' + { todos: 'Todos', equipe: 'Equipe', cliente: 'Clientes' }[t] + '</a>').join('') + '<button class="botao" id="btNovoQ">' + S(IC.mais) + 'Novo quadro</button></div>' +
      (minhas.length ? '<div class="secao">Minhas tarefas em aberto</div><div class="minhas">' + minhas.slice(0, 8).map((t) => '<a class="linha-t" href="#/q/' + t.quadro_id + '/c/' + t.id + '"><span class="t">' + esc(t.titulo) + '</span><span class="mut" style="font-size:12px">' + esc(t.quadro) + ' · ' + esc(t.coluna) + '</span>' + (t.prazo ? '<span class="prazo' + (t.prazo < hoje ? ' venc' : t.prazo === hoje ? ' hoje' : '') + '">' + dataBr(t.prazo) + '</span>' : '') + '</a>').join('') + (minhas.length > 8 ? '<a class="chip" href="#/busca?quem=' + EU.quem + '&abertos=1" style="align-self:flex-start">Ver todas (' + minhas.length + ')</a>' : '') + '</div>' : '') +
      '<div class="secao">' + (tipo === 'cliente' ? 'Quadros de clientes' : tipo === 'equipe' ? 'Quadros da equipe' : 'Todos os quadros') + '</div>' +
      (f.length ? '<div class="grade">' + f.map(card).join('') + '</div>' : '<div class="vazio">Nenhum quadro aqui ainda. Crie o primeiro em <b>Novo quadro</b>.</div>');
    $('#btNovoQ').onclick = () => novoQuadro(qs);
  }

  async function novoQuadro(qs) {
    abreModal('<h2 id="mTit" style="margin:0 0 16px;color:var(--gold2)">Novo quadro</h2><form id="fNQ" style="display:flex;flex-direction:column;gap:14px">' +
      '<div><span class="rot">Para quê</span><div style="display:flex;gap:8px"><label class="chip on"><input type="radio" name="t" value="equipe" checked class="sr">Tarefas da equipe</label><label class="chip"><input type="radio" name="t" value="cliente" class="sr">Cliente</label></div></div>' +
      '<div id="nqCli" hidden><label class="rot" for="nqC">Cliente</label><select class="campo" id="nqC"><option value="">Carregando…</option></select></div>' +
      '<div id="nqNome"><label class="rot" for="nqN">Nome do quadro</label><input class="campo" id="nqN" maxlength="80" placeholder="ex.: Equipe YAMB"></div><span class="erro" id="nqE" role="alert"></span>' +
      '<div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="botao sec" data-fecha>Cancelar</button><button class="botao">Criar quadro</button></div></form>', true);
    const f = $('#fNQ'), tipo = () => f.t.value;
    f.querySelectorAll('input[name=t]').forEach((r) => { r.onchange = () => { f.querySelectorAll('label.chip').forEach((l) => l.classList.toggle('on', l.contains(f.querySelector('input[name=t]:checked')))); $('#nqCli').hidden = tipo() !== 'cliente'; $('#nqNome').hidden = tipo() === 'cliente'; }; });
    const cls = await tenta(() => api('/clientes')) || [], tem = new Set(qs.filter((q) => q.cliente).map((q) => q.cliente));
    $('#nqC').innerHTML = '<option value="">Escolha o cliente</option>' + cls.filter((c) => !tem.has(c)).sort().map((c) => '<option>' + esc(c) + '</option>').join('');
    $('#nqN').focus();
    f.onsubmit = async (e) => {
      e.preventDefault(); const t = tipo(), c = $('#nqC').value, n = $('#nqN').value.trim();
      if (t === 'cliente' && !c) return ($('#nqE').textContent = 'Escolha o cliente.'); if (t === 'equipe' && !n) return ($('#nqE').textContent = 'Dê um nome ao quadro.');
      const r = await tenta(() => api('/quadros', { method: 'POST', body: { tipo: t, cliente: c, nome: t === 'cliente' ? titulo(c) : n } })); if (!r) return;
      fechaModal(true); location.hash = '#/q/' + r.id;
    };
  }
  const titulo = (s) => String(s || '').toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());

  /* ---------- quadro ---------- */
  let filtro = { meus: false, q: '' };
  async function telaQuadro(id) {
    $('#conteudo').innerHTML = '<p class="mut">Carregando o quadro…</p>';
    const d = await tenta(() => api('/quadros/' + id)); if (!d) { $('#conteudo').innerHTML = '<div class="vazio">Quadro não encontrado. <a href="#/">Voltar</a></div>'; return; }
    ATUAL = d; filtro = { meus: false, q: '' }; pintaQuadro();
  }
  async function recarrega() {
    if (!ATUAL) return; const d = await api('/quadros/' + ATUAL.quadro.id).catch(() => null); if (!d) return;
    if (JSON.stringify(d) !== JSON.stringify(ATUAL) && !document.activeElement.closest('.add-form,.col-cab input')) { ATUAL = d; pintaQuadro(); }
  }
  const etqDe = (id) => ATUAL.etiquetas.find((e) => e.id === id);
  function cardHtml(c, col) {
    const hoje = hojeS(), ch = c.checklist || [], fe = ch.filter((i) => i.ok).length;
    const pz = c.prazo ? '<span class="prazo' + (col.finaliza ? ' feito' : c.prazo < hoje ? ' venc' : c.prazo === hoje ? ' hoje' : '') + '">' + S(IC.cal) + dataBr(c.prazo) + '</span>' : '';
    const et = (c.etiquetas || []).map(etqDe).filter(Boolean);
    const k = ATUAL.colunas.findIndex((x) => x.id === col.id);
    return '<div class="card" draggable="true" data-id="' + c.id + '" role="button" tabindex="0" aria-label="' + esc(c.titulo) + '">' + (c.capa ? '<div class="capa" style="background-image:url(/api/arquivos/' + esc(c.capa) + ')"></div>' : '') +
      (et.length ? '<div class="etqs">' + et.map((e) => '<span class="etq" style="--c:' + e.cor + '">' + esc(e.nome) + '</span>').join('') + '</div>' : '') +
      '<span class="tit">' + esc(c.titulo) + '</span><div class="rodape">' + pz + (c.tem_desc ? '<span title="Tem descrição">' + S(IC.txt) + '</span>' : '') + (ch.length ? '<span title="Checklist">' + S(IC.chk) + fe + '/' + ch.length + '</span>' : '') + (c.com ? '<span title="Comentários">' + S(IC.com) + c.com + '</span>' : '') + (c.arq ? '<span title="Arquivos">' + S(IC.clip) + c.arq + '</span>' : '') + (c.demanda ? '<span title="Ligado a uma demanda do interno">' + S(IC.link) + '</span>' : '') + '<span class="esp"></span><span class="avs">' + (c.responsaveis || []).slice(0, 3).map((r) => av(r)).join('') + '</span></div>' +
      '<div class="mover">' + (k > 0 ? '<button type="button" data-mv="-1" aria-label="Mover para ' + esc(ATUAL.colunas[k - 1].nome) + '">← ' + esc(ATUAL.colunas[k - 1].nome) + '</button>' : '') + (k < ATUAL.colunas.length - 1 ? '<button type="button" data-mv="1" aria-label="Mover para ' + esc(ATUAL.colunas[k + 1].nome) + '">' + esc(ATUAL.colunas[k + 1].nome) + ' →</button>' : '') + '</div></div>';
  }
  function pintaQuadro() {
    const d = ATUAL, q = d.quadro; document.title = q.nome + ' · Quadros';
    trilha([['Quadros', '#/'], [q.nome, '#/q/' + q.id]]);
    const vis = (c) => (!filtro.meus || (c.responsaveis || []).includes(EU.quem)) && (!filtro.q || c.titulo.toLowerCase().includes(filtro.q.toLowerCase()));
    const rol = $('#board') ? $('#board').scrollLeft : 0, rolCol = Object.fromEntries($$('.col[data-col]').map((c) => [c.dataset.col, $('.col-cards', c).scrollTop]));
    $('#conteudo').innerHTML = '<div class="cab"><h1>' + esc(q.nome) + '</h1><span class="chip" style="pointer-events:none">' + (q.tipo === 'cliente' ? 'Cliente' : 'Equipe') + '</span><span class="esp"></span>' +
      '<label class="sr" for="fQ">Filtrar cards</label><input class="campo" id="fQ" placeholder="Filtrar cards…" style="width:190px;height:34px;border-radius:999px" value="' + esc(filtro.q) + '">' +
      '<button class="chip' + (filtro.meus ? ' on' : '') + '" id="fMeus" aria-pressed="' + filtro.meus + '">' + S(IC.gente) + 'Só os meus</button><a class="chip" href="#/r/' + q.id + '">' + S(IC.rel) + 'Relatório</a><button class="chip" id="qMenu" aria-label="Opções do quadro">' + S(IC.mais3) + '</button></div>' +
      '<div class="board" id="board">' + d.colunas.map((col) => { const cs = d.cards.filter((c) => c.coluna_id === col.id).sort((a, b) => a.ordem - b.ordem); const vs = cs.filter(vis);
        return '<section class="col" data-col="' + col.id + '" aria-label="' + esc(col.nome) + '"><div class="col-cab"><button class="nome" data-ren title="Renomear coluna">' + esc(col.nome) + '</button>' + (col.finaliza ? '<span class="ok" title="Cards aqui contam como concluídos">' + S('M5 12l5 5L20 7') + '</span>' : '') + '<span class="n">' + cs.length + '</span><button class="bt-ico" style="width:30px;height:30px;border:0;background:none" data-cmenu aria-label="Opções da coluna ' + esc(col.nome) + '">' + S(IC.mais3) + '</button></div>' +
          '<div class="col-cards">' + vs.map((c) => cardHtml(c, col)).join('') + '</div><div class="col-pe"><button class="add" data-add>' + S(IC.mais) + 'Adicionar card</button></div></section>'; }).join('') +
      '<section class="col col-nova"><div class="col-pe" style="padding:12px"><button class="add" id="addCol">' + S(IC.mais) + 'Nova coluna</button></div></section></div>';
    $('#board').scrollLeft = rol; $$('.col[data-col]').forEach((c) => { if (rolCol[c.dataset.col]) $('.col-cards', c).scrollTop = rolCol[c.dataset.col]; });
    $('#fQ').oninput = (e) => { filtro.q = e.target.value; const pos = e.target.selectionStart; pintaQuadro(); const i = $('#fQ'); i.focus(); i.setSelectionRange(pos, pos); };
    $('#fMeus').onclick = () => { filtro.meus = !filtro.meus; pintaQuadro(); };
    $('#qMenu').onclick = (e) => { e.stopPropagation(); menuQuadro(e.currentTarget); };
    $('#addCol').onclick = (e) => formInline(e.currentTarget, 'Nome da coluna', async (v) => { await tenta(() => api('/colunas', { method: 'POST', body: { quadro_id: q.id, nome: v } })); await recarregaJa(); });
    $$('.col').forEach((sec) => {
      const col = d.colunas.find((c) => c.id === sec.dataset.col); if (!col) return;
      const add = $('[data-add]', sec); if (add) add.onclick = () => formInline(add, 'Título do card', async (v) => { const r = await tenta(() => api('/cards', { method: 'POST', body: { coluna_id: col.id, titulo: v } })); await recarregaJa(); const de = $('.col[data-col="' + col.id + '"] [data-add]'); if (r && de) { de.click(); const l = $('.col[data-col="' + col.id + '"] .col-cards'); l.scrollTop = l.scrollHeight; } });
      const ren = $('[data-ren]', sec); if (ren) ren.onclick = () => renomeia(ren, col);
      const cm = $('[data-cmenu]', sec); if (cm) cm.onclick = (e) => { e.stopPropagation(); menuColuna(cm, col); };
    });
    $$('.card').forEach((el) => {
      el.onclick = (e) => { const mv = e.target.closest('[data-mv]'); if (mv) { e.stopPropagation(); moveCol(el.dataset.id, +mv.dataset.mv); return; } location.hash = '#/q/' + q.id + '/c/' + el.dataset.id; };
      el.onkeydown = (e) => { if (e.key === 'Enter' && e.target === el) el.click(); };
    });
    arrastar();
  }
  const recarregaJa = async () => { const d = await tenta(() => api('/quadros/' + ATUAL.quadro.id)); if (d) { ATUAL = d; pintaQuadro(); } };

  function formInline(bt, ph, salva) {
    const box = document.createElement('form'); box.className = 'add-form';
    box.innerHTML = '<label class="sr">' + esc(ph) + '</label><textarea class="campo" rows="2" maxlength="200" placeholder="' + esc(ph) + '" style="min-height:60px"></textarea><div class="lin"><button class="botao" style="height:32px">Adicionar</button><button type="button" class="botao sec" style="height:32px">Cancelar</button></div>';
    bt.replaceWith(box); const ta = $('textarea', box); ta.focus();
    const fim = () => { box.replaceWith(bt); };
    $('.sec', box).onclick = fim;
    ta.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); box.requestSubmit(); } if (e.key === 'Escape') fim(); };
    box.onsubmit = async (e) => { e.preventDefault(); const v = ta.value.trim(); if (!v) return ta.focus(); ta.disabled = true; await salva(v); };
  }
  function renomeia(bt, col) {
    const i = document.createElement('input'); i.className = 'campo'; i.value = col.nome; i.maxLength = 40; i.style.height = '30px'; i.setAttribute('aria-label', 'Nome da coluna');
    bt.replaceWith(i); i.focus(); i.select();
    let feito = false; const salva = async () => { if (feito) return; feito = true; const v = i.value.trim(); if (v && v !== col.nome) await tenta(() => api('/colunas/' + col.id, { method: 'PATCH', body: { nome: v } })); await recarregaJa(); };
    i.onblur = salva; i.onkeydown = (e) => { if (e.key === 'Enter') i.blur(); if (e.key === 'Escape') { feito = true; recarregaJa(); } };
  }
  function menuAncorado(bt, itens) {
    const p = $('#popEu'); $('#popSino').hidden = true; const r = bt.getBoundingClientRect();
    p.innerHTML = itens.map((x, k) => '<button class="botao ' + (x[2] || 'sec') + '" data-k="' + k + '" style="width:100%;margin-bottom:6px;justify-content:flex-start">' + esc(x[0]) + '</button>').join('');
    p.style.top = Math.min(innerHeight - 200, r.bottom + 6) + 'px'; p.style.right = Math.max(14, innerWidth - r.right) + 'px'; p.hidden = false;
    $$('[data-k]', p).forEach((b) => { b.onclick = (e) => { e.stopPropagation(); p.hidden = true; p.style.top = ''; p.style.right = ''; itens[+b.dataset.k][1](); }; });
    setTimeout(() => { const f = (e) => { if (!p.contains(e.target)) { p.hidden = true; p.style.top = ''; p.style.right = ''; document.removeEventListener('click', f); } }; document.addEventListener('click', f); });
  }
  function menuColuna(bt, col) {
    const k = ATUAL.colunas.indexOf(col), cols = ATUAL.colunas;
    const ordem = async (dir) => { const o = cols[k + dir]; if (!o) return; await Promise.all([api('/colunas/' + col.id, { method: 'PATCH', body: { ordem: o.ordem } }), api('/colunas/' + o.id, { method: 'PATCH', body: { ordem: col.ordem } })]).catch((e) => toast(e.message, true)); recarregaJa(); };
    menuAncorado(bt, [
      [col.finaliza ? 'Deixar de contar como concluído' : 'Cards aqui contam como concluídos', async () => { await tenta(() => api('/colunas/' + col.id, { method: 'PATCH', body: { finaliza: !col.finaliza } })); recarregaJa(); }],
      ...(k > 0 ? [['Mover coluna para a esquerda', () => ordem(-1)]] : []), ...(k < cols.length - 1 ? [['Mover coluna para a direita', () => ordem(1)]] : []),
      ['Apagar coluna (precisa estar vazia)', async () => { if (await tenta(() => api('/colunas/' + col.id, { method: 'DELETE' }), 'Coluna apagada.')) recarregaJa(); }, 'perigo'],
    ]);
  }
  function menuQuadro(bt) {
    const q = ATUAL.quadro;
    menuAncorado(bt, [
      ['Renomear quadro', () => abreModal('<h2 id="mTit" style="margin:0 0 14px;color:var(--gold2)">Renomear quadro</h2><form id="fRQ" style="display:flex;flex-direction:column;gap:12px"><input class="campo" id="rqN" maxlength="80" value="' + esc(q.nome) + '" aria-label="Nome do quadro"><div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="botao sec" data-fecha>Cancelar</button><button class="botao">Salvar</button></div></form>', true) || (($('#fRQ').onsubmit = async (e) => { e.preventDefault(); if (await tenta(() => api('/quadros/' + q.id, { method: 'PATCH', body: { nome: $('#rqN').value } }), 'Quadro renomeado.')) { fechaModal(true); recarregaJa(); } }), $('#rqN').focus())],
      ['Etiquetas do quadro', () => gerenciaEtiquetas()],
      ['Arquivar quadro', async () => { if (!confirm('Arquivar o quadro "' + q.nome + '"? Ele some da lista, mas nada é apagado.')) return; if (await tenta(() => api('/quadros/' + q.id, { method: 'PATCH', body: { arquivado: true } }), 'Quadro arquivado.')) location.hash = '#/'; }, 'perigo'],
    ]);
  }

  async function moveCol(id, dir) {
    const c = ATUAL.cards.find((x) => x.id === id), k = ATUAL.colunas.findIndex((x) => x.id === c.coluna_id), alvo = ATUAL.colunas[k + dir]; if (!alvo) return;
    const fim = Math.max(0, ...ATUAL.cards.filter((x) => x.coluna_id === alvo.id).map((x) => x.ordem)) + 1;
    c.coluna_id = alvo.id; c.ordem = fim; pintaQuadro();
    await tenta(() => api('/cards/' + id, { method: 'PATCH', body: { coluna_id: alvo.id, ordem: fim } }), 'Movido para ' + alvo.nome + '.'); recarregaJa();
  }
  function arrastar() {
    let arr = null; const fant = document.createElement('div'); fant.className = 'card fantasma';
    $$('.card').forEach((el) => {
      el.ondragstart = (e) => { arr = el.dataset.id; el.classList.add('arrasta'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', arr); };
      el.ondragend = () => { el.classList.remove('arrasta'); fant.remove(); $$('.col').forEach((c) => c.classList.remove('sobre')); };
    });
    $$('.col[data-col]').forEach((col) => {
      const lista = $('.col-cards', col);
      col.ondragover = (e) => { if (!arr) return; e.preventDefault(); col.classList.add('sobre'); const dep = $$('.card:not(.arrasta):not(.fantasma)', lista).find((c) => e.clientY < c.getBoundingClientRect().top + c.offsetHeight / 2); dep ? lista.insertBefore(fant, dep) : lista.appendChild(fant); };
      col.ondragleave = (e) => { if (!col.contains(e.relatedTarget)) { col.classList.remove('sobre'); fant.remove(); } };
      col.ondrop = async (e) => {
        e.preventDefault(); if (!arr) return; const id = arr; arr = null; col.classList.remove('sobre');
        const antes = fant.previousElementSibling && fant.previousElementSibling.dataset.id, depois = fant.nextElementSibling && fant.nextElementSibling.dataset.id; fant.remove();
        const o = (i) => (ATUAL.cards.find((c) => c.id === i) || {}).ordem;
        const a = antes ? o(antes) : null, b = depois ? o(depois) : null, ordem = a != null && b != null ? (a + b) / 2 : a != null ? a + 1 : b != null ? b - 1 : 1;
        const c = ATUAL.cards.find((x) => x.id === id), mudouCol = c.coluna_id !== col.dataset.col;
        c.coluna_id = col.dataset.col; c.ordem = ordem; pintaQuadro();
        await tenta(() => api('/cards/' + id, { method: 'PATCH', body: { coluna_id: col.dataset.col, ordem } }), mudouCol ? 'Movido para ' + ATUAL.colunas.find((k) => k.id === col.dataset.col).nome + '.' : null); recarregaJa();
      };
    });
  }

  async function gerenciaEtiquetas() {
    const pinta = () => {
      abreModal('<h2 id="mTit" style="margin:0 0 14px;color:var(--gold2)">Etiquetas do quadro</h2><div style="display:flex;flex-direction:column;gap:8px">' + ATUAL.etiquetas.map((e) => '<div style="display:flex;gap:8px;align-items:center"><input type="color" value="' + e.cor + '" data-cor="' + e.id + '" aria-label="Cor de ' + esc(e.nome) + '" style="width:40px;height:34px;border:0;background:none"><input class="campo" value="' + esc(e.nome) + '" data-nome="' + e.id + '" maxlength="30" aria-label="Nome da etiqueta" style="height:34px"><button class="bt-ico" data-del="' + e.id + '" aria-label="Apagar ' + esc(e.nome) + '">' + S(IC.x) + '</button></div>').join('') +
        '<form id="fNE" style="display:flex;gap:8px;margin-top:8px"><input type="color" value="#F5C86F" id="neC" aria-label="Cor" style="width:40px;height:34px;border:0;background:none"><input class="campo" id="neN" maxlength="30" placeholder="Nova etiqueta" style="height:34px"><button class="botao" style="height:34px">Criar</button></form><div style="text-align:right;margin-top:10px"><button class="botao sec" data-fecha>Fechar</button></div></div>', true);
      $$('[data-cor],[data-nome]').forEach((i) => { i.onchange = async () => { const id = i.dataset.cor || i.dataset.nome; await tenta(() => api('/etiquetas/' + id, { method: 'PATCH', body: i.dataset.cor ? { cor: i.value } : { nome: i.value } })); await recarregaJa(); }; });
      $$('[data-del]').forEach((b) => { b.onclick = async () => { await tenta(() => api('/etiquetas/' + b.dataset.del, { method: 'DELETE' })); await recarregaJa(); pinta(); }; });
      $('#fNE').onsubmit = async (e) => { e.preventDefault(); if (!$('#neN').value.trim()) return; await tenta(() => api('/etiquetas', { method: 'POST', body: { quadro_id: ATUAL.quadro.id, nome: $('#neN').value, cor: $('#neC').value } })); await recarregaJa(); pinta(); };
    };
    pinta();
  }

  /* ---------- modal ---------- */
  let modalLivre = false;
  function abreModal(html, livre) { modalLivre = !!livre; $('#modalCaixa').innerHTML = '<button class="bt-ico fecha" data-fecha aria-label="Fechar">' + S(IC.x) + '</button>' + html; $('#modal').hidden = false; document.body.style.overflow = 'hidden'; }
  function fechaModal(soModal) {
    if ($('#modal').hidden) return; $('#modal').hidden = true; document.body.style.overflow = ''; $('#modalCaixa').innerHTML = ''; CARD = null;
    if (!soModal && !modalLivre && ATUAL && /\/c\//.test(location.hash)) location.hash = '#/q/' + ATUAL.quadro.id;
  }
  $('#modal').addEventListener('click', (e) => { if (e.target.closest('[data-fecha]')) { e.preventDefault(); modalLivre ? fechaModal(true) : fechaModal(); } });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('#modal').hidden && !e.target.closest('textarea,input')) modalLivre ? fechaModal(true) : fechaModal(); });

  /* ---------- card aberto ---------- */
  let CARD = null;
  async function abreCard(id) {
    if (!$('#modal').hidden && CARD && CARD.card.id === id) return;
    abreModal('<p class="mut">Abrindo o card…</p>');
    const d = await tenta(() => api('/cards/' + id)); if (!d) { fechaModal(); return; }
    CARD = d; pintaCard();
  }
  const salvaCard = async (corpo, msg) => { const r = await tenta(() => api('/cards/' + CARD.card.id, { method: 'PATCH', body: corpo }), msg); if (r) { const d = await api('/cards/' + CARD.card.id).catch(() => null); if (d) { CARD = d; pintaCard(); } recarregaJa(); } return r; };
  function pintaCard() {
    const { card: c, comentarios, arquivos, historico, quadro, colunas, etiquetas } = CARD, col = colunas.find((k) => k.id === c.coluna_id) || {};
    const ch = c.checklist || [], fe = ch.filter((i) => i.ok).length, imgs = arquivos.filter((a) => a.tipo.startsWith('image/'));
    const el = $('#modalCaixa'), rolagem = $('#modal').scrollTop;
    el.innerHTML = '<button class="bt-ico fecha" data-fecha aria-label="Fechar card">' + S(IC.x) + '</button>' + (c.capa ? '<div class="m-capa" style="background-image:url(/api/arquivos/' + esc(c.capa) + ')"></div>' : '') +
      '<div class="m-cab"><label class="sr" for="cTit">Título</label><textarea id="cTit" rows="1" maxlength="200">' + esc(c.titulo) + '</textarea></div>' +
      '<p class="m-onde">no quadro <a href="#/q/' + quadro.id + '">' + esc(quadro.nome) + '</a> · <label class="sr" for="cCol">Coluna</label><select id="cCol" class="campo" style="display:inline-block;width:auto;height:30px;padding:0 8px">' + colunas.map((k) => '<option value="' + k.id + '"' + (k.id === c.coluna_id ? ' selected' : '') + '>' + esc(k.nome) + '</option>').join('') + '</select> · criado por ' + esc(primeiro(c.criado_por)) + ' ' + (c.criado_em ? quando(c.criado_em) : '') + '</p>' +
      '<div class="m-grade"><div>' +
        '<div class="bloco"><h3>' + S(IC.txt) + 'Descrição</h3><div class="desc" id="cDesc" tabindex="0" role="button" aria-label="Editar descrição">' + esc(c.descricao) + '</div></div>' +
        '<div class="bloco"><h3>' + S(IC.chk) + 'Checklist' + (ch.length ? ' <span class="mut" style="letter-spacing:0">' + fe + '/' + ch.length + '</span>' : '') + '</h3>' + (ch.length ? '<div class="chk-barra"><i style="width:' + Math.round(fe / ch.length * 100) + '%"></i></div>' : '') +
          '<div class="chk">' + ch.map((i) => '<label class="chk-item' + (i.ok ? ' ok' : '') + '"><input type="checkbox" data-chk="' + esc(i.id) + '"' + (i.ok ? ' checked' : '') + '><span>' + esc(i.t) + '</span><button type="button" data-chkdel="' + esc(i.id) + '" aria-label="Apagar item">' + S(IC.x) + '</button></label>').join('') + '</div>' +
          '<form id="fChk" style="display:flex;gap:6px;margin-top:6px"><label class="sr" for="chkN">Novo item</label><input class="campo" id="chkN" maxlength="300" placeholder="Adicionar um passo" style="height:34px"><button class="botao sec" style="height:34px">Adicionar</button></form></div>' +
        '<div class="bloco"><h3>' + S(IC.img) + 'Imagens e arquivos</h3><div class="arqs">' + arquivos.map((a) => (a.tipo.startsWith('image/') ? '<a class="arq" href="/api/arquivos/' + a.id + '" target="_blank" rel="noopener"><img src="/api/arquivos/' + a.id + '" alt="' + esc(a.nome) + '" loading="lazy">' : '<a class="arq" href="/api/arquivos/' + a.id + '" target="_blank" rel="noopener" download>' + S(IC.clip) + '<span>' + esc(a.nome) + '<br><span class="mut">' + kb(a.bytes) + '</span></span>') +
          '<span class="ac">' + (a.tipo.startsWith('image/') && c.capa !== a.id ? '<button type="button" data-capa="' + a.id + '">Capa</button>' : '') + '<button type="button" data-adel="' + a.id + '" aria-label="Remover ' + esc(a.nome) + '">Remover</button></span></a>').join('') + '</div>' +
          '<div class="solta" id="cSolta" tabindex="0" role="button" style="margin-top:8px">' + S('M12 16V4M7 9l5-5 5 5M4 20h16') + '<br>Arraste aqui, cole (Ctrl+V) ou toque para escolher · fotos são reduzidas antes de subir</div><input type="file" id="cArq" multiple hidden></div>' +
        '<div class="bloco"><h3>' + S(IC.com) + 'Comentários</h3><div class="coms">' + comentarios.map((m) => '<div class="com">' + av(m.quem) + '<div class="bal"><small><b>' + esc(primeiro(m.quem)) + '</b> · ' + quando(m.em) + '</small>' + esc(m.texto) + '</div></div>').join('') +
          '<form id="fCom" class="com">' + av(EU.quem) + '<div style="flex:1;display:flex;flex-direction:column;gap:6px"><label class="sr" for="comT">Comentário</label><textarea class="campo" id="comT" rows="2" maxlength="4000" placeholder="Escreva um comentário… use @nome para chamar alguém" style="min-height:60px"></textarea><button class="botao" style="align-self:flex-end;height:34px">Comentar</button></div></form></div></div>' +
        '<details class="bloco"><summary class="mut" style="cursor:pointer">' + S(IC.hist) + ' Histórico (' + historico.length + ')</summary><div class="hist" style="margin-top:8px">' + historico.map((h) => '<span><b>' + esc(primeiro(h.quem)) + '</b> ' + esc(h.acao) + ' · ' + quando(h.em) + '</span>').join('') + '</div></details>' +
      '</div><div class="m-lado">' +
        '<div><span class="rot">Responsáveis</span><div class="pessoas">' + Object.keys(EQ).map((k) => '<button type="button" class="pessoa' + (c.responsaveis.includes(k) ? ' on' : '') + '" data-resp="' + k + '" aria-pressed="' + c.responsaveis.includes(k) + '">' + av(k, false) + esc(primeiro(k)) + '</button>').join('') + '</div></div>' +
        '<div><label class="rot" for="cPrazo">Prazo</label><input type="date" class="campo" id="cPrazo" value="' + esc(c.prazo || '') + '" style="color-scheme:dark"></div>' +
        '<div><span class="rot">Etiquetas</span><div class="etqs">' + etiquetas.map((e) => '<button type="button" class="etq etq-bt' + (c.etiquetas.includes(e.id) ? ' on' : '') + '" style="--c:' + e.cor + '" data-etq="' + e.id + '" aria-pressed="' + c.etiquetas.includes(e.id) + '">' + esc(e.nome) + '</button>').join('') + '</div></div>' +
        '<div><span class="rot">Demanda do interno</span><div id="cDem">' + (c.demanda ? '<a class="chip" href="https://yamb.com.br/interno/#demanda/' + encodeURIComponent(c.demanda) + '" target="_blank" rel="noopener">' + S(IC.link) + 'Abrir no interno</a> <button class="chip" id="cDemX" style="margin-top:6px">Desligar</button>' : '<button class="chip" id="cDemL">' + S(IC.link) + 'Ligar a uma demanda</button>') + '</div></div>' +
        '<div style="margin-top:auto;display:flex;flex-direction:column;gap:8px"><button class="botao sec" id="cCopia">Copiar link do card</button><button class="botao perigo" id="cArqv">Arquivar card</button></div>' +
      '</div></div>';
    $('#modal').scrollTop = rolagem;
    const tit = $('#cTit'), ajusta = () => { tit.style.height = 'auto'; tit.style.height = tit.scrollHeight + 'px'; }; ajusta(); tit.oninput = ajusta;
    tit.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); tit.blur(); } };
    tit.onblur = () => { const v = tit.value.trim(); if (v && v !== c.titulo) salvaCard({ titulo: v }); };
    $('#cCol').onchange = (e) => salvaCard({ coluna_id: e.target.value, ordem: Math.max(0, ...((ATUAL && ATUAL.cards) || []).filter((x) => x.coluna_id === e.target.value).map((x) => x.ordem)) + 1 }, 'Card movido.');
    const desc = $('#cDesc'); desc.onclick = desc.onkeydown = (ev) => {
      if (ev.type === 'keydown' && ev.key !== 'Enter') return;
      const t = document.createElement('div'); t.innerHTML = '<label class="sr" for="cDescT">Descrição</label><textarea class="campo" id="cDescT" rows="6">' + esc(c.descricao) + '</textarea><div style="display:flex;gap:6px;margin-top:6px"><button class="botao" id="dS" style="height:32px">Salvar</button><button class="botao sec" id="dC" style="height:32px">Cancelar</button></div>';
      desc.replaceWith(t); $('#cDescT').focus(); $('#dC').onclick = pintaCard; $('#dS').onclick = () => salvaCard({ descricao: $('#cDescT').value }, 'Descrição salva.');
    };
    $$('[data-chk]').forEach((i) => { i.onchange = () => salvaCard({ checklist: ch.map((x) => x.id === i.dataset.chk ? { ...x, ok: i.checked } : x) }); });
    $$('[data-chkdel]').forEach((b) => { b.onclick = (e) => { e.preventDefault(); salvaCard({ checklist: ch.filter((x) => x.id !== b.dataset.chkdel) }); }; });
    $('#fChk').onsubmit = (e) => { e.preventDefault(); const v = $('#chkN').value.trim(); if (!v) return; salvaCard({ checklist: [...ch, { id: Math.random().toString(36).slice(2, 10), t: v, ok: false }] }).then(() => { const n = $('#chkN'); if (n) n.focus(); }); };
    $$('[data-resp]').forEach((b) => { b.onclick = () => { const k = b.dataset.resp, r = c.responsaveis.includes(k) ? c.responsaveis.filter((x) => x !== k) : [...c.responsaveis, k]; salvaCard({ responsaveis: r }); }; });
    $('#cPrazo').onchange = (e) => salvaCard({ prazo: e.target.value || null }, e.target.value ? 'Prazo definido.' : 'Prazo removido.');
    $$('[data-etq]').forEach((b) => { b.onclick = () => { const k = b.dataset.etq, r = c.etiquetas.includes(k) ? c.etiquetas.filter((x) => x !== k) : [...c.etiquetas, k]; salvaCard({ etiquetas: r }); }; });
    $$('[data-capa]').forEach((b) => { b.onclick = (e) => { e.preventDefault(); salvaCard({ capa: b.dataset.capa }, 'Capa trocada.'); }; });
    $$('[data-adel]').forEach((b) => { b.onclick = async (e) => { e.preventDefault(); if (!confirm('Remover este arquivo do card?')) return; if (await tenta(() => api('/arquivos/' + b.dataset.adel, { method: 'DELETE' }), 'Arquivo removido.')) { CARD = await api('/cards/' + c.id); pintaCard(); recarregaJa(); } }; });
    const solta = $('#cSolta'), fi = $('#cArq');
    solta.onclick = () => fi.click(); solta.onkeydown = (e) => { if (e.key === 'Enter') fi.click(); };
    fi.onchange = () => envia([...fi.files]);
    solta.ondragover = (e) => { e.preventDefault(); solta.classList.add('sobre'); }; solta.ondragleave = () => solta.classList.remove('sobre');
    solta.ondrop = (e) => { e.preventDefault(); solta.classList.remove('sobre'); envia([...e.dataTransfer.files]); };
    $('#fCom').onsubmit = async (e) => { e.preventDefault(); const v = $('#comT').value.trim(); if (!v) return $('#comT').focus(); e.target.querySelector('button').disabled = true; if (await tenta(() => api('/cards/' + c.id + '/comentarios', { method: 'POST', body: { texto: v } }))) { CARD = await api('/cards/' + c.id); pintaCard(); recarregaJa(); } };
    $('#comT').onkeydown = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) $('#fCom').requestSubmit(); };
    if ($('#cDemX')) $('#cDemX').onclick = () => salvaCard({ demanda: null }, 'Demanda desligada.');
    if ($('#cDemL')) $('#cDemL').onclick = () => escolheDemanda(quadro);
    $('#cCopia').onclick = async () => { try { await navigator.clipboard.writeText(location.origin + '/#/c/' + c.id); toast('Link copiado.'); } catch (e) { toast('Não consegui copiar.', true); } };
    $('#cArqv').onclick = async () => { if (!confirm('Arquivar este card? Ele sai do quadro, mas nada é apagado.')) return; if (await tenta(() => api('/cards/' + c.id, { method: 'PATCH', body: { arquivado: true } }), 'Card arquivado.')) { fechaModal(); recarregaJa(); } };
  }
  async function escolheDemanda(quadro) {
    const box = $('#cDem'); box.innerHTML = '<p class="mut" style="margin:0">Buscando demandas…</p>';
    const l = await tenta(() => api('/demandas' + (quadro.cliente ? '?cliente=' + encodeURIComponent(quadro.cliente) : ''))); if (!l) return pintaCard();
    box.innerHTML = '<label class="sr" for="demS">Demanda</label><select class="campo" id="demS"><option value="">Escolha a demanda</option>' + l.map((i) => '<option value="' + esc(i.id) + '">' + esc((quadro.cliente ? '' : titulo(i.cliente) + ' · ') + (i.data || '') + ' · ' + (i.tipo || '') + ' · ' + (i.titulo || '')) + '</option>').join('') + '</select>';
    $('#demS').onchange = (e) => { if (e.target.value) salvaCard({ demanda: e.target.value }, 'Card ligado à demanda.'); };
  }

  /* fotos: reduz no navegador (até 1600 px, WebP) antes de subir */
  async function reduz(f) {
    if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(f.type) || !self.createImageBitmap) return { blob: f, nome: f.name, tipo: f.type || 'application/octet-stream' };
    try {
      const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' }), k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k); cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
      const b = await new Promise((r) => cv.toBlob(r, 'image/webp', 0.82)); if (!b || b.size >= f.size) return { blob: f, nome: f.name, tipo: f.type };
      return { blob: b, nome: f.name.replace(/\.[^.]+$/, '') + '.webp', tipo: 'image/webp' };
    } catch (e) { return { blob: f, nome: f.name, tipo: f.type }; }
  }
  async function envia(files) {
    if (!files.length || !CARD) return; const id = CARD.card.id; let ok = 0;
    toast('Enviando ' + files.length + ' arquivo' + (files.length > 1 ? 's' : '') + '…');
    for (const f of files) {
      if (f.size > 25 * 1048576) { toast(f.name + ': acima do limite.', true); continue; }
      const r = await reduz(f); if (r.blob.size > 10 * 1048576) { toast(f.name + ': acima de 10 MB.', true); continue; }
      if (await tenta(() => api('/arquivos?card=' + id + '&nome=' + encodeURIComponent(r.nome || 'imagem.webp'), { method: 'POST', body: r.blob, tipo: r.tipo }))) ok++;
    }
    if (ok) toast(ok + ' arquivo' + (ok > 1 ? 's enviados.' : ' enviado.'));
    if (CARD && CARD.card.id === id) { CARD = await api('/cards/' + id); pintaCard(); } recarregaJa();
  }
  document.addEventListener('paste', (e) => { if ($('#modal').hidden || !CARD || e.target.closest('textarea,input')) return; const fs = [...(e.clipboardData || {}).files || []]; if (fs.length) { e.preventDefault(); envia(fs.map((f, k) => f.name && f.name !== 'image.png' ? f : new File([f], 'colada-' + Date.now() + '-' + k + '.png', { type: f.type }))); } });

  /* ---------- relatório por quadro (cliente ou equipe) ---------- */
  async function telaRelatorio(id, dias) {
    $('#conteudo').innerHTML = '<p class="mut">Montando o relatório…</p>';
    const r = await tenta(() => api('/quadros/' + id + '/relatorio?dias=' + dias)); if (!r) return;
    trilha([['Quadros', '#/'], [r.quadro.nome, '#/q/' + id], ['Relatório', '']]); document.title = 'Relatório · ' + r.quadro.nome;
    const pct = r.comPrazo ? Math.round(r.noPrazo / r.comPrazo * 100) + '%' : '—';
    $('#conteudo').innerHTML = '<div class="cab"><h1>Relatório · ' + esc(r.quadro.nome) + '</h1><span class="esp"></span>' + [7, 30, 90].map((n) => '<a class="chip' + (n === r.dias ? ' on' : '') + '" href="#/r/' + id + '?dias=' + n + '">' + n + ' dias</a>').join('') + '<button class="chip" onclick="print()">Imprimir</button></div>' +
      '<div class="kpis"><div class="kpi"><span class="v">' + r.feitos + '</span><span class="r">concluídos em ' + r.dias + ' dias</span></div><div class="kpi"><span class="v">' + r.abertos + '</span><span class="r">em aberto agora</span></div><div class="kpi"><span class="v' + (r.atrasados ? ' bad' : '') + '">' + r.atrasados + '</span><span class="r">atrasados</span></div>' +
      '<div class="kpi"><span class="v">' + (r.tempoMedio == null ? '—' : r.tempoMedio.toFixed(1).replace('.', ',') + ' d') + '</span><span class="r">tempo médio até concluir</span></div><div class="kpi"><span class="v">' + pct + '</span><span class="r">entregues no prazo (' + r.noPrazo + ' de ' + r.comPrazo + ')</span></div></div>' +
      '<div class="secao">Por pessoa</div><table class="tab"><thead><tr><th>Pessoa</th><th>Em aberto</th><th>Atrasados</th><th>Concluídos (' + r.dias + ' d)</th></tr></thead><tbody>' + Object.entries(r.porPessoa).sort((a, b) => b[1].abertos - a[1].abertos).map(([k, v]) => '<tr><td>' + (EQ[k] ? av(k) + ' ' : '') + esc(EQ[k] ? nome(k) : 'Sem responsável') + '</td><td>' + v.abertos + '</td><td' + (v.atrasados ? ' style="color:var(--bad)"' : '') + '>' + v.atrasados + '</td><td>' + v.feitos + '</td></tr>').join('') + '</tbody></table>' +
      '<div class="secao">Cards por coluna</div><div style="display:flex;gap:8px;flex-wrap:wrap">' + r.porColuna.map(([k, n]) => '<span class="chip" style="pointer-events:none">' + esc(k) + ' <b>' + n + '</b></span>').join('') + '</div>' +
      '<div class="secao">Concluídos no período</div>' + (r.ultimos.length ? '<div class="minhas">' + r.ultimos.map((c) => '<a class="linha-t" href="#/q/' + id + '/c/' + c.id + '"><span class="t">' + esc(c.titulo) + '</span><span class="avs">' + c.responsaveis.map((x) => av(x)).join('') + '</span><span class="mut" style="font-size:12px">' + new Date(c.concluido_em).toLocaleDateString('pt-BR') + '</span></a>').join('') + '</div>' : '<div class="vazio">Nada concluído nesse período.</div>');
  }

  /* ---------- busca em todos os quadros ---------- */
  async function telaBusca(par) {
    trilha([['Quadros', '#/'], ['Buscar', '']]); document.title = 'Buscar · Quadros';
    const q = par.get('q') || '', quem = par.get('quem') || '', ab = par.get('abertos') === '1';
    $('#conteudo').innerHTML = '<div class="cab"><h1>Buscar</h1></div><form id="fB" class="cab" style="gap:8px"><label class="sr" for="bQ">Texto</label><input class="campo" id="bQ" value="' + esc(q) + '" placeholder="Buscar pelo título ou descrição" style="max-width:340px;border-radius:999px">' +
      '<label class="sr" for="bP">Pessoa</label><select class="campo" id="bP" style="width:auto;border-radius:999px"><option value="">Qualquer pessoa</option>' + Object.keys(EQ).map((k) => '<option value="' + k + '"' + (k === quem ? ' selected' : '') + '>' + esc(nome(k)) + '</option>').join('') + '</select>' +
      '<label class="chip"><input type="checkbox" id="bA"' + (ab ? ' checked' : '') + '> Só em aberto</label><button class="botao">Buscar</button></form><div id="bR"><p class="mut">Carregando…</p></div>';
    $('#fB').onsubmit = (e) => { e.preventDefault(); const u = new URLSearchParams(); if ($('#bQ').value.trim()) u.set('q', $('#bQ').value.trim()); if ($('#bP').value) u.set('quem', $('#bP').value); if ($('#bA').checked) u.set('abertos', '1'); location.hash = '#/busca?' + u; };
    const u = new URLSearchParams(); if (q) u.set('q', q); if (quem) u.set('quem', quem); if (ab) u.set('abertos', '1');
    const l = await tenta(() => api('/busca?' + u)); if (!l) return; const hoje = hojeS();
    $('#bR').innerHTML = l.length ? '<div class="minhas">' + l.map((c) => '<a class="linha-t" href="#/q/' + c.quadro_id + '/c/' + c.id + '"><span class="t">' + esc(c.titulo) + '</span><span class="mut" style="font-size:12px">' + esc(c.quadro) + ' · ' + esc(c.coluna) + '</span>' + (c.prazo ? '<span class="prazo' + (c.finaliza ? ' feito' : c.prazo < hoje ? ' venc' : c.prazo === hoje ? ' hoje' : '') + '">' + dataBr(c.prazo) + '</span>' : '') + '<span class="avs">' + c.responsaveis.slice(0, 3).map((x) => av(x)).join('') + '</span></a>').join('') + '</div>' : '<div class="vazio">Nenhum card encontrado.</div>';
  }

  inicia().then(() => { if (!EU) mostraLogin(); });
})();
