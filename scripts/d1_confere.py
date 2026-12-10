#!/usr/bin/env python3
"""Conferência independente (DADOS.md, fase 2): planilha + arquivo do vigia × banco D1 (dados.yamb.com.br).

Só LÊ: a planilha (GET), o arquivo do vigia (GET /arquivo) e o banco (/api/exportar, com o token em ~/.yamb-interno-token).
Compara registro a registro (mesmo conteúdo, ignorando a ordem das chaves) e diz o que falta, sobra ou difere.
Uso: python3 scripts/d1_confere.py            (sai com código 1 se algo não bater)
"""
import json, os, sys, urllib.request

SHEET = "https://script.google.com/macros/s/AKfycbyPxkrBAfkxtYeqvce4heiS6zqFl6J702Ab_qR2k3EdYooglJ9ZInXmlY4Md2K4JJXi/exec"
ARQUIVO = "https://yamb-trafego.diretoria-c5d.workers.dev/arquivo"
D1 = "https://dados.yamb.com.br/api/exportar"
CHAVE = {"items": "id", "planos": "cliente", "stories": "cliente", "storiesFeitos": "id", "avaliacoes": "id", "pagosVideos": "id", "notifs": "id"}


def get(url, token=None):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 YAMB-confere", **({"Authorization": "Bearer " + token} if token else {})})
    with urllib.request.urlopen(req, timeout=120) as r:
        return json.load(r)


def main():
    token = open(os.path.expanduser("~/.yamb-interno-token")).read().strip()
    pl = get(SHEET)["data"]
    arq = get(ARQUIVO).get("itens", [])
    d1 = get(D1, token)
    norm = lambda x: json.dumps(x, sort_keys=True, ensure_ascii=False)
    tudo_ok = True
    for t, k in CHAVE.items():
        fonte = {}
        for x in (arq if t == "items" else []) + (pl.get(t) or []):  # planilha por último: vence no empate
            o = fonte.get(x[k])
            if o is None or (x.get("_u") or 0) >= (o.get("_u") or 0):
                fonte[x[k]] = x
        banco = {r["k"]: r["dado"] for r in d1[t]}
        faltam = [c for c in fonte if c not in banco]
        sobram = [c for c in banco if c not in fonte]
        difere = [c for c in fonte if c in banco and norm(fonte[c]) != norm(banco[c])]
        ok = not faltam and not difere and (t == "notifs" or not sobram)  # notificações antigas ficam só no D1
        tudo_ok &= ok
        print(f"{'ok ' if ok else 'ERRO'} {t:14} planilha{'+arquivo' if t == 'items' else ''}: {len(fonte):4}  D1: {len(banco):4}"
              + (f"  faltam {faltam[:5]}" if faltam else "") + (f"  diferentes {difere[:5]}" if difere else "") + (f"  só no D1: {len(sobram)}" if sobram else ""))
    print("Tudo confere." if tudo_ok else "ATENÇÃO: algo não confere (pode ser uma mudança feita depois da última cópia).")
    sys.exit(0 if tudo_ok else 1)


if __name__ == "__main__":
    main()
