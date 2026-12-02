# -*- coding: utf-8 -*-
"""A versão antiga e a nova de um vídeo: as mesmas imagens nos mesmos
momentos? o mesmo som nos mesmos momentos? Se sim, as legendas
(public/legendas/), o caminho da cara das rotas (public/olhar-das-rotas.mjs)
e as fotografias do primeiro instante (public/previas/) continuam certos.

Em cinco momentos T, tira a imagem T do ficheiro antigo e as imagens T-1, T e
T+1 do novo: a T nova tem de ser a mais parecida (maior PSNR) com a T antiga.
Numa cena quase parada, as vizinhas podem empatar por acaso: se só um dos
cinco momentos falhar, repete-se com mais momentos (frames_por_indice) antes
de concluir que o tempo mudou. No som, cruza 4 s do antigo com 4 s do novo
em três momentos: o melhor desvio tem de ser 0 amostras.

  python scripts/videos/comparar.py [--json saida.json] velho.mp4 novo.mp4 [velho2 novo2 ...]
"""
import json
import sys

import av
import numpy as np


def frames_por_indice(path, indices):
    """Y planes of the frames with these display indices (0-based, 25 fps)."""
    c = av.open(path)
    s = c.streams.video[0]
    s.thread_type = 'AUTO'
    fps = 25
    out = {}
    grupos = []
    for i in sorted(set(indices)):
        if grupos and i - grupos[-1][-1] <= 5:
            grupos[-1].append(i)
        else:
            grupos.append([i])
    for g in grupos:
        t = g[0] / fps
        c.seek(int(max(0.0, t - 0.2) / s.time_base), stream=s, backward=True, any_frame=False)
        for f in c.decode(s):
            if f.pts is None:
                continue
            idx = int(round(float(f.pts * s.time_base) * fps))
            if idx in g and idx not in out:
                out[idx] = f.to_ndarray(format='gray').astype(np.float32)
            if idx >= g[-1]:
                break
    c.close()
    return out


def psnr(a, b):
    if a.shape != b.shape:
        return float('nan')
    m = float(np.mean((a - b) ** 2))
    return 99.0 if m == 0 else float(10 * np.log10(255.0 ** 2 / m))


def audio(path, t, dur):
    c = av.open(path)
    s = c.streams.audio[0]
    c.seek(int(max(0.0, t - 1.0) / s.time_base), stream=s, backward=True)
    sr = s.rate
    partes = []
    inicio = None
    for f in c.decode(s):
        ft = float(f.pts * s.time_base)
        a = f.to_ndarray()
        if a.ndim == 2:
            a = a.mean(axis=0) if f.format.is_planar else a.reshape(-1, len(f.layout.channels)).mean(axis=1)
        if inicio is None:
            inicio = ft
        partes.append((ft, a.astype(np.float64)))
        if ft > t + dur + 0.5:
            break
    c.close()
    # place samples on a common timeline
    total = int((partes[-1][0] - inicio) * sr) + len(partes[-1][1]) + 10
    buf = np.zeros(total)
    for ft, a in partes:
        o = int(round((ft - inicio) * sr))
        buf[o:o + len(a)] = a[:max(0, total - o)]
    o = int(round((t - inicio) * sr))
    return buf[o:o + int(dur * sr)], sr


def atraso(a, b, max_lag):
    n = min(len(a), len(b))
    a = a[:n] - a[:n].mean()
    b = b[:n] - b[:n].mean()
    size = 1 << int(np.ceil(np.log2(2 * n)))
    fa = np.fft.rfft(a, size)
    fb = np.fft.rfft(b, size)
    cc = np.fft.irfft(fa * np.conj(fb), size)
    cc = np.concatenate([cc[-max_lag:], cc[:max_lag + 1]])
    lag = int(np.argmax(cc)) - max_lag
    norm = np.sqrt(np.sum(a ** 2) * np.sum(b ** 2)) or 1
    return lag, float(cc[lag + max_lag] / norm)


def comparar(velho, novo, nframes_velho, nframes_novo):
    n = min(nframes_velho, nframes_novo)
    momentos = sorted(set([25, n // 4, n // 2, (3 * n) // 4, n - 30]))
    fv = frames_por_indice(velho, momentos)
    fn = frames_por_indice(novo, [m + d for m in momentos for d in (-1, 0, 1)])
    res = []
    for m in momentos:
        if m not in fv:
            res.append({'frame': m, 'erro': 'sem imagem velha'})
            continue
        p = {d: psnr(fv[m], fn[m + d]) if (m + d) in fn else float('nan') for d in (-1, 0, 1)}
        melhor = max(p, key=lambda d: (p[d] if p[d] == p[d] else -1))
        res.append({'frame': m, 'segundo': m / 25, 'psnr': {str(k): round(v, 2) for k, v in p.items()}, 'melhor': melhor})
    sons = []
    for t in (2.0, n / 25 / 2, n / 25 - 6):
        a, sr = audio(velho, t, 4.0)
        b, _ = audio(novo, t, 4.0)
        lag, r = atraso(a, b, 2400)
        sons.append({'segundo': round(t, 2), 'atraso_amostras': lag, 'correlacao': round(r, 4)})
    return {'imagens': res, 'som': sons}


if __name__ == '__main__':
    sys.path.insert(0, __file__.rsplit('\\', 1)[0].rsplit('/', 1)[0])
    import sonda
    args = sys.argv[1:]
    saida = None
    if args[0] == '--json':
        saida, args = args[1], args[2:]
    tudo = []
    for velho, novo in zip(args[0::2], args[1::2]):
        pv, pn = sonda.probe(velho), sonda.probe(novo)
        vv = next(t for t in pv['tracks'] if t['handler'] == 'vide')
        vn = next(t for t in pn['tracks'] if t['handler'] == 'vide')
        av_ = next(t for t in pv['tracks'] if t['handler'] == 'soun')
        an = next(t for t in pn['tracks'] if t['handler'] == 'soun')
        r = comparar(velho, novo, vv['samples'], vn['samples'])
        r.update({'velho': velho, 'novo': novo,
                  'imagens_velho': vv['samples'], 'imagens_novo': vn['samples'],
                  'elst_video': [vv['elst'], vn['elst']], 'elst_som': [av_['elst'], an['elst']],
                  'amostras_som': [av_['samples'], an['samples']],
                  'duracao': [round(pv['mvhd'][2], 3), round(pn['mvhd'][2], 3)]})
        tudo.append(r)
        ok_img = all(x.get('melhor') == 0 for x in r['imagens'])
        ok_som = all(x['atraso_amostras'] == 0 for x in r['som'])
        print('%-30s imagens %d/%d  dur %.3f/%.3f  elst %s %s  som %d/%d  alinhado: imagem=%s som=%s  psnr(T)=%s  corr=%s' % (
            novo.replace('\\', '/').rsplit('/', 1)[-1], vv['samples'], vn['samples'], r['duracao'][0], r['duracao'][1],
            'igual' if vv['elst'] == vn['elst'] else 'DIFERENTE %s' % r['elst_video'],
            'igual' if av_['elst'] == an['elst'] else 'DIFERENTE %s' % r['elst_som'],
            av_['samples'], an['samples'], 'sim' if ok_img else 'NÃO', 'sim' if ok_som else 'NÃO',
            [x.get('psnr', {}).get('0') for x in r['imagens']], [x['correlacao'] for x in r['som']]), flush=True)
    if saida:
        json.dump(tudo, open(saida, 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
