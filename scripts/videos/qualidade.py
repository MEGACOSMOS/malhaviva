# -*- coding: utf-8 -*-
"""Quão parecidas com o original são as versões de um vídeo.

Lê o original uma vez, reduz cada imagem ao tamanho de cada versão (lanczos)
e compara-a com a mesma imagem da versão:

- VMAF (0 a 100, a medida que segue o que os olhos vêem), numa imagem em cada
  10: a média e a média dos 5 % piores momentos. É esta que decide.
- SSIM em todas as imagens, só para a "respiração": quanto mais nítida é uma
  imagem-chave do que a imagem antes dela (em dB), o que se vê como um pulsar
  a cada 2 s numa entrevista parada com bytes a menos.

O SSIM sozinho NÃO serve para decidir: perto de 0,99 deixa de distinguir e
castiga o grão que o x264 conserva de propósito (o dobro dos bytes chegou a
dar SSIM mais baixo). Foi medido em Novembro de 2026.

  python scripts/videos/qualidade.py <original> [--rota] versao.mp4 ... [--antes velha.mp4 ...]

Com --antes (uma versão antiga por cada nova, pela mesma ordem), mede as duas
e diz a diferença — para provar que uma versão refeita não ficou pior. As
versões são reconhecidas pela altura da imagem (480, 720, 1080, 1440).

Valores de referência das versões de Novembro de 2026 (VMAF médio):
testemunhos 1440p 91–96, 1080p 91–96, 720p 92–95, 480p 91–94;
rotas 360 1440p 97–98, 1080p 95–96, 720p 93–94, 480p 90–91.
Leva uns 3 a 15 minutos por vídeo (a leitura do original 8K das rotas é a parte lenta).
"""
import json
import math
import os
import struct
import subprocess
import sys
import tempfile
import time

AQUI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, AQUI)
import sonda  # noqa: E402
from codificar import ffmpeg  # noqa: E402


def db(s):
    return -10 * math.log10(max(1e-9, 1 - s))


def ler_stats(fn):
    ys = []
    with open(fn, encoding='latin1') as f:
        for linha in f:
            partes = dict(p.split(':', 1) for p in linha.split() if ':' in p)
            if 'Y' in partes:
                ys.append(float(partes['Y']))
    return ys


def video_trak(f, size):
    top = sonda.boxes(f, 0, size)
    moov = next(b for b in top if b[0] == 'moov')
    for t in sonda.boxes(f, moov[2], moov[3]):
        if t[0] == 'trak' and sonda.read(f, sonda.path(f, t, ['mdia', 'hdlr']))[8:12] == b'vide':
            return t
    return None


def chaves(fn):
    """Em que imagens (índice pela ordem em que se vêem) estão as imagens-chave."""
    with open(fn, 'rb') as f:
        t = video_trak(f, os.path.getsize(fn))
        stbl = sonda.path(f, t, ['mdia', 'minf', 'stbl'])
        mdhd = sonda.read(f, sonda.path(f, t, ['mdia', 'mdhd']))
        ts = struct.unpack('>I', mdhd[12:16])[0] if mdhd[0] == 0 else struct.unpack('>I', mdhd[20:24])[0]
        st = sonda.read(f, sonda.child(f, stbl, 'stts'))
        n = struct.unpack('>I', st[4:8])[0]
        dts = [0]
        delta = None
        for i in range(n):
            c, d = struct.unpack('>II', st[8 + 8 * i:16 + 8 * i])
            delta = delta or d
            for _ in range(c):
                dts.append(dts[-1] + d)
        ct = sonda.child(f, stbl, 'ctts')
        cts = None
        if ct:
            c = sonda.read(f, ct)
            n2 = struct.unpack('>I', c[4:8])[0]
            cts = []
            for i in range(n2):
                cnt, off = struct.unpack('>Ii', c[8 + 8 * i:16 + 8 * i])
                cts.extend([off] * cnt)
        el = sonda.path(f, t, ['edts', 'elst'])
        desvio = 0
        if el:
            e = sonda.read(f, el)
            desvio = struct.unpack('>i', e[12:16])[0] if e[0] == 0 else struct.unpack('>q', e[16:24])[0]
        s = sonda.read(f, sonda.child(f, stbl, 'stss'))
        k = struct.unpack('>I', s[4:8])[0]
        ks = struct.unpack('>%dI' % k, s[8:8 + 4 * k])
        return [round((dts[i - 1] + (cts[i - 1] if cts else 0) - desvio) / delta) for i in ks]


def altura_de(fn):
    p = sonda.probe(fn)
    v = next(t for t in p['tracks'] if t['handler'] == 'vide')
    return v['coded_wh'][1], v['kbps'] + sum(t['kbps'] for t in p['tracks'] if t['handler'] == 'soun')


def resumo_ssim(ys, ks):
    if not ys:
        return None
    media = sum(ys) / len(ys)
    respira = [db(ys[k]) - db(ys[k - 1]) for k in ks if 1 <= k < len(ys)]
    return {'ssim_db': round(db(media), 3), 'respiracao_db': round(sum(respira) / len(respira), 3) if respira else None}


