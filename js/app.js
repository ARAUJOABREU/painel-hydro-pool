/* Painel HYDRO · POOL — app principal (Supabase + tempo real) */
(() => {
  'use strict';

  // ===================================================================
  // Utilitários
  // ===================================================================
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const semAcento = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const hojeISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10); };
  const fmtData = iso => iso ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : '';
  const mesDe = iso => iso ? iso.slice(0, 7) : '';
  const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const fmtMes = m => m ? MESES[+m.slice(5, 7) - 1] + '/' + m.slice(0, 4) : '';
  const num = (n, d = 0) => Number(n || 0).toLocaleString('pt-BR', { minimumFractionDigits: d, maximumFractionDigits: d });
  const slug = s => String(s || '').replace(/\s+/g, '-');
  const iniciais = n => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]).join('').toUpperCase();
  const primeiroNome = n => { const p = String(n || '').split(/\s+/); return p.length > 1 ? p[0] + ' ' + p[p.length - 1] : p[0]; };

  const CANAIS = ['POOL Interno', 'Extra POOL', 'Táxi Externo'];
  const STATUS = ['Pendente', 'Em tratamento', 'Aprovado', 'Em andamento', 'Concluído', 'Rejeitado', 'Cancelado'];
  const ABERTOS = ['Pendente', 'Em tratamento', 'Em andamento'];  // Aprovado/Concluído = atendidas
  const PRIORIDADES = ['Baixa', 'Normal', 'Alta', 'Urgente'];
  const CORES = ['#43807A', '#B95946', '#4A3041', '#5B8DB8', '#C99A2E', '#7A6A8E', '#2F7D67', '#8C8279'];

  function toast(msg, tipo = '') {
    const t = document.createElement('div');
    t.className = 'toast ' + tipo; t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(() => t.remove(), tipo === 'erro' ? 7000 : 3500);
  }
  function erro(e, ctx) {
    console.error(ctx, e);
    let m = e?.message || String(e);
    if (/row-level security|permission denied|violates row/i.test(m)) m = 'Seu perfil não tem permissão para esta ação.';
    toast((ctx ? ctx + ': ' : '') + m, 'erro');
  }

  // ===================================================================
  // Conexão
  // ===================================================================
  const CFG = window.PAINEL_CONFIG || {};
  const SEM_LOGIN = CFG.EXIGIR_LOGIN === false;  // acesso aberto: qualquer pessoa com o link vê e edita
  if (!window.PAINEL_DB && (!CFG.SUPABASE_URL || !CFG.SUPABASE_KEY)) {
    $('#telaConfig').classList.remove('hidden');
    return;
  }
  const sb = window.PAINEL_DB || window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true },
    realtime: { params: { eventsPerSecond: 20 } }
  });

  // ===================================================================
  // Estado
  // ===================================================================
  const S = {
    user: null, perfil: null, papel: 'leitor',
    motoristas: [], veiculos: [], tipos: [], demandas: [], horas: [], perfis: [],
    view: 'geral',
    f: { mes: 'todos', canal: '', tipo: '', status: '', motorista: '', gerencia: '', busca: '' },
    sort: { col: 'data', dir: -1 }, page: 0, porPagina: 50, sel: new Set(),
    dist: { data: hojeISO(), canal: '', atrasadas: true },
    he: { mes: 'todos', motorista: '' },
    canal: null, pendenteRender: false
  };
  const podeEditar = () => S.papel === 'admin' || S.papel === 'editor';
  const ehAdmin = () => S.papel === 'admin';
  const byId = (lista, id) => S[lista].find(x => x.id === id);
  const nomeMot = id => byId('motoristas', id)?.nome || '';
  const codVei = id => byId('veiculos', id)?.codigo || '';
  const tipoDe = id => byId('tipos', id);

  async function buscarTudo(tabela, ordem = 'created_at') {
    const out = []; const passo = 1000;
    for (let de = 0; ; de += passo) {
      const { data, error } = await sb.from(tabela).select('*').order(ordem, { ascending: true }).order('id').range(de, de + passo - 1);
      if (error) throw error;
      out.push(...data);
      if (data.length < passo) break;
    }
    return out;
  }

  async function carregar() {
    $('#main').innerHTML = '<div class="carregando"><div><div class="spin"></div>Carregando dados…</div></div>';
    const [motoristas, veiculos, tipos, demandas, horas, perfis] = await Promise.all([
      buscarTudo('motoristas', 'nome'), buscarTudo('veiculos', 'codigo'), buscarTudo('tipos_demanda', 'nome'),
      buscarTudo('demandas', 'data'), buscarTudo('horas_extras', 'data'), SEM_LOGIN ? Promise.resolve([]) : buscarTudo('perfis', 'email')
    ]);
    Object.assign(S, { motoristas, veiculos, tipos, demandas, horas, perfis });
    if (SEM_LOGIN) {
      S.papel = 'admin';
      $('#usuarioNome').textContent = 'Acesso aberto';
      $('#usuarioPapel').textContent = 'sem login';
      $('#sair').classList.add('hidden');
      return;
    }
    S.perfil = perfis.find(p => p.id === S.user.id) || null;
    S.papel = S.perfil?.papel || 'leitor';
    $('#usuarioNome').textContent = S.perfil?.nome || S.user.email;
    $('#usuarioPapel').textContent = { admin: 'Administrador', editor: 'Editor', leitor: 'Somente leitura' }[S.papel];
  }

  // ---------- Tempo real ----------
  const TAB = { motoristas: 'motoristas', veiculos: 'veiculos', tipos_demanda: 'tipos', demandas: 'demandas', horas_extras: 'horas', perfis: 'perfis' };
  function aplicar(tabela, tipo, novo, velho) {
    const k = TAB[tabela]; if (!k) return false;
    const lista = S[k];
    if (tipo === 'DELETE') {
      const i = lista.findIndex(x => x.id === velho.id);
      if (i >= 0) { lista.splice(i, 1); S.sel.delete(velho.id); return true; }
      return false;
    }
    const i = lista.findIndex(x => x.id === novo.id);
    if (i >= 0) lista[i] = { ...lista[i], ...novo }; else lista.push(novo);
    if (k === 'perfis' && !SEM_LOGIN && novo.id === S.user.id && novo.papel !== S.papel) { S.papel = novo.papel; S.perfil = novo; toast('Seu nível de acesso foi alterado para ' + novo.papel + '.'); }
    return true;
  }
  function conectarTempoReal() {
    if (S.canal) sb.removeChannel(S.canal);
    S.canal = sb.channel('painel-hydro')
      .on('postgres_changes', { event: '*', schema: 'public' }, p => {
        if (aplicar(p.table, p.eventType, p.new, p.old)) agendarRender();
      })
      .subscribe(st => {
        const on = st === 'SUBSCRIBED';
        $('#live').classList.toggle('on', on);
        $('#live span').textContent = on ? 'ao vivo' : (st === 'CHANNEL_ERROR' || st === 'TIMED_OUT' ? 'reconectando…' : 'conectando…');
      });
  }
  let timerRender = null;
  function agendarRender() {
    clearTimeout(timerRender);
    timerRender = setTimeout(() => {
      const a = document.activeElement;
      if (a && $('#main').contains(a) && /INPUT|TEXTAREA|SELECT/.test(a.tagName)) { S.pendenteRender = true; return; }
      render();
    }, 250);
  }
  document.addEventListener('focusout', () => { if (S.pendenteRender) { S.pendenteRender = false; setTimeout(render, 50); } });

  // ===================================================================
  // Filtros
  // ===================================================================
  function mesesDisponiveis(lista, campo = 'data') {
    return [...new Set(lista.map(x => mesDe(x[campo])).filter(Boolean))].sort().reverse();
  }
  function filtrar(lista = S.demandas, f = S.f) {
    const b = semAcento(f.busca);
    return lista.filter(d => {
      if (f.mes !== 'todos' && mesDe(d.data) !== f.mes) return false;
      if (f.canal && d.canal !== f.canal) return false;
      if (f.tipo && (f.tipo === '__sem' ? d.tipo_id : d.tipo_id !== f.tipo)) return false;
      if (f.status && (f.status === '__abertos' ? !ABERTOS.includes(d.status) : d.status !== f.status)) return false;
      if (f.motorista && (f.motorista === '__sem' ? d.motorista_id : d.motorista_id !== f.motorista)) return false;
      if (f.gerencia && (d.gerencia || d.area || '') !== f.gerencia) return false;
      if (b) {
        const txt = semAcento([d.origem, d.destino, d.rota, d.gerencia, d.area, d.solicitante, d.observacao, nomeMot(d.motorista_id), codVei(d.veiculo_id), tipoDe(d.tipo_id)?.nome, d.status, d.canal].join(' '));
        if (!b.split(/\s+/).every(p => txt.includes(p))) return false;
      }
      return true;
    });
  }
  function opcoes(lista, val, todos = 'Todos') {
    return `<option value="">${todos}</option>` + lista.map(([v, t]) => `<option value="${esc(v)}" ${v === val ? 'selected' : ''}>${esc(t)}</option>`).join('');
  }
  function barraFiltros(extra = '') {
    const f = S.f;
    const meses = mesesDisponiveis(S.demandas);
    const ger = [...new Set(S.demandas.map(d => d.gerencia || d.area).filter(Boolean))].sort();
    return `<div class="filtros" id="filtros">
      <label>Mês<select data-f="mes"><option value="todos">Todos os meses</option>${meses.map(m => `<option value="${m}" ${m === f.mes ? 'selected' : ''}>${fmtMes(m)}</option>`).join('')}</select></label>
      <label>Canal<select data-f="canal">${opcoes(CANAIS.map(c => [c, c]), f.canal)}</select></label>
      <label>Tipo<select data-f="tipo">${opcoes([['__sem', '— Não classificado —'], ...S.tipos.map(t => [t.id, t.nome])], f.tipo)}</select></label>
      <label>Status<select data-f="status">${opcoes([['__abertos', '— Em aberto —'], ...STATUS.map(s => [s, s])], f.status)}</select></label>
      <label>Motorista<select data-f="motorista">${opcoes([['__sem', '— Sem motorista —'], ...S.motoristas.map(m => [m.id, m.nome])], f.motorista)}</select></label>
      <label>Gerência/Área<select data-f="gerencia">${opcoes(ger.map(g => [g, g]), f.gerencia, 'Todas')}</select></label>
      <label>Buscar<input type="search" data-f="busca" value="${esc(f.busca)}" placeholder="origem, destino, motivo…"></label>
      <button class="btn claro" id="limparFiltros" type="button">Limpar</button>${extra}
    </div>`;
  }
  function ligarFiltros() {
    $$('#filtros [data-f]').forEach(el => {
      const ev = el.tagName === 'INPUT' ? 'input' : 'change';
      let t; el.addEventListener(ev, () => {
        clearTimeout(t);
        t = setTimeout(() => { S.f[el.dataset.f] = el.value; S.page = 0; render(true); }, el.tagName === 'INPUT' ? 300 : 0);
      });
    });
    $('#limparFiltros')?.addEventListener('click', () => { S.f = { mes: 'todos', canal: '', tipo: '', status: '', motorista: '', gerencia: '', busca: '' }; S.page = 0; render(); });
  }

  // ===================================================================
  // Gráficos simples
  // ===================================================================
  function contar(lista, chave) {
    const m = new Map();
    lista.forEach(x => { const k = chave(x); m.set(k, (m.get(k) || 0) + 1); });
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }
  function barras(dados, { cor = '#43807A', cores = null, filtro = null, rotulo = k => k, valor = v => num(v) } = {}) {
    if (!dados.length) return '<div class="vazio">Sem registros para o filtro.</div>';
    const max = Math.max(...dados.map(d => d[1])) || 1;
    return `<div class="bars">${dados.map(([k, v]) => `<div class="bar" ${filtro ? `data-filtro="${filtro}" data-valor="${esc(k ?? '')}"` : ''} title="${esc(rotulo(k))}: ${valor(v)}">
      <span>${esc(rotulo(k))}</span><i><b style="width:${(v / max * 100).toFixed(1)}%;background:${cores ? cores(k) : cor}"></b></i><strong>${valor(v)}</strong></div>`).join('')}</div>`;
  }
  function colunasMes(lista) {
    const dados = contar(lista, d => mesDe(d.data)).sort((a, b) => a[0] < b[0] ? -1 : 1).slice(-14);
    if (!dados.length) return '<div class="vazio">Sem registros.</div>';
    const max = Math.max(...dados.map(d => d[1]));
    return `<div class="colunas">${dados.map(([m, v]) => `<div title="${fmtMes(m)}: ${v}"><small>${v}</small><b style="height:${(v / max * 100).toFixed(1)}%"></b><small>${fmtMes(m)}</small></div>`).join('')}</div>`;
  }
  function ligarBarras() {
    $$('[data-filtro]').forEach(b => b.addEventListener('click', () => {
      const f = b.dataset.filtro, v = b.dataset.valor;
      if (f === 'tipo') S.f.tipo = v || '__sem';
      else if (f === 'motorista') S.f.motorista = v || '__sem';
      else S.f[f] = v;
      S.page = 0; ir('demandas');
    }));
  }

  // ===================================================================
  // Views
  // ===================================================================
  const VIEWS = {};

  // ---------- Visão geral ----------
  VIEWS.geral = () => {
    const L = filtrar();
    const abertos = L.filter(d => ABERTOS.includes(d.status));
    const ok = L.filter(d => ['Aprovado', 'Concluído'].includes(d.status)).length;
    const rej = L.filter(d => ['Rejeitado', 'Cancelado'].includes(d.status)).length;
    const decididos = ok + rej;
    const semMot = abertos.filter(d => !d.motorista_id).length;
    const semTipo = L.filter(d => !d.tipo_id).length;
    const H = S.horas.filter(h => S.f.mes === 'todos' || mesDe(h.data) === S.f.mes);
    const totH = H.reduce((s, h) => s + Number(h.horas || 0), 0);
    const corTipo = id => tipoDe(id)?.cor || '#bbb';
    return `
      <div class="topo"><div><h1>Visão Geral</h1><p class="sub">Indicadores consolidados de todas as demandas · atualizado em tempo real</p></div></div>
      ${barraFiltros()}
      <div class="cards">
        <div class="card"><small>Demandas</small><b>${num(L.length)}</b><em>${S.f.mes === 'todos' ? 'todo o período' : fmtMes(S.f.mes)}</em></div>
        <div class="card c5"><small>Em aberto</small><b>${num(abertos.length)}</b><em>${num(semMot)} sem motorista</em></div>
        <div class="card c3"><small>Atendidas (aprovadas / concluídas)</small><b>${num(ok)}</b><em>${decididos ? num(ok / decididos * 100) + '% de aprovação' : '—'}</em></div>
        <div class="card c4"><small>Rejeitadas / canceladas</small><b>${num(rej)}</b><em>${decididos ? num(rej / decididos * 100) + '% das decididas' : '—'}</em></div>
        <div class="card c2"><small>Horas extras</small><b>${num(totH, 1)}h</b><em>${H.length} registros</em></div>
        <div class="card"><small>Sem classificação</small><b>${num(semTipo)}</b><em>clique em "Tipo" para classificar</em></div>
      </div>
      <div class="grid g3">
        <div class="painel"><h3>Por tipo de demanda <span>clique para filtrar</span></h3>${barras(contar(L, d => d.tipo_id || ''), { cores: corTipo, filtro: 'tipo', rotulo: k => tipoDe(k)?.nome || 'Não classificado' })}</div>
        <div class="painel"><h3>Por canal</h3>${barras(contar(L, d => d.canal), { cor: '#4A3041', filtro: 'canal' })}</div>
        <div class="painel"><h3>Por status</h3>${barras(contar(L, d => d.status), { cor: '#B95946', filtro: 'status' })}</div>
      </div>
      <div class="grid g3">
        <div class="painel"><h3>Por gerência / área</h3>${barras(contar(L, d => d.gerencia || d.area || 'Não informada'), { cor: '#43807A', filtro: 'gerencia' })}</div>
        <div class="painel"><h3>Por motorista</h3>${barras(contar(L, d => d.motorista_id || ''), { cor: '#B95946', filtro: 'motorista', rotulo: k => nomeMot(k) || 'Sem motorista' })}</div>
        <div class="painel"><h3>Por veículo</h3>${barras(contar(L, d => codVei(d.veiculo_id) || 'Não informado'), { cor: '#4A3041' })}</div>
      </div>
      <div class="painel"><h3>Evolução mensal <span>últimos 14 meses do filtro</span></h3>${colunasMes(L)}</div>`;
  };
  VIEWS.geral.ligar = () => { ligarFiltros(); ligarBarras(); };

  // ---------- Demandas ----------
  const COLS = [
    ['data', 'Data', d => d.data],
    ['canal', 'Canal', d => d.canal],
    ['tipo', 'Tipo', d => tipoDe(d.tipo_id)?.nome || ''],
    ['gerencia', 'Gerência / Área', d => d.gerencia || d.area || ''],
    ['trajeto', 'Trajeto', d => d.rota || [d.origem, d.destino].filter(Boolean).join(' → ')],
    ['motorista', 'Motorista', d => nomeMot(d.motorista_id)],
    ['veiculo', 'Veículo', d => codVei(d.veiculo_id)],
    ['status', 'Status', d => d.status],
    ['prioridade', 'Prioridade', d => PRIORIDADES.indexOf(d.prioridade)],
  ];
  function ordenar(L) {
    const c = COLS.find(x => x[0] === S.sort.col) || COLS[0];
    return [...L].sort((a, b) => {
      const va = c[2](a), vb = c[2](b);
      const r = typeof va === 'number' ? va - vb : String(va).localeCompare(String(vb), 'pt-BR');
      return (r || String(a.hora || '').localeCompare(String(b.hora || ''))) * S.sort.dir;
    });
  }
  VIEWS.demandas = () => {
    const L = ordenar(filtrar());
    const paginas = Math.max(1, Math.ceil(L.length / S.porPagina));
    if (S.page >= paginas) S.page = paginas - 1;
    const P = L.slice(S.page * S.porPagina, (S.page + 1) * S.porPagina);
    S._filtradas = L;
    const todosMarcados = P.length && P.every(d => S.sel.has(d.id));
    const ed = podeEditar();
    return `
      <div class="topo"><div><h1>Demandas</h1><p class="sub">POOL interno, extras e táxi em um só lugar · ${num(S.demandas.length)} registros</p></div>
        <div class="acoes">
          ${ed ? '<button class="btn verde" id="novaDemanda">＋ Nova demanda</button><button class="btn" id="importar">⬆ Importar planilha</button>' : ''}
          <button class="btn claro" id="exportar">⬇ Exportar Excel</button>
        </div></div>
      ${barraFiltros()}
      ${cardsCanais()}
      ${ed && S.sel.size ? barraLote() : ''}
      <div class="tabela"><table>
        <thead><tr>${ed ? `<th class="sel"><input type="checkbox" id="marcarPagina" ${todosMarcados ? 'checked' : ''} title="Selecionar página"></th>` : ''}
          ${COLS.map(([k, t]) => `<th data-sort="${k}">${t}${S.sort.col === k ? (S.sort.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}<th>Observação</th>${ed ? '<th></th>' : ''}</tr></thead>
        <tbody>${P.map(d => linhaDemanda(d, ed)).join('') || `<tr><td colspan="12" class="vazio">Nenhuma demanda encontrada.</td></tr>`}</tbody>
      </table></div>
      <div class="pag"><span>${num(L.length)} demandas no filtro${S.sel.size ? ` · <b>${S.sel.size} selecionadas</b>` : ''}${ed && L.length > P.length && S.sel.size < L.length ? ` · <a href="#" id="marcarTodas">selecionar todas as ${num(L.length)}</a>` : ''}</span>
        <span class="acoes"><button class="btn claro mini" id="pgAnt" ${S.page === 0 ? 'disabled' : ''}>‹ Anterior</button> página ${S.page + 1} de ${paginas} <button class="btn claro mini" id="pgProx" ${S.page >= paginas - 1 ? 'disabled' : ''}>Próxima ›</button></span></div>`;
  };
  // Totais por processo: respeitam todos os filtros (mês, tipo, status…) menos o próprio canal
  function cardsCanais() {
    const base = filtrar(S.demandas, { ...S.f, canal: '' });
    const per = S.f.mes === 'todos' ? 'todo o período' : fmtMes(S.f.mes);
    const pct = n => base.length ? num(n / base.length * 100) + '% do total' : '—';
    const item = (canal, titulo, n, cls) => `<div class="card ${cls} card-canal ${S.f.canal === canal ? 'ativo' : ''}" data-canal="${esc(canal)}" title="Clique para filtrar">
      <small>${titulo}</small><b>${num(n)}</b><em>${canal ? pct(n) : per}</em></div>`;
    return `<div class="cards">
      ${item('', 'Total dos três processos', base.length, 'c3')}
      ${CANAIS.map((c, i) => item(c, c, base.filter(d => d.canal === c).length, ['', 'c2', 'c4'][i])).join('')}
    </div>`;
  }
  function linhaDemanda(d, ed) {
    const t = tipoDe(d.tipo_id);
    const traj = d.rota || [d.origem, d.destino].filter(Boolean).join(' → ');
    return `<tr data-id="${d.id}" class="${S.sel.has(d.id) ? 'marcada' : ''}">
      ${ed ? `<td class="sel"><input type="checkbox" class="marca" ${S.sel.has(d.id) ? 'checked' : ''}></td>` : ''}
      <td>${fmtData(d.data)}${d.hora ? `<br><small>${d.hora.slice(0, 5)}${d.hora_fim ? '–' + d.hora_fim.slice(0, 5) : ''}</small>` : ''}</td>
      <td>${esc(d.canal)}</td>
      <td>${t ? `<span class="tipo-dot" style="background:${esc(t.cor)}"></span>${esc(t.nome)}` : '<span class="tag">Não classificado</span>'}</td>
      <td>${esc(d.gerencia || d.area || '')}</td>
      <td class="quebra">${esc(traj)}${d.solicitante ? `<br><small>👤 ${esc(d.solicitante)}${d.vinculo ? ' · ' + d.vinculo : ''}</small>` : ''}</td>
      <td>${esc(primeiroNome(nomeMot(d.motorista_id))) || '<span class="tag st-Pendente">sem motorista</span>'}</td>
      <td>${esc(codVei(d.veiculo_id))}</td>
      <td><span class="tag st-${slug(d.status)}">${esc(d.status)}</span></td>
      <td>${d.prioridade !== 'Normal' ? `<span class="tag pri-${d.prioridade}">${d.prioridade}</span>` : '<small>Normal</small>'}</td>
      <td class="quebra">${esc(d.observacao || '')}</td>
      ${ed ? `<td><div class="mini-acoes"><button class="btn claro mini" data-editar="${d.id}" title="Editar">✎</button><button class="btn claro mini" data-excluir="${d.id}" title="Excluir">🗑</button></div></td>` : ''}
    </tr>`;
  }
  function barraLote() {
    return `<div class="barra-lote"><b>${S.sel.size} selecionada(s):</b>
      <select id="loteTipo"><option value="">Classificar tipo…</option><option value="__limpar">— remover tipo —</option>${S.tipos.filter(t => t.ativo).map(t => `<option value="${t.id}">${esc(t.nome)}</option>`).join('')}</select>
      <select id="loteStatus"><option value="">Mudar status…</option>${STATUS.map(s => `<option>${s}</option>`).join('')}</select>
      <select id="loteMot"><option value="">Atribuir motorista…</option><option value="__limpar">— sem motorista —</option>${S.motoristas.filter(m => m.ativo).map(m => `<option value="${m.id}">${esc(m.nome)}</option>`).join('')}</select>
      <select id="loteVei"><option value="">Atribuir veículo…</option><option value="__limpar">— sem veículo —</option>${S.veiculos.filter(v => v.ativo).map(v => `<option value="${v.id}">${esc(v.codigo)}</option>`).join('')}</select>
      <select id="lotePri"><option value="">Prioridade…</option>${PRIORIDADES.map(p => `<option>${p}</option>`).join('')}</select>
      <button class="btn verde mini" id="loteAplicar">Aplicar</button>
      <button class="btn vermelho mini" id="loteExcluir">Excluir</button>
      <button class="btn fantasma mini" id="loteLimpar">Limpar seleção</button></div>`;
  }
  VIEWS.demandas.ligar = () => {
    ligarFiltros();
    $$('.card-canal').forEach(c => c.addEventListener('click', () => { S.f.canal = c.dataset.canal; S.page = 0; render(true); }));
    $('#novaDemanda')?.addEventListener('click', () => formDemanda());
    $('#importar')?.addEventListener('click', abrirImportacao);
    $('#exportar').addEventListener('click', () => exportarDemandas(S._filtradas));
    $$('th[data-sort]').forEach(th => th.addEventListener('click', () => {
      const c = th.dataset.sort; S.sort = { col: c, dir: S.sort.col === c ? -S.sort.dir : (c === 'data' ? -1 : 1) }; render(true);
    }));
    $('#pgAnt')?.addEventListener('click', () => { S.page--; render(true); });
    $('#pgProx')?.addEventListener('click', () => { S.page++; render(true); });
    $$('[data-editar]').forEach(b => b.addEventListener('click', () => formDemanda(byId('demandas', b.dataset.editar))));
    $$('[data-excluir]').forEach(b => b.addEventListener('click', () => excluirDemandas([b.dataset.excluir])));
    $$('tbody tr[data-id]').forEach(tr => tr.addEventListener('dblclick', e => { if (podeEditar() && !e.target.closest('button,input')) formDemanda(byId('demandas', tr.dataset.id)); }));
    $$('.marca').forEach(c => c.addEventListener('change', () => { const id = c.closest('tr').dataset.id; c.checked ? S.sel.add(id) : S.sel.delete(id); render(true); }));
    $('#marcarPagina')?.addEventListener('change', e => {
      $$('tbody tr[data-id]').forEach(tr => e.target.checked ? S.sel.add(tr.dataset.id) : S.sel.delete(tr.dataset.id)); render(true);
    });
    $('#marcarTodas')?.addEventListener('click', e => { e.preventDefault(); S._filtradas.forEach(d => S.sel.add(d.id)); render(true); });
    $('#loteLimpar')?.addEventListener('click', () => { S.sel.clear(); render(true); });
    $('#loteExcluir')?.addEventListener('click', () => excluirDemandas([...S.sel]));
    $('#loteAplicar')?.addEventListener('click', aplicarLote);
  };

  async function aplicarLote() {
    const patch = {};
    const v = id => $(id).value;
    if (v('#loteTipo')) patch.tipo_id = v('#loteTipo') === '__limpar' ? null : v('#loteTipo');
    if (v('#loteStatus')) patch.status = v('#loteStatus');
    if (v('#loteMot')) patch.motorista_id = v('#loteMot') === '__limpar' ? null : v('#loteMot');
    if (v('#loteVei')) patch.veiculo_id = v('#loteVei') === '__limpar' ? null : v('#loteVei');
    if (v('#lotePri')) patch.prioridade = v('#lotePri');
    if (!Object.keys(patch).length) return toast('Escolha ao menos uma alteração.');
    const ids = [...S.sel];
    try {
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await sb.from('demandas').update(patch).in('id', ids.slice(i, i + 200)).select();
        if (error) throw error;
        data.forEach(r => aplicar('demandas', 'UPDATE', r));
      }
      toast(`${ids.length} demanda(s) atualizada(s).`, 'ok');
      S.sel.clear(); render(true);
    } catch (e) { erro(e, 'Atualização em lote'); }
  }
  async function excluirDemandas(ids) {
    if (!ids.length) return;
    if (!confirm(`Excluir ${ids.length} demanda(s)? Esta ação não pode ser desfeita.`)) return;
    try {
      for (let i = 0; i < ids.length; i += 200) {
        const parte = ids.slice(i, i + 200);
        const { error } = await sb.from('demandas').delete().in('id', parte);
        if (error) throw error;
        parte.forEach(id => aplicar('demandas', 'DELETE', null, { id }));
      }
      toast('Demanda(s) excluída(s).', 'ok'); render(true);
    } catch (e) { erro(e, 'Excluir'); }
  }

  // ---------- Distribuição ----------
  VIEWS.distribuicao = () => {
    const D = S.dist;
    const motoristas = S.motoristas.filter(m => m.ativo && !/analista/i.test(m.funcao || ''));
    const limite = new Date(D.data + 'T12:00:00'); limite.setDate(limite.getDate() - 7);
    const desde = limite.toISOString().slice(0, 10);
    const L = S.demandas.filter(d => {
      if (['Rejeitado', 'Cancelado'].includes(d.status)) return false;
      if (D.canal && d.canal !== D.canal) return false;
      if (d.data === D.data) return true;
      // pendências dos 7 dias anteriores que ainda não foram atendidas
      return D.atrasadas && d.data < D.data && d.data >= desde && [...ABERTOS, 'Aprovado'].includes(d.status);
    });
    const grupos = { '': [] }; motoristas.forEach(m => grupos[m.id] = []);
    L.forEach(d => { (grupos[d.motorista_id] ?? (grupos[d.motorista_id || ''] = grupos[''])).push(d); });
    const max = Math.max(1, ...motoristas.map(m => grupos[m.id].length));
    const ed = podeEditar();
    const col = (id, titulo, sub, lista, extra = '') => `<div class="coluna ${id ? '' : 'sem'}" data-mot="${id}">
      <header><span>${titulo}<br><small>${sub}</small></span><b>${lista.length}</b></header>
      ${id ? `<div class="carga"><b style="width:${lista.length / max * 100}%"></b></div>` : ''}${extra}
      <div class="lista">${lista.sort((a, b) => (a.data + (a.hora || '')).localeCompare(b.data + (b.hora || ''))).map(cartao).join('') || '<div class="vazio" style="text-align:center">—</div>'}</div></div>`;
    function cartao(d) {
      const t = tipoDe(d.tipo_id);
      return `<div class="cartao" draggable="${ed}" data-id="${d.id}" style="border-left-color:${t?.cor || '#bbb'}">
        <div class="l1"><span>${d.hora ? d.hora.slice(0, 5) + ' · ' : ''}${esc(t?.nome || 'Não classificado')}</span><span>${d.data !== S.dist.data ? '⚠ ' + fmtData(d.data).slice(0, 5) : ''}</span></div>
        <div class="l2">${esc(d.rota || [d.origem, d.destino].filter(Boolean).join(' → ') || '—')}</div>
        <div class="l3"><span class="tag">${esc(d.canal)}</span>${d.gerencia || d.area ? `<span class="tag">${esc(d.gerencia || d.area)}</span>` : ''}<span class="tag st-${slug(d.status)}">${esc(d.status)}</span>${d.prioridade !== 'Normal' ? `<span class="tag pri-${d.prioridade}">${d.prioridade}</span>` : ''}${d.veiculo_id ? `<span class="tag">🚗 ${esc(codVei(d.veiculo_id))}</span>` : ''}</div></div>`;
    }
    return `
      <div class="topo"><div><h1>Distribuição de demandas</h1><p class="sub">Arraste os cartões para dividir as demandas entre os motoristas · as mudanças aparecem para todos na hora</p></div>
        <div class="acoes">${ed ? '<button class="btn verde" id="autoDistribuir">⚡ Distribuir automaticamente</button><button class="btn" id="novaDist">＋ Nova demanda</button>' : ''}</div></div>
      <div class="filtros">
        <label>Dia<input type="date" id="distData" value="${D.data}"></label>
        <label>Canal<select id="distCanal">${opcoes(CANAIS.map(c => [c, c]), D.canal)}</select></label>
        <label style="flex-direction:row;align-items:center;gap:6px;text-transform:none"><input type="checkbox" id="distAtrasadas" ${D.atrasadas ? 'checked' : ''} style="min-width:0"> incluir pendências dos 7 dias anteriores</label>
        <button class="btn claro" id="distHoje">Hoje</button>
      </div>
      <div class="kanban" id="kanban">
        ${col('', 'Sem motorista', 'aguardando divisão', grupos[''])}
        ${motoristas.map(m => col(m.id, esc(primeiroNome(m.nome)), esc(m.area_atuacao || m.funcao || ''), grupos[m.id])).join('')}
      </div>`;
  };
  VIEWS.distribuicao.ligar = () => {
    $('#distData').addEventListener('change', e => { S.dist.data = e.target.value || hojeISO(); render(); });
    $('#distCanal').addEventListener('change', e => { S.dist.canal = e.target.value; render(); });
    $('#distAtrasadas').addEventListener('change', e => { S.dist.atrasadas = e.target.checked; render(); });
    $('#distHoje').addEventListener('click', () => { S.dist.data = hojeISO(); render(); });
    $('#novaDist')?.addEventListener('click', () => formDemanda({ data: S.dist.data, canal: S.dist.canal || 'POOL Interno', status: 'Pendente', prioridade: 'Normal' }));
    $('#autoDistribuir')?.addEventListener('click', autoDistribuir);
    $$('.cartao').forEach(c => {
      c.addEventListener('click', () => podeEditar() && formDemanda(byId('demandas', c.dataset.id)));
      c.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', c.dataset.id); e.dataTransfer.effectAllowed = 'move'; });
    });
    $$('.coluna').forEach(col => {
      col.addEventListener('dragover', e => { e.preventDefault(); col.classList.add('alvo'); });
      col.addEventListener('dragleave', () => col.classList.remove('alvo'));
      col.addEventListener('drop', async e => {
        e.preventDefault(); col.classList.remove('alvo');
        const id = e.dataTransfer.getData('text/plain'), mot = col.dataset.mot || null;
        const d = byId('demandas', id); if (!d || d.motorista_id === mot) return;
        await salvarDemanda({ id, motorista_id: mot, status: mot && d.status === 'Pendente' ? 'Em andamento' : d.status }, true);
      });
    });
  };
  async function autoDistribuir() {
    const motoristas = S.motoristas.filter(m => m.ativo && !/analista/i.test(m.funcao || ''));
    if (!motoristas.length) return toast('Nenhum motorista ativo cadastrado.');
    const cartoes = $$('.coluna[data-mot=""] .cartao').map(c => byId('demandas', c.dataset.id)).filter(Boolean);
    if (!cartoes.length) return toast('Não há demandas sem motorista neste dia.');
    const carga = new Map(motoristas.map(m => [m.id, S.demandas.filter(d => d.motorista_id === m.id && d.data === S.dist.data && !['Rejeitado', 'Cancelado'].includes(d.status)).length]));
    const plano = cartoes.map(d => {
      const alvo = [...carga.entries()].sort((a, b) => a[1] - b[1])[0][0];
      carga.set(alvo, carga.get(alvo) + 1);
      return [d, alvo];
    });
    const resumo = motoristas.map(m => `${primeiroNome(m.nome)}: +${plano.filter(p => p[1] === m.id).length}`).filter(s => !s.endsWith('+0')).join('\n');
    if (!confirm(`Distribuir ${plano.length} demanda(s) equilibrando a carga do dia?\n\n${resumo}`)) return;
    let n = 0;
    for (const [d, mot] of plano) { if (await salvarDemanda({ id: d.id, motorista_id: mot, status: d.status === 'Pendente' ? 'Em andamento' : d.status }, true, true)) n++; }
    toast(`${n} demanda(s) distribuída(s).`, 'ok'); render();
  }

  // ---------- Horas extras ----------
  VIEWS.horas = () => {
    const F = S.he;
    const meses = mesesDisponiveis(S.horas);
    const L = S.horas.filter(h => (F.mes === 'todos' || mesDe(h.data) === F.mes) && (!F.motorista || h.motorista_id === F.motorista))
      .sort((a, b) => b.data.localeCompare(a.data) || nomeMot(a.motorista_id).localeCompare(nomeMot(b.motorista_id)));
    const tot = L.reduce((s, h) => s + Number(h.horas || 0), 0);
    const pessoas = new Map(); L.forEach(h => pessoas.set(h.motorista_id, (pessoas.get(h.motorista_id) || 0) + Number(h.horas || 0)));
    const ed = podeEditar();
    S._heFiltradas = L;
    return `
      <div class="topo"><div><h1>Horas extras</h1><p class="sub">Planejamento e controle de horas extras da equipe</p></div>
        <div class="acoes">${ed ? '<button class="btn verde" id="novaHE">＋ Lançar horas</button>' : ''}<button class="btn claro" id="exportarHE">⬇ Exportar Excel</button></div></div>
      <div class="filtros">
        <label>Mês<select id="heMes"><option value="todos">Todos os meses</option>${meses.map(m => `<option value="${m}" ${m === F.mes ? 'selected' : ''}>${fmtMes(m)}</option>`).join('')}</select></label>
        <label>Motorista<select id="heMot">${opcoes(S.motoristas.map(m => [m.id, m.nome]), F.motorista)}</select></label>
      </div>
      <div class="cards">
        <div class="card c4"><small>Horas extras</small><b>${num(tot, 1)}h</b><em>total no filtro</em></div>
        <div class="card"><small>Registros</small><b>${L.length}</b><em>lançamentos</em></div>
        <div class="card c3"><small>Colaboradores</small><b>${pessoas.size}</b><em>com horas no período</em></div>
        <div class="card c2"><small>Média</small><b>${num(L.length ? tot / L.length : 0, 1)}h</b><em>por registro</em></div>
      </div>
      <div class="grid g2">
        <div class="painel"><h3>Horas por colaborador</h3>${barras([...pessoas.entries()].sort((a, b) => b[1] - a[1]), { cor: '#B95946', rotulo: k => nomeMot(k) || '—', valor: v => num(v, 1) + 'h' })}</div>
        <div class="painel"><h3>Horas por mês</h3>${barras(mesesDisponiveis(L).map(m => [m, L.filter(h => mesDe(h.data) === m).reduce((s, h) => s + Number(h.horas), 0)]), { cor: '#43807A', rotulo: fmtMes, valor: v => num(v, 1) + 'h' })}</div>
      </div>
      <div class="tabela"><table><thead><tr><th>Colaborador</th><th>Data</th><th>Horas</th><th>Motivo</th>${ed ? '<th></th>' : ''}</tr></thead>
        <tbody>${L.map(h => `<tr><td>${esc(nomeMot(h.motorista_id))}</td><td>${fmtData(h.data)}</td><td><b>${num(h.horas, 2)}</b></td><td class="quebra">${esc(h.motivo || '')}</td>
          ${ed ? `<td><div class="mini-acoes"><button class="btn claro mini" data-he="${h.id}">✎</button><button class="btn claro mini" data-heexc="${h.id}">🗑</button></div></td>` : ''}</tr>`).join('') || '<tr><td colspan="5" class="vazio">Nenhum registro.</td></tr>'}</tbody></table></div>`;
  };
  VIEWS.horas.ligar = () => {
    $('#heMes').addEventListener('change', e => { S.he.mes = e.target.value; render(); });
    $('#heMot').addEventListener('change', e => { S.he.motorista = e.target.value; render(); });
    $('#novaHE')?.addEventListener('click', () => formHE());
    $('#exportarHE').addEventListener('click', () => exportar(S._heFiltradas.map(h => ({ Colaborador: nomeMot(h.motorista_id), Data: fmtData(h.data), Horas: Number(h.horas), Motivo: h.motivo || '' })), 'horas-extras'));
    $$('[data-he]').forEach(b => b.addEventListener('click', () => formHE(byId('horas', b.dataset.he))));
    $$('[data-heexc]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm('Excluir este lançamento de horas extras?')) return;
      const { error } = await sb.from('horas_extras').delete().eq('id', b.dataset.heexc);
      if (error) return erro(error, 'Excluir');
      aplicar('horas_extras', 'DELETE', null, { id: b.dataset.heexc }); toast('Lançamento excluído.', 'ok'); render();
    }));
  };

  // ---------- Equipe ----------
  VIEWS.equipe = () => {
    const mesAtual = hojeISO().slice(0, 7);
    const cards = [...S.motoristas].sort((a, b) => (b.ativo - a.ativo) || a.nome.localeCompare(b.nome)).map(m => {
      const minhas = S.demandas.filter(d => d.motorista_id === m.id);
      const he = S.horas.filter(h => h.motorista_id === m.id).reduce((s, h) => s + Number(h.horas), 0);
      const linhas = [['Matrícula', m.matricula], ['Admissão', fmtData(m.admissao)], ['Área de atuação', m.area_atuacao], ['CNH', m.cnh],
        ['1ª habilitação', fmtData(m.primeira_habilitacao)], ['Liberação p/ dirigir', m.liberacao_dirigir], ['Tempo no POOL', m.inicio_pool], ['Escolaridade', m.escolaridade],
        ['Atendimentos', `${num(minhas.length)} (${num(minhas.filter(d => mesDe(d.data) === mesAtual).length)} no mês)`], ['Horas extras', num(he, 1) + 'h']].filter(l => l[1]);
      return `<article class="pessoa ${m.ativo ? '' : 'inativo'}">
        <div class="foto">${m.foto ? `<img src="${esc(m.foto)}" alt="Foto de ${esc(m.nome)}">` : iniciais(m.nome)}</div>
        <div class="info"><h3>${esc(m.nome)}</h3><div class="papel">${esc(m.funcao || '')}${m.ativo ? '' : ' · inativo'}</div>
          <dl>${linhas.map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join('')}</dl>
          ${m.treinamentos ? `<div style="margin-top:8px;font-size:11px;color:var(--suave)"><b>Treinamentos:</b> ${esc(m.treinamentos)}</div>` : ''}
          ${ehAdmin() ? `<div class="rodape-p"><button class="btn claro mini" data-mot="${m.id}">✎ Editar</button></div>` : ''}
        </div></article>`;
    }).join('');
    return `<div class="topo"><div><h1>Equipe do processo</h1><p class="sub">Cadastro dos colaboradores do POOL · ${S.motoristas.filter(m => m.ativo).length} ativos</p></div>
      <div class="acoes">${ehAdmin() ? '<button class="btn verde" id="novoMot">＋ Novo colaborador</button>' : ''}</div></div>
      <div class="equipe">${cards || '<div class="vazio">Nenhum colaborador cadastrado.</div>'}</div>`;
  };
  VIEWS.equipe.ligar = () => {
    $('#novoMot')?.addEventListener('click', () => formMotorista());
    $$('[data-mot]').forEach(b => b.addEventListener('click', () => formMotorista(byId('motoristas', b.dataset.mot))));
  };

  // ---------- Cadastros ----------
  VIEWS.cadastros = () => {
    const adm = ehAdmin();
    const uso = (campo, id) => S.demandas.filter(d => d[campo] === id).length;
    return `<div class="topo"><div><h1>Cadastros</h1><p class="sub">Tipos de demanda, veículos e usuários${adm ? '' : ' · somente administradores podem alterar'}</p></div></div>
      <div class="grid g2">
        <div class="painel"><h3>Tipos de demanda ${adm ? '<button class="btn verde mini" id="novoTipo">＋ Novo tipo</button>' : ''}</h3>
          <div class="tabela"><table><thead><tr><th>Tipo</th><th>Uso</th><th>Situação</th>${adm ? '<th></th>' : ''}</tr></thead><tbody>
          ${S.tipos.map(t => `<tr><td><span class="tipo-dot" style="background:${esc(t.cor)}"></span>${esc(t.nome)}${t.descricao ? `<br><small>${esc(t.descricao)}</small>` : ''}</td><td>${num(uso('tipo_id', t.id))}</td><td>${t.ativo ? 'Ativo' : 'Inativo'}</td>
            ${adm ? `<td><button class="btn claro mini" data-tipo="${t.id}">✎</button></td>` : ''}</tr>`).join('')}</tbody></table></div></div>
        <div class="painel"><h3>Veículos ${adm ? '<button class="btn verde mini" id="novoVei">＋ Novo veículo</button>' : ''}</h3>
          <div class="tabela"><table><thead><tr><th>Código</th><th>Categoria</th><th>Placa / modelo</th><th>Uso</th><th>Situação</th>${adm ? '<th></th>' : ''}</tr></thead><tbody>
          ${S.veiculos.map(v => `<tr><td><b>${esc(v.codigo)}</b></td><td>${esc(v.categoria)}</td><td>${esc([v.placa, v.modelo].filter(Boolean).join(' · '))}</td><td>${num(uso('veiculo_id', v.id))}</td><td>${v.ativo ? 'Ativo' : 'Inativo'}</td>
            ${adm ? `<td><button class="btn claro mini" data-vei="${v.id}">✎</button></td>` : ''}</tr>`).join('')}</tbody></table></div></div>
      </div>
      ${SEM_LOGIN ? '' : `<div class="painel"><h3>Usuários com acesso</h3>
        <div class="aviso">Para dar acesso a alguém: no Supabase, abra <b>Authentication → Users → Add user</b> e cadastre e-mail e senha. A pessoa entra como <b>Editor</b>; aqui você pode mudar o nível.</div>
        <div class="tabela"><table><thead><tr><th>E-mail</th><th>Nome</th><th>Nível</th></tr></thead><tbody>
        ${S.perfis.map(p => `<tr><td>${esc(p.email)}</td><td>${esc(p.nome || '')}</td><td>${adm && p.id !== S.user.id
          ? `<select data-papel="${p.id}">${['admin', 'editor', 'leitor'].map(r => `<option value="${r}" ${r === p.papel ? 'selected' : ''}>${{ admin: 'Administrador', editor: 'Editor', leitor: 'Somente leitura' }[r]}</option>`).join('')}</select>`
          : esc({ admin: 'Administrador', editor: 'Editor', leitor: 'Somente leitura' }[p.papel])}</td></tr>`).join('')}</tbody></table></div></div>`}`;
  };
  VIEWS.cadastros.ligar = () => {
    $('#novoTipo')?.addEventListener('click', () => formTipo());
    $('#novoVei')?.addEventListener('click', () => formVeiculo());
    $$('[data-tipo]').forEach(b => b.addEventListener('click', () => formTipo(byId('tipos', b.dataset.tipo))));
    $$('[data-vei]').forEach(b => b.addEventListener('click', () => formVeiculo(byId('veiculos', b.dataset.vei))));
    $$('[data-papel]').forEach(s => s.addEventListener('change', async () => {
      const { data, error } = await sb.from('perfis').update({ papel: s.value }).eq('id', s.dataset.papel).select();
      if (error) return erro(error, 'Alterar nível');
      data.forEach(r => aplicar('perfis', 'UPDATE', r)); toast('Nível de acesso atualizado.', 'ok');
    }));
  };

  // ---------- Contrato e segurança ----------
  const COMPROMISSOS = [
    ['Segurança', 'Operação segura em todas as condições.', 'Priorizar segurança nas atividades e deslocamentos.'],
    ['Segurança nas viagens', 'Prioridade máxima em todas as viagens.', 'Garantir condução segura e atendimento às regras operacionais.'],
    ['Pontualidade', 'Cumprimento rigoroso de horários.', 'Atender às programações e horários definidos.'],
    ['Conforto', 'Veículos no padrão 5S.', 'Proporcionar melhores condições aos passageiros.'],
    ['Sustentabilidade', 'Práticas responsáveis e redução de impactos.', 'Buscar uso responsável dos recursos e redução de impactos.'],
    ['Eficiência', 'Otimização de rotas e recursos.', 'Reduzir tempos improdutivos e utilizar os recursos de forma eficiente.'],
    ['Transparência', 'Comunicação clara e evidências das ações.', 'Manter informações e registros que permitam acompanhamento da operação.'],
    ['Melhoria contínua', 'Busca constante pela melhoria da operação e experiência.', 'Identificar oportunidades e implementar melhorias.'],
  ];
  VIEWS.contrato = () => {
    const frota = S.veiculos.filter(v => v.ativo && ['POOL', 'Táxi'].includes(v.categoria));
    const ativos = S.motoristas.filter(m => m.ativo);
    const mot = ativos.filter(m => !/analista/i.test(m.funcao || ''));
    return `<div class="topo"><div><h1>Contrato e segurança</h1><p class="sub">Central de Transportes MPSA · estrutura, recursos e compromissos</p></div></div>
      <div class="cards">
        <div class="card"><small>Frota contratada</small><b>${frota.length}</b><em>${frota.filter(v => v.categoria === 'POOL').length} POOL + ${frota.filter(v => v.categoria === 'Táxi').length} Táxi</em></div>
        <div class="card c3"><small>Motoristas ativos</small><b>${mot.length}</b><em>internos e externos</em></div>
        <div class="card c2"><small>Vigência</small><b>5 anos</b><em>conforme contrato</em></div>
        <div class="card c4"><small>Equipe direta</small><b>${ativos.length}</b><em>profissionais</em></div>
      </div>
      <div class="painel"><h3>Equipe e estrutura</h3><div class="tabela"><table><thead><tr><th>Nome</th><th>Função</th><th>Área</th><th>CNH</th><th>Tempo no POOL</th><th>Treinamentos</th></tr></thead><tbody>
        ${ativos.map(m => `<tr><td>${esc(m.nome)}</td><td>${esc(m.funcao || '')}</td><td>${esc(m.area_atuacao || '')}</td><td>${esc(m.cnh || '')}</td><td>${esc(m.inicio_pool || '')}</td><td class="quebra">${esc(m.treinamentos || '')}</td></tr>`).join('')}
      </tbody></table></div></div>
      <div class="painel"><h3>Compromissos operacionais</h3><div class="tabela"><table><thead><tr><th>Compromisso</th><th>Diretriz</th><th>Aplicação na operação</th></tr></thead><tbody>
        ${COMPROMISSOS.map(c => `<tr>${c.map(x => `<td class="quebra">${esc(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`;
  };

  // ===================================================================
  // Modais / formulários
  // ===================================================================
  function modal(titulo, corpo, { salvar, excluir, largura } = {}) {
    const m = $('#modal');
    m.innerHTML = `<div class="caixa" ${largura ? `style="width:min(${largura}px,100%)"` : ''}><header><h2>${titulo}</h2><button class="x" data-fechar>×</button></header>
      <div class="corpo">${corpo}</div>
      <footer>${excluir ? '<button class="btn vermelho" data-excluir style="margin-right:auto">Excluir</button>' : ''}<button class="btn claro" data-fechar>Cancelar</button>${salvar ? '<button class="btn verde" data-salvar>Salvar</button>' : ''}</footer></div>`;
    m.classList.remove('hidden');
    const fechar = () => { m.classList.add('hidden'); m.innerHTML = ''; document.removeEventListener('keydown', esc_); };
    const esc_ = e => { if (e.key === 'Escape') fechar(); };
    document.addEventListener('keydown', esc_);
    $$('[data-fechar]', m).forEach(b => b.addEventListener('click', fechar));
    m.onclick = e => { if (e.target === m) fechar(); };
    if (salvar) $('[data-salvar]', m).addEventListener('click', async () => {
      const b = $('[data-salvar]', m); b.disabled = true;
      try { if (await salvar(m) !== false) fechar(); } finally { b.disabled = false; }
    });
    if (excluir) $('[data-excluir]', m).addEventListener('click', async () => { if (await excluir() !== false) fechar(); });
    setTimeout(() => $('input,select,textarea', $('.corpo', m))?.focus(), 30);
    return m;
  }
  const lerForm = m => Object.fromEntries($$('[name]', m).map(el => [el.name, el.type === 'checkbox' ? el.checked : (el.value.trim() === '' ? null : el.value.trim())]));
  const sel = (name, lista, val, vazio) => `<select name="${name}">${vazio !== undefined ? `<option value="">${vazio}</option>` : ''}${lista.map(([v, t]) => `<option value="${esc(v)}" ${v === val ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  const lista = (id, vals) => `<datalist id="${id}">${[...new Set(vals.filter(Boolean))].sort().map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;

  async function salvarDemanda(dados, silencioso = false, semRender = false) {
    try {
      const { id, ...rest } = dados;
      const q = id ? sb.from('demandas').update(rest).eq('id', id) : sb.from('demandas').insert(rest);
      const { data, error } = await q.select();
      if (error) throw error;
      data.forEach(r => aplicar('demandas', id ? 'UPDATE' : 'INSERT', r));
      if (!silencioso) toast(id ? 'Demanda atualizada.' : 'Demanda criada.', 'ok');
      if (!semRender) render(true);
      return true;
    } catch (e) { erro(e, 'Salvar demanda'); return false; }
  }
  function formDemanda(d = {}) {
    const novo = !d.id;
    d = { data: hojeISO(), canal: 'POOL Interno', status: 'Pendente', prioridade: 'Normal', ...d };
    const corpo = `<div class="form">
      <label>Data<input type="date" name="data" value="${esc(d.data)}" required></label>
      <label>Saída / chegada<span style="display:flex;gap:6px"><input type="time" name="hora" value="${esc((d.hora || '').slice(0, 5))}" style="flex:1"><input type="time" name="hora_fim" value="${esc((d.hora_fim || '').slice(0, 5))}" style="flex:1"></span></label>
      <label>Canal${sel('canal', CANAIS.map(c => [c, c]), d.canal)}</label>
      <label>Tipo de demanda${sel('tipo_id', S.tipos.filter(t => t.ativo || t.id === d.tipo_id).map(t => [t.id, t.nome]), d.tipo_id, '— não classificado —')}</label>
      <label>Status${sel('status', STATUS.map(s => [s, s]), d.status)}</label>
      <label>Prioridade${sel('prioridade', PRIORIDADES.map(p => [p, p]), d.prioridade)}</label>
      <label>Gerência solicitante<input name="gerencia" list="dlGer" value="${esc(d.gerencia || '')}" placeholder="ex.: GEADM"></label>
      <label>Área atendida<input name="area" list="dlArea" value="${esc(d.area || '')}" placeholder="ex.: GAINF"></label>
      <label>Passageiro / cliente<span style="display:flex;gap:6px"><input name="solicitante" value="${esc(d.solicitante || '')}" style="flex:2">${sel('vinculo', [['Hydro', 'Hydro'], ['Terceiro', 'Terceiro']], d.vinculo, '—').replace('<select', '<select style="flex:1"')}</span></label>
      <label>Rota (viagens externas)<input name="rota" list="dlRota" value="${esc(d.rota || '')}" placeholder="ex.: Paragominas x Belém"></label>
      <label>Origem<input name="origem" list="dlLocal" value="${esc(d.origem || '')}"></label>
      <label>Destino<input name="destino" list="dlLocal" value="${esc(d.destino || '')}"></label>
      <label>Motorista${sel('motorista_id', S.motoristas.filter(m => m.ativo || m.id === d.motorista_id).map(m => [m.id, m.nome]), d.motorista_id, '— sem motorista —')}</label>
      <label>Veículo${sel('veiculo_id', S.veiculos.filter(v => v.ativo || v.id === d.veiculo_id).map(v => [v.id, v.codigo + ' · ' + v.categoria]), d.veiculo_id, '— sem veículo —')}</label>
      <label class="full">Observação / motivo<textarea name="observacao">${esc(d.observacao || '')}</textarea></label>
      ${lista('dlGer', S.demandas.map(x => x.gerencia))}${lista('dlArea', S.demandas.map(x => x.area))}${lista('dlRota', S.demandas.map(x => x.rota))}${lista('dlLocal', S.demandas.flatMap(x => [x.origem, x.destino]))}
    </div>${!novo && d.updated_at ? `<p style="font-size:11px;color:var(--suave);margin:12px 0 0">Última alteração: ${new Date(d.updated_at).toLocaleString('pt-BR')}</p>` : ''}`;
    modal(novo ? 'Nova demanda' : 'Editar demanda', corpo, {
      salvar: async m => {
        const v = lerForm(m);
        if (!v.data) { toast('Informe a data.', 'erro'); return false; }
        if (v.gerencia) v.gerencia = v.gerencia.toUpperCase();
        if (v.area) v.area = v.area.toUpperCase();
        return salvarDemanda(novo ? v : { id: d.id, ...v });
      },
      excluir: novo ? null : async () => { await excluirDemandas([d.id]); }
    });
  }

  function formHE(h = {}) {
    const novo = !h.id;
    const corpo = `<div class="form">
      <label class="full">Colaborador${sel('motorista_id', S.motoristas.filter(m => m.ativo || m.id === h.motorista_id).map(m => [m.id, m.nome]), h.motorista_id, '— selecione —')}</label>
      <label>Data<input type="date" name="data" value="${esc(h.data || hojeISO())}"></label>
      <label>Horas<input type="number" name="horas" min="0" max="24" step="0.01" value="${esc(h.horas ?? '')}" placeholder="ex.: 1,5"></label>
      <label class="full">Motivo<textarea name="motivo">${esc(h.motivo || '')}</textarea></label></div>`;
    modal(novo ? 'Lançar horas extras' : 'Editar horas extras', corpo, {
      salvar: async m => {
        const v = lerForm(m);
        if (!v.motorista_id || !v.data || v.horas == null) { toast('Preencha colaborador, data e horas.', 'erro'); return false; }
        v.horas = Number(String(v.horas).replace(',', '.'));
        const q = novo ? sb.from('horas_extras').insert(v) : sb.from('horas_extras').update(v).eq('id', h.id);
        const { data, error } = await q.select();
        if (error) { erro(error, 'Salvar horas'); return false; }
        data.forEach(r => aplicar('horas_extras', novo ? 'INSERT' : 'UPDATE', r)); toast('Horas salvas.', 'ok'); render();
      }
    });
  }

  async function reduzirFoto(arquivo) {
    const url = URL.createObjectURL(arquivo);
    try {
      const img = await new Promise((ok, falha) => { const i = new Image(); i.onload = () => ok(i); i.onerror = falha; i.src = url; });
      const esc_ = Math.min(1, 360 / img.width, 450 / img.height);
      const c = document.createElement('canvas'); c.width = Math.round(img.width * esc_); c.height = Math.round(img.height * esc_);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL('image/jpeg', 0.78);
    } finally { URL.revokeObjectURL(url); }
  }
  function formMotorista(m = { ativo: true, funcao: 'Motorista II' }) {
    const novo = !m.id;
    let foto = m.foto || null;
    const corpo = `<div class="form">
      <div class="full" style="display:flex;gap:14px;align-items:center">
        <div id="fotoPrev" style="width:90px;height:110px;border-radius:10px;background:#e8e0d9;overflow:hidden;display:flex;align-items:center;justify-content:center;font-weight:800;color:#6a5363">${foto ? `<img src="${esc(foto)}" style="width:100%;height:100%;object-fit:cover">` : iniciais(m.nome)}</div>
        <div class="acoes"><label class="btn claro" style="cursor:pointer">📷 Escolher foto<input type="file" accept="image/*" id="fotoArq" hidden></label><button class="btn claro" type="button" id="fotoRem">Remover foto</button></div></div>
      <label class="full">Nome completo<input name="nome" value="${esc(m.nome || '')}" required></label>
      <label>Função<input name="funcao" value="${esc(m.funcao || '')}"></label>
      <label>Matrícula<input name="matricula" value="${esc(m.matricula || '')}"></label>
      <label>Data de admissão<input type="date" name="admissao" value="${esc(m.admissao || '')}"></label>
      <label>Escolaridade<input name="escolaridade" value="${esc(m.escolaridade || '')}"></label>
      <label>Área de atuação${sel('area_atuacao', ['Interno', 'Externo', 'Interno e Externo'].map(x => [x, x]), m.area_atuacao, '—')}</label>
      <label>Categoria da CNH<input name="cnh" value="${esc(m.cnh || '')}"></label>
      <label>Data da 1ª habilitação<input type="date" name="primeira_habilitacao" value="${esc(m.primeira_habilitacao || '')}"></label>
      <label>Liberação para dirigir<input name="liberacao_dirigir" value="${esc(m.liberacao_dirigir || '')}"></label>
      <label>Tempo no processo do POOL<input name="inicio_pool" value="${esc(m.inicio_pool || '')}"></label>
      <label style="flex-direction:row;align-items:center;gap:8px">Ativo <input type="checkbox" name="ativo" ${m.ativo ? 'checked' : ''}></label>
      <label class="full">Treinamentos concluídos<textarea name="treinamentos" placeholder="separe por ponto e vírgula">${esc(m.treinamentos || '')}</textarea></label></div>`;
    const md = modal(novo ? 'Novo colaborador' : 'Editar colaborador', corpo, {
      salvar: async el => {
        const v = { ...lerForm(el), foto };
        if (!v.nome) { toast('Informe o nome.', 'erro'); return false; }
        const q = novo ? sb.from('motoristas').insert(v) : sb.from('motoristas').update(v).eq('id', m.id);
        const { data, error } = await q.select();
        if (error) { erro(error, 'Salvar colaborador'); return false; }
        data.forEach(r => aplicar('motoristas', novo ? 'INSERT' : 'UPDATE', r)); toast('Colaborador salvo.', 'ok'); render();
      }
    });
    $('#fotoArq', md).addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      try { foto = await reduzirFoto(f); $('#fotoPrev', md).innerHTML = `<img src="${foto}" style="width:100%;height:100%;object-fit:cover">`; }
      catch (err) { erro(err, 'Foto'); }
    });
    $('#fotoRem', md).addEventListener('click', () => { foto = null; $('#fotoPrev', md).textContent = iniciais(m.nome); });
  }

  function formTipo(t = { cor: CORES[S.tipos.length % CORES.length], ativo: true }) {
    const novo = !t.id;
    modal(novo ? 'Novo tipo de demanda' : 'Editar tipo de demanda', `<div class="form">
      <label class="full">Nome<input name="nome" value="${esc(t.nome || '')}"></label>
      <label>Cor<input type="color" name="cor" value="${esc(t.cor)}"></label>
      <label style="flex-direction:row;align-items:center;gap:8px">Ativo <input type="checkbox" name="ativo" ${t.ativo ? 'checked' : ''}></label>
      <label class="full">Descrição<textarea name="descricao">${esc(t.descricao || '')}</textarea></label></div>`, {
      salvar: async m => {
        const v = lerForm(m);
        if (!v.nome) { toast('Informe o nome.', 'erro'); return false; }
        const q = novo ? sb.from('tipos_demanda').insert(v) : sb.from('tipos_demanda').update(v).eq('id', t.id);
        const { data, error } = await q.select();
        if (error) { erro(error, 'Salvar tipo'); return false; }
        data.forEach(r => aplicar('tipos_demanda', novo ? 'INSERT' : 'UPDATE', r)); toast('Tipo salvo.', 'ok'); render();
      },
      excluir: novo ? null : async () => {
        const n = S.demandas.filter(d => d.tipo_id === t.id).length;
        if (!confirm(n ? `${n} demanda(s) usam este tipo e ficarão "não classificadas". Excluir mesmo assim?` : 'Excluir este tipo?')) return false;
        const { error } = await sb.from('tipos_demanda').delete().eq('id', t.id);
        if (error) { erro(error, 'Excluir tipo'); return false; }
        S.demandas.forEach(d => { if (d.tipo_id === t.id) d.tipo_id = null; });
        aplicar('tipos_demanda', 'DELETE', null, { id: t.id }); render();
      }
    });
  }
  function formVeiculo(v = { categoria: 'POOL', ativo: true }) {
    const novo = !v.id;
    modal(novo ? 'Novo veículo' : 'Editar veículo', `<div class="form">
      <label>Código<input name="codigo" value="${esc(v.codigo || '')}" placeholder="ex.: POOL 005"></label>
      <label>Categoria${sel('categoria', ['POOL', 'Reserva', 'Táxi', 'Outro'].map(x => [x, x]), v.categoria)}</label>
      <label>Placa<input name="placa" value="${esc(v.placa || '')}"></label>
      <label>Modelo<input name="modelo" value="${esc(v.modelo || '')}"></label>
      <label style="flex-direction:row;align-items:center;gap:8px">Ativo <input type="checkbox" name="ativo" ${v.ativo ? 'checked' : ''}></label></div>`, {
      salvar: async m => {
        const d = lerForm(m);
        if (!d.codigo) { toast('Informe o código.', 'erro'); return false; }
        d.codigo = normVeic(d.codigo);
        const q = novo ? sb.from('veiculos').insert(d) : sb.from('veiculos').update(d).eq('id', v.id);
        const { data, error } = await q.select();
        if (error) { erro(error, 'Salvar veículo'); return false; }
        data.forEach(r => aplicar('veiculos', novo ? 'INSERT' : 'UPDATE', r)); toast('Veículo salvo.', 'ok'); render();
      }
    });
  }

  // ===================================================================
  // Exportação
  // ===================================================================
  function exportar(linhas, nome) {
    if (!linhas.length) return toast('Nada para exportar.');
    const ws = XLSX.utils.json_to_sheet(linhas);
    ws['!cols'] = Object.keys(linhas[0]).map(k => ({ wch: Math.min(50, Math.max(k.length, ...linhas.slice(0, 200).map(l => String(l[k] ?? '').length)) + 2) }));
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Dados');
    XLSX.writeFile(wb, `${nome}-${hojeISO()}.xlsx`);
  }
  function exportarDemandas(L) {
    exportar(L.map(d => ({
      Data: fmtData(d.data), Saída: (d.hora || '').slice(0, 5), Chegada: (d.hora_fim || '').slice(0, 5), Canal: d.canal, Tipo: tipoDe(d.tipo_id)?.nome || '', Gerência: d.gerencia || '', Área: d.area || '',
      'Passageiro/cliente': d.solicitante || '', Vínculo: d.vinculo || '', Origem: d.origem || '', Destino: d.destino || '', Rota: d.rota || '', Motorista: nomeMot(d.motorista_id), Veículo: codVei(d.veiculo_id),
      Status: d.status, Prioridade: d.prioridade, Observação: d.observacao || ''
    })), 'demandas');
  }

  // ===================================================================
  // Importação de planilhas (Excel / CSV)
  // ===================================================================
  // ordem importa: campos mais específicos primeiro (cada coluna da planilha é usada uma vez só)
  const SINONIMOS = {
    data: ['data', 'dia', 'data da viagem', 'data solicitacao', 'data da solicitacao', 'data do atendimento'],
    origem: ['origem', 'rota origem', 'local de origem', 'saida de', 'de'],
    destino: ['destino', 'rota destino', 'local de destino', 'para', 'chegada em'],
    hora_fim: ['horario chegada', 'hora chegada', 'hora de chegada', 'horario de chegada', 'chegada', 'hora fim', 'termino'],
    hora: ['horario saida', 'hora saida', 'hora de saida', 'horario de saida', 'horario solicitado', 'hora', 'horario', 'saida'],
    canal: ['canal', 'classificacao', 'processo', 'modalidade'],
    tipo: ['tipo de demanda', 'tipo de atendimento', 'tipo demanda', 'tipo', 'categoria'],
    gerencia: ['gerencia solicitante', 'gerencia'],
    area: ['gerencia/area', 'gerencia / area', 'area atendida', 'area', 'setor'],
    solicitante: ['nome do cliente', 'cliente', 'passageiro', 'solicitante', 'usuario', 'requisitante'],
    hydro: ['hydro'], terceiro: ['terceiro', 'terceiros'],
    rota: ['rota', 'trajeto', 'percurso'],
    veiculo: ['carro', 'veiculo', 'viatura', 'placa', 'frota'],
    motorista: ['motorista', 'condutor'],
    status: ['status', 'situacao', 'aprovacao'],
    prioridade: ['prioridade'],
    observacao: ['observacao da leitura', 'observacoes da leitura', 'observacao', 'observacoes', 'obs', 'motivo', 'descricao', 'justificativa'],
  };
  function mapearCabecalho(cab) {
    const idx = {}, usados = new Set();
    // 1ª passada: nome exato; 2ª passada: cabeçalho que contém o sinônimo (só sinônimos com 4+ letras)
    for (const modo of ['exato', 'contem']) {
      for (const [campo, sins] of Object.entries(SINONIMOS)) {
        if (idx[campo] != null) continue;
        for (const sn of sins) {
          const i = cab.findIndex((c, j) => !usados.has(j) && c && (modo === 'exato' ? c === sn : sn.length >= 4 && c.includes(sn)));
          if (i >= 0) { idx[campo] = i; usados.add(i); break; }
        }
      }
    }
    return idx;
  }
  const ROTULO = { data: 'Data', hora: 'Saída', hora_fim: 'Chegada', hydro: 'Hydro', terceiro: 'Terceiro', canal: 'Canal', tipo: 'Tipo', gerencia: 'Gerência', area: 'Área', solicitante: 'Solicitante', origem: 'Origem', destino: 'Destino', rota: 'Rota', veiculo: 'Veículo', motorista: 'Motorista', status: 'Status', prioridade: 'Prioridade', observacao: 'Observação' };

  function normVeic(v) {
    const s = String(v || '').trim().toUpperCase().replace(/\s+/g, ' ');
    const m = s.match(/^([A-ZÁÉÍÓÚÃÕÇ]+)\s*-?\s*0*(\d+)$/);
    return m ? `${m[1]} ${m[2].padStart(3, '0')}` : s;
  }
  function lerData(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date && !isNaN(v)) return new Date(v.getTime() - v.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
    if (typeof v === 'number') { const d = XLSX.SSF.parse_date_code(v); return d ? `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}` : null; }
    const s = String(v).trim();
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})/);
    if (m) { let y = +m[3]; if (y < 100) y += 2000; const mm = +m[2], dd = +m[1]; if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null; return `${y}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`; }
    return null;
  }
  function lerHora(v) {
    if (v == null || v === '') return null;
    if (v instanceof Date) return v.toTimeString().slice(0, 5);
    if (typeof v === 'number') { const min = Math.round((v % 1) * 1440) % 1440; return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`; }
    const m = String(v).match(/(\d{1,2})[:h](\d{2})/); return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
  }
  function casarMotorista(nome) {
    const k = semAcento(nome).replace(/\s+/g, ' ');
    if (!k) return { id: null };
    const L = S.motoristas.map(m => ({ m, k: semAcento(m.nome).replace(/\s+/g, ' ') }));
    let c = L.filter(x => x.k === k); if (c.length === 1) return { id: c[0].m.id };
    const p = k.split(' ');
    c = L.filter(x => x.k.startsWith(k + ' ') || x.k === k); if (c.length === 1) return { id: c[0].m.id };
    if (p.length >= 2) { c = L.filter(x => { const q = x.k.split(' '); return q[0] === p[0] && q.includes(p[p.length - 1]); }); if (c.length === 1) return { id: c[0].m.id }; }
    c = L.filter(x => x.k.split(' ')[0] === p[0]); if (c.length === 1 && p.length === 1) return { id: c[0].m.id };
    return { id: null, aviso: nome };
  }
  function casarTipo(v) {
    const k = semAcento(v); if (!k) return null;
    const t = S.tipos.find(x => semAcento(x.nome) === k); if (t) return t.id;
    const regras = [[/tfd|tratamento fora/, 'tfd'], [/lavag/, 'lavagem'], [/manuten/, 'manutencao'], [/materia/, 'transporte de materiais'], [/deslig/, 'desligamento'], [/rh|treinamento|instrutor/, 'apoio rh'], [/trabalho/, 'trabalho']];
    for (const [re, nome] of regras) if (re.test(k)) { const x = S.tipos.find(t => semAcento(t.nome).startsWith(nome)); if (x) return x.id; }
    return S.tipos.find(t => semAcento(t.nome) === 'outros')?.id || null;
  }
  function casarStatus(v, padrao) {
    const k = semAcento(v); if (!k) return padrao;
    if (/aprov/.test(k)) return 'Aprovado'; if (/rejeit|recus|reprov|negad/.test(k)) return 'Rejeitado';
    if (/tratament/.test(k)) return 'Em tratamento'; if (/andament|execu/.test(k)) return 'Em andamento';
    if (/conclu|realiz|finaliz|atendid/.test(k)) return 'Concluído'; if (/cancel/.test(k)) return 'Cancelado';
    if (/pend|aguard|sem status/.test(k)) return 'Pendente'; return padrao;
  }
  function casarCanal(v, padrao) {
    const k = semAcento(v); if (/taxi/.test(k)) return 'Táxi Externo'; if (/extra/.test(k)) return 'Extra POOL'; if (/pool|interno/.test(k)) return 'POOL Interno'; return padrao;
  }
  const chaveDup = d => [d.data, (d.hora || '').slice(0, 5), d.canal, semAcento(d.solicitante), semAcento(d.origem), semAcento(d.destino), semAcento(d.rota), semAcento(d.gerencia), semAcento(d.area), d.motorista_id || '', d.veiculo_id || '', d.tipo_id || ''].join('|');

  function abrirImportacao() {
    let preparado = null;
    const md = modal('Importar planilha', `
      <div class="aviso">Aceita <b>Excel (.xlsx/.xls)</b> ou <b>CSV</b>. A primeira linha com a coluna <b>Data</b> é usada como cabeçalho.
        Colunas reconhecidas: ${Object.values(ROTULO).join(', ')}. Motoristas, veículos, tipos e status são ajustados automaticamente para os cadastros.</div>
      <div class="form">
        <label class="full">Arquivo<input type="file" id="impArq" accept=".xlsx,.xls,.csv,.txt"></label>
        <label>Canal padrão (se a planilha não tiver)${sel('impCanal', CANAIS.map(c => [c, c]), 'POOL Interno')}</label>
        <label>Status padrão${sel('impStatus', STATUS.map(s => [s, s]), 'Concluído')}</label>
        <label style="flex-direction:row;align-items:center;gap:8px" class="full"><input type="checkbox" id="impDup" checked> Ignorar linhas que já existem no painel (evita duplicar ao reimportar)</label>
      </div><div id="impRes"></div>`, {
      largura: 900,
      salvar: async () => {
        if (!preparado) { toast('Escolha um arquivo primeiro.', 'erro'); return false; }
        const linhas = $('#impDup', md).checked ? preparado.novas : preparado.todas;
        if (!linhas.length) { toast('Nenhuma linha nova para importar.'); return false; }
        const btn = $('[data-salvar]', md);
        let feitas = 0;
        try {
          for (let i = 0; i < linhas.length; i += 500) {
            const { data, error } = await sb.from('demandas').insert(linhas.slice(i, i + 500)).select();
            if (error) throw error;
            data.forEach(r => aplicar('demandas', 'INSERT', r));
            feitas += data.length; btn.textContent = `Importando… ${feitas}/${linhas.length}`;
          }
          toast(`${feitas} demandas importadas.`, 'ok'); render();
        } catch (e) { erro(e, `Importação (parou em ${feitas})`); return false; }
        finally { btn.textContent = 'Salvar'; }
      }
    });
    $('[data-salvar]', md).textContent = 'Importar';
    const reprocessar = () => { if (md._linhas) preparar(md._linhas); };
    $('[name=impCanal]', md).addEventListener('change', reprocessar);
    $('[name=impStatus]', md).addEventListener('change', reprocessar);
    $('#impDup', md).addEventListener('change', reprocessar);
    $('#impArq', md).addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const buf = await f.arrayBuffer();
        const csv = /\.(csv|txt)$/i.test(f.name);
        // datas/horas do Excel são lidas como número (evita erro de fuso em horários); CSV fica como texto (dd/mm/aaaa)
        const wb = XLSX.read(buf, { type: 'array', cellDates: false, raw: csv, codepage: 65001 });
        md._linhas = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: true, defval: '' });
        preparar(md._linhas);
      } catch (err) { $('#impRes', md).innerHTML = `<div class="aviso erro">Não consegui ler o arquivo: ${esc(err.message)}</div>`; }
    });
    function preparar(rows) {
      const res = $('#impRes', md);
      const hi = rows.findIndex(r => r.some(c => semAcento(c) === 'data'));
      if (hi < 0) { preparado = null; res.innerHTML = '<div class="aviso erro">Não encontrei uma linha de cabeçalho com a coluna <b>Data</b>.</div>'; return; }
      const cab = rows[hi].map(c => semAcento(c));
      const idx = mapearCabecalho(cab);
      const canalP = $('[name=impCanal]', md).value, statusP = $('[name=impStatus]', md).value;
      const existentes = new Set(S.demandas.map(chaveDup));
      const ano = new Date().getFullYear();
      const avisos = { semData: 0, anoEstranho: 0, motorista: new Map(), veiculo: new Map() };
      const todas = [];
      rows.slice(hi + 1).forEach(r => {
        const g = c => idx[c] != null ? r[idx[c]] : '';
        if (!r.some(c => String(c).trim())) return;
        const data = lerData(g('data'));
        if (!data) { avisos.semData++; return; }
        if (+data.slice(0, 4) < ano - 1 || +data.slice(0, 4) > ano + 1) avisos.anoEstranho++;
        const obs = [String(g('observacao') || '').trim()];
        const mot = casarMotorista(g('motorista'));
        if (mot.aviso) { avisos.motorista.set(mot.aviso, (avisos.motorista.get(mot.aviso) || 0) + 1); obs.push(`Motorista na planilha: ${mot.aviso}`); }
        let vei = null; const vc = normVeic(g('veiculo'));
        if (vc) { vei = S.veiculos.find(v => v.codigo === vc)?.id || null; if (!vei) { avisos.veiculo.set(vc, (avisos.veiculo.get(vc) || 0) + 1); obs.push(`Veículo na planilha: ${vc}`); } }
        const up = x => { const s = String(x || '').trim(); return s ? s.toUpperCase() : null; };
        const tx = x => { const s = String(x || '').trim(); return s || null; };
        const d = {
          data, hora: lerHora(g('hora')), hora_fim: lerHora(g('hora_fim')),
          vinculo: String(g('hydro') || '').trim() ? 'Hydro' : String(g('terceiro') || '').trim() ? 'Terceiro' : null,
          canal: casarCanal(g('canal'), canalP), tipo_id: idx.tipo != null ? casarTipo(g('tipo')) : null,
          gerencia: up(g('gerencia')), area: up(g('area')), solicitante: tx(g('solicitante')), origem: tx(g('origem')), destino: tx(g('destino')), rota: tx(g('rota')),
          motorista_id: mot.id, veiculo_id: vei, status: casarStatus(g('status'), statusP),
          prioridade: PRIORIDADES.find(p => semAcento(p) === semAcento(g('prioridade'))) || 'Normal',
          observacao: obs.filter(Boolean).join(' · ') || null
        };
        todas.push(d);
      });
      const novas = todas.filter(d => !existentes.has(chaveDup(d)));
      preparado = { todas, novas };
      const usar = $('#impDup', md).checked ? novas : todas;
      const lst = m => [...m.entries()].map(([k, v]) => `${esc(k)} (${v})`).join(', ');
      res.innerHTML = `
        <div class="aviso ${usar.length ? 'ok' : ''}" style="margin-top:12px"><b>${todas.length}</b> linhas válidas · <b>${novas.length}</b> novas · <b>${todas.length - novas.length}</b> já existentes · serão importadas <b>${usar.length}</b>.
          <br>Colunas reconhecidas: ${Object.keys(idx).map(k => ROTULO[k]).join(', ') || 'nenhuma'}.</div>
        ${avisos.semData ? `<div class="aviso">${avisos.semData} linha(s) sem data válida foram ignoradas.</div>` : ''}
        ${avisos.anoEstranho ? `<div class="aviso">⚠ ${avisos.anoEstranho} linha(s) com ano fora do esperado (ex.: 2023 no lugar de 2026). Confira a planilha antes de importar.</div>` : ''}
        ${avisos.motorista.size ? `<div class="aviso">Motoristas não identificados (ficam sem motorista, com o nome na observação): ${lst(avisos.motorista)}</div>` : ''}
        ${avisos.veiculo.size ? `<div class="aviso">Veículos não cadastrados (cadastre em Cadastros → Veículos e reimporte, ou ficam na observação): ${lst(avisos.veiculo)}</div>` : ''}
        <div class="preview"><table><thead><tr><th>Data</th><th>Canal</th><th>Tipo</th><th>Ger./Área</th><th>Trajeto</th><th>Motorista</th><th>Veículo</th><th>Status</th></tr></thead><tbody>
        ${usar.slice(0, 30).map(d => `<tr><td>${fmtData(d.data)}</td><td>${esc(d.canal)}</td><td>${esc(tipoDe(d.tipo_id)?.nome || '—')}</td><td>${esc(d.gerencia || d.area || '')}</td><td>${esc(d.rota || [d.origem, d.destino].filter(Boolean).join(' → '))}</td><td>${esc(nomeMot(d.motorista_id) || '—')}</td><td>${esc(codVei(d.veiculo_id))}</td><td>${esc(d.status)}</td></tr>`).join('')}
        </tbody></table></div>${usar.length > 30 ? `<small>… e mais ${usar.length - 30} linhas.</small>` : ''}`;
    }
  }

  // ===================================================================
  // Navegação e render
  // ===================================================================
  function ir(view) {
    if (!VIEWS[view]) view = 'geral';
    S.view = view; S.sel.clear();
    if (location.hash !== '#' + view) history.replaceState(null, '', '#' + view);
    $('#side').classList.remove('aberto');
    render();
    window.scrollTo(0, 0);
  }
  function render(manterScroll) {
    const y = window.scrollY;
    const tabela = $('.tabela'); const ty = tabela?.scrollTop;
    const foco = document.activeElement?.dataset?.f; const pos = document.activeElement?.selectionStart;
    $$('#nav a').forEach(a => a.classList.toggle('ativo', a.dataset.view === S.view));
    const v = VIEWS[S.view];
    $('#main').innerHTML = `<button class="btn claro menu-btn" id="menuBtn" style="margin-bottom:12px">☰ Menu</button>` + v();
    $('#menuBtn').addEventListener('click', () => $('#side').classList.toggle('aberto'));
    v.ligar?.();
    if (manterScroll) { window.scrollTo(0, y); const t = $('.tabela'); if (t && ty) t.scrollTop = ty; }
    if (foco) { const el = $(`[data-f="${foco}"]`); if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch (_) { } } }
  }

  // ===================================================================
  // Autenticação
  // ===================================================================
  async function entrarNoApp(session) {
    S.user = session.user;
    $('#telaLogin').classList.add('hidden');
    $('#app').classList.remove('hidden');
    try {
      await carregar();
      conectarTempoReal();
      ir((location.hash || '#geral').slice(1));
    } catch (e) {
      erro(e, 'Carregar dados');
      $('#main').innerHTML = `<div class="aviso erro">Não foi possível carregar os dados: ${esc(e.message || e)}</div>`;
    }
  }
  function mostrarLogin() {
    $('#app').classList.add('hidden');
    $('#telaLogin').classList.remove('hidden');
    $('#email').focus();
  }
  $('#formLogin').addEventListener('submit', async e => {
    e.preventDefault();
    const b = $('#formLogin button'); b.disabled = true; $('#erroLogin').textContent = '';
    const { data, error } = await sb.auth.signInWithPassword({ email: $('#email').value.trim(), password: $('#senha').value });
    b.disabled = false;
    if (error) { $('#erroLogin').textContent = /invalid/i.test(error.message) ? 'E-mail ou senha incorretos.' : error.message; return; }
    $('#senha').value = '';
    entrarNoApp(data.session);
  });
  $('#sair').addEventListener('click', async () => { if (S.canal) sb.removeChannel(S.canal); await sb.auth.signOut(); location.hash = ''; location.reload(); });
  $$('#nav a').forEach(a => a.addEventListener('click', () => ir(a.dataset.view)));
  window.addEventListener('hashchange', () => { const v = location.hash.slice(1); if (S.user && v !== S.view && VIEWS[v]) ir(v); });

  if (SEM_LOGIN) entrarNoApp({ user: { id: 'publico', email: '' } });
  else sb.auth.getSession().then(({ data }) => data.session ? entrarNoApp(data.session) : mostrarLogin());
  if (!SEM_LOGIN) sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT') mostrarLogin(); });
})();
