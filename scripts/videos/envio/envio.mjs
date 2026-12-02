// O trabalhador que scripts/videos/carregar.mjs arranca no computador, com o
// balde verdadeiro ligado: carrega ficheiros de qualquer tamanho em partes
// (o `wrangler r2 object put` pára nos 300 MiB) e mostra o que já lá está.
//   POST /criar?key=K            -> { uploadId }
//   PUT  /parte?key=K&id=U&n=N   (body = the part) -> { partNumber, etag }
//   POST /acabar?key=K&id=U      (body = [{partNumber, etag}]) -> { size, etag }
//   POST /abortar?key=K&id=U
//   GET  /ver?key=K              -> { size, etag, contentType, uploaded } | null
export default {
    async fetch(pedido, env) {
        const u = new URL(pedido.url);
        const key = u.searchParams.get('key');
        const id = u.searchParams.get('id');
        try {
            if (u.pathname === '/ver') {
                const o = await env.R2.head(key);
                return Response.json(o && { size: o.size, etag: o.httpEtag, contentType: o.httpMetadata && o.httpMetadata.contentType, uploaded: o.uploaded });
            }
            if (u.pathname === '/criar' && pedido.method === 'POST') {
                const m = await env.R2.createMultipartUpload(key, { httpMetadata: { contentType: 'video/mp4' } });
                return Response.json({ uploadId: m.uploadId });
            }
            if (u.pathname === '/parte' && pedido.method === 'PUT') {
                const m = env.R2.resumeMultipartUpload(key, id);
                const corpo = await pedido.arrayBuffer();
                const p = await m.uploadPart(+u.searchParams.get('n'), corpo);
                return Response.json({ partNumber: p.partNumber, etag: p.etag, bytes: corpo.byteLength });
            }
            if (u.pathname === '/acabar' && pedido.method === 'POST') {
                const m = env.R2.resumeMultipartUpload(key, id);
                const o = await m.complete(await pedido.json());
                return Response.json({ size: o.size, etag: o.httpEtag });
            }
            if (u.pathname === '/abortar' && pedido.method === 'POST') {
                await env.R2.resumeMultipartUpload(key, id).abort();
                return Response.json({ ok: true });
            }
            return new Response('?', { status: 404 });
        } catch (e) {
            return new Response(String(e && e.stack || e), { status: 500 });
        }
    }
};
