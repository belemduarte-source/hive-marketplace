# Importação IMPIC (empresas de construção licenciadas em Portugal)

Pipeline para acrescentar à Hivex empresas **fiáveis** do registo público do IMPIC
(alvarás de obras públicas `PUB` e certificados de obras particulares `PAR`), com a
barra de confiança do catálogo. Tudo corre como **um só processo node** por fase
(nada de loops bash: no Windows ficam processos fantasma) e é resumível pelas caches.

Dados (caches, registos, contactos) ficam FORA do repositório, em `IMPIC_DADOS`
(por omissão `%TEMP%/hivex-impic`). Nunca fazer commit desses ficheiros.

## Regras aplicadas (decisões do dono)

- **Só alvarás PUB.** Empresas só com certificado PAR (obras particulares) não entram no catálogo (decisão do dono a
  19/12/2026; nesse dia retiraram-se 6 428 fichas assim). `soPar` em `ficha.js`; `candidatas.js` já só lê a listagem PUB e
  `inserir.js`, `alvo-selecionar.js`, `alvo-gravar.js` e `piloto-gravar.js` recusam qualquer ficha só PAR.
- Só pessoas coletivas (NIF começado por 5). Fora: unipessoais (também as gralhas e abreviaturas do
  IMPIC: Unpessoal, Uniopessoal, Unipe, Unipl, Uniplda, Unp Lda, Unilda…), empresários em nome
  individual (o IMPIC esconde-lhes o NIF), municípios, associações, ACE, EM, insolventes,
  telecom/energia/resíduos/limpeza/hotelaria, administradoras de condomínios sem palavra de obra no nome, empresas de trabalho temporário / recursos humanos (têm o
  certificado para colocar trabalhadores em obra, não fazem obras para o público) e promotoras/gestoras/mediadoras imobiliárias e
  sociedades de investimento sem nenhuma palavra de obra no nome (Imobiliária, Imóveis, Propriedades,
  Empreendimentos, Real Estate, Imob, Invest…; "Imobiliária Construtora", "Soc. Constr. … Imob." e
  "Pintura de Imóveis" entram; "Promoção Imobiliária", "Compra e Venda de Imóveis" e "X Investimentos" não).
- Barra de confiança: alvará + pelo menos um contacto oficial (email ou telefone) =
  ≥ 2 canais. Email de domínio próprio só conta se o domínio existir (DNS).
- Contacto partilhado por ≥ 3 candidatas (contabilista, grupo) não conta como canal.
- Deduplicação contra a BD em **qualquer estado** (uma ficha removida não volta):
  NIF, alvará (nº + tipo), email, telefone, domínio do site, nome igual no mesmo
  concelho e nome igual a ≤ 1,5 km de uma ficha sem NIF.
- Só `INSERT` de fichas novas. Nunca se altera uma ficha existente.
- Posição pela MORADA no momento da importação (GeoAPI.pt CP7 → porta/rua INE;
  Photon com âncora; centróide do CP7 só se compacto). Nunca centróide do concelho,
  nunca jitter. Ponto ocupado (outra empresa a < 5 m — não basta comparar coordenadas arredondadas:
  o INE tem vários pontos quase iguais no mesmo prédio) → porta INE livre mais próxima da mesma rua; sem nenhuma
  livre a ficha não entra nessa vaga (fica em `processadas.jsonl` para uma passagem futura).
- Setor pelas habilitações (PUB) e por palavras inequívocas do nome; só elevadores /
  ar comprimido / ETAR (sem setor no site) ficam de fora. O IMPIC usa duas numerações de
  subcategorias ("Ascensores…" e "11.ª - Instalações de elevação" são o mesmo); uma subcategoria
  que a tabela não conheça deixa a ficha de fora em vez de a pôr em construção geral.

## Lacunas cidade × atividade (nov/2026)

