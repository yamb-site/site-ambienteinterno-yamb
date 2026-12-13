// Cofre YAMB — guarda os acessos dos clientes.
//
// Segurança em camadas:
//  1. Cloudflare Access na frente do domínio: só entra quem está liberado (login Google / código por e-mail).
//     Aqui o Worker confere o token do Access (assinatura, público e validade) antes de responder qualquer /api.
//  2. Cada pessoa só vê os clientes liberados para ela (tabela membros).
//  3. Usuário, senha, link e observação chegam já trancados pelo navegador (AES-GCM com a frase-chave da equipe).
//     O servidor nunca recebe a frase-chave nem o texto aberto: só guarda e devolve o embaralhado.
//  4. Tudo que é aberto, copiado, criado, mudado ou apagado fica no registro (log).

const JSONH = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: JSONH });
const agora = () => new Date().toISOString();
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DADO = /^[A-Za-z0-9+/=]{16,24}\.[A-Za-z0-9+/=]{24,20000}$/; // iv.base64 + "." + texto trancado
const txt = (v, max) => String(v == null ? "" : v).trim().slice(0, max);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    try {
      const email = await quem(req, env, url);
      if (!email) return J({ erro: "Entre pelo endereço do cofre para continuar." }, 401);
      const eu = await membro(env, email);
      if (!eu) return J({ erro: "Seu e-mail ainda não está liberado no cofre. Peça para a diretoria.", email }, 403);
      if (req.method === "POST" && !mesmaOrigem(req, url)) return J({ erro: "Origem não permitida." }, 403);
      return await rota(req, env, url, eu);
    } catch (e) {
      return J({ erro: "Falha no cofre: " + (e && e.message || e) }, 500);
    }
  },
};

function mesmaOrigem(req, url) {
  const o = req.headers.get("origin");
  return !o || o === url.origin;
}

// ---------- quem está pedindo ----------
async function quem(req, env, url) {
  if (env.DEV === "1" && /^(127\.0\.0\.1|localhost)$/.test(url.hostname)) {
    return txt(req.headers.get("x-dev-email"), 120).toLowerCase() || null;
  }
  const jwt = req.headers.get("cf-access-jwt-assertion");
  if (!jwt || !env.ACCESS_TEAM || !env.ACCESS_AUD) return null;
  const p = await confereAccess(jwt, env);
  return p && p.email ? String(p.email).toLowerCase() : null;
}

let certs = null, certsEm = 0;
async function confereAccess(jwt, env) {
  const [h64, p64, s64] = jwt.split(".");
  if (!h64 || !p64 || !s64) return null;
  const dec = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
  const head = JSON.parse(new TextDecoder().decode(dec(h64)));
  const pay = JSON.parse(new TextDecoder().decode(dec(p64)));
  if (head.alg !== "RS256") return null;
  if (!certs || Date.now() - certsEm > 3600e3) {
    const r = await fetch(`https://${env.ACCESS_TEAM}.cloudflareaccess.com/cdn-cgi/access/certs`);
    certs = (await r.json()).keys || []; certsEm = Date.now();
  }
  const jwk = certs.find((k) => k.kid === head.kid);
  if (!jwk) { certs = null; return null; }
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, dec(s64), new TextEncoder().encode(h64 + "." + p64));
  if (!ok) return null;
  const aud = Array.isArray(pay.aud) ? pay.aud : [pay.aud];
  if (!aud.includes(env.ACCESS_AUD)) return null;
  if (!pay.exp || pay.exp * 1000 < Date.now()) return null;
  if (pay.iss && pay.iss !== `https://${env.ACCESS_TEAM}.cloudflareaccess.com`) return null;
  return pay;
}

async function membro(env, email) {
  const admins = String(env.ADMINS || "").toLowerCase().split(/[\s,;]+/).filter(Boolean);
  const m = await env.DB.prepare("SELECT * FROM membros WHERE email = ?").bind(email).first();
  if (admins.includes(email)) return { email, nome: (m && m.nome) || "Diretoria", admin: true, clientes: ["*"], fixo: true };
  if (!m) return null;
  let cl = []; try { cl = JSON.parse(m.clientes || "[]"); } catch {}
  return { email, nome: m.nome, admin: !!m.admin, clientes: m.admin ? ["*"] : cl };
}
const podeVer = (eu, cliente) => eu.admin || eu.clientes.includes("*") || eu.clientes.includes(cliente);

