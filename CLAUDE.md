# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# Hivex (hivex.pt) — regras do projeto

Marketplace de empresas de construção e serviços. Responder ao dono em português (europeu), em linguagem simples.

## Estrutura
- `hive/frontend/` — site estático em JavaScript simples (sem framework): `index.html`, `app.vNNN.js`, `app.vNNN.css`, `sw.js`, `api.js`.
- `hive/backend/src/` — API Express (`app.js`, `routes/*.js`), servida pelo Vercel em `/api/*`. Base de dados Postgres: o código está preparado para o Supabase, mas o site ainda usa o Neon (`docs/plano-migracao-supabase.md`).
- `hive/vercel.json` — rotas, cabeçalhos de cache e tarefas diárias (cron). O projeto Vercel tem a raiz em `hive/`.
- `hive/scripts/` — `bump-assets.js` e scripts de manutenção de dados.
- `testes/` — testes automáticos (fora de `hive/`, nunca vão para o site).
- `mobile/` — app Android/iOS (Capacitor) que abre o site real: o que se publica no site chega à app sem nova versão nas lojas. Só mudanças nativas (ícone, plugins) obrigam a nova versão. Ver `mobile/README.md`.
- Na raiz, os `*.ps1`, os `*.html`, `fix-addTestCompanies.js`, `TESTING-GUIDE.md` e `TODO.md` são restos da primeira versão: ignorar.

## Comandos
Não há passo de build nem lint. Para correr tudo localmente, com uma base de dados descartável:

```bash
docker run -d --name hivex-db -e POSTGRES_PASSWORD=hivex -e POSTGRES_DB=hive_db -p 127.0.0.1:5432:5432 postgres:17-alpine
cd hive/backend
npm install                 # o `npm ci` falha: o package-lock.json está desatualizado
cp .env.example .env        # e mudar os valores indicados em baixo
npm run seed                # opcional: cerca de 700 empresas de exemplo
npm run dev                 # API em http://localhost:4000; cria as tabelas ao arrancar

# noutro terminal, a partir da raiz: site em http://localhost:9091
node hive/frontend/serve.js
```

- **`.env`:** `DATABASE_URL=postgresql://postgres:hivex@localhost:5432/hive_db`, `CORS_ORIGIN=http://localhost:9091`, e apagar as linhas `SMTP_*` para não sair nenhum email.
- **`npm run seed` só numa base vazia, antes do primeiro `npm run dev`.** Acaba sempre com o erro `column "type" of relation "users" does not exist`: as empresas já entraram, só não cria o administrador. Numa base onde a API já arrancou, estraga a tabela `users` e é preciso recriar a base.
- **Administrador local:** criar conta no site e correr `UPDATE users SET is_admin = TRUE, email_proven_at = NOW() WHERE email = '…'`.
- **Ligar o site à API local:** o `serve.js` não encaminha `/api`, e o site abre sem empresas. Pôr `<script>window.API_BASE='http://localhost:4000/api'</script>` antes do `api.js` no `index.html`, sem fazer commit disso. A cada carregamento, o `serve.js` apaga o que o site guardou no browser (`localStorage`, IndexedDB); a sessão fica, porque está no cookie. Sem API o site não mostra empresas: a pesquisa é toda no servidor.
- **Testes:** `npm test` em `testes/` (ver `testes/LEIA-ME.md`): API, percursos no browser e listas duplicadas. Cada ficheiro cria e apaga a sua base de dados, não lê o `.env` e só aceita Postgres em `localhost`. Correr antes de cada push; quem muda um destes percursos muda o teste. Um só: `node --test --test-name-pattern="Marketplace" api.test.js`.
- O `hive/backend/test-suite.js` é antigo e dá 40/48: não conta.
- **Antes do push:** `node --check` nos `.js` alterados. É o que o CI faz a todo o JavaScript, incluindo os scripts dentro do `index.html`, além dos testes; em `main` testa ainda o site real, dois minutos depois do push.
- O `hive/scripts/audit.js` está desatualizado (só lê os scripts dentro do `index.html`): as falhas que dá não contam.

