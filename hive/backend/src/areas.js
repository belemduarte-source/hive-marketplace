// Áreas de atividade (os 8 grupos da barra das áreas) → atividades. Cópia EXATA
// das chaves de SECTOR_HIERARCHY no frontend (app.vNN.js): se lá mudar uma
// chave, muda aqui também. Serve o Marketplace (routes/obras.js) para validar a
// área e as atividades de um anúncio e para saber que empresas trabalham na
// mesma área (companies.sector / companies.sectors).
const AREAS = {
  estrutura_fundacao: ['construcao_geral', 'pedreiros', 'escavacao', 'betao_cimento', 'demolicao', 'alvenaria',
    'cofragem', 'impermeabilizacao'],
  instalacoes: ['eletricistas', 'picheleiros', 'canalizacao_saneamento', 'climatizacao_avac', 'gas',
    'domotica_automacao', 'energias_renovaveis', 'seguranca_alarmes', 'pocos_agua'],
  acabamentos: ['pintores', 'estucadores', 'pavimentos', 'azulejos', 'marmoraria', 'isolamento', 'gesso_cartonado'],
  carpintaria: ['carpinteiros', 'moveis_medida'],
  serralharia_metal: ['serralharia', 'estruturas_metalicas', 'aluminios_pvc', 'caixilharia', 'vidraceiros',
    'portoes_vedacoes'],
  exterior_jardim: ['telhados_coberturas', 'piscinas', 'paisagismo_jardins', 'jardineiros', 'vedacoes_muros',
    'calcetamento', 'fachadas'],
  projeto_gestao: ['arquitetura_projetos', 'engenharia_civil', 'topografia', 'gestao_obra', 'certificacao_energetica',
    'seguranca_trabalho', 'design_interiores', 'materiais_construcao', 'equipamentos_construcao'],
  chave_na_mao: ['chave_na_mao_construcao', 'chave_na_mao_remodelacao', 'chave_na_mao_moradia',
    'chave_na_mao_apartamento', 'chave_na_mao_comercial'],
};

// atividade → área
const AREA_DE = {};
for (const [area, subs] of Object.entries(AREAS)) for (const s of subs) AREA_DE[s] = area;

// Áreas em que uma empresa trabalha (a partir de sector e sectors)
function areasDaEmpresa(c) {
  const set = new Set();
  for (const s of [c && c.sector, ...((c && Array.isArray(c.sectors)) ? c.sectors : [])]) {
    if (s && AREA_DE[s]) set.add(AREA_DE[s]);
  }
  return [...set];
}

module.exports = { AREAS, AREA_DE, areasDaEmpresa };
