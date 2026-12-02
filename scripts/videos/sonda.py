# -*- coding: utf-8 -*-
"""O que está dentro de um ficheiro .mp4, lido directamente das caixas.

Para cada ficheiro diz: se o índice (moov) está no princípio, quantas imagens
tem e quanto dura, de quanto em quanto tempo há uma imagem-chave, quantos
kbps pesam a imagem e o som, as listas de edição (que dizem quando o filme
começa) e as definições com que o x264 o fez. Com --picos diz também quantas
vezes a média pesa o pedaço mais pesado de 1, 4 e 10 segundos.

  python scripts/videos/sonda.py [--json saida.json] [--picos] ficheiro.mp4 ...
"""
import json
import os
import struct
import sys


def boxes(f, start, end):
    out = []
    o = start
    while o + 8 <= end:
        f.seek(o)
        hdr = f.read(16)
        if len(hdr) < 8:
            break
        size, typ = struct.unpack('>I4s', hdr[:8])
        body = o + 8
        if size == 1:
            size = struct.unpack('>Q', hdr[8:16])[0]
            body = o + 16
        elif size == 0:
            size = end - o
        if size < 8:
            break
        out.append((typ.decode('latin1'), o, body, o + size))
        o += size
    return out


def child(f, box, typ):
    for b in boxes(f, box[2], box[3]):
        if b[0] == typ:
            return b
    return None


def path(f, box, typs):
    b = box
    for t in typs:
        b = b and child(f, b, t)
        if not b:
            return None
    return b


def read(f, box):
    f.seek(box[2])
    return f.read(box[3] - box[2])


def track(f, trak):
    info = {}
    tkhd = read(f, child(f, trak, 'tkhd'))
    v = tkhd[0]
    if v == 1:
        info['tkhd_dur'] = struct.unpack('>Q', tkhd[28:36])[0]
        w, h = struct.unpack('>II', tkhd[88:96])
    else:
        info['tkhd_dur'] = struct.unpack('>I', tkhd[20:24])[0]
        w, h = struct.unpack('>II', tkhd[76:84])
    info['tkhd_wh'] = (w / 65536, h / 65536)
    hdlr = read(f, path(f, trak, ['mdia', 'hdlr']))
    info['handler'] = hdlr[8:12].decode('latin1')
    mdhd = read(f, path(f, trak, ['mdia', 'mdhd']))
    if mdhd[0] == 1:
        ts, dur = struct.unpack('>IQ', mdhd[20:32])
    else:
        ts, dur = struct.unpack('>II', mdhd[12:20])
    info['timescale'] = ts
    info['mdhd_dur'] = dur
    elst = path(f, trak, ['edts', 'elst'])
    edits = []
    if elst:
        e = read(f, elst)
        n = struct.unpack('>I', e[4:8])[0]
        o = 8
        for _ in range(n):
            if e[0] == 1:
                sd, mt = struct.unpack('>Qq', e[o:o + 16])
                o += 20
            else:
                sd, mt = struct.unpack('>Ii', e[o:o + 8])
                o += 12
            edits.append((sd, mt))
    info['elst'] = edits
    stbl = path(f, trak, ['mdia', 'minf', 'stbl'])
    stsd = read(f, child(f, stbl, 'stsd'))
    entry = stsd[12:16].decode('latin1')
    info['codec'] = entry
    if entry in ('avc1', 'avc3', 'hvc1', 'hev1'):
        w2, h2 = struct.unpack('>HH', stsd[8 + 8 + 24:8 + 8 + 28])
        info['coded_wh'] = (w2, h2)
        # look for avcC / colr / sv3d / st3d inside the sample entry
        tail = stsd[8 + 8 + 78:]
        for tag in (b'avcC', b'colr', b'sv3d', b'st3d', b'pasp', b'btrt', b'hvcC'):
            if tag in tail:
                info.setdefault('entry_boxes', []).append(tag.decode())
        i = tail.find(b'avcC')
        if i >= 0:
            prof, compat, level = tail[i + 5], tail[i + 6], tail[i + 7]
            info['avc_profile_level'] = (prof, level)
        i = tail.find(b'colr')
        if i >= 0:
            kind = tail[i + 4:i + 8]
            if kind in (b'nclx', b'nclc'):
                prim, trc, mat = struct.unpack('>HHH', tail[i + 8:i + 14])
                info['colr'] = (kind.decode(), prim, trc, mat, (tail[i + 14] >> 7) if kind == b'nclx' else None)
    elif entry == 'mp4a':
        ch, bits = struct.unpack('>HH', stsd[8 + 8 + 16:8 + 8 + 20])
        sr = struct.unpack('>I', stsd[8 + 8 + 24:8 + 8 + 28])[0] >> 16
        info['audio'] = {'channels': ch, 'rate': sr}
        i = stsd.find(b'esds')
        if i >= 0:
            # DecoderConfigDescriptor: tag 0x04 ... maxBitrate, avgBitrate
            j = stsd.find(b'\x04', i + 8)
            # skip size bytes (variable)
            k = j + 1
            while stsd[k] & 0x80:
                k += 1
            k += 1
            obj, stream, buf = stsd[k], stsd[k + 1], stsd[k + 2:k + 5]
            maxbr, avgbr = struct.unpack('>II', stsd[k + 5:k + 13])
            info['audio'].update({'esds_max': maxbr, 'esds_avg': avgbr})
    # sample tables
    st = read(f, child(f, stbl, 'stts'))
    n = struct.unpack('>I', st[4:8])[0]
    deltas = []
    for i in range(n):
        c, d = struct.unpack('>II', st[8 + 8 * i:16 + 8 * i])
        deltas.extend([d] * c)
    info['samples'] = len(deltas)
    info['delta_set'] = sorted(set(deltas))[:5]
    info['sum_deltas'] = sum(deltas)
    ctts = child(f, stbl, 'ctts')
    first_cts = 0
    if ctts:
        c = read(f, ctts)
        first_cts = struct.unpack('>i', c[12:16])[0] if c[0] == 1 else struct.unpack('>I', c[12:16])[0]
    info['first_ctts'] = first_cts
    stsz = read(f, child(f, stbl, 'stsz'))
    fixed, count = struct.unpack('>II', stsz[4:12])
    if fixed:
        total = fixed * count
    else:
        total = sum(struct.unpack('>%dI' % count, stsz[12:12 + 4 * count]))
    info['bytes'] = total
    secs = info['sum_deltas'] / ts
    info['seconds'] = secs
    info['kbps'] = total * 8 / secs / 1000 if secs else 0
    stss = child(f, stbl, 'stss')
    if stss:
        s = read(f, stss)
        n = struct.unpack('>I', s[4:8])[0]
        keys = list(struct.unpack('>%dI' % n, s[8:8 + 4 * n]))
        # sample number -> decode time
        dts = [0]
        for d in deltas:
            dts.append(dts[-1] + d)
        kt = [dts[k - 1] / ts for k in keys]
        gaps = [b - a for a, b in zip(kt, kt[1:])]
        info['keyframes'] = n
        info['key_gap_max'] = max(gaps) if gaps else None
        info['key_gap_min'] = min(gaps) if gaps else None
        info['key_gap_mean'] = sum(gaps) / len(gaps) if gaps else None
        info['last_key_to_end'] = secs - kt[-1]
        info['key_times_head'] = [round(x, 3) for x in kt[:8]]
    return info