## Arquitetura

### Publicação e rotas (`hive/vercel.json`)
- Toda a API é uma só função: `hive/api/index.js` exporta a app de `backend/src/app.js`. A mesma função gera `/sitemap*.xml` e as páginas para motores de busca e partilhas (`/c/:id-slug`, `/e/:id`, `/s/:setor/:cidade`). Qualquer outro caminho sem extensão de ficheiro devolve o `index.html`.
- **Página nova:** excluir o caminho na expressão do cabeçalho de cache imutável, senão o HTML fica 1 ano guardado no browser. Se for gerada no servidor, precisa também de rota em `app.js`, entrada em `rewrites` e exclusão na regra que devolve o `index.html`.
- **Domínio externo novo** (script, imagem, pedido, iframe): acrescentar à Content-Security-Policy. Localmente não há CSP, por isso a falha só aparece em produção.
- A cache de 1 ano apanha tudo em `hive/frontend/` exceto `index.html`, `sw.js`, `manifest.json` e `api.js`. O bump só trata dos `app.vNNN`: imagens e outros ficheiros que mudem precisam de nome novo ou de `?v=`.
- O Vercel instala o `hive/package.json`; o `hive/backend/package.json` serve para correr localmente. Uma dependência nova entra nos dois.
- Só vão para a função ficheiros alcançados por `require`: ler outros com `fs.readFileSync` funciona localmente e falha em produção.

### Backend (`hive/backend/src/`)
- **Nomes que enganam em `routes/`:** a página Marketplace é `obras.js` (`/api/obras`). O `marketplace.js` trata de outras coisas: reclamar fichas, pedidos de orçamento, mensagens, pesquisas guardadas e notificações. Os concursos são `tenders.js`, de que o `obras.js` reutiliza partes (`_interno`).
- **Dono de uma ficha:** `companies.created_by = 7` é a conta da plataforma (constante `PLATAFORMA`, repetida em vários ficheiros): ficha importada e ainda não reclamada. Reclamada = preenchido e diferente de 7.
- **Contas:** `email_verified` nasce TRUE e não prova nada; o email só está provado com `email_proven_at` (`requireEmailProvado`). O `is_admin` do token pode estar desatualizado: usar `requireAdmin` ou, em rotas partilhadas com o dono da ficha, `ensureAdminFlag(req)`.
- **Sessão:** cookie `hive_token` no site; `Authorization: Bearer` na app das lojas, que envia `X-Hivex-Native: 1`.
- Trabalho depois de responder (emails, avisos) passa por `adiar()` (`adiar.js`), porque o Vercel congela a função a seguir à resposta. As rotas de cron verificam `eCron(req)`.
- Os limites de pedidos por rota estão todos em `app.js` e não atuam localmente.
- Logótipos: ficam na base, em WebP até 256 px (`logo.js`); `scripts/encolher-logos.js` reduz os antigos (ensaio por omissão). Não os passar para o Vercel Blob no plano gratuito: só permite 2 000 envios por mês e, ultrapassado o limite, bloqueia também o portefólio e os anexos durante 30 dias.
- Anexos privados: `blob-privado.js`. O browser envia-os diretamente para o Vercel Blob com um URL assinado, porque um pedido à função não pode passar de 4,5 MB.
- Email, Stripe, Blob, notificações e IA ficam desligados sem as suas variáveis de ambiente; várias não estão no `.env.example`.

