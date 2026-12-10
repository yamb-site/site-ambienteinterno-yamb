/* Vídeos YAMB — tela (videos.yamb.com.br). Fase 2: conferência + envio ao Trello (só quando alguém aprova; dá para desfazer). */
(() => {
  const $ = (id) => document.getElementById(id);
  const main = $('conteudo');
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DIAS = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB'];
  const PAPEL = { principal: 'Principal', alternativo: 'Alternativo', apoio: 'Apoio', falso: 'Não entra', foto: 'Foto', audio: 'Áudio' };
  const ORDEM_PAPEL = { principal: 0, alternativo: 1, audio: 2, apoio: 3, foto: 4, falso: 5 };
  const ST = { na_fila: ['Na fila', 'trab'], preparando: ['Baixando e ouvindo', 'trab'], analisando: ['Assistindo', 'trab'], pronto: ['Pronto para conferir', 'ok'], erro: ['Deu erro', 'ruim'] };
  let eu = null, timer = null, clientes = null;
  const carregaClientes = async () => { if (!clientes) clientes = await api('clientes').catch(() => []); return clientes; };

  function toast(t) { const el = $('toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove('on'), 2400); }
  async function api(caminho, op = {}) {
    const r = await fetch('/api/' + caminho, { method: op.method || 'GET', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-v': '1' }, body: op.body ? JSON.stringify(op.body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 && caminho !== 'entrar') { eu = null; location.hash = '#/entrar'; throw new Error(d.erro || 'Entre de novo.'); }
    if (!r.ok) throw new Error(d.erro || 'Algo deu errado.');
    return d;
  }
  const dataBr = (ms) => new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const durTxt = (s) => (s == null ? '' : s < 60 ? Math.round(s) + ' s' : Math.floor(s / 60) + ' min ' + String(Math.round(s % 60)).padStart(2, '0'));
  const hm = (h) => (h || '').slice(0, 5);
  const thumb = (x, w = 300) => x.base + '=w' + w + '-h' + Math.round(w * 14 / 9) + '-c';
  const copiar = (t) => navigator.clipboard.writeText(t).then(() => toast('Copiado'), () => toast('Não consegui copiar'));

  /* nome do card: "DD/MM DIA- TÍTULO" (a data quem diz é vocês) */
  function diaSemana(dm) {
    const m = /^(\d{2})\/(\d{2})$/.exec(dm || ''); if (!m) return null;
    const hoje = new Date(), d = +m[1], mes = +m[2] - 1;
    let ano = hoje.getFullYear(), dt = new Date(ano, mes, d);
    if (dt < new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - 60)) dt = new Date(++ano, mes, d);
    if (dt.getMonth() !== mes || dt.getDate() !== d) return null;
    return DIAS[dt.getDay()];
  }
  const nomeCard = (s) => { const dia = diaSemana(s.data); return dia ? `${s.data} ${dia}- ${s.titulo || ''}`.trim() : null; };

  /* membros pela regra: vídeo → social media + Baka Films; foto/arte → social media + Marcus; os dois → os três */
  function membros(s, itens) {
    const usa = itens.filter((x) => x.papel !== 'falso'), m = [];
    if (s.social) m.push(s.social);
    if (usa.some((x) => x.tipo !== 'F')) m.push('Baka Films');
    if (usa.some((x) => x.tipo === 'F')) m.push('Marcus');
    return m;
  }
  function formatoPadrao(itens) {
    const usa = itens.filter((x) => x.papel !== 'falso');
    if (usa.some((x) => x.tipo !== 'F')) return 'REELS';
    return usa.length > 1 ? 'FEED' : 'Post único';
  }
  /* descrição do card, do jeito que vocês sobem */
  function descricao(itens, s) {
    const usa = itens.filter((x) => x.papel !== 'falso').sort((a, b) => ORDEM_PAPEL[a.papel] - ORDEM_PAPEL[b.papel] || a.ordem - b.ordem);
    if (!usa.length) return '';
    const vids = usa.filter((x) => x.tipo === 'V'), fotos = usa.filter((x) => x.tipo === 'F'), auds = usa.filter((x) => x.tipo === 'A');
    const pri = vids.find((x) => x.papel === 'principal') || vids[0] || fotos[0] || auds[0];
    const l = ['LINK PARA EDITAR - ' + pri.link];
    const au = pri.tipo === 'A' ? auds.filter((x) => x !== pri) : auds; // áudio gravado à parte vai colado ao vídeo, cada um com seu link
    au.forEach((x) => l.push('ÁUDIO - ' + x.link));
    if (s && s.resumo) l.push('', 'RESUMO DO VÍDEO', s.resumo.trim());
    const alt = vids.filter((x) => x !== pri && x.papel === 'alternativo'), apo = vids.filter((x) => x !== pri && x.papel !== 'alternativo');
    if (alt.length) l.push('', 'TAKE ALTERNATIVO', ...alt.map((x) => x.link));
    if (apo.length) l.push('', 'APOIO (IMAGENS SEM FALA)', ...apo.map((x) => x.link));
    const fs = fotos.filter((x) => x !== pri);
    if (fs.length) l.push('', 'FOTOS', ...fs.map((x) => x.link));
    return l.join('\n');
  }

  function trilha(html) { $('trilha').innerHTML = html || ''; }

  /* ---------- telas ---------- */
  function telaEntrar() {
    $('topo').hidden = true;
    main.innerHTML = `<form class="login" id="fLogin" novalidate>
      <img src="/flor-192.png" alt="">
      <div><h1>Vídeos</h1><p class="mut" style="margin:4px 0 0">Entre com seu usuário do interno. Só para a direção.</p></div>
      <label class="campo">Usuário<input type="text" id="lUsr" autocomplete="username" autocapitalize="none" required></label>
      <label class="campo">Senha<input type="password" id="lSen" autocomplete="current-password" required></label>
      <p class="erro" id="lErr" role="alert"></p>
      <button class="bt pri" type="submit">Entrar</button></form>`;
    $('lUsr').focus();
    $('fLogin').onsubmit = async (e) => {
      e.preventDefault(); $('lErr').textContent = '';
      try { eu = await api('entrar', { method: 'POST', body: { usuario: $('lUsr').value, senha: $('lSen').value } }); location.hash = '#/'; }
      catch (er) { $('lErr').textContent = er.message; }
    };
  }

  async function telaInicio() {
    trilha('');
    main.innerHTML = `<h1>Álbuns de gravação</h1>
      <p class="mut" style="margin:0">Cole o link do álbum compartilhado do Google Fotos ou da pasta compartilhada do Google Drive. O agente assiste cada vídeo e separa por conteúdo.</p>
      <form class="novo" id="fNovo">
        <label class="campo" for="nUrl">Link do álbum ou da pasta</label>
        <div class="linha"><input type="url" id="nUrl" placeholder="https://photos.app.goo.gl/… ou https://drive.google.com/…" inputmode="url" autocomplete="off" required>
        <button class="bt pri" type="submit" id="nBt">Enviar</button></div>
        <label class="campo" for="nCli" style="margin-top:10px">Cliente</label>
        <select id="nCli"><option value="">Reconhecer pelo nome do álbum</option></select>
        <p class="erro" id="nErr" role="alert"></p>
      </form>
      ${faseAviso()}
      ${blocoTrello()}
      <h2 style="margin-bottom:10px">Enviados</h2><div class="lotes" id="lotes"><p class="mut">Carregando…</p></div>`;
    ligaTrello();
    carregaClientes().then((cs) => { const el = $('nCli'); if (el) el.insertAdjacentHTML('beforeend', cs.map((c) => `<option>${esc(c.nome)}</option>`).join('')); });
    $('fNovo').onsubmit = async (e) => {
      e.preventDefault(); $('nErr').textContent = ''; $('nBt').disabled = true; $('nBt').textContent = 'Lendo o link…';
      try { const r = await api('lotes', { method: 'POST', body: { url: $('nUrl').value.trim(), cliente: $('nCli').value } }); if (r.ja_existia) toast('Esse álbum já foi enviado'); location.hash = '#/lote/' + r.id; }
      catch (er) { $('nErr').textContent = er.message; $('nBt').disabled = false; $('nBt').textContent = 'Enviar'; }
    };
    const ls = await api('lotes');
    $('lotes').innerHTML = ls.length ? ls.map((l) => {
      const st = ST[l.status] || [l.status, ''];
      return `<a class="lote-l" href="#/lote/${l.id}"><div><div class="tit">${esc(l.titulo || 'Álbum sem nome')}</div>
        <div class="meta">${l.cliente ? '<b>' + esc(l.cliente) + '</b> · ' : ''}${l.origem === 'drive' ? 'Drive · ' : ''}${l.videos} vídeos · ${l.fotos} fotos${l.audios ? ' · ' + l.audios + ' áudios' : ''} · enviado em ${dataBr(l.criado_em)}</div></div>
        <div class="dir"><span class="st ${st[1]}">${st[0]}</span>${l.status === 'pronto' ? `<span class="meta">${l.conteudos} conteúdo(s)${l.soltos ? ' · ' + l.soltos + ' sem destino' : ''}</span>` : ''}</div></a>`;
    }).join('') : '<p class="vazio">Nenhum álbum enviado ainda.</p>';
    agenda(() => location.hash === '#/' && ls.some((l) => ST[l.status] && ST[l.status][1] === 'trab') && telaInicio());
  }
  const faseAviso = () => `<p class="aviso-fase"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/></svg>
    <span>${eu && eu.trello ? '<b>Confira antes de aprovar:</b> só vai para o Trello o que vocês aprovarem, e cada envio pode ser desfeito. Nada muda no Google Fotos nem no Drive.'
      : '<b>O Trello ainda não está conectado:</b> por enquanto nada é enviado. Confira, ajuste e use <b>Copiar</b> para colar no card.'}</span></p>`;

  /* conexão com o Trello: colar a chave e o token aqui mesmo (ficam guardados cifrados no servidor) */
  function blocoTrello() {
    if (eu.trello) return `<p class="trello-ok">Trello conectado${eu.trello_conta ? ' como <b>' + esc(eu.trello_conta) + '</b>' : ''}.${eu.trello_fixo ? '' : ' <button class="bt pq" id="tDesl">Desconectar</button>'}</p>`;
    return `<details class="trello-con" open><summary>Conectar o Trello</summary>
      <ol class="passos">
        <li>Abra a <a href="https://trello.com/power-ups/admin" target="_blank" rel="noopener noreferrer">página de apps do Trello</a> → <b>Vídeos YAMB</b> → <b>Autenticação do Trello</b> e copie a <b>Chave de API</b>.</li>
        <li>Cole a chave abaixo e clique em <b>Autorizar no Trello</b>. No Trello, clique em <b>Permitir</b>: você volta para cá já conectado, sem copiar o token.</li></ol>
      <form id="fTrello" class="trello-form" novalidate>
        <label class="campo">Chave de API<input type="password" id="tKey" autocomplete="off" spellcheck="false" placeholder="32 letras e números"></label>
        <button class="bt pri" type="button" id="tGera">Autorizar no Trello</button>
        <p class="erro" id="tErr" role="alert"></p>
        <details class="manual"><summary>Se não voltar sozinho: colar o token</summary>
          <div class="trello-form"><label class="campo">Token<input type="password" id="tTok" autocomplete="off" spellcheck="false" placeholder="Começa com ATTA…"></label>
          <button class="bt" type="submit" id="tBt">Conectar</button></div></details></form>
      <p class="mut" style="font-size:12px;margin:0">A chave e o token ficam guardados cifrados no servidor e não aparecem de novo na tela.</p></details>`;
  }
  function ligaTrello() {
    const d = $('tDesl'); if (d) d.onclick = async () => { if (!confirm('Desconectar o Trello? O botão de enviar fica desligado até conectar de novo.')) return; try { await api('trello', { method: 'DELETE' }); eu = await api('eu'); telaInicio(); } catch (e) { toast(e.message); } };
    const f = $('fTrello'); if (!f) return;
    $('tGera').onclick = () => {
      const k = $('tKey').value.trim();
      if (!/^[0-9a-f]{32}$/i.test(k)) { $('tErr').textContent = 'Cole primeiro a Chave de API (32 letras e números).'; $('tKey').focus(); return; }
      $('tErr').textContent = '';
      sessionStorage.setItem('trelloKey', k); // só até voltar do Trello
      location.href = 'https://trello.com/1/authorize?expiration=never&scope=read,write&response_type=token&callback_method=fragment&name=' + encodeURIComponent('Vídeos YAMB')
        + '&return_url=' + encodeURIComponent(location.origin + '/') + '&key=' + k;
    };
    f.onsubmit = async (e) => {
      e.preventDefault(); $('tErr').textContent = ''; $('tBt').disabled = true; $('tBt').textContent = 'Conferindo…';
      const tok = $('tTok').value.trim(); if (!tok) { $('tErr').textContent = 'Clique em Autorizar no Trello (ou cole o token).'; $('tBt').disabled = false; $('tBt').textContent = 'Conectar'; return; }
      try { const r = await api('trello', { method: 'POST', body: { key: $('tKey').value.trim(), token: tok } }); eu = await api('eu'); toast('Trello conectado: ' + r.conta); telaInicio(); }
      catch (er) { $('tErr').textContent = er.message; $('tBt').disabled = false; $('tBt').textContent = 'Conectar'; }
    };
  }

  function agenda(fn) { clearTimeout(timer); timer = setTimeout(fn, 15000); }

  function botoes(s) {
    if (s.status === 'enviada') return `<span class="st ok">No Trello</span><button class="bt pq" data-acao="desfazer">Desfazer envio</button>`;
    if (s.status === 'enviando') return `<span class="st trab">Enviando…</span>`;
    if (s.status === 'descartada') return `<span class="st">Descartado</span><button class="bt pq" data-st="sugerida">Desfazer</button>`;
    const env = eu && eu.trello ? `<button class="bt pq pri" data-acao="enviar">${s.status === 'aprovada' ? 'Tentar de novo' : 'Aprovar e enviar ao Trello'}</button>`
      : `<button class="bt pq pri" disabled title="O Trello ainda não está conectado">Aprovar e enviar ao Trello</button>`;
    return env + `<button class="bt pq" data-st="descartada">Descartar</button>`;
  }

  async function telaLote(id) {
    const [d] = await Promise.all([api('lotes/' + id), carregaClientes()]);
    const l = d.lote, st = ST[l.status] || [l.status, ''];
    trilha(`<a href="#/">Álbuns</a><span aria-hidden="true">/</span><b>${esc(l.titulo || 'Álbum')}</b>`);
    const nv = d.itens.filter((x) => x.tipo === 'V').length, nf = d.itens.filter((x) => x.tipo === 'F').length, na = d.itens.length - nv - nf, eDrive = l.origem === 'drive';
    const foraL = d.itens.filter((x) => x.fora), dentro = d.itens.filter((x) => !x.fora);
    const porSug = {}; dentro.forEach((x) => (porSug[x.sugestao_id || ''] = porSug[x.sugestao_id || ''] || []).push(x));
    const soltos = (porSug[''] || []);
    const TIPO = { V: 'vídeo', F: 'foto', A: 'áudio' };
    const proxAudio = (dentro.filter((x) => x.tipo === 'A' && x.fonte && x.fala == null).sort((a, b) => a.ordem - b.ordem)[0] || {}).ordem; // o Mac ouve um por vez, em ordem
    const opc = (x) => `<option value="">Precisa de vocês</option>` + d.sugestoes.map((s) => `<option value="${s.id}"${s.id === x.sugestao_id ? ' selected' : ''}>${esc((s.titulo || 'Sem título').slice(0, 40))}</option>`).join('');
    const itemHtml = (x) => `<div class="item ${x.papel || ''}${x.fora ? ' fora' : ''}">
      ${x.fora ? `<button class="tira volta" data-fora="${x.id}" data-v="0" aria-label="Devolver ${TIPO[x.tipo]} nº ${x.ordem} ao álbum" title="Devolver ao álbum">↺</button>`
        : `<button class="tira" data-fora="${x.id}" data-v="1" aria-label="Tirar ${TIPO[x.tipo]} nº ${x.ordem} do álbum" title="Tirar do álbum (não baixa e não entra nos cards)">✕</button>`}
      <a class="thumb" href="${esc(x.link)}" target="_blank" rel="noopener noreferrer" aria-label="Abrir ${TIPO[x.tipo]} das ${hm(x.hora)} no ${eDrive ? 'Google Drive' : 'Google Fotos'}">
        ${x.tipo === 'A' ? '<span class="so-audio" aria-hidden="true">♪</span>' : `<img src="${esc(thumb(x))}" alt="" loading="lazy" referrerpolicy="no-referrer">`}
        ${x.papel ? `<span class="tag ${x.papel}">${PAPEL[x.papel]}</span>` : ''}
        ${x.tipo !== 'F' && x.dur ? `<span class="dur">${durTxt(x.dur)}</span>` : ''}</a>
      <div class="item-txt"><span class="h">${TIPO[x.tipo][0].toUpperCase() + TIPO[x.tipo].slice(1)} · ${hm(x.hora)} · nº ${x.ordem}</span>
        ${x.nome ? `<span class="d nome-arq">${esc(x.nome)}</span>` : ''}
        ${x.descricao ? `<span class="d">${esc(x.descricao)}</span>` : ''}
        ${x.tipo === 'A' && x.fonte && !x.sugestao_id && !x.descricao && l.audios_pend ? (x.fala == null ? (x.ordem === proxAudio ? '<span class="d etapa-a"><span class="gira" aria-hidden="true"></span>Ouvindo…</span>' : '<span class="d etapa-a">Na fila para ouvir</span>') : '<span class="d etapa-a ok">Ouvido · juntando ao vídeo</span>') : ''}
        ${x.fala ? `<details><summary>Fala</summary>${esc(x.fala)}</details>` : ''}
        ${x.fora ? '<span class="d" style="color:var(--bad)">Tirado do álbum</span>' : `<label class="sr" for="mv-${x.id}">Mover item ${x.ordem}</label>
        <select id="mv-${x.id}" data-mover="${x.id}">${opc(x)}</select>`}</div></div>`;

    let topo = `<div class="cab"><div><h1>${esc(l.titulo || 'Álbum sem nome')}</h1>
      <div class="meta">${nv} vídeos · ${nf} fotos${na ? ' · ' + na + ' áudios' : ''} · enviado em ${dataBr(l.criado_em)} · <a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${eDrive ? 'abrir a pasta do Drive' : 'abrir o álbum'}</a></div></div>
      <div class="bts"><span class="st ${st[1]}">${st[0]}</span></div></div>
      <div class="cli-lote"><label class="campo">Cliente (do ambiente interno)
        <select id="selCli"><option value="">${l.cliente ? '' : 'Não reconhecido — escolha'}</option>${clientes.map((c) => `<option${c.nome === l.cliente ? ' selected' : ''}>${esc(c.nome)}</option>`).join('')}</select></label>
        ${(clientes.find((c) => c.nome === l.cliente) || {}).social ? `<span class="mut">Social media: <b>${esc(clientes.find((c) => c.nome === l.cliente).social)}</b></span>` : ''}</div>
      <datalist id="dlCli">${clientes.map((c) => `<option value="${esc(c.nome)}">`).join('')}</datalist>`;
    if (l.incompleto) topo += `<p class="aviso-fase"><span>Este álbum é grande e o Google mostrou só a primeira parte. Os itens que faltam não entraram.</span></p>`;
    if (st[1] === 'trab') {
      const pc = l.total ? Math.round((l.feitos / l.total) * 100) : 0;
      topo += `<div class="prog" role="status"><b>${l.status === 'na_fila' ? 'Esperando o processador do Mac começar' : esc(l.etapa || st[0])}</b>
        <div class="mut" style="font-size:12.5px">${l.status === 'preparando' ? `${l.feitos} de ${l.total} vídeos baixados e ouvidos` : l.status === 'analisando' ? 'O agente está assistindo e separando os conteúdos.' : 'Assim que o Mac estiver ligado, o agente começa.'}</div>
        <div class="barra"><i style="width:${l.status === 'analisando' ? 100 : pc}%"></i></div></div>`;
    }
    if (l.status === 'erro') topo += `<div class="prog"><b style="color:var(--bad)">Deu erro</b><div class="mut">${esc(l.erro || '')}</div></div>`;
    const juntando = l.audios_pend && l.status === 'pronto';
    if (juntando) {
      const fila = dentro.filter((x) => x.tipo === 'A' && x.fonte && !x.sugestao_id && !x.descricao), ouvidos = fila.filter((x) => x.fala != null).length, tot = fila.length;
      const pc = tot ? Math.round((ouvidos / tot) * 100) : 100, junta = tot && ouvidos === tot;
      topo += `<div class="prog" role="status"><b><span class="gira" aria-hidden="true"></span>${junta ? 'Juntando os áudios aos vídeos…' : `Ouvindo os áudios · ${ouvidos} de ${tot}`}</b>
        <div class="mut" style="font-size:12.5px">${ouvidos ? '' : 'Esperando o Mac começar (ele passa a cada 5 min). '}O Mac baixa e ouve cada áudio; no fim, cada um vai para o conteúdo do vídeo com a mesma fala. Se o conteúdo já está no Trello, o áudio entra direto no card (anexo e linha ÁUDIO). O que não bater fica em "Precisa de vocês".</div>
        <div class="barra"><i style="width:${pc}%"></i></div></div>`;
    }

    const trava = (s) => ['enviada', 'enviando'].includes(s.status);
    let corpo = '';
    if (d.sugestoes.length) {
      corpo = faseAviso() + '<div class="sugs">' + d.sugestoes.map((s) => {
        const its = (porSug[s.id] || []).sort((a, b) => ORDEM_PAPEL[a.papel] - ORDEM_PAPEL[b.papel] || a.ordem - b.ordem);
        const fmt = s.formato || formatoPadrao(its), mem = membros(s, its), nome = nomeCard(s), desc = descricao(its, s);
        return `<article class="sug ${s.status}" data-sug="${s.id}" aria-labelledby="t-${s.id}"${trava(s) ? ' data-travado' : ''}>
          <div class="sug-cab"><span class="cert ${s.certeza}">Certeza ${s.certeza === 'media' ? 'média' : s.certeza}</span>
            <span class="cli">${esc(s.cliente || 'Cliente não identificado')}</span>
            <span class="mut" style="font-size:12px">${its.filter((x) => x.tipo === 'V').length} vídeo(s) · ${its.filter((x) => x.tipo === 'F').length} foto(s)${its.some((x) => x.tipo === 'A') ? ' · ' + its.filter((x) => x.tipo === 'A').length + ' áudio(s)' : ''}</span>
            <div class="bts">${botoes(s)}</div></div>
          ${s.status === 'enviada' ? `<p class="enviado">No Trello${s.trello_novo ? '' : ' (link colocado no card do planejamento)'}: <a href="${esc(s.trello_url)}" target="_blank" rel="noopener noreferrer">${esc(s.envio_nome || 'abrir o card')}</a></p>` : ''}
          ${s.envio_erro ? `<p class="${s.status === 'enviada' ? 'atencao' : 'falhou'}" role="alert">${s.status === 'enviada' ? '' : '<b>Não foi para o Trello.</b> '}${esc(s.envio_erro)}</p>` : ''}
          <div class="sug-corpo"><div class="sug-esq">
            <h2 class="sr" id="t-${s.id}">${esc(s.titulo)}</h2>
            <div class="nome-card"><label class="campo">Data<input type="text" class="data" data-campo="data" value="${esc(s.data || '')}" placeholder="DD/MM" maxlength="5" inputmode="numeric"></label>
              <label class="campo">Título<input type="text" data-campo="titulo" value="${esc(s.titulo || '')}"></label></div>
            <div class="${nome ? 'previa' : 'previa vazia'}" aria-live="polite">${nome ? esc(nome) : 'Digite a data para ver o nome do card.'}</div>
            <div class="dupla"><label class="campo">Cliente<input type="text" data-campo="cliente" list="dlCli" value="${esc(s.cliente || '')}"></label>
              <label class="campo">Formato<select data-campo="formato">${['REELS', 'Post único', 'STORY', 'FEED'].map((f) => `<option${f === fmt ? ' selected' : ''}>${f}</option>`).join('')}</select></label>
              <label class="campo">Social media<input type="text" data-campo="social" value="${esc(s.social || '')}" placeholder="Ex.: Brisa alves"></label></div>
            <div><div class="dir-tit" style="margin-bottom:6px">Membros</div><div class="membros">${mem.map((n) => `<span class="membro"><i>${esc(n.slice(0, 1))}</i>${esc(n)}</span>`).join('') || '<span class="mut">—</span>'}</div></div>
            <label class="campo">Resumo do vídeo (vai na descrição do card)<textarea data-campo="resumo" rows="3" placeholder="Do que trata o vídeo, quem aparece, a mensagem principal.">${esc(s.resumo || '')}</textarea></label>
            ${s.motivo ? `<p class="motivo"><b>Por quê:</b> ${esc(s.motivo)}</p>` : ''}
            ${s.card_trello ? `<p class="trello">Corresponde ao card do planejamento: <b>${esc(s.card_trello)}</b>. É o mesmo conteúdo: se trocar a data, o mesmo card é renomeado (não cria outro).</p>` : '<p class="trello">Sem card no planejamento: vira card novo.</p>'}
            ${trava(s) ? '' : `<div class="procura"><button class="bt pq" data-procurar>${s.card_trello ? 'Trocar o card do planejamento' : 'Procurar de novo no planejamento'}</button>${s.card_trello ? ' <button class="bt pq" data-card="">Não é este (card novo)</button>' : ''}<div class="procura-res" aria-live="polite"></div></div>`}
            <div class="itens">${its.map(itemHtml).join('')}</div>
          </div><div class="sug-dir">
            <div class="dir-tit">Nome do card <button class="bt pq" data-copiar="nome"${nome ? '' : ' disabled'}>Copiar</button></div>
            <div class="dir-tit">Etiqueta <span class="etq">${esc(fmt)}</span></div>
            <div class="dir-tit">Descrição <button class="bt pq" data-copiar="desc"${desc ? '' : ' disabled'}>Copiar</button></div>
            <pre class="desc">${esc(desc || 'Sem itens.')}</pre></div></div></article>`;
      }).join('') + '</div>';
    } else if (l.status === 'pronto') corpo = '<p class="vazio">O agente não encontrou conteúdos neste álbum.</p>';

    if (l.status === 'pronto' && soltos.length) {
      corpo += `<section class="soltos" aria-labelledby="tSoltos"><h2 id="tSoltos">Precisa de vocês · ${soltos.length}</h2>
        <p class="mut" style="margin:0 0 12px;font-size:12.5px">O agente não teve certeza do destino destes itens. Escolha o conteúdo de cada um.</p>
        <div class="itens">${soltos.sort((a, b) => a.ordem - b.ordem).map(itemHtml).join('')}</div></section>`;
    }
    if (st[1] === 'trab' && !d.sugestoes.length) corpo += `<h2 style="margin:6px 0 4px">Itens do álbum</h2>
      <p class="mut" style="margin:0 0 12px;font-size:12.5px">Errou na seleção? Toque no <b>✕</b> para tirar o vídeo ou a foto: o Mac não baixa e o agente não usa. ${l.status === 'na_fila' ? 'O Mac só começa 2 minutos depois do envio.' : 'O que ainda não foi baixado é pulado.'}</p>
      <div class="itens">${dentro.map(itemHtml).join('')}</div>`;
    if (foraL.length) corpo += `<details class="fora-lista"><summary>Tirados do álbum · ${foraL.length}</summary><div class="itens">${foraL.map(itemHtml).join('')}</div></details>`;

    const blocoAudio = `<details class="trello-con add-audio"><summary>Adicionar áudio gravado à parte</summary>
      <p class="mut" style="font-size:12.5px;margin:6px 0 10px">Cole o link da pasta do Google Drive com os áudios (ou de um áudio só). O agente junta cada áudio ao vídeo com a mesma fala. Se o conteúdo já foi aprovado e está no Trello, o áudio entra direto no card daquela demanda.</p>
      <form id="fAudio" class="trello-form" novalidate><label class="campo">Link do Drive<input type="url" id="aUrl" placeholder="https://drive.google.com/…" inputmode="url" autocomplete="off"></label>
      <button class="bt pri" type="submit" id="aBt">Adicionar áudios</button><p class="erro" id="aErr" role="alert"></p></form></details>`;
    const rodape = blocoAudio + `<div class="cab" style="margin-top:26px">${l.status === 'pronto' ? '<button class="bt" id="btNovoSug">Novo conteúdo</button>' : ''}
      <div class="bts">${d.sugestoes.some((s) => s.status === 'enviada') ? '<button class="bt" id="btDesfazLote">Desfazer envios do álbum</button>' : ''}${l.status === 'erro' ? '<button class="bt pri" id="btContinuar">Continuar de onde parou</button>' : ''}${['pronto', 'erro'].includes(l.status) ? '<button class="bt" id="btRefazer">Assistir de novo</button>' : ''}<button class="bt" id="btArquivar">Arquivar</button></div></div>
      <details class="hist"><summary>Histórico</summary><ul>${d.historico.map((h) => `<li>${dataBr(h.em)} · <b>${esc(h.quem)}</b> ${esc(h.acao)}</li>`).join('')}</ul></details>`;
    main.innerHTML = topo + corpo + rodape;
    liga(d);
    if (juntando) { clearTimeout(timer); timer = setTimeout(() => location.hash === '#/lote/' + id && telaLote(id), 5000); } // atualiza a cada 5 s enquanto junta
    else if (st[1] === 'trab') agenda(() => location.hash === '#/lote/' + id && telaLote(id));
  }

  function liga(d) {
    const l = d.lote;
    const recarrega = () => telaLote(l.id).catch((e) => toast(e.message));
    main.querySelectorAll('[data-fora]').forEach((b) => (b.onclick = async (e) => {
      e.preventDefault(); b.disabled = true;
      try { await api('itens/' + l.id + '/' + b.dataset.fora, { method: 'PATCH', body: { fora: b.dataset.v === '1' } }); toast(b.dataset.v === '1' ? 'Tirado do álbum' : 'Devolvido ao álbum'); recarrega(); } catch (er) { toast(er.message); b.disabled = false; }
    }));
    main.querySelectorAll('[data-mover]').forEach((el) => (el.onchange = async () => {
      try { const r = await api('itens/' + l.id + '/' + el.dataset.mover, { method: 'PATCH', body: { sugestao_id: el.value || null } }); toast(r.trello ? 'Áudio colocado no card do Trello' : 'Item movido'); recarrega(); } catch (e) { toast(e.message); recarrega(); }
    }));
    main.querySelectorAll('.sug').forEach((art) => {
      const sid = art.dataset.sug, s = d.sugestoes.find((x) => x.id === sid);
      const its = d.itens.filter((x) => x.sugestao_id === sid);
      const usaCard = async (nomeCard) => {
        try { await api('sugestoes/' + sid, { method: 'PATCH', body: { card_trello: nomeCard } }); toast(nomeCard ? 'Ligado ao card do planejamento' : 'Vai virar card novo'); recarrega(); } catch (e) { toast(e.message); }
      };
      art.querySelectorAll('[data-card]').forEach((b) => (b.onclick = () => usaCard(b.dataset.card)));
      const bp = art.querySelector('[data-procurar]');
      if (bp) bp.onclick = async () => {
        const res = art.querySelector('.procura-res'); bp.disabled = true; res.innerHTML = '<p class="mut">Procurando no Trello…</p>';
        try {
          const r = await api('sugestoes/' + sid + '/procurar');
          if (!r.quadro) { res.innerHTML = `<p class="falhou">Não achei o quadro deste cliente no Trello. Confira o cliente do conteúdo.${r.quadros && r.quadros.length ? ' Quadros parecidos: ' + esc(r.quadros.slice(0, 5).join(', ')) : ''}</p>`; return; }
          if (!r.cards.length) { res.innerHTML = `<p class="mut">O quadro ${esc(r.quadro)} não tem cards em aberto. Vai virar card novo.</p>`; return; }
          const bons = r.cards.filter((c) => c.nota > 0).slice(0, 6), linha = (c) => `<li><span><b>${esc(c.nome)}</b> <span class="mut">· ${esc(c.lista || '')}${c.ja_tem_link ? ' · já tem link' : ''}</span></span> <button class="bt pq" data-card="${esc(c.nome)}">Usar este</button></li>`;
          res.innerHTML = `<p class="mut">Quadro ${esc(r.quadro)} · ${r.cards.length} card(s) em aberto.</p>`
            + (bons.length ? `<p class="dir-tit">Mais parecidos</p><ul class="procura-lista">${bons.map(linha).join('')}</ul>` : '<p class="mut">Nenhum card parecido com este conteúdo. Escolha na lista ou deixe como card novo.</p>')
            + `<label class="campo">Todos os cards em aberto<select data-todos><option value="">— escolher —</option>${r.cards.map((c) => `<option value="${esc(c.nome)}">${esc(c.nome)} · ${esc(c.lista || '')}</option>`).join('')}</select></label>`;
          res.querySelectorAll('[data-card]').forEach((b) => (b.onclick = () => usaCard(b.dataset.card)));
          res.querySelector('[data-todos]').onchange = (e) => e.target.value && usaCard(e.target.value);
        } catch (e) { res.innerHTML = `<p class="falhou">${esc(e.message)}</p>`; } finally { bp.disabled = false; }
      };
      art.querySelectorAll('[data-campo]').forEach((el) => (el.onchange = async () => {
        const c = el.dataset.campo; let v = el.value.trim();
        if (c === 'data') { const m = /^(\d{1,2})\D?(\d{1,2})$/.exec(v); if (v && m) v = m[1].padStart(2, '0') + '/' + m[2].padStart(2, '0'); if (v && !diaSemana(v)) { toast('Data inválida. Use DD/MM.'); el.focus(); return; } el.value = v; }
        try {
          await api('sugestoes/' + sid, { method: 'PATCH', body: { [c]: v } }); s[c] = c === 'titulo' || c === 'cliente' ? v.toUpperCase() : v;
          if (c !== 'data' && c !== 'titulo') return recarrega();
          if (c === 'titulo') el.value = s.titulo; // atualiza só o nome, sem tirar o foco de quem está digitando
          const pv = art.querySelector('.previa'), nome = nomeCard(s);
          pv.className = nome ? 'previa' : 'previa vazia'; pv.textContent = nome || 'Digite a data para ver o nome do card.';
          art.querySelector('[data-copiar=nome]').disabled = !nome;
        } catch (e) { toast(e.message); }
      }));
      if (art.hasAttribute('data-travado')) art.querySelectorAll('[data-campo], [data-mover], [data-fora]').forEach((el) => { el.disabled = true; el.title = 'Já está no Trello. Use "Desfazer envio" para mudar.'; });
      art.querySelectorAll('[data-st]').forEach((b) => (b.onclick = async () => {
        try { await api('sugestoes/' + sid, { method: 'PATCH', body: { status: b.dataset.st } }); recarrega(); } catch (e) { toast(e.message); }
      }));
      const be = art.querySelector('[data-acao=enviar]');
      if (be) be.onclick = async () => {
        const nome = nomeCard(s), desc = descricao(its, s), fmt = art.querySelector('[data-campo=formato]').value, mem = membros(s, its);
        if (!nome) { toast('Digite a data antes de aprovar.'); art.querySelector('[data-campo=data]').focus(); return; }
        if (!s.cliente) { toast('Diga o cliente antes de aprovar.'); art.querySelector('[data-campo=cliente]').focus(); return; }
        if (!desc) { toast('Este conteúdo não tem itens.'); return; }
        const onde = s.card_trello ? `colocar o link no card "${s.card_trello}" do quadro ${s.cliente} - YAMB` + (nome && nome.toUpperCase() !== s.card_trello.toUpperCase() ? ` e mudar o nome dele para "${nome}"` : '') : `criar no quadro ${s.cliente} - YAMB, lista Feed`;
        if (!confirm(`Enviar ao Trello?\n\n${nome}\nEtiqueta: ${fmt}\nMembros: ${mem.join(', ') || '—'}\n\nVai ${onde}. Dá para desfazer depois.`)) return;
        be.disabled = true; be.textContent = 'Enviando…';
        try { const r = await api('sugestoes/' + sid + '/enviar', { method: 'POST', body: { nome, desc, formato: fmt, membros: mem } }); toast(r.avisos && r.avisos.length ? 'Enviado, com avisos' : 'Enviado ao Trello'); }
        catch (e) { toast(e.message); }
        recarrega();
      };
      const bd = art.querySelector('[data-acao=desfazer]');
      if (bd) bd.onclick = async () => {
        if (!confirm(s.trello_novo ? 'Desfazer o envio? O card será arquivado no Trello (dá para restaurar por lá).' : 'Desfazer o envio? A descrição, os membros e a etiqueta do card voltam ao que eram antes.')) return;
        bd.disabled = true;
        try { await api('sugestoes/' + sid + '/desfazer', { method: 'POST' }); toast('Envio desfeito'); } catch (e) { toast(e.message); }
        recarrega();
      };
      art.querySelectorAll('[data-copiar]').forEach((b) => (b.onclick = () => copiar(b.dataset.copiar === 'nome' ? nomeCard(s) : descricao(its, s))));
    });
    const bn = $('btNovoSug'); if (bn) bn.onclick = async () => { const t = prompt('Título do novo conteúdo:'); if (!t) return; try { await api('sugestoes', { method: 'POST', body: { lote_id: l.id, titulo: t } }); recarrega(); } catch (e) { toast(e.message); } };
    $('selCli').onchange = async (e) => { if (!e.target.value) return; try { await api('lotes/' + l.id, { method: 'PATCH', body: { acao: 'cliente', cliente: e.target.value } }); toast('Cliente definido'); recarrega(); } catch (er) { toast(er.message); } };
    const bdl = $('btDesfazLote'); if (bdl) bdl.onclick = async () => {
      const n = d.sugestoes.filter((s) => s.status === 'enviada').length;
      if (!confirm(`Desfazer os ${n} envio(s) deste álbum? Cards criados serão arquivados no Trello; cards do planejamento voltam ao que eram.`)) return;
      bdl.disabled = true;
      try { const r = await api('lotes/' + l.id + '/desfazer', { method: 'POST' }); toast(r.desfeitos + ' envio(s) desfeito(s)'); } catch (e) { toast(e.message); }
      recarrega();
    };
    const fa = $('fAudio'); if (fa) fa.onsubmit = async (e) => {
      e.preventDefault(); $('aErr').textContent = ''; const u = $('aUrl').value.trim();
      if (!u) { $('aErr').textContent = 'Cole o link do Drive.'; return; }
      $('aBt').disabled = true; $('aBt').textContent = 'Lendo o link…';
      try { const r = await api('lotes/' + l.id + '/audios', { method: 'POST', body: { url: u } }); toast(r.n + ' áudio(s) adicionado(s). O Mac junta na próxima passada (até 5 min).'); recarrega(); }
      catch (er) { $('aErr').textContent = er.message; $('aBt').disabled = false; $('aBt').textContent = 'Adicionar áudios'; }
    };
    const bc = $('btContinuar'); if (bc) bc.onclick = async () => { bc.disabled = true; try { await api('lotes/' + l.id, { method: 'PATCH', body: { acao: 'continuar' } }); toast('O Mac continua de onde parou na próxima passada (até 5 min).'); recarrega(); } catch (e) { bc.disabled = false; toast(e.message); } };
    const br = $('btRefazer'); if (br) br.onclick = async () => { if (!confirm('O agente vai assistir o álbum de novo e as sugestões atuais (e o que vocês ajustaram) serão apagadas. Continuar?')) return; try { await api('lotes/' + l.id, { method: 'PATCH', body: { acao: 'refazer' } }); recarrega(); } catch (e) { toast(e.message); } };
    $('btArquivar').onclick = async () => { if (!confirm('Arquivar este álbum? Ele some da lista (nada é apagado no Google Fotos).')) return; try { await api('lotes/' + l.id, { method: 'PATCH', body: { acao: 'arquivar' } }); location.hash = '#/'; } catch (e) { toast(e.message); } };
  }

  async function rota() {
    clearTimeout(timer);
    const h = location.hash || '#/';
    if (h === '#/entrar') return telaEntrar();
    if (!eu) { try { eu = await api('eu'); } catch (e) { return; } }
    $('topo').hidden = false;
    const tk = /^#token=([A-Za-z0-9]+)/.exec(h); // volta do Trello depois do "Permitir"
    if (tk) {
      history.replaceState(null, '', location.pathname + '#/');
      const key = sessionStorage.getItem('trelloKey'); sessionStorage.removeItem('trelloKey');
      try { if (!key) throw new Error('Cole a chave de novo e clique em Autorizar no Trello.'); const r = await api('trello', { method: 'POST', body: { key, token: tk[1] } }); eu = await api('eu'); toast('Trello conectado: ' + r.conta); }
      catch (e) { toast(e.message); }
      return telaInicio();
    }
    const m = /^#\/lote\/([a-z0-9]+)/.exec(h);
    try { if (m) await telaLote(m[1]); else await telaInicio(); main.focus({ preventScroll: true }); }
    catch (e) { main.innerHTML = `<p class="vazio">${esc(e.message)}</p>`; }
  }
  $('btSair').onclick = async () => { await api('sair', { method: 'POST' }).catch(() => {}); eu = null; location.hash = '#/entrar'; };
  addEventListener('hashchange', rota);
  rota();
})();