Só análise, salvo o piloto. `gap-query.js` faz UMA query agregada (sem `logo`); o resto corre offline: `gap-municipios.js` (população e centro, GeoAPI), `gap-centros.js` (centro = mediana das fichas), `gap-analise.js` (tabelas), `fontes-avaliar.js` e `fontes-avaliar2.js` (o que cada fonte fecharia), `osm-pt.js` + `osm-avaliar.js` (OSM, Overpass), `sites-evidencia.js` (palavras nos sites: muito ruído). `hierarquia.json` vem de `SECTOR_HIERARCHY` do frontend. As listas oficiais (DGEG, ACT) ficam em `../fontes`, fora do repositório, descompactadas. O piloto escolhe-se à mão em `piloto-preparar.js`, `piloto-gravar.js` só grava com `--gravar`, e `piloto-verificar.js` confere por ids.

**Dados perdidos?** `det-refazer.js` volta a buscar ao IMPIC os detalhes em falta (um só cliente; `REFAZER=1` renova os que não são de hoje, para confirmar antes de gravar) e `gap-centros-bd.js` recalcula os centros dos concelhos com uma query agregada. `gap-resumo.js` compara matrizes (antes/depois) e `gap-descontar.js` tira de uma fotografia as mudanças de um log, para separar o efeito de cada passo sem voltar a medir.

**Gás pela lista da DGEG nas fichas que já existem:** `gas-casar.js` (uma leitura por telefone, email e domínio; especialistas vs generalistas; só fichas importadas e não reclamadas) → revisão à mão → `gas-gravar.js` (só acrescenta `gas` a `sectors`; ensaio por omissão, `--gravar`, `--reverter`; log `gas-dgeg-alteradas.jsonl`).

**Atividades pelas licenças:** `licencas-plano.js` → `licencas-filtro.js` (regras revistas à mão) → `licencas-gravar.js` (só acrescenta a `sectors`; ensaio por omissão, `--gravar`, `--reverter`). `licencas-amostra.js` e `licencas-validar.js` leem sites para validar cada ligação entre linha da licença e atividade. **Novas fichas dirigidas:** `alvo-selecionar.js` e `alvo-dgeg.js` escolhem só o que fecha lacunas (descontando o que as licenças e o gás DGEG já fecham), `alvo-frescos.js` confere as escolhidas com o detalhe do IMPIC pedido no próprio dia, `alvo-preparar.js` valida sites e pinos, `alvo-gravar.js` grava (ensaio por omissão), `alvo-verificar.js` confere. **Sites:** `site-valida.js` é a regra estrita, também usada por `sites.js`; `sites-suspeitos.js`, `sites-reverificar.js` e `sites-veredito.js` reveem os já gravados.

## Fora de Portugal (dez/2026)

Mesma barra: registo/licença oficial + pelo menos um contacto (≥ 2 canais), só pessoas coletivas (fora empresários em nome
individual e sociedades unipessoais), morada com pino na cidade certa, atividade pela licença/certificado, duplicados em qualquer estado.
`mundo-medir.js` (UMA query: fichas por país, canais, origem) e `mundo-grelha.js` (UMA query: quadrícula ~1 km × atividade) medem;
`mundo-cidades.js` / `mundo-cidades-qc.js` dão as cidades com população e centro (Wikidata; diretório oficial do Québec + Photon).
Fontes: `mundo-fr-rge.js` (França, lista RGE da ADEME, com SIRET, contactos, coordenadas e validade da qualificação) e
`mundo-candidatas.js` (normaliza fr-rge, ca-rbq = licenças RBQ do Québec, us-wa = licenças L&I de Washington). Depois:
`mundo-selecionar.js <fonte> [N] [K]` (só o que fecha lacuna; nome do ofício manda; fora grandes grupos, numeradas, entidades públicas)
→ revisão à mão → `mundo-preparar.js <fonte>` (SIRENE em França; site pela regra estrita; pino pela BAN, Census ou Photon; descrição na
língua do país) → `mundo-gravar.js <fonte> [--gravar]` (ensaio por omissão; log `mundo-inseridas.jsonl`). O número de registo vai para
`nif` com o prefixo do país (FR+SIREN, CAQC+NEQ, USWA+UBI): o site mostra `alvara` como "Alvará IMPIC", por isso nunca se usa para licenças estrangeiras.

