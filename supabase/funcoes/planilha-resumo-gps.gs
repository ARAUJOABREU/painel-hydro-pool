// POOL – Planilha de demandas realizadas + resumo diário do GPS (Google Apps Script)
// Onde colar: na planilha "POOL – Resumo diário do GPS" → Extensões → Apps Script → apague o que tiver e cole isto.
// Depois: escolha a função "configurar" no topo e clique em Executar (só uma vez; vai pedir autorização).
// Ela preenche tudo e agenda: aba "Demandas realizadas" a cada hora; aba "Resumo diário" todo dia às 5h.
// Usa só a chave PÚBLICA do Supabase (a mesma que está no js/config.js do painel). Nada secreto aqui.

const SUPABASE_URL = 'https://rjecimutcmnegnmvdzpj.supabase.co';
const SUPABASE_KEY = 'sb_publishable_hHik0Pfnb6ixoTe4L1FjMg_NKLvr5yW';
const ABA = 'Resumo diário';
const ABA_DEMANDAS = 'Demandas realizadas';
const DIAS_PARA_TRAS = 14; // o banco guarda 15 dias de posições

function configurar() {
  ScriptApp.getProjectTriggers()
    .filter(t => ['atualizar', 'atualizarDemandas'].includes(t.getHandlerFunction()))
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('atualizar').timeBased().everyDays(1).atHour(5).inTimezone('America/Sao_Paulo').create();
  ScriptApp.newTrigger('atualizarDemandas').timeBased().everyHours(1).create();
  atualizarDemandas();
  atualizar();
}

// Aba "Demandas realizadas": reescreve tudo a cada hora com as demandas de status "Concluído"
// lançadas pelo APP do motorista (não entra o histórico das folhas/planilha). Uma linha por passageiro. Assim correções feitas no painel também chegam aqui.
// A coluna P (Espera) é fórmula da própria planilha: não é apagada.
function atualizarDemandas() {
  const aba = SpreadsheetApp.getActive().getSheetByName(ABA_DEMANDAS);
  const campos = 'data,canal,origem,destino,hora,hora_fim,hora_destino,hora_destino_estimada,solicitante,gerencia,area,vinculo,origem_registro,folha_numero,veiculos(codigo),motoristas(nome)';
  const linhas = [];
  for (let inicio = 0; ; inicio += 1000) {
    const url = SUPABASE_URL + '/rest/v1/demandas?select=' + encodeURIComponent(campos) +
      '&status=eq.' + encodeURIComponent('Concluído') + '&origem_registro=eq.app' + '&order=data.desc,hora.desc.nullslast,id';
    const resp = UrlFetchApp.fetch(url, {
      headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY, Range: inicio + '-' + (inicio + 999) },
      muteHttpExceptions: true
    });
    if (resp.getResponseCode() >= 300) throw new Error('Supabase ' + resp.getResponseCode() + ': ' + resp.getContentText());
    const lote = JSON.parse(resp.getContentText());
    const h = v => v ? String(v).slice(0, 5) : '';
    lote.forEach(d => linhas.push([
      d.data, d.canal || '', (d.veiculos && d.veiculos.codigo) || '', (d.motoristas && d.motoristas.nome) || '',
      d.origem || '', d.destino || '', h(d.hora), h(d.hora_fim), h(d.hora_destino),
      d.hora_destino ? (d.hora_destino_estimada ? 'Sim' : 'Não') : '',
      d.solicitante || '', d.gerencia || d.area || '', d.vinculo || '',
      'App', d.folha_numero || ''
    ]));
    if (lote.length < 1000) break;
  }
  const precisa = linhas.length + 1 - aba.getMaxRows();
  if (precisa > 0) aba.insertRowsAfter(aba.getMaxRows(), precisa + 500);
  aba.getRange(2, 1, aba.getMaxRows() - 1, 15).clearContent();
  if (linhas.length) aba.getRange(2, 1, linhas.length, 15).setValues(linhas);
  aba.getRange('A2:A').setNumberFormat('dd/MM/yyyy');
  aba.getRange('G2:I').setNumberFormat('HH:mm');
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