### Frontend (`hive/frontend/app.vNNN.js`)
- Um só ficheiro com mais de 23 000 linhas e tudo em funções globais, chamadas por `onclick`; as primeiras ~5 270 são traduções. Índice das secções: `grep -nE '^(//|/\*) ?(──|══)' hive/frontend/app.v*.js`.
- **Fluxo principal:** o browser nunca descarrega o catálogo. `applyFilters()` pede ao servidor só o que se vê (`_srv('pesquisa' | 'mapa' | …)`); o array global `companies` guarda apenas as empresas já recebidas, por isso não serve para contar, filtrar nem procurar. Para ter uma empresa por id: `_garantirIds()`. Contagens: `_facetas`.
- **Pesquisa no servidor:** `backend/src/pesquisa.js` (`/api/companies/pesquisa`, `mapa`, `facetas`, `interpretar`, `terras`, `recomendar`). Só aceita os parâmetros que conhece (um parâmetro novo entra em `ACEITES`, senão dá 400). Os índices de texto usam `hivex_norm` e `hivex_procura` (em `MIGRATIONS`): a consulta tem de usar a mesma expressão do índice.
- A lista chega sem valores vazios nem campos que só a ficha usa (`compactRow` em `routes/companies.js`) e o `dbRowToCompany()` repõe os valores por omissão: um campo novo trata-se nos dois.
- Várias funções são substituídas mais abaixo no ficheiro (`showTab`, `openRegister`, `updateNavAuth`, `loadCompaniesFromDB`…): antes de mudar uma, procurar também `nome = `. Para acrescentar algo à ficha, usar `_addOpenDetailHook`/`_addCloseDetailHook`.
- **Intro 3D** (a casa a ser construída): sempre que se abre a página inicial, mesmo a quem já cá esteve (não em links diretos, a robôs, com animações reduzidas nem em ligações lentas; `?intro=1` mostra-a mesmo assim). Decide-se num script do `<head>` do `index.html`, que também tem os nomes dos ficheiros; a cena é o `intro-casa.vN.js` e a biblioteca o `three-intro.vN.js` (gerado por `hive/scripts/gerar-three.js`). Trabalhadores, família, cão e carro são calculados no mesmo ficheiro, a partir de guiões (`elenco`); cada atividade acende-se à sua vez (hora e ponto em `INTRO_FASES`; a velocidade é `INTRO_RITMO`; `zona('atividade')` marca as peças que ela fez) e um traço laranja liga-a, na lista, ao ponto da casa onde trabalha (`poeTraco()`, pedido do dono): o ponto tem de cair numa peça que se veja desse lado; num ecrã ao alto, em vez do traço há uma etiqueta por cima do ponto; as texturas são calculadas no material (`veste`, com relevo em `alt`), as folhas e a erva são peças soltas (`ramos`, `ervas`) e as sombras dos cantos vêm de `contacto()`, a primeira coisa a desligar-se num aparelho lento; para ver um instante parado, `/?intro=1` e `hxIntro.agora.ver(segundos)` na consola. Têm cache de 1 ano e o bump não lhes mexe: quem muda um deles sobe o número no nome e no `index.html`. O que não deve aparecer por cima dela (avisos, pedidos de permissão) passa por `_introDepois()`. A língua escolhe-se no `#introLingua` (`_introLingua()`, no `index.html`, para funcionar antes de a app chegar) e fica a do site todo; a intro volta a escrever os textos em `escreve()`, sem recomeçar.
- **Cabeçalho claro** (≥1025px, pedido do dono com imagem, 01/01/2027): fundo quase branco, letra escura, o menu ao lado do logótipo (a escolha numa pílula azul-clara), a pesquisa num cartão branco redondo e a conta, a língua e o tema em pílulas brancas à direita. O modo escuro tem o mesmo desenho em azul-escuro: as cores dos dois estão nas variáveis `--cb-*` do `nav.nav-map-grid`. No telemóvel e no tablet o cabeçalho continua azul-escuro.
- **Banner do cabeçalho** (só ≥1280px): a casa que o dono escolheu (imagem dele, 01/01/2027, no lugar do vídeo da intro) e a frase "Da planta às chaves", sem caixa, a toda a altura do cabeçalho e até à borda direita, por trás dos botões da conta. A casa é um recorte com fundo transparente (`banner-casa.vN.webp`, `.bn-casa` no CSS), que serve para os dois temas e assenta em baixo sobre um arco azul-claro (`.bn::before`, o céu); nunca é cortada em cima nem dos lados (há um teste). Cache de 1 ano: quem a muda sobe o N. Clicar no banner abre a intro.
- **Encontrar empresas** (pedido do dono, 01/01/2027: simples, como os portais de anúncios): primeiro os filtros e só depois as empresas que lhes correspondem, e **nenhum filtro é obrigatório** (pedido do dono). No computador são dois passos da mesma coluna, e `_verLista` (`html.hx-pesq`) diz em qual se está. No 1.º vêem-se só os filtros, a encher o espaço: "Onde?", "Distância" e "Contacto por" (telefone, email, site) em `#colFiltros` (classes `fi-`, `_filtrosPinta()`), as 8 áreas e, ao lado, as atividades da área aberta ou, sem nenhuma aberta, as mais comuns (`AREAS_COMUNS`); o botão "Ver N empresas" (`#fiVer`, `filtrosVer()`) está sempre à vista no fundo. Aí só se pede ao servidor quantas há (`n=0`), e preencher não cria entradas no histórico. Mostram logo as empresas: esse botão, o Enter e o "Pesquisar" do cabeçalho, uma sugestão completa ("Eletricistas em Lisboa"), uma atividade carregada na intro e os links de setor (`_abreLista()`); as outras sugestões e sair de um campo só preenchem (`pesqEnviar(true)`). O cabeçalho tem os mesmos "O que precisa?" e "Onde?" (`#pqBarra`), sempre iguais aos dos filtros. No telemóvel e no tablet o 1.º ecrã tem os mesmos filtros (`#smServico`, `#smLocal`, `#smDistancia`, `_smExtra`, `_smEscolher()`). Não se filtra a cada tecla: os campos mostram o que está pedido (`_pqSync`, `_smCampos`). As áreas e as atividades são o mesmo componente em todo o lado (`renderSectorFilters`, classes `ar-`): as 8 áreas ficam sempre à vista e as atividades num painel laranja com a fotografia e o nome da área (pedido do dono: saber sempre em que área se está); nos resultados é o filtro Serviço. Em cada área escolhem-se sempre as atividades que se quiser, também de áreas diferentes (`areaServico()`), e o painel não fecha sozinho. Junto dos resultados, os mesmos filtros e a ordem estão no cabeçalho `#colTopo`, que fica fixo ao rolar: Serviço e Distância abrem uma lista, telefone, email e site ligam-se e desligam-se num clique (`#ccChips`, `ccFiltra()`); não há filtro de alvará, porque nem todas as empresas têm de o ter (pedido do dono), e quem o tem mostra-o no cartão; desligado, um filtro mostra o nome, ligado mostra a escolha, e cabem numa fila (duas na coluna estreita do Mapa com serviço escolhido). Voltar atrás tem de ser óbvio (pedido do dono): cada filtro ligado tem um × (que não sai das empresas), "‹ Mudar a pesquisa" (`pesqVolta()`) volta aos filtros, preenchidos como estavam, "Limpar tudo" aparece com dois ou mais filtros e deixa-os todos vazios, também o sítio, e no computador o "voltar" do browser desfaz a última escolha e repõe o mapa; recarregar a página também não perde a pesquisa (`_pqHistoria`, `_pqPoe`, `history.state.pq`): um filtro novo entra em `_pqFoto()` e em `_pqPoe()`. Ordenar está a seguir aos filtros na Lista e ao lado do título no Mapa (`_vistaMuda()` muda-o de sítio); Distância e Ordenar abrem a mesma lista (`#ccMenu`, `ccMenu()`, `_ccOpcoes()`). Cada filtro tem a sua cor, no computador e no telemóvel (classes `f-` no CSS, pedido do dono): laranja = o quê, azul = onde (como o círculo do mapa), verde = confiança ("Gerida pela empresa", no telemóvel), roxo = contactos; Ordenar é neutro, porque não filtra; o país escreve-se no "Onde?". Não voltar a mostrar empresas antes de a pessoa as pedir. A distância do cartão e a ordem "Mais perto" contam do mesmo sítio (`_ccRef()`). O cartão é um só em todo o lado (`_cartaoEl`) e arruma-se pela sua própria largura (`@container`), não pela do ecrã. Com rato, "Comparar" só aparece no cartão em que se está (e em todos enquanto se escolhem empresas). Os cartões são grandes, com letra grande (pedido do dono): nome a 22 px, o resto a 17 ou mais. As destacadas ficam numa faixa dourada (`#featPanel`) e as outras por baixo de "Outras empresas" ("Todas nesta zona" no Mapa); dourado quer sempre dizer destaque. "Pedir orçamentos a várias empresas" (`#colVarias`) fica fixo no fundo da coluna, nunca entre os cartões (pedido do dono), só com um serviço escolhido e mais do que uma empresa. Um logótipo em branco, ou que é o símbolo do WordPress, do Joomla ou de um modelo de site, dá lugar às iniciais, e um branco sem fundo fica em azul-escuro (`_logoLe`, `_LOGOS_MODELO`): decide-se no browser, sem mexer na base.
- **O sítio é opcional** (pedido do dono, 01/01/2027, que anulou o "obrigatório" da v409): conta a localização do aparelho, uma terra ou um país ditos pela pessoa (`_temOnde()`), nunca um palpite (IP, língua do browser). Sem sítio, a distância fica esbatida e leva ao "Onde?" (`fiRaio()`), e as empresas vêm das fichas mais completas para as menos. O sítio fica no `localStorage` (`hivex_sm_onde`, a mesma chave no computador e no telemóvel) e volta na visita seguinte; tiram-no o × do campo, "Perto de mim" desligado (`_ondeTira()`) e "Limpar tudo"; o logótipo limpa o resto e deixa-o. A localização só se pede a quem carrega no botão ou abre o Mapa. Nos testes, a opção `onde` de `visita()` põe um sítio já dito, e `verEmpresas()` passa dos filtros às empresas.
- **Lista e Mapa** (computador, pedido do dono, 01/01/2027): abre-se sempre na Lista, que é a própria coluna a toda a largura (`#searchPane.vista-lista`, `_naLista()`, `_listaPinta()`), e mostra a resposta inteira, das mais perto para as mais longe; no Mapa, os filtros ficam na coluna e os pins acompanham-nos. O mapa é a pedido: o MapLibre só se descarrega ao carregar em "Mapa" (`_mapaLib()`, `_mapaCria()`, `_vistaMuda()`), e até lá `map` é `null` também no computador. Quem recarrega a página no Mapa continua no Mapa. Nada de novo pode obrigar a ter mapa na Lista.
- **O site da empresa ao lado da ficha** (computador, pedido do dono): uma empresa com site abre com a ficha de um lado e o site na outra metade do ecrã (`#dpSite`, `_siteAbre()`, `siteFecha()`). Quem diz se o site se deixa mostrar é o servidor (`/api/companies/:id/site`, `backend/src/site-dentro.js`), que lê só os cabeçalhos e nunca liga a endereços privados; cerca de 3 em cada 4 deixam, os outros têm um botão para abrir à parte. Por isso o `frame-src` da CSP aceita `https:`. A moldura tem `sandbox` sem `allow-top-navigation`: não o acrescentar. O site desenha-se com 1000 px de largura e encolhe-se (`--ds-k`), porque um em cada quatro não cabe em meio ecrã.
- **O mapa** (só computador): fundo calmo (`positron`, pintado por `_hxPinta()` com `HX_CORES`, claro e escuro; terras na língua do site) para só as empresas terem cor. Hexágono azul = uma empresa, com o nome por baixo (camada `hx-nomes`; a `hx-lugar`, transparente, guarda o lugar dos pins, que são HTML); hexágono com número = várias, mais laranja quantas mais forem. Ao passar o rato abre um cartão pequeno (`_miniAbre`). A ficha abre no lugar da coluna dos resultados, com "Voltar aos resultados" (`_sizeDetailPanel`, classe `dp-coluna`; na vista Lista abre à direita), e o site da empresa por cima do mapa, com "Ver o mapa": o mapa fica inteiro, o zoom não muda se o pin já se vê (`_dpEnquadra`), ao voltar a lista está onde estava e uma pesquisa nova fecha-a (`_fichaSai`). Uma pesquisa com menos de 8 à vista afasta o mapa até às 12 mais perto, no máximo 60 km (`_vistaAbre`). "Como chegar" mostra o percurso inteiro, com os km da estrada, e só segue o visitante depois de ele andar 150 m. Lista | Mapa fica no mesmo sítio nas duas vistas e os botões são grandes (pedido do dono: pelo menos 182 × 70; há um teste), por isso o cabeçalho da Lista guarda 450 px à direita e fica preso ao topo; localização, + e − juntos em baixo à direita. Nos pins e grupos não usar a propriedade CSS `scale`: multiplica a posição que o MapLibre lhes dá.
- **Localização do visitante:** só por `_localizar()` (ou `_localizarUma()`), nunca com `getCurrentPosition` à parte. Pede a localização precisa, entrega a primeira que sirva e volta a chamar se vier uma bem melhor; um erro acima de 10 km (`GPS_VAGA`) não conta como localização e pede-se a localidade. Ao abrir o mapa vai-se até ao visitante (`_askLocationOnMapOpen`, `_geoVoa`), também quando a autorização já vem de outra visita, mas não se ele já mexeu no mapa ou pesquisou uma terra.
- **Retratos das áreas** (`areas/<área>.vN.webp`): fotografias da casa da intro, tiradas por `hive/scripts/gerar-areas.js`. Cache de 1 ano: quem os refaz sobe o N no nome e em `AREAS_IMG`.
- Prefixos: `mk` Marketplace, `tn` concursos, `pq` pesquisa do cabeçalho, `sm` pesquisa sem mapa, `ar` áreas e serviços, `bn` banner, `msp` filtros no telemóvel, `dp` ficha da empresa, `reg` registo. `_semMapa()` diz se a página está sem mapa.