Antes de gravar uma corrida: `mundo-coerencia.js <fontes> [--limpar]` (fichas de teste que o dono recusou, pino longe da terra, sede virtual,
licença caducada…) e `mundo-sites-auditar.js <fontes> [--limpar]` (o site é mesmo da empresa e fala do ofício publicado?). Depois de gravar,
`mundo-sites-auditar.js [idMin idMax]` revê os sites já publicados (só leitura → `sites-auditoria.json`). As correções revistas à mão vão num
plano JSON e aplicam-se com `mundo-corrigir.js <plano.json> [--gravar]` (ensaio por omissão; só muda se o valor na BD ainda for o antigo;
guarda `<plano>-antes.json` para reverter). `mundo-pagina.js` diz o que uma página mostra: estacionada, ocupada por outros (apostas), "em
breve", vazia (vista num Edge sem janela quando só escreve com JavaScript) e se fala do ofício. O validador `siteDaEmpresa` usa-o e pede
prova forte: número de registo ou telefone na página, ou o domínio ser o nome; a terra e números não contam como nome.

## Ordem

```bash
node antes.js            # fotografia ANTES por distrito (não se sobrepõe)
node dump-bd.js          # índice de deduplicação (só leitura)
IMPIC_GAP_MS=1500 PROC_PARALELO=3 node correr.js   # listagem → amostra 25/distrito ("ENSAIO PRONTO") → todos os detalhes
node relatorio.js        # ensaio: funil por distrito e estimativa
node amostra.js 34 11 --estratificada --saida amostra-distritos.json   # verificação (rua/concelho no pino vs morada, GeoAPI /gps)
node amostra.js 20 23 --distrito Setúbal --novas --saida amostra-setubal.json   # antes de gravar um distrito novo
node sites.js            # site a partir do email de domínio próprio
node inserir.js --distritos "Lisboa"            # ensaio (nada gravado)
node inserir.js --distritos "Lisboa" --gravar   # grava + inseridas.jsonl
node esperar-novas.js correr.log 1000 20      # com o processamento a correr: espera por ~1000 aprovadas novas
                                              # (ou fim/paragem) → nova vaga: sites.js + inserir.js --gravar + verificar.js
node verificar.js        # contagens depois, barra, empilhamento, API
node pares-perto.js 5    # pares de fichas novas a < 5 m de outra empresa (deve dar 0)
node corrigir-empilhadas.js [--gravar]   # se der > 0: a mais nova vai para a porta livre ou é retirada (corrigidas.jsonl)
node teste-imob.js [--todos]             # antes de mudar um filtro de nome: o que muda contra a listagem inteira
node scan-subs.js                        # subcategorias do IMPIC que a tabela de setores não conhece (deve dar 0)
node reaplicar-filtros.js [--gravar]     # depois de apertar um filtro ou a tabela de setores de ficha.js:
                                         # retira as já inseridas que agora falham (as que só mudam de setor são listadas)
node corrigir-grafia.js [--gravar]      # concelho com a grafia do IMPIC (Meda, Foz Coa…) → nome oficial nas já inseridas
node relatorio-final.js  # relatório em Markdown (contagens antes/depois, funil, inseridas, amostras)
```

IMPIC: **um só cliente** (com dois em paralelo o servidor devolve mais erros 500 "TMG 1359");
~1,5 s entre pedidos; as falhas vêm em janelas (repetir após 10 s, depois 30/60 s).
`PROC_PARALELO` processa vários registos ao mesmo tempo, mas os pedidos ao IMPIC continuam
numa fila única (um de cada vez); quando o IMPIC responde é ele o limite (~1 detalhe/1,5 s),
o resto do tempo perde-se nas janelas de erro — na prática ~15 registos/min.
O Photon público pode cair (aconteceu a 29/10/2026): o geocodificador tem disjuntor (10 min
parado, depois uma sonda de 6 s) e os registos que dependiam dele ficam com `retry` para a
passagem seguinte (`--refazer-geo`).

Ligação à BD por `../ligacao.js` (`DATABASE_URL` no ambiente ou no `.env.diag` na raiz
do workspace; no Supabase, o endereço do pooler, porta 6543). Reverter uma vaga: os ids estão em `inseridas.jsonl`
(`UPDATE companies SET status='removed', removed_at=NOW() WHERE id = ANY(...)`).