def x264_string(f, start, end):
    f.seek(start)
    data = f.read(min(end - start, 16 * 1024 * 1024))
    i = data.find(b'x264 - core')
    if i < 0:
        i = data.find(b'Lavc')
        return None
    j = data.find(b'\x00', i)
    return data[i:j].decode('latin1', 'replace')


def probe(fn):
    size = os.path.getsize(fn)
    res = {'file': fn, 'size': size}
    with open(fn, 'rb') as f:
        top = boxes(f, 0, size)
        res['top'] = [(b[0], b[1], b[3] - b[1]) for b in top]
        order = [b[0] for b in top]
        res['faststart'] = ('moov' in order and 'mdat' in order and order.index('moov') < order.index('mdat'))
        moov = next(b for b in top if b[0] == 'moov')
        mvhd = read(f, child(f, moov, 'mvhd'))
        if mvhd[0] == 1:
            ts, dur = struct.unpack('>IQ', mvhd[20:32])
        else:
            ts, dur = struct.unpack('>II', mvhd[12:20])
        res['mvhd'] = (ts, dur, dur / ts)
        res['tracks'] = [track(f, t) for t in boxes(f, moov[2], moov[3]) if t[0] == 'trak']
        udta = child(f, moov, 'udta')
        if udta:
            u = read(f, udta)
            k = u.find(b'\xa9too')
            if k >= 0:
                res['tool'] = u[k + 4 + 16:k + 4 + 60].split(b'\x00')[0].decode('latin1', 'replace')
        mdat = next(b for b in top if b[0] == 'mdat')
        res['x264'] = x264_string(f, mdat[2], mdat[3])
    return res


