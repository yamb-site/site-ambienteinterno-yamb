"""Processador do agente de vídeos (roda no Mac).

Pega na fila de videos.yamb.com.br os álbuns (Google Fotos) e pastas (Google Drive) enviados, baixa cada vídeo UMA vez, tira a fala (Whisper, no próprio Mac)
e 8 quadros espalhados (mosaico), e apaga o vídeo na hora. As fotos viram miniaturas. No fim, o lote fica
"analisando": o Claude assiste o material (analisa.md) e devolve as sugestões ao site.

Nunca altera nada no Google Fotos. Nada é enviado ao Trello.

Uso:  python processa.py            (uma passada pela fila)
      python processa.py --limpa ID (apaga a pasta de trabalho de um lote)
Config: ~/.yamb-videos/config.json  {"site": "https://videos.yamb.com.br", "token": "<PROC_TOKEN>"}
"""
import json, os, re, shutil, subprocess, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

CASA = os.path.expanduser('~/.yamb-videos')
LOTES = os.path.join(CASA, 'lotes')
CFG = json.load(open(os.path.join(CASA, 'config.json')))
SITE = os.environ.get('VIDEOS_SITE') or CFG['site']
TOKEN = os.environ.get('VIDEOS_TOKEN') or CFG['token']
TRAVA = os.path.join(CASA, 'processa.lock')


REDE = re.compile(r'urlopen|timed out|Connection|nodename|Network|não baixaram|Temporary failure|Errno (8|50|51|54|60|61|65)')


