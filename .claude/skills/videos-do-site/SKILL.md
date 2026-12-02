---
name: videos-do-site
description: Como pôr um vídeo novo no Malha Viva (testemunho/entrevista ou rota 360º) ou refazer as versões de um que já lá está — fazer o 1440p, 1080p, 720p e 480p a partir do original, conferir o tempo e a qualidade, carregar para a nuvem (Cloudflare R2, balde malhaviva-videos) e ligar ao site. Usa sempre que se falar em vídeo novo, testemunho novo, entrevista nova, rota nova, render novo, reconverter, recodificar ou refazer versões, trocar ou substituir um vídeo, carregar vídeos para a nuvem, R2 ou Cyberduck, imagens-chave, faststart ou peso dos vídeos — mesmo que não se peça uma "skill".
---

# Vídeos do site: versões, nuvem e ligação ao site

Os testemunhos e as rotas do Malha Viva vivem na nuvem (Cloudflare R2, balde
`malhaviva-videos`, endereço público `https://pub-0a409b596f304409941ca1f88f3b593b.r2.dev/`),
cada um no original e em quatro versões (1440p, 1080p, 720p, 480p). O site
escolhe sozinho a versão conforme a ligação de quem vê
(`public/qualidade-video.mjs`) e troca de versão numa imagem-chave, com os
bytes já descarregados — por isso as versões têm de ser feitas de uma
maneira certa. Tudo o que está aqui foi medido em Novembro de 2026, ao
refazer as versões de nove vídeos; as razões vêm ao lado de cada regra.

Quem manda no site não é técnico: fala-se com ele do que se vê e do que
muda para quem visita, nunca de comandos. **Carregar para a nuvem e
publicar o site pedem sempre o OK dele**, cada vez.

## As regras (e porquê)

1. **Nunca por cima de um ficheiro que o site já serviu.** A nuvem não diz
   aos navegadores que um ficheiro mudou (o r2.dev ignora `If-Range` e não
   manda `Cache-Control`), e o Chrome guarda bocados do vídeo como "frescos"
   durante um décimo da idade do ficheiro — dez dias para um ficheiro com
   cem. Quem tivesse visto o vídeo podia juntar o índice antigo, guardado,
   aos bytes novos: o filme estraga-se a meio. Um vídeo refeito vai para
   uma **pasta nova** na nuvem (`versoes-AAAA-MM/`, os mesmos nomes de
   ficheiro), e o site passa a apontar para lá ao ser publicado — em
   `public/videos.mjs`, `PASTA_DAS_VERSOES` e `NA_PASTA_DAS_VERSOES`. Os
   antigos ficam onde estão (servem para voltar atrás). Um vídeo
   **novo** pode ir para a raiz: nunca ninguém o viu.
2. **Uma imagem-chave a cada 2 segundos e o índice no princípio.** A troca
   de qualidade só arranca numa imagem-chave da versão nova; com 10 s entre
   elas, uma descida de emergência chegava a parar a imagem 3 s. O índice
   (`moov`) à frente deixa ler as imagens-chave antes do filme. O
   `scripts/videos/codificar.py` faz as duas coisas.
3. **Ao refazer um vídeo, o tempo fica igual** — as mesmas imagens nos
   mesmos instantes, o mesmo som. As legendas (`public/legendas/`), o
   caminho da cara das rotas (`public/olhar-das-rotas.mjs`) e as fotografias
   do primeiro instante (`public/previas/`) dependem disso. Confere-se com
   `scripts/videos/comparar.py`; se mudar, refaz-se tudo o que o
   `AGENTS.md` diz (secção das rotas).
4. **Ao refazer uma rota, o mesmo peso que hoje** (`--mesmo-peso-que`).
   A qualidade automática e o teste dela estão afinados para os pesos das
   versões que existem: uma rota 8 % mais pesada passou a parar numa
   ligação de 10 Mbps e a trocar duas vezes numa que oscila entre 28 e 7.
5. **A qualidade mede-se contra o original, com VMAF** — nunca a olho e
   nunca com o SSIM sozinho (ver as lições). Uma versão refeita não pode
   ficar pior do que a de hoje: nem na média, nem nos 5 % piores momentos.
6. **A troca de qualidade prova-se antes de publicar**:
   `bun scripts/testar-qualidade-video.mjs`, antes e depois (ver o
   `AGENTS.md`). Nenhum caso pode ficar com mais paragens nem mais imagem
   parada.

## Passo a passo

Os tempos são os deste portátil (Ryzen 7, 16 GB). Tudo o que demora mais de
dois minutos corre em segundo plano; os scripts retomam onde ficaram se a
sessão cair (aconteceu duas vezes) — basta voltar a correr o mesmo comando.

### 0. O que é preciso saber

- O original (o render do Premiere): `Vídeo\Filmagens\<pessoa>\Renders\<Nome>.mp4`.
  Testemunhos: 4K (3840×2160) a 25 imagens/s. Rotas: 8K 360º (7680×3840).
