# Hivex (hivex.pt) — regras do projeto

Marketplace de empresas de construção e serviços. Responder ao dono em português (europeu), em linguagem simples.

## Estrutura
- `hive/frontend/` — site estático em JavaScript simples (sem framework): `index.html`, `app.vNNN.js`, `app.vNNN.css`, `sw.js`, `api.js`.
- `hive/backend/src/` — API Express (`app.js`, `routes/*.js`), servida pelo Vercel em `/api/*`. Base de dados Postgres no Neon.
- `hive/vercel.json` — rotas, cabeçalhos de cache e tarefas diárias (cron). O projeto Vercel tem a raiz em `hive/`.
- `hive/scripts/` — `bump-assets.js` e scripts de manutenção de dados.

## Publicar
- Cada push para `main` publica o site automaticamente (Vercel). Depois de cada alteração: commit e push para `main`.
- **Antes de começar e antes de cada push: `git pull --rebase origin main`.** Há mais de uma pessoa a trabalhar no código.
- **Depois de editar `app.vNNN.js` ou `app.vNNN.css`, correr `node hive/scripts/bump-assets.js`** (a partir da raiz do repositório) antes do commit. Estes ficheiros têm cache imutável de 1 ano: sem o bump, quem já visitou o site nunca recebe a alteração. O script muda o número da versão dos dois ficheiros, atualiza o `index.html` e a cache do `sw.js`.
- Se o pull trouxer outro bump (outro `app.vNNN.js`), juntar as alterações no ficheiro mais recente, apagar o antigo e voltar a correr o bump.
- Fazer `git add` só dos caminhos alterados (por exemplo `git add -A hive/frontend hive/backend/src`). Nunca fazer commit de `.env*` nem de `.claude/settings.local.json`.
- O repositório pode ser público: mensagens de commit neutras, sem descrever falhas de segurança.
- Depois de publicar, confirmar no site real (`https://www.hivex.pt`, `/api/health`) que a versão nova está a ser servida.

## Código
- `app.vNNN.js`, `app.vNNN.css` e `index.html` usam fins de linha CRLF: mantê-los.
- Textos do site em 5 línguas (pt, en, fr, es, de): objeto `translations` no `app.vNNN.js`, `t('chave')` e atributos `data-i18n`. Qualquer texto novo leva as 5 línguas.
- Comentários no código em português, como o resto do projeto.
- Ids BIGINT chegam do Postgres como texto: comparar com `String()`/`Number()`.
- `MIGRATIONS` em `backend/src/app.js` corre inteira sempre que `SCHEMA_VERSION` sobe: cada passo tem de poder correr várias vezes sem estragar dados.
- Todo o texto vindo de utilizadores ou da base de dados é escapado antes de ir para o HTML.

## Regras do dono (não desfazer sem perguntar)
- **Qualidade antes de quantidade:** nunca importar empresas em massa para aumentar o número. Uma empresa só entra com pelo menos dois canais de contacto (email, telefone, site, alvará) e morada real. Remover é sempre "suave" (estado/etiqueta), nunca apagar.
- **Cabeçalho:** o banner publicitário e o logótipo ficam grandes; não os esconder nem encolher.
- **Visual sóbrio:** cabeçalho azul-escuro com letra branca, azul só para ações, poucas cores.
- **Simples e legível:** só a informação relevante e letra grande; melhorar começa por retirar, não por juntar.
- **Telemóveis e tablets (≤1024px) não têm mapa:** `map` é `null` e o MapLibre nem é descarregado. Código novo tem de funcionar assim.
- **Zoom fluido no computador:** o `<body>` tem `zoom` e a variável CSS `--z`; medidas em `vw`/`vh` dividem-se por `var(--z)`. Não criar degraus de zoom por largura.
- **Marketplace** (`/marketplace`, `routes/obras.js`): só fichas reclamadas com email confirmado enviam propostas; as propostas são fechadas (só o cliente vê os preços); morada, ficheiros e contactos do cliente só para quem pode enviar proposta.
- **Emails a empresas que não pediram nada** são sensíveis: não alargar quem recebe convites ou avisos sem o dono.

## Base de dados de produção
- O plano do Neon tem limites; trabalho pesado pode esgotá-los e deitar o site abaixo. Antes de alterações em massa, perguntar ao dono. Um erro 402 do Neon é para parar e avisar.
- Scripts contra produção: no máximo 4 ligações em paralelo, fora das horas de tráfego.
- Testes não fazem pedidos de escrita ao site real (formulários, contas, mensagens, rotas de cron): só pedidos GET.

## Segredos
- As chaves estão nas variáveis de ambiente do Vercel. Nunca as escrever no código, em commits ou em mensagens.
