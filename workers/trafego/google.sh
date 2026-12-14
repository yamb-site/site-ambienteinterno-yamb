#!/bin/bash
# Conecta a conta Google da YAMB ao Painel de Tráfego (Perfil da Empresa no Google) — uma vez só.
# Rodar SÓ depois da Fase 0: API aprovada pelo Google, tela de consentimento publicada em produção
# (ou "Interna", se for Google Workspace) e um cliente OAuth do tipo "App para computador" criado.
#
#   ./google.sh
#
# O que acontece:
# 1) Pede o ID do cliente OAuth e o segredo do cliente (o segredo não aparece enquanto você digita).
# 2) Abre o navegador na tela de consentimento do Google: entre com a conta Google da YAMB e autorize
#    (o único acesso pedido é "business.manage", para ler os Perfis).
# 3) O Google devolve um código para este computador (endereço local 127.0.0.1); o script troca o código
#    pelo refresh token e grava DIRETO nos segredos do Worker yamb-trafego:
#    GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET e GOOGLE_REFRESH_TOKEN.
# Nenhum token ou segredo aparece na tela, no histórico do terminal ou em arquivo.
# Depois disso o Worker começa a ler o Google de madrugada (3h–6h). Nada é publicado ou alterado no Google.
cd "$(dirname "$0")" || exit 1
export WRANGLER_HIDE_BANNER=true
exec python3 -I - <<'PY'
import base64, getpass, hashlib, http.server, json, os, secrets, socket, subprocess, sys, threading, urllib.parse, urllib.request, webbrowser

ESCOPO = "https://www.googleapis.com/auth/business.manage"
CONTA_CF = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "c5df7978f2050db99ed01c1c92d04ba6")  # conta diretoria (yamb-trafego)

def perguntar(texto, oculto=False):
    if oculto:
        return getpass.getpass(texto).strip()
    with open("/dev/tty") as tty:
        sys.stdout.write(texto); sys.stdout.flush()
        return tty.readline().strip()

cid = perguntar("ID do cliente OAuth (termina em .apps.googleusercontent.com): ")
if not cid.endswith(".apps.googleusercontent.com"):
    sys.exit("Esse não parece um ID de cliente OAuth. Nada foi guardado.")
csec = perguntar("Segredo do cliente OAuth (não aparece ao digitar): ", oculto=True)
if len(csec) < 10:
    sys.exit("Segredo vazio ou curto demais. Nada foi guardado.")

# Porta livre no computador para o Google devolver o código.
s = socket.socket(); s.bind(("127.0.0.1", 0)); porta = s.getsockname()[1]; s.close()
redirect = f"http://127.0.0.1:{porta}/"
estado = secrets.token_urlsafe(24)
verificador = secrets.token_urlsafe(64)
desafio = base64.urlsafe_b64encode(hashlib.sha256(verificador.encode()).digest()).decode().rstrip("=")
resultado = {}

class Recebe(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        if "code" in q or "error" in q:
            resultado.update({k: v[0] for k, v in q.items()})
            ok = "code" in q and q.get("state", [""])[0] == estado
            corpo = ("<p>Pronto. Pode fechar esta aba e voltar ao terminal.</p>" if ok else "<p>Não deu certo. Volte ao terminal.</p>").encode()
            self.send_response(200); self.send_header("Content-Type", "text/html; charset=utf-8"); self.end_headers(); self.wfile.write(corpo)
        else:
            self.send_response(404); self.end_headers()
    def log_message(self, *a):
        pass

servidor = http.server.HTTPServer(("127.0.0.1", porta), Recebe)
t = threading.Thread(target=lambda: [servidor.handle_request() for _ in range(5) if not resultado], daemon=True); t.start()

url = "https://accounts.google.com/o/oauth2/v2/auth?" + urllib.parse.urlencode({
    "client_id": cid, "redirect_uri": redirect, "response_type": "code", "scope": ESCOPO,
    "access_type": "offline", "prompt": "consent", "state": estado,
    "code_challenge": desafio, "code_challenge_method": "S256"})
print("\nAbrindo o navegador. Entre com a conta Google da YAMB e clique em Permitir.")
print("Se o navegador não abrir, copie este endereço:\n" + url + "\n")
webbrowser.open(url)
t.join(timeout=300)
servidor.server_close()

if resultado.get("error"):
    sys.exit("O Google recusou: " + resultado["error"] + ". Nada foi guardado.")
if not resultado.get("code") or resultado.get("state") != estado:
    sys.exit("Não recebi a autorização (tempo esgotado ou resposta inválida). Nada foi guardado.")

dados = urllib.parse.urlencode({"code": resultado["code"], "client_id": cid, "client_secret": csec, "redirect_uri": redirect,
    "grant_type": "authorization_code", "code_verifier": verificador}).encode()
try:
    with urllib.request.urlopen(urllib.request.Request("https://oauth2.googleapis.com/token", data=dados), timeout=30) as r:
        j = json.load(r)
except urllib.error.HTTPError as e:
    try: err = json.load(e).get("error", e.code)
    except Exception: err = e.code
    sys.exit(f"O Google recusou a troca do código ({err}). Nada foi guardado.")
rt = j.get("refresh_token")
if not rt:
    sys.exit("O Google não mandou o refresh token (revogue o acesso antigo em myaccount.google.com/permissions e rode de novo). Nada foi guardado.")
escopos = j.get("scope", "")
if ESCOPO not in escopos:
    sys.exit("A autorização veio sem o acesso aos Perfis (business.manage). Nada foi guardado.")

# Confere se a API responde (só leitura): lista as contas visíveis, sem mostrar nomes.
try:
    req = urllib.request.Request("https://mybusinessaccountmanagement.googleapis.com/v1/accounts?pageSize=20", headers={"Authorization": "Bearer " + j["access_token"]})
    with urllib.request.urlopen(req, timeout=30) as r:
        n = len(json.load(r).get("accounts", []))
    print(f"Conexão conferida: a conta vê {n} conta(s)/grupo(s) de Perfis.")
except urllib.error.HTTPError as e:
    print(f"Aviso: o teste de leitura respondeu {e.code} (se for 429, a cota ainda está em 0: aguardando a aprovação do Google). Os segredos serão gravados mesmo assim.")

env = dict(os.environ, CLOUDFLARE_ACCOUNT_ID=CONTA_CF, WRANGLER_HIDE_BANNER="true")
for nome, valor in (("GOOGLE_CLIENT_ID", cid), ("GOOGLE_CLIENT_SECRET", csec), ("GOOGLE_REFRESH_TOKEN", rt)):
    p = subprocess.run(["npx", "-y", "wrangler@4", "secret", "put", nome], input=valor.encode(), env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    if p.returncode != 0:
        sys.exit(f"Falhou ao gravar {nome} no Worker (código {p.returncode}). Rode de novo.")
    print(f"Guardado: {nome}")
print("\nPronto. O Painel de Tráfego passa a ler o Google de madrugada (3h–6h).")
print("Para conferir antes: entre no painel como administrador e abra /gbp/status?rodar=1 no endereço do Worker (ou peça ao YA - Tráfego).")
PY
