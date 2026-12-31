# Plano de melhoria

Resultado da revisão técnica e de produto de 31/12/2026. O relatório completo está fora do repositório, com o dono do projeto.

**Princípio:** manter a arquitetura atual (site estático, uma API, Postgres) e fazer o menor número de mudanças com maior efeito. Não reescrever nem juntar infraestrutura.

## Fase 1: fundações

1. Lista de empresas por país e guardada na CDN, para reduzir as leituras da base.
2. Edição de fichas, avisos de erro e estado das fichas no perfil.
3. Limites e validações no servidor.
4. Vigilância e cópias automáticas.
5. Contador de visitas fora da base.
6. Lista completa de concelhos, menu no telemóvel, resultados por distância, preços comparados com IVA.
7. Reenvio de pedidos de orçamento e travão de repetidos.
8. Testes automáticos antes de publicar.

## Fase 2: qualidade

1. Uma só entrada para pedir trabalho e "Os meus pedidos".
2. Topo recolhido depois da pesquisa e primeira abertura mais limpa.
3. Sinónimos na pesquisa.
4. Logótipos mais leves; função e base na mesma região europeia.
5. Alterações à base com nome próprio; índices em falta.
6. Ficheiros do site comprimidos e línguas separadas.
7. Dividir o `app.vNNN.js` por áreas.

## Fase 3: futuro

1. Classe e habilitações do alvará em campos próprios.
2. Concursos e Marketplace num só sistema.
3. IA dentro dos formulários: perceber o pedido, preencher o anúncio, comparar propostas.
4. Planos pagos quando o uso o justificar.