### Cópias que têm de mudar juntas
- Áreas e atividades: `SECTOR_HIERARCHY` (frontend), `backend/src/areas.js` e `scripts/impic/hierarquia.json`.
- Endereço da ficha: `_companySlug` (frontend) e `hivexSlugify` (`app.js`).
- Nomes e moradas legíveis: `_nomeLegivel`/`_moradaLegivel` (frontend) e `texto-legivel.js`.
- Distritos: `normalizar()` e `SQL_NORM`, ambos em `distritos.js`.

## Publicar
- Cada push para `main` publica o site automaticamente (Vercel). Depois de cada alteração: commit e push para `main`.
- No GitHub, a branch por omissão ainda é `hive`, parada desde maio de 2026: trabalhar sempre em `main` e abrir PRs com `--base main`.
- **Antes de começar e antes de cada push: `git pull --rebase origin main`.** Há mais de uma pessoa a trabalhar no código.
- **Depois de editar `app.vNNN.js` ou `app.vNNN.css`, correr `node hive/scripts/bump-assets.js`** (a partir da raiz do repositório) antes do commit. Estes ficheiros têm cache imutável de 1 ano: sem o bump, quem já visitou o site nunca recebe a alteração. O script muda o número da versão dos dois ficheiros, atualiza o `index.html` e a cache do `sw.js`.
- Se o pull trouxer outro bump (outro `app.vNNN.js`), juntar as alterações no ficheiro mais recente, apagar o antigo e voltar a correr o bump.
- Fazer `git add` só dos caminhos alterados (por exemplo `git add -A hive/frontend hive/backend/src`). Nunca fazer commit de `.env*` nem de `.claude/settings.local.json`.
- O repositório pode ser público: mensagens de commit neutras, sem descrever falhas de segurança.
- Depois de publicar, confirmar no site real (`https://www.hivex.pt`, `/api/health`) que a versão nova está a ser servida.