async function registra(env, eu, acao, cliente = null, entrada = null, detalhe = null) {
  await env.DB.prepare("INSERT INTO log (quando, email, acao, cliente, entrada, detalhe) VALUES (?,?,?,?,?,?)")
    .bind(agora(), eu.email, acao, cliente, entrada, detalhe).run();
}

async function corpo(req) {
  const t = await req.text();
  if (t.length > 2_000_000) throw new Error("pedido grande demais");
  return t ? JSON.parse(t) : {};
}

// ---------- rotas ----------
async function rota(req, env, url, eu) {
  const p = url.pathname, POST = req.method === "POST", DB = env.DB;
  const soAdmin = () => (eu.admin ? null : J({ erro: "Só a diretoria pode fazer isso." }, 403));

  if (p === "/api/eu" && !POST) {
    const cfg = {};
    (await DB.prepare("SELECT k, v FROM config").all()).results.forEach((r) => (cfg[r.k] = r.v));
    const todos = (await DB.prepare("SELECT c.nome, COUNT(e.id) AS n FROM clientes c LEFT JOIN entradas e ON e.cliente = c.nome GROUP BY c.nome ORDER BY c.nome").all()).results;
    return J({
      email: eu.email, nome: eu.nome, admin: eu.admin,
      clientes: todos.filter((c) => podeVer(eu, c.nome)),
      config: cfg.sal ? { sal: cfg.sal, iter: Number(cfg.iter), verif: cfg.verif } : null,
    });
  }

  // primeira vez: a diretoria cria a frase-chave no navegador e manda só o "sal" e o verificador trancado
  if (p === "/api/config" && POST) {
    const no = soAdmin(); if (no) return no;
    const b = await corpo(req);
    const ja = await DB.prepare("SELECT v FROM config WHERE k = 'sal'").first();
    if (ja) return J({ erro: "A frase-chave já foi criada." }, 409);
    if (!/^[A-Za-z0-9+/=]{20,40}$/.test(b.sal || "") || !DADO.test(b.verif || "") || !(b.iter >= 300000 && b.iter <= 5000000)) return J({ erro: "Dados inválidos." }, 400);
    await DB.batch([
      DB.prepare("INSERT INTO config (k, v) VALUES ('sal', ?)").bind(b.sal),
      DB.prepare("INSERT INTO config (k, v) VALUES ('iter', ?)").bind(String(b.iter)),
      DB.prepare("INSERT INTO config (k, v) VALUES ('verif', ?)").bind(b.verif),
    ]);
    await registra(env, eu, "criou a frase-chave");
    return J({ ok: true });
  }

  if (p === "/api/clientes" && POST) {
    const no = soAdmin(); if (no) return no;
    const b = await corpo(req);
    const nome = txt(b.nome, 80).toUpperCase();
    if (!nome) return J({ erro: "Nome vazio." }, 400);
    await DB.prepare("INSERT OR IGNORE INTO clientes (nome, criado_em) VALUES (?, ?)").bind(nome, agora()).run();
    await registra(env, eu, "criou cliente", nome);
    return J({ ok: true, nome });
  }

  if (p === "/api/entradas" && !POST) {
    const cliente = txt(url.searchParams.get("cliente"), 80);
    if (!podeVer(eu, cliente)) return J({ erro: "Sem acesso a esse cliente." }, 403);
    const r = await DB.prepare("SELECT id, cliente, ferramenta, dado, mudado_em, mudado_por FROM entradas WHERE cliente = ? ORDER BY ferramenta COLLATE NOCASE").bind(cliente).all();
    return J({ entradas: r.results });
  }

  // salva uma ou várias (importação); o "dado" já vem trancado
  if (p === "/api/entradas" && POST) {
    const b = await corpo(req);
    const itens = Array.isArray(b.itens) ? b.itens : [b];
    if (!itens.length || itens.length > 300) return J({ erro: "Quantidade inválida." }, 400);
    const ops = [], quando = agora();
    for (const it of itens) {
      const cliente = txt(it.cliente, 80), ferramenta = txt(it.ferramenta, 80);
      if (!ID.test(it.id || "") || !ferramenta || !DADO.test(it.dado || "")) return J({ erro: "Item inválido." }, 400);
      if (!podeVer(eu, cliente)) return J({ erro: "Sem acesso a esse cliente." }, 403);
      const existe = await DB.prepare("SELECT cliente FROM entradas WHERE id = ?").bind(it.id).first();
      if (existe && existe.cliente !== cliente) return J({ erro: "Item de outro cliente." }, 400);
      if (!(await DB.prepare("SELECT 1 FROM clientes WHERE nome = ?").bind(cliente).first())) return J({ erro: "Cliente não existe." }, 400);
      ops.push(DB.prepare(`INSERT INTO entradas (id, cliente, ferramenta, dado, criado_em, criado_por, mudado_em, mudado_por) VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET ferramenta = excluded.ferramenta, dado = excluded.dado, mudado_em = excluded.mudado_em, mudado_por = excluded.mudado_por`)
        .bind(it.id, cliente, ferramenta, it.dado, quando, eu.email, quando, eu.email));
      ops.push(DB.prepare("INSERT INTO log (quando, email, acao, cliente, entrada, detalhe) VALUES (?,?,?,?,?,?)")
        .bind(quando, eu.email, existe ? "mudou acesso" : (itens.length > 1 ? "importou acesso" : "criou acesso"), cliente, it.id, ferramenta));
    }
    await DB.batch(ops);
    return J({ ok: true, n: itens.length });
  }

  if (p === "/api/entradas/apagar" && POST) {
    const b = await corpo(req);
    const e = await DB.prepare("SELECT cliente, ferramenta FROM entradas WHERE id = ?").bind(txt(b.id, 40)).first();
    if (!e) return J({ erro: "Não achei esse acesso." }, 404);
    if (!podeVer(eu, e.cliente)) return J({ erro: "Sem acesso a esse cliente." }, 403);
    await DB.prepare("DELETE FROM entradas WHERE id = ?").bind(b.id).run();
    await registra(env, eu, "apagou acesso", e.cliente, b.id, e.ferramenta);
    return J({ ok: true });
  }

  // o navegador avisa quando alguém mostra ou copia uma senha
  if (p === "/api/log" && POST) {
    const b = await corpo(req);
    const acao = { viu: "mostrou a senha", copiou: "copiou a senha", copiou_usuario: "copiou o usuário", abriu: "abriu o cofre" }[b.acao];
    if (!acao) return J({ erro: "Ação inválida." }, 400);
    let cliente = null, ferramenta = null;
    if (b.entrada) {
      const e = await DB.prepare("SELECT cliente, ferramenta FROM entradas WHERE id = ?").bind(txt(b.entrada, 40)).first();
      if (!e || !podeVer(eu, e.cliente)) return J({ erro: "Sem acesso." }, 403);
      cliente = e.cliente; ferramenta = e.ferramenta;
    }
    await registra(env, eu, acao, cliente, b.entrada || null, ferramenta);
    return J({ ok: true });
  }

  if (p === "/api/log" && !POST) {
    const no = soAdmin(); if (no) return no;
    const r = await DB.prepare("SELECT quando, email, acao, cliente, detalhe FROM log ORDER BY id DESC LIMIT 300").all();
    return J({ log: r.results });
  }

  if (p === "/api/membros" && !POST) {
    const no = soAdmin(); if (no) return no;
    const r = await DB.prepare("SELECT email, nome, admin, clientes FROM membros ORDER BY nome COLLATE NOCASE").all();
    return J({ membros: r.results.map((m) => ({ ...m, admin: !!m.admin, clientes: JSON.parse(m.clientes || "[]") })) });
  }

  if (p === "/api/membros" && POST) {
    const no = soAdmin(); if (no) return no;
    const b = await corpo(req);
    const email = txt(b.email, 120).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return J({ erro: "E-mail inválido." }, 400);
    const cl = (Array.isArray(b.clientes) ? b.clientes : []).map((c) => txt(c, 80)).filter(Boolean).slice(0, 200);
    await DB.prepare(`INSERT INTO membros (email, nome, admin, clientes, criado_em) VALUES (?,?,?,?,?)
      ON CONFLICT(email) DO UPDATE SET nome = excluded.nome, admin = excluded.admin, clientes = excluded.clientes`)
      .bind(email, txt(b.nome, 60), b.admin ? 1 : 0, JSON.stringify(cl), agora()).run();
    await registra(env, eu, "liberou pessoa", null, null, email + (b.admin ? " (diretoria)" : " → " + cl.join(", ")));
    return J({ ok: true });
  }

  if (p === "/api/membros/remover" && POST) {
    const no = soAdmin(); if (no) return no;
    const b = await corpo(req);
    const email = txt(b.email, 120).toLowerCase();
    await DB.prepare("DELETE FROM membros WHERE email = ?").bind(email).run();
    await registra(env, eu, "tirou pessoa", null, null, email);
    return J({ ok: true });
  }

  return J({ erro: "Endereço desconhecido." }, 404);
}