- O nome com que aparece no site (é também o nome dos ficheiros na nuvem).
- Se é novo ou se substitui um que já lá está.
- Se for novo: onde fica no mapa (a caixa "Posição do Cursor" do modo de
  programador dá X/Y/Z, que se usam tal e qual em `public/annotations.mjs`).
- Um original em ProRes (.mov, como o da Helena) não serve de "original" no
  site: faz-se primeiro um H.264 a 40 Mbps, que é o que vai para a nuvem como
  `<Nome>.mp4` (a opção "2160p" do menu).

Antes das horas a sério, um ensaio de 6 s mostra se tudo corre:
`python scripts/videos/codificar.py <original> --nome <Nome> --tipo rota --teste 6`.

### 1. As quatro versões

```
python scripts/videos/codificar.py "<original.mp4>" --nome "<Nome>" --tipo testemunho|rota
```

Escreve `<Nome>_1440p.mp4` … `<Nome>_480p.mp4` ao lado do original (ou com
`--saida`). Numa substituição, as versões novas **não** podem ir para cima das
de hoje enquanto não estiverem aprovadas: `--saida` para uma pasta à parte e,
nas rotas, `--mesmo-peso-que <pasta das versões de hoje>`.
Leva ~10 min por rota de 5 min (a leitura do 8K manda) e 2 a 6 min por
testemunho. No fim mostra, por versão, o peso, as imagens-chave, o índice e
o pico.

O que faz, e porquê:
- **qualidade constante** do x264 (CRF 20 / 23 / 25 / 28, preset slow): cada
  momento leva os bytes de que precisa. Não usar duas passagens com débito
  fixo nas rotas: dá aos troços difíceis (andar depressa, viragens, a rota C
  aos 4:04) metade dos bytes que eles pedem, e esses segundos ficavam
  esborratados (VMAF de 83 para 67 no 480p);
- **sem teto apertado**: só leva teto (maxrate 3x e bufsize 6x a média) uma
  versão em que um troço de 10 s passe de 3x a média. O teto de 1,5x da
  receita da Luna estragou os momentos difíceis (VMAF de 93 para 78 na rota
  C a 1080p) e as entrevistas paradas com poucos bytes (o 720p do Edson);
- uma imagem-chave a cada 2 s (`-g` = 2 x imagens por segundo), índice à
  frente, lanczos, yuv420p, som AAC 192 / 128 / 128 / 96 kbps, rotas
  marcadas BT.709 (como sempre foram).

Numa entrevista quase parada, as imagens-chave a cada 2 s custam muito (uma
imagem-chave pesa 25 a 110 vezes as outras): com a mesma qualidade, as
versões pesam bem mais do que as antigas com 10 s (o 1080p da Sofia passou
de 1,6 para 2,6 Mbps). Foi a escolha feita: a mesma nitidez, mais bytes. Com
os mesmos bytes, a imagem ficava pior e "respirava" a cada 2 s.

### 2. Conferir

```
bun scripts/videos/verificar.mjs "<pasta das versões>"
python scripts/videos/sonda.py --picos "<versão>.mp4" ...
```
O `verificar.mjs` lê cada ficheiro com o leitor de índices do próprio site
(`public/indice-mp4.mjs`): índice no princípio, imagens-chave a no máximo
2 s, filme até ao fim do ficheiro, todas as versões a acabar juntas. O
`sonda.py` mostra o resto (imagens, duração, listas de edição, som, picos).

Numa **substituição**, o tempo velho contra o novo, versão a versão:
```
python scripts/videos/comparar.py "<velha_1080p.mp4>" "<nova_1080p.mp4>" ...
```
Tem de dizer `alinhado: imagem=sim som=sim`, as mesmas imagens e a mesma
duração. Numa cena quase parada um dos cinco momentos pode dar "NÃO" por
empate entre imagens vizinhas: confirma-se com mais momentos
(`frames_por_indice` em 30 pontos) antes de concluir que o tempo mudou.

### 3. A qualidade

```
python scripts/videos/qualidade.py "<original>" [--rota] <novas...> [--antes <velhas...>]
```
VMAF (0 a 100) contra o original reduzido com lanczos, numa imagem em cada
10, e a "respiração" das imagens-chave. Numa substituição, com `--antes`, diz
a diferença e marca `<- PIOR` o que tiver descido. Leva 3 a 15 min por vídeo.
Valores de Novembro de 2026: testemunhos 91–96, rotas 1440p 97–98,
1080p 95–96, 720p 93–94, 480p 90–91.

### 4. Para a nuvem (com o OK)

