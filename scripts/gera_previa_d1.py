#!/usr/bin/env python3
"""Gera a PRÉVIA DO BANCO NOVO (DADOS.md, fase 2): interno/previa-d1/ = interno/ de hoje lendo o D1 (dados.yamb.com.br).

SÓ LEITURA: toda ação que mudaria algo é barrada no navegador (e o banco recusa gravar na fase 2).
Pede o login de sempre (abre também a sessão do banco novo). Sem redirecionar celular, sem aviso obrigatório das 8h.
Rodar de novo quando o interno mudar:  python3 scripts/gera_previa_d1.py"""
import pathlib, re, hashlib
R = pathlib.Path(__file__).resolve().parent.parent
SHEET = 'https://script.google.com/macros/s/AKfycbyPxkrBAfkxtYeqvce4heiS6zqFl6J702Ab_qR2k3EdYooglJ9ZInXmlY4Md2K4JJXi/exec'
DADOS = 'https://dados.yamb.com.br'
ARQ_VIGIA = 'https://yamb-trafego.diretoria-c5d.workers.dev/arquivo'
src, dst = R / 'interno', R / 'interno/previa-d1'; dst.mkdir(exist_ok=True)
arqs = ['base.js', 'base.css', 'extras.js', 'grava.js', 'app.css', 'app.js']


def troca(s, a, b, n=1):
    assert s.count(a) >= 1, 'não achei: ' + a[:60]
    return s.replace(a, b) if n == 0 else s.replace(a, b, n)


# o banco novo só responde com o cookie de login: todo pedido a ele vai com credentials
CRED = ("/* prévia do banco novo: pedidos ao D1 levam o cookie de login */\n"
        "(() => { const f = window.fetch; window.fetch = (u, o) => String(u).startsWith('" + DADOS + "') ? f(u, { ...(o || {}), credentials: 'include' }) : f(u, o); })();\n")

for f in arqs + ['index.html']:
    s = (src / f).read_text(encoding='utf-8')
    s = s.replace(SHEET, DADOS + '/api/banco')
    if f == 'base.js':
        s = CRED + s
        s = troca(s, "'Planilha da equipe · atualizado às '", "'Banco novo (D1) · atualizado às '")
    if f == 'grava.js':
        s = troca(s, ARQ_VIGIA, DADOS + '/api/arquivo')
        s = troca(s, "  function mudar(fn) {\n",
                  "  function mudar(fn) {\n    alert('Prévia do banco novo: só leitura. Para mudar algo, use o interno de sempre (yamb.com.br/interno/).');\n    return Promise.resolve(false);\n")
    if f == 'extras.js':
        s = s.replace("'yamb-interno-sessao'", "'yamb-previad1-sessao'")
        s = troca(s, "      entraQuadros(ACESSO[al][0], senha);\n",
                  "      entraQuadros(ACESSO[al][0], senha);\n"
                  "      fetch('" + DADOS + "/api/entrar', { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ usuario: ACESSO[al][0], senha }) }).then(() => location.reload(), () => {});\n")
    if f == 'index.html':
        s = re.sub(r'^<head><script>\(function\(\)\{var q=location\.search.*?</script>', '<head><meta name="robots" content="noindex">', s, count=1, flags=re.M)  # sem ir para o app no celular
        s = re.sub(r'<script>/\* Avisos de postagens \(push às 8h\).*?</script>', '', s, count=1, flags=re.S)  # sem aviso obrigatório
        s = troca(s, '<title>Painel YAMB · prévia</title>', '<title>Painel YAMB · prévia do banco novo</title>')
        s = troca(s, '<body>', '<body><div role="status" style="position:fixed;z-index:9999;left:50%;bottom:10px;transform:translateX(-50%);background:#9ED6B0;color:#121212;font:600 12px/1.2 system-ui;padding:7px 12px;border-radius:99px;box-shadow:0 2px 10px #0004;pointer-events:none">Prévia do banco novo (D1) · só leitura · cópia diária da planilha</div>')
    s = re.sub(r'/interno/(base\.js|base\.css|extras\.js|grava\.js|app\.css|app\.js)', r'/interno/previa-d1/\1', s)
    (dst / f).write_text(s, encoding='utf-8')

v = hashlib.sha1(b''.join((dst / f).read_bytes() for f in arqs)).hexdigest()[:8]
i = dst / 'index.html'; s = i.read_text(encoding='utf-8')
s = re.sub(r'/interno/previa-d1/(base\.js|base\.css|extras\.js|grava\.js|app\.css|app\.js)(\?v=[a-z0-9]+)?', r'/interno/previa-d1/\1?v=' + v, s)
i.write_text(s, encoding='utf-8')
tudo = ''.join((dst / f).read_text(encoding='utf-8') for f in arqs + ['index.html'])
assert SHEET not in tudo and ARQ_VIGIA not in tudo and 'Avisos de postagens (push' not in tudo and 'app.yamb.com.br/' + "'+q" not in tudo
print('ok: interno/previa-d1 gerado, versão', v)
