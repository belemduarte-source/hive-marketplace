# Plano de migração da base de dados: Neon → Supabase

## Estado a 01/01/2027

- O site está no ar com o código novo e **ainda usa a base do Neon**.
- O código já está preparado para o Supabase.
- O projeto Supabase está criado em Frankfurt (`eu-central-1`) e a função do Vercel corre em `fra1`.
- Falta copiar os dados e mudar o `DATABASE_URL` no Vercel.

## Regras

- **Não mudar o `DATABASE_URL` no Vercel antes de a cópia estar carregada e conferida.**
  A cópia só carrega numa base sem tabelas, e a aplicação cria-as assim que se liga.
- Nunca escrever endereços com palavra-passe no repositório, em mensagens ou em conversas.
- A cópia tem dados pessoais: fica fora do repositório.
- O Neon não se apaga.

## 1. Endereços das duas bases

Criar o ficheiro `~/hivex-bases.env`, só legível pelo próprio (`chmod 600`):

```bash
# Neon: ligação direta (endereço sem "-pooler"; no Vercel é DATABASE_URL_UNPOOLED)
ORIGEM_URL=''
# Supabase: "Session pooler" (porta 5432)
DESTINO_URL='postgresql://postgres.<ref-do-projeto>:<palavra-passe>@aws-0-eu-central-1.pooler.supabase.com:5432/postgres'
```

No Supabase, o endereço está em **Connect**. A palavra-passe muda-se em **Database → Settings**
(só letras e números evitam problemas no endereço).

## 2. Copiar do Neon

Precisa do Docker a correr e, uma vez, de `cd hive && npm install`.
Fazer a uma hora sem movimento: o que for escrito no Neon depois da cópia não passa.

```bash
set -a; source ~/hivex-bases.env; set +a
node hive/scripts/mudar-bd.js copiar ~/hivex-copia
```

O script diz o tamanho da base antes de copiar.

## 3. Se a base passar de 450 MB

O plano gratuito do Supabase passa a só de leitura acima de 500 MB. Os logótipos antigos
são o que mais se pode reduzir. Isto **altera a base atual**, por isso só com ordem do dono:

```bash
DATABASE_URL="$ORIGEM_URL" node hive/scripts/encolher-logos.js                                  # ensaio
DATABASE_URL="$ORIGEM_URL" node hive/scripts/encolher-logos.js --gravar --copia="$HOME/hivex-logos"
```

Depois voltar ao passo 2: a cópia nova já sai mais pequena.

## 4. Carregar no Supabase

```bash
node hive/scripts/mudar-bd.js restaurar ~/hivex-copia/hivex-<data>.dump
```

O script recusa uma base que já tenha tabelas, carrega tudo numa só transação, fecha a API
pública do Supabase e compara o número de linhas de cada tabela. Só avançar se disser
**"O número de linhas de todas as tabelas confere."**

## 5. Mudar o site

Logo a seguir à cópia:

1. No Vercel, em **Settings → Environment Variables**, pôr em `DATABASE_URL` (Production) o
   endereço do **Transaction pooler** (porta `6543`), sem `?sslmode=`.
   - Se a variável for gerida pela integração do Neon e não se puder editar: em **Storage**,
     desligar o projeto da base (**Disconnect**, nunca "Delete database") e criar a variável.
2. O `JWT_SECRET` não precisa de mudar: com os dados copiados, as sessões continuam válidas.
3. Em **Deployments**, no mais recente de produção, **⋯ → Redeploy**.

O redeploy faz-se no Vercel. O GitHub Action antigo "Deploy to Vercel" (branch `hive`) não se usa:
publicaria código antigo.

## 6. Conferir

- `https://www.hivex.pt/api/health` responde `"ok":true`.
- `https://www.hivex.pt/api/companies/totals` dá os mesmos números de antes.
- Uma pesquisa no site mostra empresas e a entrada numa conta funciona.
- No Supabase (**Reports → Database**) aparecem ligações e no Neon deixa de haver atividade.

**Se algo falhar:** repor o `DATABASE_URL` anterior e fazer **Redeploy**. O Neon fica intacto.

## 7. Depois

- Apagar `~/hivex-bases.env`, e guardar a cópia em sítio seguro ou apagá-la.
- Manter o projeto do Neon durante pelo menos algumas semanas.
- O Supabase gratuito não faz cópias automáticas: correr de vez em quando o `copiar`, com o
  "Session pooler" do Supabase em `ORIGEM_URL`.

## Por testar

Os scripts foram ensaiados com a imagem de Postgres do Supabase, num computador local. Ainda
não correram contra o Neon nem contra o projeto Supabase real.