Pergunta-se primeiro, em palavras simples: o quê, para onde, e que nada
muda para quem visita até o site ser publicado. Depois:
```
CLOUDFLARE_ACCOUNT_ID=<conta> node scripts/videos/carregar.mjs "versoes-AAAA-MM/" "<pasta das versões>"
bun scripts/videos/verificar.mjs --nuvem "versoes-AAAA-MM/" "<pasta das versões>"
```
`carregar.mjs` arranca um trabalhador no computador com o balde ligado e
manda os ficheiros em partes de 50 MiB (o `wrangler r2 object put` pára nos
300 MiB, e o 1440p de uma rota tem 600). Com o **node** — com o bun fica
parado. O número da conta vê-se com `node node_modules/wrangler/bin/wrangler.js whoami`.
Foram 3,6 GB em 3 minutos nesta ligação. O `verificar.mjs --nuvem` lê cada
um pela internet, como o navegador: tamanho, ETag, bytes, tipo, CORS e
índice. Um vídeo novo vai para a raiz (`""`).

### 5. Ligar ao site

- `public/videos.mjs`: rotas em `VIDEOS_360` e `OLHAR_INICIAL`; uma pasta
  nova em `PASTA_DAS_VERSOES`/`NA_PASTA_DAS_VERSOES`; versões em falta ou
  estragadas em `POR_CARREGAR` (não aparecem no menu nem são escolhidas).
- Um vídeo novo no mapa: `public/annotations.mjs` e **as regras de
  acessibilidade do `AGENTS.md`** (nome dito por palavras, nas quatro
  línguas de `public/idiomas.js`, botão, fora da fila quando não se vê).
- Legendas: `scripts/legendas/` (o passo a passo está no `LEIA-ME.md` de lá);
  os ficheiros ficam em `public/legendas/`, nas quatro línguas do site.
- Miniatura do marcador: `bun scripts/gerar-miniaturas.mjs <Nome>`.
- Rotas: fotografia do primeiro instante `public/previas/<Nome>.jpg`
  (2160×1080, do 1080p) e o caminho da cara: `python scripts/seguir-a-cara.py`.
- Créditos (`public/creditos.html`): o nome completo de quem fala.

### 6. Provar e publicar (com o OK)

Com o site a correr (`bun run dev`):
```
bun scripts/testar-qualidade-video.mjs --testemunho=<Nome> --rota=<A|B|C> --json=depois.json
bun scripts/testar-qualidade-video.mjs --testemunho=<Nome> --rota=<A|B|C> --versao=<commit de antes> --json=antes.json
```
~22 min cada, um de cada vez e sem codificações a correr ao mesmo tempo (o
processador ocupado faz parar imagem que não pararia). Compara-se caso a
caso. Só se publica se nenhum caso ficar pior — e com o OK.
Publicar: a partir de uma cópia limpa do commit, nunca da pasta de trabalho
(pode ter alterações de outras sessões ainda por guardar) —
`git worktree add --detach <pasta temporária> HEAD` e, dentro dela,
`node <pasta do site>/node_modules/wrangler/bin/wrangler.js deploy`
(com o node; com o bun, nessa cópia, não faz nada). Depois apaga-se a cópia
(`git worktree remove`).

### 7. Arrumar

- As versões antigas do computador vão para a **Reciclagem**, não se apagam;
  as novas ficam no lugar delas, nas pastas `Renders`.
- Na nuvem, os ficheiros antigos ficam (custam cêntimos por mês e permitem
  voltar atrás). Apagá-los só a pedido.
- O que se aprendeu vai para a memória do projecto.

## Lições medidas (Novembro de 2026)

- As versões de Agosto eram CRF 20/23/25/28, preset fast, uma imagem-chave a
  cada 10 s, sem teto, índice no fim; os testemunhos sem etiqueta de cor, as
  rotas com BT.709.
- **O SSIM engana com estas versões**: perto de 0,99 deixa de distinguir, e
  castiga o grão que o x264 guarda de propósito — o dobro dos bytes chegou a
  dar SSIM mais baixo. Decide-se pelo VMAF (o `libvmaf` vem no ffmpeg do
  imageio).
- **Duas passagens com débito fixo** dão a qualidade média certa mas deixam os
  troços difíceis com menos bytes do que o CRF: nos testemunhos (parados) não
  se nota; nas rotas nota-se. Corrigir a primeira passagem não chega.
- **Os picos de hoje**: num troço de 10 s, as versões antigas chegavam a 2,6x
  a média (rota C); um teto de 3x quase nunca toca.
- Uma cena escura e com grão (o Carlos, à noite) faz o x264 pôr uma
  imagem-chave a cada 0,3 s no 1440p. Não faz mal: a qualidade subiu.
- No painel do navegador da aplicação, os vídeos não carregam (está
  escondido); as provas fazem-se num Chrome à parte (os scripts de teste).
- Ficheiros no computador: não há ffmpeg no PATH — o `codificar.py` usa o do
  `imageio-ffmpeg` (7.1). O Python tem PyAV, numpy e OpenCV.
