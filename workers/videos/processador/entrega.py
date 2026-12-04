"""Entrega ao site as sugestões que o Claude montou para um lote e apaga a pasta de trabalho.

Uso:  python entrega.py <lote_id> <sugestoes.json>
O JSON: {"sugestoes": [{"titulo", "cliente", "formato", "social", "certeza", "motivo", "card_trello",
                        "itens": [{"n": 3, "papel": "principal", "descricao": "..."}]}],
         "sem": [{"n": 7, "descricao": "..."}]}
Os itens são citados pelo número (n) que aparece no canto de cada imagem.
"""
import json, os, shutil, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from processa import api, LOTES

lid, arq = sys.argv[1], sys.argv[2]
pasta = os.path.join(LOTES, lid)
man = json.load(open(os.path.join(pasta, 'lote.json')))
por_n = {x['n']: x['id'] for x in man['itens']}
d = json.load(open(arq))

usados = []
for s in d.get('sugestoes', []):
    for x in s.get('itens', []):
        x['id'] = por_n[int(x.pop('n'))]
        usados.append(x['id'])
for x in d.get('sem', []):
    x['id'] = por_n[int(x.pop('n'))]
    usados.append(x['id'])
repetidos = {i for i in usados if usados.count(i) > 1}
if repetidos:
    sys.exit('item em mais de um lugar: %s' % repetidos)
faltando = set(por_n.values()) - set(usados)
if faltando:  # nenhum item pode sumir: o que não foi citado vai para "precisa de vocês"
    d.setdefault('sem', []).extend({'id': i, 'descricao': 'O agente não classificou este item.'} for i in faltando)

r = api('lote/%s/sugestoes' % lid, {'sugestoes': d.get('sugestoes', []), 'sem': d.get('sem', [])})
print(r)
shutil.rmtree(pasta, ignore_errors=True)  # apaga mosaicos e miniaturas
print('pasta apagada')
