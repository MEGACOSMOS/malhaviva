# -*- coding: utf-8 -*-
"""As versões 1440p, 1080p, 720p e 480p de um vídeo, feitas a partir do original.

Uma só leitura do original, dividida pelas quatro versões. Cada versão sai:

- em qualidade constante do x264 (CRF 20 / 23 / 25 / 28, do 1440p ao 480p —
  os mesmos dos ficheiros de Agosto de 2026), preset slow: cada momento leva
  os bytes de que precisa, e os momentos difíceis (uma rota a andar depressa,
  folhagem, viragens) não ficam esborratados;
- com uma imagem-chave a cada 2 segundos e o índice (moov) no princípio do
  ficheiro (+faststart): é o que deixa a qualidade automática do site trocar
  de versão num instante (ver public/qualidade-video.mjs);
- reduzida com lanczos, em yuv420p de 8 bits (abre em todos os navegadores),
  som AAC a 192 / 128 / 128 / 96 kbps;
- nas rotas, marcada BT.709, como sempre foram.

Depois de feitas, mede-se o peso de cada uma: se um pedaço de 10 s pesar mais
de 3 vezes a média (um pico que uma ligação justa não aguenta), essa versão
é refeita com teto (maxrate 3x e bufsize 6x a média medida). Um teto mais
apertado (o 1,5x de antes) estraga os momentos difíceis — foi medido.

Uso:
  python scripts/videos/codificar.py <original.mp4|.mov> --nome Nome --tipo testemunho|rota
         [--saida PASTA] [--alturas 1440,1080,720,480] [--teste SEGUNDOS] [--refazer]
         [--mesmo-peso-que PASTA]

Por omissão escreve ao lado do original (<Nome>_1440p.mp4, ...). Uma versão
que já existe e está certa não se refaz (para continuar depois de uma
interrupção); --refazer refá-las todas. --teste faz só os primeiros segundos,
numa pasta à parte, para ver se tudo corre antes das horas a sério.

--mesmo-peso-que PASTA: ao refazer versões que o site já usa, cada versão
nova fica a pesar o mesmo que a do mesmo nome nessa pasta (a menos de 3 %),
afinando o CRF (6 pontos de CRF = metade dos bytes). A qualidade automática
e o teste dela estão afinados para esses pesos: uma rota 8 % mais pesada já
trouxe paragens numa ligação de 7 e de 10 Mbps. Dá-se a pasta com as versões
de hoje (que ficam onde estão: as novas escrevem-se noutra pasta).
--peso 1440=16.1,720=2.5 dá o peso (Mbps, imagem e som) de uma versão à mão,
quando a de hoje não serve de medida (estava cortada, por exemplo).
"""
import json
import math
import os
import shutil
import subprocess
import sys
import time

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
import sonda  # noqa: E402

CRF = {1440: 20, 1080: 23, 720: 25, 480: 28}
SOM = {1440: 192, 1080: 128, 720: 128, 480: 96}
TETO, BUFFER, PICO_ACEITE = 3.0, 6.0, 3.0


def ffmpeg():
    """O ffmpeg que vem com o imageio-ffmpeg (nesta máquina não há outro), ou o do PATH."""
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:  # noqa
        caminho = shutil.which('ffmpeg')
        if not caminho:
            sys.exit('Não há ffmpeg: pip install imageio-ffmpeg')
        return caminho


def video_de(fn):
    p = sonda.probe(fn)
    v = next(t for t in p['tracks'] if t['handler'] == 'vide')
    a = next((t for t in p['tracks'] if t['handler'] == 'soun'), None)
    return p, v, a


def fps_do_original(fn):
    """Imagens por segundo do original (pelo tempo de cada imagem)."""
    try:
        _, v, _ = video_de(fn)
        return v['timescale'] / v['delta_set'][0]
    except Exception:  # noqa — um .mov ProRes, por exemplo: pergunta-se ao PyAV
        import av
        c = av.open(fn)
        r = float(c.streams.video[0].average_rate)
        c.close()
        return r


def esta_certa(fn, duracao):
    """A versão existe, tem o índice à frente, imagens-chave a no máximo 2 s e a duração do original."""
    if not os.path.exists(fn):
        return False
    try:
        p, v, _ = video_de(fn)
    except Exception:  # noqa
        return False
    return p['faststart'] and (v.get('key_gap_max') or 0) <= 2.05 and abs(v['seconds'] - duracao) < 0.1


