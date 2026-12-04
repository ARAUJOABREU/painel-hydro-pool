// POOL – Resumo diário do GPS (Google Apps Script)
// Onde colar: na planilha "POOL – Resumo diário do GPS" → Extensões → Apps Script → apague o que tiver e cole isto.
// Depois: escolha a função "configurar" no topo e clique em Executar (só uma vez; vai pedir autorização).
// Ela preenche os dias que faltam e agenda a atualização todo dia às 5h.
// Usa só a chave PÚBLICA do Supabase (a mesma que está no js/config.js do painel). Nada secreto aqui.

const SUPABASE_URL = 'https://rjecimutcmnegnmvdzpj.supabase.co';
const SUPABASE_KEY = 'sb_publishable_hHik0Pfnb6ixoTe4L1FjMg_NKLvr5yW';
const ABA = 'Resumo diário';
const DIAS_PARA_TRAS = 14; // o banco guarda 15 dias de posições

function configurar() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'atualizar')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('atualizar').timeBased().everyDays(1).atHour(5).inTimezone('America/Sao_Paulo').create();
  atualizar();
}

function atualizar() {
  const aba = SpreadsheetApp.getActive().getSheetByName(ABA);
  const fuso = 'America/Sao_Paulo';
  const jaTem = new Set(
    aba.getRange(2, 1, Math.max(aba.getLastRow() - 1, 1), 1).getValues()
      .map(r => r[0] instanceof Date ? Utilities.formatDate(r[0], fuso, 'yyyy-MM-dd') : String(r[0]))
      .filter(Boolean)
  );
  const novas = [];
  for (let i = DIAS_PARA_TRAS; i >= 1; i--) {
    const dia = Utilities.formatDate(new Date(Date.now() - i * 86400000), fuso, 'yyyy-MM-dd');
    if (jaTem.has(dia)) continue;
    const resp = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/resumo_gps_dia', {
      method: 'post', contentType: 'application/json',
      headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
      payload: JSON.stringify({ p_dia: dia }), muteHttpExceptions: true
    });
    if (resp.getResponseCode() !== 200) throw new Error('Supabase ' + resp.getResponseCode() + ': ' + resp.getContentText());
    JSON.parse(resp.getContentText()).forEach(r => novas.push([
      r.dia, r.carro, r.motoristas || '', r.primeira, r.ultima, r.posicoes, Number(r.km), r.min_com_sinal, r.passagens, r.locais || ''
    ]));
  }
  if (novas.length) {
    aba.getRange(aba.getLastRow() + 1, 1, novas.length, novas[0].length).setValues(novas);
    aba.getRange(2, 1, aba.getLastRow() - 1, 10).sort([{ column: 1, ascending: true }, { column: 2, ascending: true }]);
    aba.getRange('A2:A').setNumberFormat('dd/MM/yyyy');
    aba.getRange('G2:G').setNumberFormat('0.0');
  }
}