def resumo_vmaf(lista, n=10 ** 9):
    notas = sorted(x for i, x in lista if i < n)
    if not notas:
        return None
    k = max(1, len(notas) // 20)
    return {'media': round(sum(notas) / len(notas), 2), 'pior_5pc': round(sum(notas[:k]) / k, 2), 'n': len(notas)}


def medir(original, rota, itens, pasta, vmaf=10, limite=None):
    """itens: [(rótulo, altura, caminho)]. Uma leitura do original; por item, SSIM em todas as
    imagens e VMAF numa em cada `vmaf`. Devolve {rótulo: (ssim por imagem, imagens-chave, vmaf por imagem)}."""
    alturas = sorted({h for _, h, _ in itens}, reverse=True)
    por_altura = {h: [it for it in itens if it[1] == h] for h in alturas}
    cmd = [ffmpeg(), '-hide_banner', '-nostdin', '-y'] + (['-t', str(limite)] if limite else []) + ['-i', original]
    for _, _, caminho in itens:
        cmd += ['-i', caminho]
    fios = ':threads=4' if rota else ''
    fc = ['[0:v]split=%d%s' % (len(alturas), ''.join('[m%d]' % h for h in alturas))]
    for h in alturas:
        n = len(por_altura[h]) * 2
        fc.append('[m%d]scale=-2:%d:flags=lanczos%s,split=%d%s' % (h, h, fios, n, ''.join('[r%d_%d]' % (h, j) for j in range(n))))
    mapas, ssims, vmafs = [], {}, {}
    esc = lambda fn: fn.replace('\\', '/').replace(':', '\\:')  # noqa: E731
    for h in alturas:
        for j, (rotulo, _, caminho) in enumerate(por_altura[h]):
            e = 1 + itens.index((rotulo, h, caminho))
            ssims[rotulo] = os.path.join(pasta, 'q%d.ssim.txt' % e)
            vmafs[rotulo] = os.path.join(pasta, 'q%d.vmaf.json' % e)
            fc.append('[%d:v]split=2[d%da][d%db]' % (e, e, e))
            fc.append("[d%da][r%d_%d]ssim=shortest=1:stats_file='%s'[q%d]" % (e, h, 2 * j, esc(ssims[rotulo]), e))
            fc.append("[d%db][r%d_%d]libvmaf=shortest=1:n_threads=2:n_subsample=%d:log_fmt=json:log_path='%s'[w%d]" % (
                e, h, 2 * j + 1, vmaf, esc(vmafs[rotulo]), e))
            mapas += ['-map', '[q%d]' % e, '-map', '[w%d]' % e]
    cmd += ['-filter_complex', ';'.join(fc)] + mapas + ['-f', 'null', 'NUL']
    log = os.path.join(pasta, 'medida.log')
    with open(log, 'w', encoding='utf-8') as fo:
        fo.write(subprocess.list2cmdline(cmd) + '\n\n')
        fo.flush()
        if subprocess.run(cmd, stdout=fo, stderr=subprocess.STDOUT).returncode != 0:
            sys.exit('A medida falhou: ver ' + log)
    out = {}
    for rotulo, h, caminho in itens:
        d = json.load(open(vmafs[rotulo], encoding='utf-8'))
        out[rotulo] = (ler_stats(ssims[rotulo]), chaves(caminho), [(f['frameNum'], f['metrics']['vmaf']) for f in d['frames']])
    return out


def main():
    args = sys.argv[1:]
    if not args or args[0].startswith('--'):
        sys.exit(__doc__)
    original = args.pop(0)
    rota = False
    novas, antes = [], []
    destino = novas
    while args:
        a = args.pop(0)
        if a == '--rota':
            rota = True
        elif a == '--antes':
            destino = antes
        else:
            destino.append(a)
    if antes and len(antes) != len(novas):
        sys.exit('--antes precisa de uma versão antiga por cada nova, pela mesma ordem')
    itens = []
    for i, fn in enumerate(novas):
        itens.append(('novo%d' % i, altura_de(fn)[0], fn))
        if antes:
            itens.append(('velho%d' % i, altura_de(antes[i])[0], antes[i]))
    pasta = tempfile.mkdtemp(prefix='qualidade-')
    t0 = time.time()
    m = medir(original, rota, itens, pasta)
    print('medido em %.0f s (ficheiros da medida em %s)\n' % (time.time() - t0, pasta))
    for i, fn in enumerate(novas):
        sn, kn, vn = m['novo%d' % i]
        h, mbps = altura_de(fn)
        linha = '%-34s %5dp %6.2f Mbps' % (os.path.basename(fn), h, mbps / 1000)
        if antes:
            sv, kv, vv = m['velho%d' % i]
            n = min(len(sv), len(sn))  # uma versão antiga cortada compara-se só até onde vai
            a, b = resumo_vmaf(vv, n), resumo_vmaf(vn, n)
            ra, rb = resumo_ssim(sv[:n], [k for k in kv if k < n]), resumo_ssim(sn[:n], [k for k in kn if k < n])
            pior = b['media'] < a['media'] - 0.3 or b['pior_5pc'] < a['pior_5pc'] - 1.0
            linha += ' | VMAF antes %.2f agora %.2f (%+.2f), 5%% piores %.2f / %.2f | respiração %.2f / %.2f dB%s' % (
                a['media'], b['media'], b['media'] - a['media'], a['pior_5pc'], b['pior_5pc'],
                ra['respiracao_db'] or 0, rb['respiracao_db'] or 0, '   <- PIOR' if pior else '')
        else:
            b, rb = resumo_vmaf(vn), resumo_ssim(sn, kn)
            linha += ' | VMAF %.2f, 5%% piores %.2f | respiração %.2f dB' % (b['media'], b['pior_5pc'], rb['respiracao_db'] or 0)
        print(linha, flush=True)


if __name__ == '__main__':
    main()