## Código
- Fins de linha: tudo em LF no git. Num Windows com `autocrlf` os ficheiros aparecem em CRLF na pasta de trabalho e voltam a LF no commit; não os converter à mão.
- Textos do site em 5 línguas (pt, en, fr, es, de): objeto `translations` no `app.vNNN.js`, `t('chave')` e atributos `data-i18n`. Qualquer texto novo leva as 5 línguas: uma chave em falta mostra o português, sem erro. Um segundo bloco mais abaixo (`const extra`) repete algumas chaves e ganha ao primeiro.
- Comentários no código em português, como o resto do projeto.
- Ids BIGINT chegam do Postgres como texto: comparar com `String()`/`Number()`.
- `MIGRATIONS` em `backend/src/app.js` é o esquema verdadeiro da base de dados (o `seed/schema.sql` está desatualizado). Tabela ou coluna nova = passo novo em `MIGRATIONS` + subir `SCHEMA_VERSION`. A lista corre inteira sempre que `SCHEMA_VERSION` sobe: cada passo tem de poder correr várias vezes sem estragar dados.
- Todo o texto vindo de utilizadores ou da base de dados é escapado antes de ir para o HTML.

## Regras do dono (não desfazer sem perguntar)
- **Qualidade antes de quantidade:** nunca importar empresas em massa para aumentar o número. Uma empresa só entra com pelo menos dois canais de contacto (email, telefone, site, alvará) e morada real. Remover é sempre "suave" (estado/etiqueta), nunca apagar.
- **Cabeçalho:** o banner publicitário e o logótipo ficam grandes; não os esconder nem encolher.
- **Visual sóbrio:** cabeçalho claro com letra escura (azul-escuro só no modo escuro, no telemóvel e no tablet), azul só para ações, poucas cores (exceção pedida pelo dono: os filtros dos resultados, onde cada cor tem um significado).
- **Simples e legível:** só a informação relevante e letra grande; melhorar começa por retirar, não por juntar.
- **Destaques só na zona:** sabendo de onde se procura, uma empresa em destaque só passa à frente até 25 km (ou se estiver à vista no mapa). Está em dois sítios: `DEST_KM` em `pesquisa.js` e `_DEST_KM` no frontend; o texto do pagamento em `billing.js` diz o mesmo.
- **Telemóveis e tablets (≤1024px) não têm mapa:** `map` é `null` e o MapLibre nem é descarregado. Código novo tem de funcionar assim.
- **Zoom fluido no computador:** o `<body>` tem `zoom` e a variável CSS `--z`; medidas em `vw`/`vh` dividem-se por `var(--z)`. Não criar degraus de zoom por largura.
- **Marketplace** (`/marketplace`, `routes/obras.js`): só fichas reclamadas com email confirmado enviam propostas; as propostas são fechadas (só o cliente vê os preços); morada, ficheiros e contactos do cliente só para quem pode enviar proposta.
- **Emails a empresas que não pediram nada** são sensíveis: não alargar quem recebe convites ou avisos sem o dono.