def comando(original, nome, rota, alturas, saida, gop, teste, tetos, crfs):
    """Uma leitura do original, uma saída por altura. tetos: {altura: kbps de média} para pôr teto;
    crfs: {altura: CRF}."""
    entrada = ['-i', original]
    if teste:
        entrada = ['-t', str(teste)] + entrada
    ordem = sorted(alturas, reverse=True)
    fios = ':threads=4' if rota else ''
    fc = '[0:v]split=%d%s;' % (len(ordem), ''.join('[s%d]' % h for h in ordem)) + ';'.join(
        '[s%d]scale=-2:%d:flags=lanczos%s[v%d]' % (h, h, fios, h) for h in ordem)
    cmd = [ffmpeg(), '-hide_banner', '-nostdin', '-y', '-stats_period', '10'] + entrada + ['-filter_complex', fc]
    for h in ordem:
        cmd += ['-map', '[v%d]' % h, '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'slow', '-crf', '%g' % crfs[h]]
        if h in tetos:
            cmd += ['-maxrate', '%dk' % round(tetos[h] * TETO), '-bufsize', '%dk' % round(tetos[h] * BUFFER)]
        cmd += ['-g', str(gop), '-pix_fmt', 'yuv420p']
        if rota:
            cmd += ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709']
        cmd += ['-c:a', 'aac', '-b:a', '%dk' % SOM[h], '-movflags', '+faststart',
                os.path.join(saida, '%s_%dp.mp4' % (nome, h))]
    return cmd


def correr(cmd, log):
    with open(log, 'w', encoding='utf-8') as fo:
        fo.write(subprocess.list2cmdline(cmd) + '\n\n')
        fo.flush()
        return subprocess.run(cmd, stdout=fo, stderr=subprocess.STDOUT).returncode


def main():
    args = sys.argv[1:]
    if not args or args[0].startswith('--'):
        sys.exit(__doc__)
    original = args.pop(0)
    nome, tipo, saida, teste, refazer, referencia = None, None, None, None, False, None
    alturas = [1440, 1080, 720, 480]
    pesos_dados = {}
    while args:
        a = args.pop(0)
        if a == '--mesmo-peso-que':
            referencia = args.pop(0)
        elif a == '--peso':
            for par in args.pop(0).split(','):
                h, m = par.split('=')
                pesos_dados[int(h)] = float(m)
        elif a == '--nome':
            nome = args.pop(0)
        elif a == '--tipo':
            tipo = args.pop(0)
        elif a == '--saida':
            saida = args.pop(0)
        elif a == '--alturas':
            alturas = [int(x) for x in args.pop(0).split(',')]
        elif a == '--teste':
            teste = float(args.pop(0))
        elif a == '--refazer':
            refazer = True
        else:
            sys.exit('Opção desconhecida: ' + a)
    if not nome or tipo not in ('testemunho', 'rota'):
        sys.exit('Faltam --nome e --tipo testemunho|rota')
    rota = tipo == 'rota'
    if not saida:
        saida = os.path.dirname(os.path.abspath(original))
    if teste:
        saida = os.path.join(saida, 'teste-codificar')
    os.makedirs(saida, exist_ok=True)
    registos = os.path.join(saida, 'registos')
    os.makedirs(registos, exist_ok=True)

    fps = fps_do_original(original)
    gop = max(1, round(2 * fps))
    try:
        duracao = teste or video_de(original)[1]['seconds']
    except Exception:  # noqa
        import av
        c = av.open(original)
        duracao = teste or float(c.duration / 1e6)
        c.close()
    print('%s: %.3f imagens/s -> uma imagem-chave a cada %d imagens; %.1f s' % (nome, fps, gop, duracao), flush=True)

    crfs = dict(CRF)
    estado_fn = os.path.join(registos, '%s-crf.json' % nome)
    if os.path.exists(estado_fn) and not refazer:
        crfs.update({int(h): c for h, c in json.load(open(estado_fn, encoding='utf-8')).items()})
    if referencia and os.path.abspath(referencia) == os.path.abspath(saida):
        sys.exit('--mesmo-peso-que tem de ser outra pasta: as versões novas escreveriam por cima das de hoje.')

    def mbps(fn):
        p = sonda.probe(fn)
        return p['size'] * 8 / p['mvhd'][2] / 1e6

    def alvo(h):
        # O peso que a versão h deve ter: dado à mão, ou o da versão de hoje.
        if h in pesos_dados:
            return pesos_dados[h]
        return mbps(os.path.join(referencia, '%s_%dp.mp4' % (nome, h)))
    if pesos_dados and not referencia:
        # Só --peso: liga o acerto do peso; as versões sem peso dado comparam-se
        # consigo mesmas (dá sempre igual) e ficam como saírem.
        referencia = saida

    falta = [h for h in alturas if refazer or teste or not esta_certa(os.path.join(saida, '%s_%dp.mp4' % (nome, h)), duracao)]
    if referencia and not teste:
        # Uma versão já feita mas com o peso errado também se refaz.
        for h in alturas:
            fn = os.path.join(saida, '%s_%dp.mp4' % (nome, h))
            if h not in falta and os.path.exists(fn):
                r = mbps(fn) / alvo(h)
                if r > 1.03 or r < 0.97:
                    falta.append(h)
    if not falta:
        print('Todas as versões já estão feitas e certas (--refazer para as fazer de novo).')
    else:
        volta = 0
        while falta:
            volta += 1
            t0 = time.time()
            print(time.strftime('%H:%M:%S'), 'a fazer', ', '.join('%dp (CRF %g)' % (h, crfs[h]) for h in sorted(falta, reverse=True)), flush=True)
            log = os.path.join(registos, '%s-codificar-%d.log' % (nome, volta))
            if correr(comando(original, nome, rota, falta, saida, gop, teste, {}, crfs), log) != 0:
                sys.exit('O ffmpeg falhou: ver ' + log)
            print(time.strftime('%H:%M:%S'), 'feitas em %.0f s' % (time.time() - t0), flush=True)
            json.dump({str(h): c for h, c in crfs.items()}, open(estado_fn, 'w', encoding='utf-8'))
            if not referencia or teste:
                break
            # O mesmo peso que hoje: 6 pontos de CRF = metade (ou o dobro) dos bytes.
            de_novo = []
            for h in falta:
                r = mbps(os.path.join(saida, '%s_%dp.mp4' % (nome, h))) / alvo(h)
                print('  %dp: %+.1f %% do peso de hoje' % (h, 100 * (r - 1)), flush=True)
                if (r > 1.03 or r < 0.97) and volta < 4:
                    crfs[h] = round(crfs[h] + 6 * math.log2(r), 2)
                    de_novo.append(h)
            falta = de_novo

        # Picos: um pedaço de 10 s acima de 3x a média leva teto e faz-se de novo.
        com_teto = {}
        for h in alturas:
            p = sonda.picos(os.path.join(saida, '%s_%dp.mp4' % (nome, h)))
            if p and p['pico_10s'] > PICO_ACEITE:
                com_teto[h] = p['media_kbps']
                print('  %dp: pico de 10 s a %.1fx a média: refaz-se com teto' % (h, p['pico_10s']), flush=True)
        if com_teto:
            log = os.path.join(registos, '%s-codificar-teto.log' % nome)
            if correr(comando(original, nome, rota, list(com_teto), saida, gop, teste, com_teto, crfs), log) != 0:
                sys.exit('O ffmpeg falhou: ver ' + log)

    print('\nversão     MB     Mbps  imagens  duração  chave máx.  índice à frente  pico 10 s')
    resumo = {}
    for h in sorted(alturas, reverse=True):
        fn = os.path.join(saida, '%s_%dp.mp4' % (nome, h))
        p, v, a = video_de(fn)
        pk = sonda.picos(fn)
        total = p['size'] * 8 / p['mvhd'][2] / 1e6
        resumo[h] = {'mbps': round(total, 2), 'imagens': v['samples'], 'duracao': round(v['seconds'], 3),
                     'chave_max': v.get('key_gap_max'), 'faststart': p['faststart'], 'picos': pk}
        print('%5dp %7.1f %8.2f %8d %8.2f %10.2f %16s %9.1fx' % (
            h, p['size'] / 1e6, total, v['samples'], v['seconds'], v.get('key_gap_max') or 0,
            'sim' if p['faststart'] else 'NÃO', pk['pico_10s'] if pk else 0))
    json.dump(resumo, open(os.path.join(registos, '%s-resumo.json' % nome), 'w', encoding='utf-8'), indent=1)


if __name__ == '__main__':
    main()
