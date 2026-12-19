// França: lista oficial das empresas RGE (ADEME, data.ademe.fr, atualizada todos os dias). Lê pela API em páginas
// (só os campos precisos), junta as qualificações por SIRET e escreve mundo-fr-rge.json. Não toca na BD.
// Cada linha da fonte é uma qualificação (Qualibat, Qualit'EnR, Qualifelec, OPQIBI, CNOA…) com validade, domínio de
// trabalhos, contactos e coordenadas. Ver mundo-fontes.md para a comparação de fontes.
const dados = require('./dados');   // ficheiros de dados fora do repositório (IMPIC_DADOS)
const fs = require('fs');
const path = require('path');
const D = f => dados(f);
const B = 'https://data.ademe.fr/data-fair/api/v1/datasets/liste-des-entreprises-rge-2/lines';
const CAMPOS = 'siret,nom_entreprise,adresse,code_postal,commune,latitude,longitude,telephone,email,site_internet,domaine,meta_domaine,organisme,code_qualification,nom_qualification,url_qualification,lien_date_debut,lien_date_fin,particulier';
const dorme = ms => new Promise(r => setTimeout(r, ms));
// domínio RGE → atividade Hivex (revisto à mão; os estudos de engenharia que não são auditorias ficam de fora)
const DOMINIO = {
  "Isolation par l'intérieur des murs ou rampants de toitures  ou plafonds": 'isolamento', 'Isolation des combles perdus': 'isolamento',
  'Isolation des murs par l\'extérieur': 'isolamento', 'Isolation des toitures terrasses ou des toitures par l\'extérieur': 'isolamento',
  'Isolation des planchers bas': 'isolamento', 'Chauffe-Eau Thermodynamique': 'climatizacao_avac', 'Pompe à chaleur : chauffage': 'climatizacao_avac',
  'Poêle ou insert bois': 'climatizacao_avac', 'Chaudière condensation ou micro-cogénération gaz ou fioul': 'climatizacao_avac',
  'Ventilation mécanique': 'climatizacao_avac', 'Ventilation mécaniqe': 'climatizacao_avac', 'Chaudière bois': 'climatizacao_avac',
  'Fenêtres, volets, portes donnant sur l\'extérieur': 'caixilharia', 'Fenêtres de toit': 'caixilharia',
  'Panneaux solaires photovoltaïques': 'energias_renovaveis', 'Chauffage et/ou eau chaude solaire': 'energias_renovaveis', 'Forage géothermique': 'energias_renovaveis',
  'Radiateurs électriques, dont régulation.': 'eletricistas', 'Architecte': 'arquitetura_projetos',
  'Audit énergétique Maison individuelle': 'certificacao_energetica', 'Audit énergétique Logement collectif': 'certificacao_energetica',
  'Etude thermique reglementaire': 'certificacao_energetica', 'Projet complet de rénovation': 'chave_na_mao_remodelacao',
};
(async () => {
  const hoje = new Date().toISOString().slice(0, 10);
  let url = `${B}?size=10000&select=${CAMPOS}`, n = 0, pag = 0;
  const firmas = new Map();
  while (url) {
    let j;
    for (let t = 0; t < 4; t++) {
      try { const r = await fetch(url, { headers: { 'User-Agent': 'hivex-fontes/1.0', accept: 'application/json' }, signal: AbortSignal.timeout(120000) }); if (r.ok) { j = await r.json(); break; } }
      catch (_) {}
      await dorme(5000 * (t + 1));
    }
    if (!j) throw new Error('ADEME falhou na página ' + pag);
    for (const l of j.results) {
      n++;
      if (!l.siret || (l.lien_date_fin && l.lien_date_fin < hoje)) continue;   // qualificação caducada não conta
      const f = firmas.get(l.siret) || { siret: l.siret, nome: l.nom_entreprise, adresse: l.adresse, cp: l.code_postal, commune: l.commune, lat: l.latitude, lng: l.longitude,
        telephone: l.telephone, email: l.email, site: l.site_internet, particulier: false, quals: [] };
      f.particulier = f.particulier || !!l.particulier;
      f.quals.push({ dom: l.domaine, org: l.organisme, code: l.code_qualification, nom: l.nom_qualification, url: l.url_qualification, fim: l.lien_date_fin, ativ: DOMINIO[l.domaine] || null });
      firmas.set(l.siret, f);
    }
    url = j.next || null; pag++;
    console.log(`[fr-rge] página ${pag} | linhas ${n}/${j.total} | firmas ${firmas.size}`);
    await dorme(1500);
  }
  fs.writeFileSync(D('mundo-fr-rge.json'), JSON.stringify([...firmas.values()]));
  console.log(`[fr-rge] FIM | linhas ${n} | firmas com qualificação válida ${firmas.size}`);
})().catch(e => { console.error('[fr-rge] ERRO', e.message.slice(0, 300)); process.exit(1); });