def api(caminho, corpo=None):
    req = urllib.request.Request(SITE + '/api/proc/' + caminho, method='POST' if corpo is not None else 'GET',
                                 data=json.dumps(corpo).encode() if corpo is not None else None,
                                 headers={'authorization': 'Bearer ' + TOKEN, 'content-type': 'application/json', 'user-agent': 'yamb-videos-processador'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def baixa(url, dest, tentativas=5):
    """Baixa com até 5 tentativas; se a conexão cair ou travar, continua de onde parou."""
    tmp = dest + '.parte'
    if os.path.exists(tmp):
        os.remove(tmp)
    for k in range(tentativas):
        feito = os.path.getsize(tmp) if os.path.exists(tmp) else 0
        h = {'User-Agent': 'Mozilla/5.0'}
        if feito:
            h['Range'] = 'bytes=%d-' % feito
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=90) as r:
                continua = feito and r.status == 206
                with open(tmp, 'ab' if continua else 'wb') as f:
                    shutil.copyfileobj(r, f, 1 << 20)
            os.replace(tmp, dest)
            return
        except Exception as e:
            if k == tentativas - 1:
                raise
            print('download travou (%s), tentando de novo...' % e, flush=True)
            time.sleep(5 * (k + 1))


_modelo = None
def ouve(wav):
    global _modelo
    if _modelo is None:
        from faster_whisper import WhisperModel
        try:  # placa de vídeo do Mac (2,4x mais rápido no teste); se falhar, processador normal
            _modelo = WhisperModel('small', device='mps', compute_type='float16')
        except Exception:
            _modelo = WhisperModel('small', device='cpu', compute_type='int8')
    segs, _ = _modelo.transcribe(wav, language='pt', vad_filter=True)
    return ' '.join(s.text.strip() for s in segs).strip()


def ffmpeg():
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def rotula(caminho, texto):
    """Escreve o número do item no canto da imagem (para o Claude citar o item certo)."""
    from PIL import Image, ImageDraw
    im = Image.open(caminho).convert('RGB')
    d = ImageDraw.Draw(im)
    w = 14 + 11 * len(texto)
    d.rectangle([0, 0, w, 26], fill=(243, 172, 47))
    d.text((7, 6), texto, fill=(26, 18, 11))
    im.save(caminho, quality=82)


def folha_fotos(pasta, fotos):
    """Junta as miniaturas das fotos numa folha só (6 por linha), com o número de cada uma."""
    from PIL import Image
    if not fotos:
        return
    lado, col = 240, 6
    for k in range(0, len(fotos), 30):
        parte = fotos[k:k + 30]
        lin = (len(parte) + col - 1) // col
        folha = Image.new('RGB', (col * lado, lin * lado), (18, 13, 8))
        for i, x in enumerate(parte):
            im = Image.open(os.path.join(pasta, 'f%03d.jpg' % x['ordem'])).convert('RGB')
            im.thumbnail((lado - 6, lado - 6))
            folha.paste(im, ((i % col) * lado + 3, (i // col) * lado + 3))
        nome = os.path.join(pasta, 'fotos-%d.jpg' % (k // 30 + 1))
        folha.save(nome, quality=80)


def prepara(lote):
    lid = lote['id']
    pasta = os.path.join(LOTES, lid)
    os.makedirs(pasta, exist_ok=True)
    itens = lote['itens']
    videos = [x for x in itens if x['tipo'] in ('V', 'A')]  # A = áudio gravado à parte (Drive): só a fala
    fotos = [x for x in itens if x['tipo'] == 'F']
    FF = ffmpeg()
    fora = {'ids': set(), 'em': 0}
    def tirado(x):  # a direção pode tirar itens (o X na tela) enquanto o Mac trabalha: confere antes de cada download
        if time.time() - fora['em'] > 20:
            try:
                fora['ids'], fora['em'] = set(api('lote/%s/fora' % lid)), time.time()
            except Exception:
                pass
        return x['id'] in fora['ids']
    api('lote/%s/estado' % lid, {'status': 'preparando', 'etapa': 'Baixando e ouvindo os vídeos', 'feitos': 0, 'total': len(videos)})
    def corta(x):
        """Baixa um vídeo/áudio, tira o som (wav) e os 8 quadros, e apaga o arquivo. Roda 3 ao mesmo tempo."""
        n = x['ordem']
        audio = x['tipo'] == 'A'
        mosaico = os.path.join(pasta, 'v%03d.jpg' % n)
        wav = os.path.join(pasta, 'v%03d.wav' % n)
        if (os.path.exists(mosaico) or audio) and x.get('fala') is not None:
            return x, None, x.get('dur')
        if tirado(x):
            return x, None, None
        mov = os.path.join(pasta, 'v%03d.mov' % n)
        try:
          try:
            baixa(x.get('baixar') or x['base'] + '=dv', mov)
            info = subprocess.run([FF, '-i', mov], capture_output=True, text=True).stderr
            m = re.search(r'Duration: (\d+):(\d+):([\d.]+)', info)
            dur = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3)) if m else (x.get('dur') or 1)
            if x.get('fala') is None:
                subprocess.run([FF, '-y', '-loglevel', 'error', '-i', mov, '-vn', '-ac', '1', '-ar', '16000', wav], check=True)
            if not audio:
                fps = 8 / max(dur, 1)
                subprocess.run([FF, '-y', '-loglevel', 'error', '-i', mov, '-vf', 'fps=%.4f,scale=270:-2,tile=4x2' % fps, '-frames:v', '1', mosaico], check=True)
                rotula(mosaico, 'n%d' % n)
          except Exception as e:  # um vídeo que não baixou não derruba os outros: fica para a próxima passada
            print('video', n, 'não baixou:', e, flush=True)
            x['falhou'] = str(e)
            return x, None, None
        finally:
            if os.path.exists(mov):
                os.remove(mov)  # o vídeo nunca fica guardado
        return x, wav, dur

    feitos = 0
    with ThreadPoolExecutor(max_workers=3) as pool:
        for fut in as_completed([pool.submit(corta, x) for x in videos]):
            x, wav, dur = fut.result()
            if tirado(x):
                x['fora'] = True
            if wav:  # a transcrição roda uma por vez, enquanto os próximos baixam
                fala = x['fala'] if x.get('fala') is not None else (ouve(wav) if os.path.exists(wav) else '')
                if os.path.exists(wav):
                    os.remove(wav)
                x['fala'], x['dur'] = fala, round(dur, 1)
                api('lote/%s/itens' % lid, {'itens': [{'id': x['id'], 'dur': x['dur'], 'fala': fala}]})
            feitos += 1
            api('lote/%s/estado' % lid, {'status': 'preparando', 'etapa': 'Baixando e ouvindo os vídeos', 'feitos': feitos, 'total': len(videos)})
            print('video', x['ordem'], x.get('dur'), (x.get('fala') or '')[:80], flush=True)
    falhas = [x for x in videos if x.get('falhou')]
    if falhas:  # a pasta fica: "Continuar de onde parou" (ou a próxima passada) só refaz estes
        raise Exception('%d de %d vídeo(s) não baixaram (%s). O resto já está pronto.' % (len(falhas), len(videos), falhas[0]['falhou']))
    fotos = [x for x in fotos if not tirado(x)]
    for x in fotos:
        dest = os.path.join(pasta, 'f%03d.jpg' % x['ordem'])
        if not os.path.exists(dest):
            baixa(x.get('baixar') or x['base'] + '=w480-h480', dest)
            rotula(dest, 'n%d' % x['ordem'])
    folha_fotos(pasta, fotos)
    TIPO = {'V': 'video', 'F': 'foto', 'A': 'audio'}
    itens = [x for x in itens if not x.get('fora') and not tirado(x)]
    manifesto = [{'n': x['ordem'], 'id': x['id'], 'tipo': TIPO[x['tipo']], 'nome': x.get('nome'), 'hora': x['hora'], 'dur': x.get('dur'), 'fala': x.get('fala'),
                  'arquivo': None if x['tipo'] == 'A' else ('v%03d.jpg' if x['tipo'] == 'V' else 'f%03d.jpg') % x['ordem']} for x in itens]
    json.dump({'lote': lid, 'titulo': lote.get('titulo'), 'cliente': lote.get('cliente'), 'social': lote.get('social'), 'clientes_interno': lote.get('clientes_interno'), 'itens': manifesto}, open(os.path.join(pasta, 'lote.json'), 'w'), ensure_ascii=False, indent=1)
    guarda_planejamento(lid, pasta)
    api('lote/%s/estado' % lid, {'status': 'analisando', 'etapa': 'Esperando o agente assistir', 'feitos': len(videos), 'total': len(videos)})
    print('lote pronto para análise:', pasta, flush=True)


def prepara_audios(lote):
    """Áudios gravados à parte que chegaram depois do álbum: baixa, ouve e pede ao site para juntar cada um ao vídeo da mesma fala."""
    lid = lote['id']
    pasta = os.path.join(LOTES, lid)
    os.makedirs(pasta, exist_ok=True)
    FF = ffmpeg()
    for x in [x for x in lote['itens'] if x['tipo'] == 'A' and x.get('fala') is None]:
        mov = os.path.join(pasta, 'a%03d.audio' % x['ordem'])
        wav = os.path.join(pasta, 'a%03d.wav' % x['ordem'])
        fala, dur = '', None
        try:
            baixa(x['baixar'], mov)
            info = subprocess.run([FF, '-i', mov], capture_output=True, text=True).stderr
            m = re.search(r'Duration: (\d+):(\d+):([\d.]+)', info)
            dur = round(int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3)), 1) if m else None
            subprocess.run([FF, '-y', '-loglevel', 'error', '-i', mov, '-vn', '-ac', '1', '-ar', '16000', wav], check=True)
            fala = ouve(wav)
        except Exception as e:
            if REDE.search(str(e)):
                raise  # internet: tenta de novo na próxima passada
            print('audio', x['ordem'], 'não deu para ouvir:', e, flush=True)  # vai para "precisa de vocês"
        finally:
            for f in (mov, wav, mov + '.parte'):
                if os.path.exists(f):
                    os.remove(f)
        api('lote/%s/itens' % lid, {'itens': [{'id': x['id'], 'dur': dur, 'fala': fala}]})
        print('audio', x['ordem'], dur, fala[:80], flush=True)
    print('juntando áudios:', api('lote/%s/junta-audios' % lid, {}), flush=True)


def guarda_planejamento(lid, pasta):
    """Cards do cliente no Trello (o site busca de graça), para o agente não precisar ler o quadro pelo conector."""
    try:
        json.dump(api('lote/%s/planejamento' % lid), open(os.path.join(pasta, 'planejamento.json'), 'w'), ensure_ascii=False, indent=1)
    except Exception as e:
        print('planejamento não veio:', e, flush=True)


def limpa_sobras(fila):
    """Apaga as pastas de lotes que já saíram da fila (análise entregue ou lote arquivado)."""
    vivos = {l['id'] for l in fila}
    if os.path.isdir(LOTES):
        for d in os.listdir(LOTES):
            if d not in vivos:
                shutil.rmtree(os.path.join(LOTES, d), ignore_errors=True)
            else:  # restos de uma passada interrompida: vídeo, áudio ou download pela metade
                for f in os.listdir(os.path.join(LOTES, d)):
                    if f.endswith(('.mov', '.wav', '.parte', '.audio')):
                        os.remove(os.path.join(LOTES, d, f))


def main():
    if len(sys.argv) > 2 and sys.argv[1] == '--limpa':
        shutil.rmtree(os.path.join(LOTES, sys.argv[2]), ignore_errors=True)
        return
    os.makedirs(LOTES, exist_ok=True)
    try:  # uma passada por vez
        fd = os.open(TRAVA, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        os.write(fd, str(os.getpid()).encode()); os.close(fd)
    except FileExistsError:
        if time.time() - os.path.getmtime(TRAVA) < 3 * 3600:
            print('outra passada em andamento'); return
        os.remove(TRAVA); return main()
    try:
        fila = api('fila')
        limpa_sobras(fila)
        for lote in fila:
            pasta = os.path.join(LOTES, lote['id'])
            if lote.get('audios_pend') and lote['status'] == 'pronto':  # áudios adicionados depois do álbum
                try:
                    prepara_audios(lote)
                except Exception as e:
                    print('erro nos áudios do lote', lote['id'], e, flush=True)
                continue
            if lote['status'] == 'analisando' and os.path.isdir(pasta) and not os.path.exists(os.path.join(pasta, 'planejamento.json')):
                guarda_planejamento(lote['id'], pasta)
            if lote['status'] == 'na_fila' and time.time() * 1000 - (lote.get('criado_em') or 0) < 120000:
                continue  # 2 minutos para a direção tirar (X) o que não serve antes de baixar
            marca = os.path.join(pasta, '.tentativas')
            if lote['status'] != 'erro' and os.path.exists(marca):
                os.remove(marca)  # alguém pediu para continuar: volta a ter 3 tentativas sozinhas
            if lote['status'] == 'erro':  # caiu a internet etc.: tenta de novo sozinho (até 3 vezes, a cada 10 min)
                n = int(open(marca).read() or 0) if os.path.exists(marca) else 0
                if not REDE.search(lote.get('erro') or '') or n >= 3 or not os.path.isdir(pasta) or time.time() - os.path.getmtime(pasta if not os.path.exists(marca) else marca) < 600:
                    continue
                open(marca, 'w').write(str(n + 1))
                print('tentando de novo sozinho o lote', lote['id'], '(%d/3)' % (n + 1), flush=True)
            if lote['status'] in ('na_fila', 'preparando', 'erro'):
                try:
                    prepara(lote)
                except Exception as e:
                    print('erro no lote', lote['id'], e, flush=True)
                    api('lote/%s/estado' % lote['id'], {'status': 'erro', 'erro': 'Processador: %s' % e})
    finally:
        os.remove(TRAVA)


if __name__ == '__main__':
    main()