def short(res):
    lines = [os.path.basename(res['file']) + '  %.1f MB  faststart=%s  mvhd=%.3fs  top=%s' % (
        res['size'] / 1e6, res['faststart'], res['mvhd'][2], ' '.join(t[0] for t in res['top']))]
    for t in res['tracks']:
        if t['handler'] == 'vide':
            lines.append('  V %s %s %s fps=%.3f n=%d dur=%.3fs %.0f kbps elst=%s ctts0=%d keys=%s gap[min/mean/max]=%s/%s/%s end-lastkey=%.2f prof=%s colr=%s boxes=%s' % (
                t['codec'], t.get('coded_wh'), t['tkhd_wh'], t['timescale'] / t['delta_set'][0] if t['delta_set'] else 0,
                t['samples'], t['seconds'], t['kbps'], t['elst'], t['first_ctts'], t.get('keyframes'),
                fmt(t.get('key_gap_min')), fmt(t.get('key_gap_mean')), fmt(t.get('key_gap_max')), t.get('last_key_to_end') or 0,
                t.get('avc_profile_level'), t.get('colr'), t.get('entry_boxes')))
        else:
            lines.append('  A %s %s n=%d dur=%.3fs %.0f kbps elst=%s ts=%d' % (
                t['codec'], t.get('audio'), t['samples'], t['seconds'], t['kbps'], t['elst'], t['timescale']))
    if res.get('x264'):
        lines.append('  ' + res['x264'][:60] + ' ... ' + ' '.join(
            p for p in res['x264'].split(' ') if p.split('=')[0] in ('rc', 'bitrate', 'crf', 'keyint', 'keyint_min', 'scenecut', 'ratetol', 'vbv_maxrate', 'vbv_bufsize', 'ref', 'bframes', 'me', 'subme', 'rc_lookahead', 'threads', 'qcomp', 'aq', 'mbtree', 'pass', 'stats')))
    return '\n'.join(lines)


def fmt(x):
    return '-' if x is None else '%.2f' % x


def perfil(fn):
    """kbps de imagem em cada segundo do filme (pelo tempo de descodificação)."""
    size = os.path.getsize(fn)
    with open(fn, 'rb') as f:
        top = boxes(f, 0, size)
        moov = next(b for b in top if b[0] == 'moov')
        for t in boxes(f, moov[2], moov[3]):
            if t[0] != 'trak' or read(f, path(f, t, ['mdia', 'hdlr']))[8:12] != b'vide':
                continue
            mdhd = read(f, path(f, t, ['mdia', 'mdhd']))
            ts = struct.unpack('>I', mdhd[20:24])[0] if mdhd[0] == 1 else struct.unpack('>I', mdhd[12:16])[0]
            stbl = path(f, t, ['mdia', 'minf', 'stbl'])
            st = read(f, child(f, stbl, 'stts'))
            n = struct.unpack('>I', st[4:8])[0]
            deltas = []
            for i in range(n):
                c, d = struct.unpack('>II', st[8 + 8 * i:16 + 8 * i])
                deltas.extend([d] * c)
            sz = read(f, child(f, stbl, 'stsz'))
            fixo, conta = struct.unpack('>II', sz[4:12])
            tamanhos = [fixo] * conta if fixo else list(struct.unpack('>%dI' % conta, sz[12:12 + 4 * conta]))
            por_segundo = {}
            dts = 0
            for d, b in zip(deltas, tamanhos):
                s = int(dts / ts)
                por_segundo[s] = por_segundo.get(s, 0) + b
                dts += d
            ultimo = max(por_segundo) if por_segundo else 0
            return [por_segundo.get(s, 0) * 8 / 1000 for s in range(ultimo + 1)]
    return []


def picos(fn):
    """Quantas vezes a média pesa o pedaço mais pesado de 1, 4 e 10 segundos."""
    xs = perfil(fn)
    if not xs:
        return None
    media = sum(xs) / len(xs)

    def janela(w):
        w = min(w, len(xs))
        return max(sum(xs[i:i + w]) / w for i in range(0, len(xs) - w + 1)) / media
    return {'media_kbps': round(media), 'pico_1s': round(janela(1), 2), 'pico_4s': round(janela(4), 2),
            'pico_10s': round(janela(10), 2)}


if __name__ == '__main__':
    args = sys.argv[1:]
    out = None
    com_picos = False
    if '--picos' in args:
        com_picos = True
        args.remove('--picos')
    if args and args[0] == '--json':
        out = args[1]
        args = args[2:]
    allres = []
    for fn in args:
        try:
            r = probe(fn)
        except Exception as e:  # noqa
            print(fn, 'ERROR', e)
            continue
        if com_picos:
            r['picos'] = picos(fn)
        allres.append(r)
        print(short(r))
        if com_picos and r['picos']:
            p = r['picos']
            print('  picos (vezes a média de %d kbps): 1 s %.1fx  4 s %.1fx  10 s %.1fx' % (
                p['media_kbps'], p['pico_1s'], p['pico_4s'], p['pico_10s']))
    if out:
        with open(out, 'w', encoding='utf-8') as fo:
            json.dump(allres, fo, indent=1, ensure_ascii=False)