## Base de dados de produção
- A 01/01/2027 o site ainda usa o Neon. A mudança para o Supabase, com cópia dos dados, está em `docs/plano-migracao-supabase.md`: não mudar o `DATABASE_URL` antes de a cópia estar carregada.
- O plano gratuito do Supabase tem limites (500 MB de base, 5 GB de saída por mês); acima do tamanho a base passa a só de leitura. Antes de alterações em massa, perguntar ao dono. Erros de quota ou de só leitura são para parar e avisar.
- A aplicação usa o "Transaction pooler" (porta 6543), sem `?sslmode=`. A base está em Frankfurt e a função do Vercel corre em `fra1` (`vercel.json`), junto dela.
- O Supabase expõe o esquema `public` numa API aberta que a Hivex não usa: está fechada (`scripts/mudar-bd.js`). Não dar permissões a `anon` nem a `authenticated`.
- Scripts contra produção: no máximo 4 ligações em paralelo, fora das horas de tráfego.
- Os scripts em `hive/scripts/impic/`, o `claim-campaign.js`, o `encolher-logos.js` e o `regeo-cp7.js` ligam-se à base de produção (`DATABASE_URL` ou `.env.diag` na raiz). Os de `impic/` só gravam com `--gravar` (ver o README dessa pasta) e a campanha só envia emails às empresas com `--enviar`; o `regeo-cp7.js` grava logo, sem ensaio.
- Testes não fazem pedidos de escrita ao site real (formulários, contas, mensagens, rotas de cron): só pedidos GET.

## Segredos
- As chaves estão nas variáveis de ambiente do Vercel. Nunca as escrever no código, em commits ou em mensagens.
