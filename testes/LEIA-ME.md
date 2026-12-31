# Testes

Cada ficheiro cria a sua base de dados, arranca a API e um servidor de email falso, e apaga tudo no fim.
Nada sai para a internet e o `.env` do projeto não é lido.

```bash
docker run -d --name hivex-db -e POSTGRES_PASSWORD=hivex -e POSTGRES_DB=hive_db -p 127.0.0.1:5432:5432 postgres:17-alpine
(cd hive && npm install --no-package-lock)   # uma vez
cd testes && npm install                       # uma vez
npm test                      # tudo; ou: npm run api, npm run browser
```

- `api.test.js`: contas, fichas, orçamentos, Marketplace, concursos, mensagens, avaliações, pagamentos, permissões.
- `browser.test.js`: percursos no site, com o Google Chrome instalado no computador.
- `copias.test.js`: listas que existem em dois sítios e têm de ser iguais, e as 5 línguas.
- Outro Postgres: `TEST_DATABASE_URL`. Só aceita bases em `localhost`.
