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
  const ATENDIMENTOS = ['Em tratamento', 'Atendido', 'Cancelado'];  // resultado do atendimento pela Araújo Abreu
  const atend = d => d.atendimento || 'Em tratamento';
  const ehSolicitacao = d => d.canal === 'Extra POOL' || d.canal === 'Táxi Externo';  // atendimento/avaliação/motorista/veículo editáveis
  const estrelas = n => '★'.repeat(n || 0) + '☆'.repeat(5 - (n || 0));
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
    motoristas: [], veiculos: [], tipos: [], demandas: [], horas: [], perfis: [], folhas: [],
    view: 'geral',
    f: { mes: 'todos', dia: '', canal: '', tipo: '', status: '', atendimento: '', motorista: '', gerencia: '', busca: '', registro: '' },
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

  // ---------- aparência: claro (padrão), escuro e alto contraste ----------
  function aplicarTema(t) {
    document.documentElement.dataset.tema = t;
    try { localStorage.setItem('painel-tema', t); } catch { }
    $$('.temas [data-tema]').forEach(b => b.classList.toggle('on', b.dataset.tema === t));
  }
  $$('.temas [data-tema]').forEach(b => b.addEventListener('click', () => aplicarTema(b.dataset.tema)));
  aplicarTema(document.documentElement.dataset.tema || 'claro');
  // dica ao passar o mouse nos gráficos
  const dica = document.createElement('div'); dica.className = 'dica-g'; dica.hidden = true; document.body.appendChild(dica);
  document.addEventListener('mouseover', e => { const t = e.target.closest?.('[data-tip]'); if (!t) { dica.hidden = true; return; } dica.textContent = t.dataset.tip; dica.hidden = false; });
  document.addEventListener('mousemove', e => { if (dica.hidden) return; const w = dica.offsetWidth; dica.style.left = Math.min(innerWidth - w - 8, e.clientX + 14) + 'px'; dica.style.top = (e.clientY + 16) + 'px'; });

  async function carregar() {
    $('#main').innerHTML = '<div class="carregando"><div><div class="spin"></div>Carregando dados…</div></div>';
    const [motoristas, veiculos, tipos, demandas, horas, perfis, folhas, treinamentos, config, locais, passagens, carrosAgora] = await Promise.all([
      buscarTudo('motoristas', 'nome'), buscarTudo('veiculos', 'codigo'), buscarTudo('tipos_demanda', 'nome'),
      buscarTudo('demandas', 'data'), buscarTudo('horas_extras', 'data'), SEM_LOGIN ? Promise.resolve([]) : buscarTudo('perfis', 'email'),
      buscarTudo('folhas', 'created_at').catch(() => []),
      buscarTudo('treinamentos', 'nome').catch(() => []),
      sb.from('configuracoes').select('*').then(r => r.data || []).catch(() => []),
      buscarTudo('locais', 'nome').catch(() => []),
      buscarTudo('passagens_cerca', 'entrada').catch(() => []),
      sb.from('posicao_atual').select('*').then(r => r.data || []).catch(() => [])
    ]);
    S.carros = carrosAgora;
    Object.assign(S, { locais, passagens, motoristas, veiculos, tipos, demandas, horas, perfis, folhas, treinamentos, config: Object.fromEntries(config.map(c => [c.chave, c.valor])) });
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
  const TAB = { motoristas: 'motoristas', veiculos: 'veiculos', tipos_demanda: 'tipos', demandas: 'demandas', horas_extras: 'horas', perfis: 'perfis', folhas: 'folhas', treinamentos: 'treinamentos', locais: 'locais', passagens_cerca: 'passagens' };
  function aplicar(tabela, tipo, novo, velho) {
    if (tabela === 'posicao_atual') { // carro andando: só move o ícone no mapa, sem redesenhar a tela
      S.carros = (S.carros || []).filter(c => c.veiculo_id !== (novo?.veiculo_id || velho?.veiculo_id));
      if (tipo !== 'DELETE') S.carros.push(novo);
      atualizarCarros(); return false;
    }
    const k = TAB[tabela]; if (!k) return false;
    const lista = S[k];
    if (tipo === 'DELETE') {
      const i = lista.findIndex(x => x.id === velho.id);
      if (i >= 0) { lista.splice(i, 1); S.sel.delete(velho.id); return true; }
      return false;
    }
    const i = lista.findIndex(x => x.id === novo.id);
    if (i >= 0) lista[i] = { ...lista[i], ...novo }; else lista.push(novo);
    if (k === 'folhas' && novo.status === 'Em revisão' && S.esperando?.has(novo.id)) {
      S.esperando.delete(novo.id);
      setTimeout(() => { if ($('#modal').classList.contains('hidden')) revisarFolha(byId('folhas', novo.id)); }, 300);
    }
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
  // de onde veio o lançamento: folha digitalizada, app do motorista ou planilha/painel
  // quem atendeu, sem deixar "não informado": táxi é empresa externa; pendentes ainda não foram atribuídos
  const rotMot = d => d.motorista_id ? d.motorista_id : d.canal === 'Táxi Externo' ? '__taxi' : ['Rejeitado', 'Cancelado'].includes(d.status) ? '__nao' : '__aguarda';
  const rotVei = d => d.veiculo_id ? codVei(d.veiculo_id) : d.canal === 'Táxi Externo' ? 'Táxi (empresa externa)' : ['Rejeitado', 'Cancelado'].includes(d.status) ? 'Não realizada' : 'Aguardando atribuição';
  const nomeRotMot = k => ({ __taxi: 'Táxi (empresa externa)', __nao: 'Não realizada', __aguarda: 'Aguardando atribuição' }[k] || nomeMot(k) || '—');
  const COR_CANAL = { 'POOL Interno': 'var(--c-interno)', 'Extra POOL': 'var(--c-extra)', 'Táxi Externo': 'var(--c-taxi)' };
  const fonteDe = d => d.origem_registro === 'app' ? 'app' : (d.origem_registro === 'folha' || d.folha_id) ? 'folha' : 'outros';
  const FONTES = { folha: '📄 Folha digitalizada', app: '📱 App do POOL', outros: '🗂 Planilha / painel' };
  function filtrar(lista = S.demandas, f = S.f) {
    const b = semAcento(f.busca);
    return lista.filter(d => {
      if (f.dia && d.data !== f.dia) return false;
      if (!f.dia && f.mes !== 'todos' && mesDe(d.data) !== f.mes) return false;
      if (f.canal && d.canal !== f.canal) return false;
      if (f.tipo && (f.tipo === '__sem' ? d.tipo_id : d.tipo_id !== f.tipo)) return false;
      if (f.status && (f.status === '__abertos' ? !ABERTOS.includes(d.status) : d.status !== f.status)) return false;
      if (f.motorista && (f.motorista === '__sem' ? d.motorista_id : d.motorista_id !== f.motorista)) return false;
      if (f.gerencia && (d.gerencia || d.area || '') !== f.gerencia) return false;
      if (f.atendimento && atend(d) !== f.atendimento) return false;
      if (f.registro && fonteDe(d) !== f.registro) return false;
      if (b) {
        const txt = semAcento([d.origem, d.destino, d.rota, d.gerencia, d.area, d.solicitante, d.observacao, nomeMot(d.motorista_id), codVei(d.veiculo_id), tipoDe(d.tipo_id)?.nome, d.status, atend(d), d.canal, d.folha_numero ? 'folha ' + d.folha_numero + ' ' + d.folha_numero : ''].join(' '));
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
      <label>Dia<span class="dia-f"><input type="date" data-f="dia" value="${esc(f.dia || '')}" title="Filtrar um dia específico"><button type="button" class="btn claro mini" data-dia="hoje">Hoje</button><button type="button" class="btn claro mini" data-dia="ontem">Ontem</button>${f.dia ? '<button type="button" class="btn claro mini" data-dia="" title="Limpar dia">✕</button>' : ''}</span></label>
      <label>Canal<select data-f="canal">${opcoes(CANAIS.map(c => [c, c]), f.canal)}</select></label>
      <label>Tipo<select data-f="tipo">${opcoes([['__sem', '— Não classificado —'], ...S.tipos.map(t => [t.id, t.nome])], f.tipo)}</select></label>
      <label>Status<select data-f="status">${opcoes([['__abertos', '— Em aberto —'], ...STATUS.map(s => [s, s])], f.status)}</select></label>
      <label>Motorista<select data-f="motorista">${opcoes([['__sem', '— Sem motorista —'], ...S.motoristas.map(m => [m.id, m.nome])], f.motorista)}</select></label>
      <label>Atendimento<select data-f="atendimento">${opcoes(ATENDIMENTOS.map(a => [a, a]), f.atendimento)}</select></label>
      <label>Lançamento<select data-f="registro">${opcoes(Object.entries(FONTES), f.registro)}</select></label>
      <label>Gerência/Área<select data-f="gerencia">${opcoes(ger.map(g => [g, g]), f.gerencia, 'Todas')}</select></label>
      <label>Buscar<input type="search" data-f="busca" value="${esc(f.busca)}" placeholder="origem, destino, nº da folha…"></label>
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
    $$('#filtros [data-dia]').forEach(b => b.addEventListener('click', () => {
      const d = new Date(); if (b.dataset.dia === 'ontem') d.setDate(d.getDate() - 1);
      S.f.dia = b.dataset.dia ? new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10) : '';
      S.page = 0; render(true);
    }));
    $('#limparFiltros')?.addEventListener('click', () => { S.f = { mes: 'todos', dia: '', canal: '', tipo: '', status: '', atendimento: '', motorista: '', gerencia: '', busca: '', registro: '' }; S.page = 0; render(); });
  }

  // ===================================================================
  // Gráficos simples
  // ===================================================================
  function contar(lista, chave) {
    const m = new Map();
    lista.forEach(x => { const k = chave(x); m.set(k, (m.get(k) || 0) + 1); });
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }
  function barras(dados, { cor = 'var(--c-1)', cores = null, filtro = null, rotulo = k => k, valor = v => num(v), total = null, limite = 12 } = {}) {
    if (!dados.length) return '<div class="vazio">Sem registros para o filtro.</div>';
    const max = Math.max(...dados.map(d => d[1])) || 1;
    const soma = total ?? dados.reduce((a, d) => a + d[1], 0);
    let lista = dados;
    if (dados.length > limite) { const resto = dados.slice(limite - 1); lista = [...dados.slice(0, limite - 1), ['__outros', resto.reduce((a, d) => a + d[1], 0), resto.length]]; }
    return `<div class="bars">${lista.map(([k, v, n]) => { const r = k === '__outros' ? `Outros (${n})` : rotulo(k); const pc = soma ? v / soma * 100 : 0; return `<div class="bar ${filtro && k !== '__outros' ? 'clicavel' : ''}" ${filtro && k !== '__outros' ? `data-filtro="${filtro}" data-valor="${esc(k ?? '')}"` : ''} data-tip="${esc(r)}: ${valor(v)} (${pc.toFixed(1).replace('.', ',')}%)">
      <span class="bar-r">${esc(r)}</span><strong>${valor(v)} <small>${pc >= 1 ? Math.round(pc) : pc.toFixed(1).replace('.', ',')}%</small></strong><i><b style="width:${Math.max(1.5, v / max * 100).toFixed(1)}%;background:${k === '__outros' ? 'var(--c-outros)' : cores ? cores(k) : cor}"></b></i></div>`; }).join('')}</div>`;
  }
  // colunas mensais de UM canal (cada canal tem sua própria escala)
  function colunasCanal(lista, cor, meses) {
    const c = new Map(); lista.forEach(d => { const m = mesDe(d.data); c.set(m, (c.get(m) || 0) + 1); });
    const vals = meses.map(m => c.get(m) || 0), max = Math.max(...vals, 1);
    const W = 100 / meses.length, ult = vals.length - 1, iMax = vals.indexOf(Math.max(...vals));
    return `<div class="mini-col">${meses.map((m, i) => `<div class="mc" data-tip="${fmtMes(m)}: ${num(vals[i])}">
        <small class="mv">${i === iMax || i === ult ? num(vals[i]) : ''}</small>
        <b style="height:${vals[i] ? Math.max(3, vals[i] / max * 100) : 0}%;background:${cor}"></b>
        <small class="mm">${(ult - i) % Math.ceil(meses.length / 6) === 0 ? fmtMes(m).replace('/20', '/') : ''}</small></div>`).join('')}</div>`;
  }
  function sparkline(vals, cor) {
    if (vals.length < 2) return '';
    const max = Math.max(...vals, 1), w = 120, h = 34, pts = vals.map((v, i) => [i / (vals.length - 1) * w, h - 3 - v / max * (h - 6)]);
    const d = pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('');
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><path d="${d}L${w},${h}L0,${h}Z" fill="${cor}" opacity=".12"/><path d="${d}" fill="none" stroke="${cor}" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round"/><circle cx="${pts[pts.length - 1][0]}" cy="${pts[pts.length - 1][1]}" r="3" fill="${cor}"/></svg>`;
  }
  // barra segmentada (partes de um todo) com legenda
  function segmentos(partes) {
    const tot = partes.reduce((a, p) => a + p[1], 0);
    if (!tot) return '<div class="vazio">Sem registros.</div>';
    return `<div class="seg-barra">${partes.filter(p => p[1]).map(([r, v, cor]) => `<i style="flex:${v};background:${cor}" data-tip="${esc(r)}: ${num(v)} (${(v / tot * 100).toFixed(1).replace('.', ',')}%)"></i>`).join('')}</div>
      <div class="legenda">${partes.map(([r, v, cor]) => `<span><i style="background:${cor}"></i>${esc(r)} <b>${num(v)}</b> <small>${tot ? Math.round(v / tot * 100) : 0}%</small></span>`).join('')}</div>`;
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
      else if (f === 'motorista') S.f.motorista = v.startsWith('__') ? '__sem' : v || '__sem';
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
    const per = S.f.dia ? fmtData(S.f.dia) : S.f.mes === 'todos' ? 'todo o período' : fmtMes(S.f.mes);
    // meses para as tendências: últimos 12 meses com dado (ignora filtro de mês/dia, respeita os demais)
    const baseTend = filtrar(S.demandas, { ...S.f, mes: 'todos', dia: '' });
    const meses = (() => { const ms = [...new Set(baseTend.map(d => mesDe(d.data)).filter(Boolean))].sort(); if (!ms.length) return []; const fim = ms[ms.length - 1]; const out = []; let [a, m] = fim.split('-').map(Number); for (let i = 0; i < 12; i++) { out.unshift(`${a}-${String(m).padStart(2, '0')}`); if (--m === 0) { m = 12; a--; } } return out; })();
    const porMes = (lista, m) => lista.filter(d => mesDe(d.data) === m).length;
    // cartões de cada canal (cada um é uma medida diferente)
    const hero = CANAIS.map(c => {
      const Lc = L.filter(d => d.canal === c), T = baseTend.filter(d => d.canal === c);
      const serie = meses.map(m => porMes(T, m));
      const unidade = c === 'POOL Interno' ? 'atendimentos' : 'demandas';
      const ok = Lc.filter(d => ['Aprovado', 'Concluído'].includes(d.status)).length;
      return `<button type="button" class="hero ${S.f.canal === c ? 'ativo' : ''}" data-canal="${esc(c)}" style="--cor:${COR_CANAL[c]}" title="Clique para filtrar este canal">
        <span class="hero-t"><i></i>${c}</span><b>${num(Lc.length)}</b><small>${unidade} · ${per}</small>
        ${sparkline(serie, COR_CANAL[c])}<em>${c === 'POOL Interno' ? `${num(new Set(Lc.map(d => d.viagem_id || d.id)).size)} viagens · ${num(Lc.filter(d => d.vinculo === 'Hydro').length)} Hydro / ${num(Lc.filter(d => d.vinculo === 'Terceiro').length)} Terceiro` : `${num(ok)} atendidas · ${num(Lc.filter(d => ABERTOS.includes(d.status)).length)} em aberto`}</em></button>`;
    }).join('');
    // Demandas (Extra POOL + Táxi Externo): classificadas por tipo
    const D = L.filter(d => d.canal !== 'POOL Interno');
    const abertos = D.filter(d => ABERTOS.includes(d.status));
    const ok = D.filter(d => ['Aprovado', 'Concluído'].includes(d.status)).length, rej = D.filter(d => ['Rejeitado', 'Cancelado'].includes(d.status)).length;
    const semTipo = D.filter(d => !d.tipo_id).length;
    // Atendimentos do POOL Interno (público)
    const P = L.filter(d => d.canal === 'POOL Interno');
    const H = S.horas.filter(h => S.f.dia ? h.data === S.f.dia : (S.f.mes === 'todos' || mesDe(h.data) === S.f.mes));
    const totH = H.reduce((s, h) => s + Number(h.horas || 0), 0);
    const corTipo = id => tipoDe(id)?.cor || 'var(--c-outros)';
    const corStatus = { Pendente: 'var(--s-aviso)', 'Em tratamento': 'var(--c-extra)', 'Em andamento': 'var(--c-extra)', Aprovado: 'var(--s-ok)', Concluído: 'var(--s-ok)', Rejeitado: 'var(--s-ruim)', Cancelado: 'var(--s-ruim)' };
    const estimados = L.filter(d => d.motorista_estimado || d.veiculo_estimado).length;
    return `
      <div class="topo"><div><h1>Visão Geral</h1><p class="sub">Indicadores de cada canal · atualizado em tempo real</p></div>
        <div class="seg seg-vis" role="group" aria-label="Folha e app">${[['juntos', 'Folha + App juntos'], ['separados', 'Folha e App separados']].map(([k, t]) => `<button type="button" class="seg-b ${(S.visGeral || 'juntos') === k ? 'on' : ''}" data-vis="${k}">${t}</button>`).join('')}</div></div>
      ${barraFiltros()}
      <div class="heroes">${hero}</div>
      ${S.visGeral === 'separados' ? comparaFontes(filtrar(S.demandas, { ...S.f, registro: '' })) : ''}

      <div class="painel mapa-rotas"><h3><b class="h3t">Mapa das rotas e do movimento</b> <span id="mapaRotasInfo">viagens do filtro atual · dois dedos ou a rodinha do mouse para dar zoom</span></h3>
        <div id="carrosInfo" class="carros-info">🚐 Procurando carros ao vivo…</div><div class="mr-wrap"><div id="mapaRotas"></div><div class="mr-top" id="mapaRotasTop"></div></div><div id="mapaRotaSel"></div></div>

      <h2 class="secao"><i style="background:var(--c-interno)"></i>Atendimentos do POOL Interno <small>atendimento ao público · medido à parte</small></h2>
      <div class="grid g3">
        <div class="painel"><h3>Hydro × Terceiro</h3>${segmentos([['Hydro', P.filter(d => d.vinculo === 'Hydro').length, 'var(--c-interno)'], ['Terceiro', P.filter(d => d.vinculo === 'Terceiro').length, 'var(--c-taxi)'], ['Não informado', P.filter(d => !d.vinculo).length, 'var(--c-outros)']])}
          <h3 style="margin-top:16px">Por origem do lançamento</h3>${segmentos([['Folha', P.filter(d => fonteDe(d) === 'folha').length, 'var(--c-extra)'], ['App', P.filter(d => fonteDe(d) === 'app').length, 'var(--c-interno)'], ['Planilha / painel', P.filter(d => fonteDe(d) === 'outros').length, 'var(--c-outros)']])}</div>
        <div class="painel"><h3>Por gerência / área <span>clique para filtrar</span></h3>${barras(contar(P, d => d.area || d.gerencia || 'Não informada'), { cor: 'var(--c-interno)', filtro: 'gerencia', limite: 10 })}</div>
        <div class="painel"><h3>Rotas mais feitas</h3>${barras(contar(P, d => [d.origem, d.destino].filter(Boolean).join(' → ') || '—'), { cor: 'var(--c-interno)', limite: 10 })}</div>
      </div>

      <h2 class="secao"><i style="background:var(--c-extra)"></i>Demandas · Extra POOL e Táxi Externo <small>solicitações classificadas por tipo</small></h2>
      <div class="cards">
        <div class="card"><small>Demandas</small><b>${num(D.length)}</b><em>${per}</em></div>
        <div class="card c5"><small>Em aberto</small><b>${num(abertos.length)}</b><em>aguardando tratamento</em></div>
        <div class="card c3"><small>Atendidas</small><b>${num(ok)}</b><em>${ok + rej ? num(ok / (ok + rej) * 100) + '% de aprovação' : '—'}</em></div>
        <div class="card c4"><small>Rejeitadas / canceladas</small><b>${num(rej)}</b><em>${ok + rej ? num(rej / (ok + rej) * 100) + '% das decididas' : '—'}</em></div>
        <div class="card c2"><small>Horas extras</small><b>${num(totH, 1)}h</b><em>${H.length} registros</em></div>
        ${semTipo ? `<div class="card"><small>Sem classificação</small><b>${num(semTipo)}</b><em>defina o tipo em Demandas</em></div>` : ''}
      </div>
      <div class="grid g3">
        <div class="painel"><h3>Por tipo de demanda <span>clique para filtrar</span></h3>${barras(contar(D, d => d.tipo_id || ''), { cores: corTipo, filtro: 'tipo', rotulo: k => tipoDe(k)?.nome || 'Não classificado' })}</div>
        <div class="painel"><h3>Situação</h3>${segmentos(contar(D, d => d.status).map(([k, v]) => [k, v, corStatus[k] || 'var(--c-outros)']))}
          <h3 style="margin-top:16px">Por canal</h3>${segmentos(['Extra POOL', 'Táxi Externo'].map(c => [c, D.filter(d => d.canal === c).length, COR_CANAL[c]]))}</div>
        <div class="painel"><h3>Por gerência solicitante</h3>${barras(contar(D, d => d.gerencia || d.area || 'Não informada'), { cor: 'var(--c-extra)', filtro: 'gerencia', limite: 10 })}</div>
      </div>

      <h2 class="secao"><i style="background:var(--c-taxi)"></i>Equipe e frota <small>todos os canais${estimados ? ` · ${num(estimados)} registros antigos com motorista/veículo distribuído pela proporção` : ''}</small></h2>
      <div class="grid g2">
        <div class="painel"><h3>Por motorista <span>clique para filtrar</span></h3>${barras(contar(L, rotMot), { cores: k => k.startsWith('__') ? 'var(--c-outros)' : 'var(--c-1)', filtro: 'motorista', rotulo: nomeRotMot })}</div>
        <div class="painel"><h3>Por veículo</h3>${barras(contar(L, rotVei), { cores: k => /Táxi|Aguardando|Não realizada/.test(k) ? 'var(--c-outros)' : 'var(--c-1)' })}</div>
      </div>

      <h2 class="secao"><i style="background:var(--c-1)"></i>Evolução mensal <small>últimos 12 meses · cada canal na sua escala</small></h2>
      <div class="grid g3">${CANAIS.map(c => `<div class="painel"><h3><b class="h3t"><i class="pt" style="background:${COR_CANAL[c]}"></i>${c}</b> <span>${c === 'POOL Interno' ? 'atendimentos' : 'demandas'} por mês</span></h3>${meses.length ? colunasCanal(baseTend.filter(d => d.canal === c), COR_CANAL[c], meses) : '<div class="vazio">Sem registros.</div>'}</div>`).join('')}</div>`;
  };
  VIEWS.geral.ligar = () => {
    ligarFiltros(); ligarBarras();
    mapaRotas(filtrar()).catch(e => { const m = $('#mapaRotas'); if (m) m.innerHTML = `<div class="vazio">${esc(e.message || e)}</div>`; });
    $$('.hero[data-canal]').forEach(b => b.addEventListener('click', () => { S.f.canal = S.f.canal === b.dataset.canal ? '' : b.dataset.canal; render(true); }));
    $$('[data-vis]').forEach(b => b.addEventListener('click', () => { S.visGeral = b.dataset.vis; try { localStorage.setItem('painel-vis', S.visGeral); } catch { } render(true); }));
    $$('[data-irfonte]').forEach(b => b.addEventListener('click', () => ir(b.dataset.irfonte)));
  };
  try { S.visGeral = localStorage.getItem('painel-vis') || 'juntos'; } catch { S.visGeral = 'juntos'; }

  // ---------- indicadores do POOL Interno por origem (folha × app) ----------
  const minutosEntre = (a, b) => { if (!a || !b) return null; const [h1, m1] = a.split(':').map(Number), [h2, m2] = b.split(':').map(Number); const d = h2 * 60 + m2 - (h1 * 60 + m1); return d >= 0 && d < 240 ? d : null; };
  const viagensDe = rows => { const m = new Map(); rows.forEach(d => { const k = d.viagem_id || d.id; if (!m.has(k)) m.set(k, []); m.get(k).push(d); }); return [...m.values()]; };
  function indicadores(rows) {
    const V = viagensDe(rows);
    const esp = rows.map(d => minutosEntre(d.hora, d.hora_fim)).filter(x => x != null);
    const hy = rows.filter(d => d.vinculo === 'Hydro').length, te = rows.filter(d => d.vinculo === 'Terceiro').length;
    return {
      viagens: V.length, passageiros: rows.length, media: V.length ? rows.length / V.length : 0,
      paradas: V.reduce((s, v) => s + new Set(v.map(d => d.destino)).size, 0),
      folhas: new Set(rows.map(d => d.folha_numero || d.folha_id).filter(Boolean)).size,
      motoristas: new Set(rows.map(d => d.motorista_id).filter(Boolean)).size,
      espera: esp.length ? esp.reduce((a, b) => a + b, 0) / esp.length : null, nEspera: esp.length, hy, te
    };
  }
  const dec = (x, c = 1) => x == null ? '—' : x.toFixed(c).replace('.', ',');
  function cardsIndicadores(I, rot = '') {
    return `<div class="cards">
      <div class="card"><small>Viagens${rot}</small><b>${num(I.viagens)}</b><em>${num(I.folhas)} folha(s) · ${num(I.motoristas)} motorista(s)</em></div>
      <div class="card c3"><small>Passageiros</small><b>${num(I.passageiros)}</b><em>média de ${dec(I.media)} por viagem</em></div>
      <div class="card c5"><small>Destinos atendidos</small><b>${num(I.paradas)}</b><em>paradas</em></div>
      <div class="card c2"><small>Espera média</small><b>${I.espera == null ? '—' : dec(I.espera) + ' min'}</b><em>da solicitação até o POOL chegar · ${num(I.nEspera)} registros</em></div>
      <div class="card c4"><small>Hydro × Terceiro</small><b>${num(I.hy)} × ${num(I.te)}</b><em>${I.passageiros ? num(I.hy / I.passageiros * 100) + '% Hydro' : '—'}</em></div>
    </div>`;
  }
  function comparaFontes(L) {
    const pool = L.filter(d => d.canal === 'POOL Interno');
    const lin = k => { const I = indicadores(pool.filter(d => fonteDe(d) === k)); return `<tr><td><b>${FONTES[k]}</b></td><td>${num(I.viagens)}</td><td>${num(I.passageiros)}</td><td>${dec(I.media)}</td><td>${num(I.folhas)}</td><td>${I.espera == null ? '—' : dec(I.espera) + ' min'}</td><td>${num(I.hy)} / ${num(I.te)}</td><td>${k !== 'outros' ? `<button class="btn claro mini" data-irfonte="${k === 'folha' ? 'folhas' : 'app'}">Abrir</button>` : ''}</td></tr>`; };
    return `<div class="painel"><h3>POOL Interno por origem do lançamento <span>folha e app separados</span></h3>
      <div class="tabela"><table><thead><tr><th>Origem</th><th>Viagens</th><th>Passageiros</th><th>Pass./viagem</th><th>Folhas</th><th>Espera média</th><th>Hydro / Terceiro</th><th></th></tr></thead>
      <tbody>${['folha', 'app', 'outros'].map(lin).join('')}</tbody></table></div>
      <div class="grid g3" style="margin-top:10px">${['folha', 'app'].map(k => `<div><h4>${FONTES[k]} · por dia</h4>${barras(contar(pool.filter(d => fonteDe(d) === k), d => d.data).sort((a, b) => b[0] < a[0] ? -1 : 1).slice(0, 10), { cor: k === 'app' ? '#43807A' : '#4A3041', rotulo: fmtData })}</div>`).join('')}
        <div><h4>Passageiros por origem</h4>${barras(contar(pool, d => fonteDe(d)), { cor: '#B95946', rotulo: k => FONTES[k] })}</div></div></div>`;
  }
  function graficosFonte(rows, porViagem) {
    const V = viagensDe(rows);
    return `<div class="grid g3">
      <div class="painel"><h3>${porViagem ? 'Viagens' : 'Lançamentos'} por motorista</h3>${barras(contar(porViagem ? V.map(v => v[0]) : rows, d => d.motorista_id || ''), { cor: '#4A3041', rotulo: k => nomeMot(k) || 'Sem motorista' })}</div>
      <div class="painel"><h3>Passageiros por gerência</h3>${barras(contar(rows, d => d.area || d.gerencia || 'Não informada').slice(0, 15), { cor: '#43807A' })}</div>
      <div class="painel"><h3>Rotas mais feitas</h3>${barras(contar(porViagem ? V.map(v => v[0]) : rows, d => [d.origem, d.destino].filter(Boolean).join(' → ') || '—').slice(0, 12), { cor: '#B95946' })}</div>
    </div>`;
  }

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
    ['atendimento', 'Atendimento Araújo Abreu', d => ehSolicitacao(d) ? ATENDIMENTOS.indexOf(atend(d)) : -1],
    ['avaliacao', 'Avaliação', d => ehSolicitacao(d) ? (d.avaliacao || 0) : -1],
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
          ${ed ? '<button class="btn verde" id="novaDemanda">＋ Nova demanda</button><button class="btn" id="importar">⬆ Importar planilha</button><button class="btn claro" id="editarMassa">✎ Editar em massa</button>' : ''}
          <button class="btn claro" id="exportar">⬇ Exportar Excel</button>
        </div></div>
      <div class="abas-fonte" role="tablist">${[['', 'Todos os lançamentos'], ...Object.entries(FONTES)].map(([k, t]) => `<button class="aba ${(S.f.registro || '') === k ? 'ativa' : ''}" data-fonte="${k}" role="tab">${t}<small>${num(S.demandas.filter(d => !k || fonteDe(d) === k).length)}</small></button>`).join('')}</div>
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
    const per = S.f.dia ? fmtData(S.f.dia) : S.f.mes === 'todos' ? 'todo o período' : fmtMes(S.f.mes);
    const item = (canal, n, cls) => `<div class="card ${cls} card-canal ${S.f.canal === canal ? 'ativo' : ''}" data-canal="${esc(canal)}" title="Clique para filtrar (clique de novo para mostrar todos)">
      <small>${canal}</small><b>${num(n)}</b><em>${per}${base.length ? ' · ' + num(n / base.length * 100) + '%' : ''}</em></div>`;
    return `<div class="cards">${CANAIS.map((c, i) => item(c, base.filter(d => d.canal === c).length, ['', 'c2', 'c4'][i])).join('')}</div>`;
  }
  function linhaDemanda(d, ed) {
    const t = tipoDe(d.tipo_id);
    const traj = d.rota || [d.origem, d.destino].filter(Boolean).join(' → ');
    return `<tr data-id="${d.id}" class="${S.sel.has(d.id) ? 'marcada' : ''}">
      ${ed ? `<td class="sel"><input type="checkbox" class="marca" ${S.sel.has(d.id) ? 'checked' : ''}></td>` : ''}
      <td>${fmtData(d.data)}${horasTxt(d)}${d.folha_numero ? `<br><small class="folha-ref">${d.folha_id ? `<a href="${esc(urlArquivo(byId('folhas', d.folha_id)))}" target="_blank" rel="noopener" title="Ver folha digitalizada">📄</a>` : (d.origem_registro === 'app' ? '📱' : '📄')} Folha ${d.folha_numero}${d.folha_linha ? ' · L' + d.folha_linha : ''}</small>` : ''}</td>
      <td>${esc(d.canal)}</td>
      <td>${t ? `<span class="tipo-dot" style="background:${esc(t.cor)}"></span>${esc(t.nome)}` : d.canal === 'POOL Interno' ? '<span class="tag tag-pub">Atendimento ao público</span>' : '<span class="tag">Não classificado</span>'}</td>
      <td>${esc(d.gerencia || d.area || '')}</td>
      <td class="quebra">${esc(traj)}${d.solicitante ? `<br><small>👤 ${esc(d.solicitante)}${d.vinculo ? ' · ' + d.vinculo : ''}</small>` : ''}</td>
      <td>${ed && ehSolicitacao(d) ? `<select class="inl ${d.motorista_id ? '' : 'vazio-sel'}" data-campo="motorista_id" title="Motorista que atendeu"><option value="">— sem motorista —</option>${S.motoristas.filter(m => m.ativo || m.id === d.motorista_id).map(m => `<option value="${m.id}" ${m.id === d.motorista_id ? 'selected' : ''}>${esc(primeiroNome(m.nome))}</option>`).join('')}</select>`
        : esc(primeiroNome(nomeMot(d.motorista_id))) || '<span class="tag st-Pendente">sem motorista</span>'}</td>
      <td>${ed && ehSolicitacao(d) ? `<select class="inl ${d.veiculo_id ? '' : 'vazio-sel'}" data-campo="veiculo_id" title="Veículo do atendimento"><option value="">—</option>${S.veiculos.filter(v => v.ativo || v.id === d.veiculo_id).map(v => `<option value="${v.id}" ${v.id === d.veiculo_id ? 'selected' : ''}>${esc(v.codigo)}</option>`).join('')}</select>`
        : esc(codVei(d.veiculo_id))}</td>
      <td><span class="tag st-${slug(d.status)}">${esc(d.status)}</span></td>
      <td>${!ehSolicitacao(d) ? '<small class="na">—</small>' : ed
        ? `<div class="seg" data-campo="atendimento">${ATENDIMENTOS.map(a => `<button type="button" class="seg-b at-${slug(a)} ${a === atend(d) ? 'on' : ''}" data-val="${a}">${a}</button>`).join('')}</div>`
        : `<span class="tag at-${slug(atend(d))}">${esc(atend(d))}</span>`}</td>
      <td>${!ehSolicitacao(d) ? '<small class="na">—</small>' : ed
        ? `<div class="stars" data-campo="avaliacao" title="Avaliação do atendimento">${[1, 2, 3, 4, 5].map(n => `<button type="button" data-val="${n}" class="${n <= (d.avaliacao || 0) ? 'on' : ''}" title="${n} de 5">★</button>`).join('')}</div>`
        : `<span class="stars-ro">${d.avaliacao ? estrelas(d.avaliacao) : '—'}</span>`}</td>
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
      <select id="loteAtend"><option value="">Atendimento…</option>${ATENDIMENTOS.map(a => `<option>${a}</option>`).join('')}</select>
      <select id="lotePri"><option value="">Prioridade…</option>${PRIORIDADES.map(p => `<option>${p}</option>`).join('')}</select>
      <button class="btn verde mini" id="loteAplicar">Aplicar</button>
      <button class="btn vermelho mini" id="loteExcluir">Excluir</button>
      <button class="btn fantasma mini" id="loteLimpar">Limpar seleção</button></div>`;
  }
  VIEWS.demandas.ligar = () => {
    ligarFiltros();
    $$('.card-canal').forEach(c => c.addEventListener('click', () => { S.f.canal = S.f.canal === c.dataset.canal ? '' : c.dataset.canal; S.page = 0; render(true); }));
    $('#novaDemanda')?.addEventListener('click', () => formDemanda());
    $('#editarMassa')?.addEventListener('click', editarEmMassa);
    $$('[data-fonte]').forEach(b => b.addEventListener('click', () => { S.f.registro = b.dataset.fonte; S.page = 0; S.sel.clear(); render(true); }));
    $('#importar')?.addEventListener('click', abrirImportacao);
    $('#exportar').addEventListener('click', () => exportarDemandas(S._filtradas));
    $$('th[data-sort]').forEach(th => th.addEventListener('click', () => {
      const c = th.dataset.sort; S.sort = { col: c, dir: S.sort.col === c ? -S.sort.dir : (c === 'data' ? -1 : 1) }; render(true);
    }));
    $('#pgAnt')?.addEventListener('click', () => { S.page--; render(true); });
    $('#pgProx')?.addEventListener('click', () => { S.page++; render(true); });
    $$('[data-editar]').forEach(b => b.addEventListener('click', () => formDemanda(byId('demandas', b.dataset.editar))));
    $$('[data-excluir]').forEach(b => b.addEventListener('click', () => excluirDemandas([b.dataset.excluir])));
    $$('tbody tr[data-id]').forEach(tr => tr.addEventListener('dblclick', e => { if (podeEditar() && !e.target.closest('button,input,select,.seg,.stars')) formDemanda(byId('demandas', tr.dataset.id)); }));
    $$('.seg .seg-b').forEach(b => b.addEventListener('click', async () => {
      const id = b.closest('tr').dataset.id; if (b.classList.contains('on')) return;
      b.parentElement.querySelectorAll('.seg-b').forEach(x => x.classList.toggle('on', x === b));
      if (await salvarDemanda({ id, atendimento: b.dataset.val }, true)) toast(`Atendimento: ${b.dataset.val}.`, 'ok');
    }));
    $$('.stars button').forEach(b => b.addEventListener('click', async () => {
      const id = b.closest('tr').dataset.id, d = byId('demandas', id);
      const n = +b.dataset.val, novo = d.avaliacao === n ? null : n;  // clicar na mesma estrela apaga a nota
      if (await salvarDemanda({ id, avaliacao: novo }, true)) toast(novo ? `Avaliação: ${novo} estrela(s).` : 'Avaliação removida.', 'ok');
    }));
    $$('select.inl').forEach(el => el.addEventListener('change', async () => {
      const id = el.closest('tr').dataset.id, campo = el.dataset.campo;
      el.disabled = true;
      const ok = await salvarDemanda({ id, [campo]: el.value || null }, true);
      if (ok) toast({ motorista_id: 'Motorista', veiculo_id: 'Veículo', atendimento: 'Atendimento' }[campo] + ' salvo.', 'ok');
      else el.disabled = false;
    }));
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
    if (v('#loteAtend')) patch.atendimento = v('#loteAtend');
    if ((patch.atendimento || patch.motorista_id !== undefined || patch.veiculo_id !== undefined) && [...S.sel].some(id => !ehSolicitacao(byId('demandas', id) || {}))) {
      if (!confirm('Atendimento, motorista e veículo valem só para Extra POOL e Táxi Externo. As linhas do POOL Interno selecionadas também serão alteradas. Continuar?')) return;
    }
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
  function editarEmMassa() {
    const ids = S.sel.size ? [...S.sel] : (S._filtradas || []).map(d => d.id);
    if (!ids.length) return toast('Nenhuma demanda no filtro.', 'erro');
    const NA = '__na', RM = '__rm';
    const s2 = (name, lista, rm) => `<select name="${name}"><option value="${NA}">— não alterar —</option>${rm ? `<option value="${RM}">(deixar em branco)</option>` : ''}${lista.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join('')}</select>`;
    const t = (name, ph) => `<input name="${name}" placeholder="${ph || 'não alterar'}">`;
    modal(`Editar em massa · ${num(ids.length)} demanda(s)`, `
      <div class="aviso">${S.sel.size ? `Vai alterar as <b>${num(ids.length)} demandas selecionadas</b>.` : `Nenhuma linha marcada: vai alterar <b>todas as ${num(ids.length)} demandas do filtro atual</b>. Use os filtros (ex.: busca "folha 303") para escolher quais.`}
        Só os campos preenchidos são alterados; o resto fica como está.</div>
      <div class="form">
        <label>Data<input type="date" name="data"></label>
        <label>Canal${s2('canal', CANAIS.map(c => [c, c]))}</label>
        <label>Tipo${s2('tipo_id', S.tipos.filter(x => x.ativo).map(x => [x.id, x.nome]), true)}</label>
        <label>Status${s2('status', STATUS.map(x => [x, x]))}</label>
        <label>Atendimento Araújo Abreu${s2('atendimento', ATENDIMENTOS.map(x => [x, x]))}</label>
        <label>Prioridade${s2('prioridade', PRIORIDADES.map(x => [x, x]))}</label>
        <label>Motorista${s2('motorista_id', S.motoristas.filter(m => m.ativo).map(m => [m.id, m.nome]), true)}</label>
        <label>Veículo${s2('veiculo_id', S.veiculos.filter(v => v.ativo).map(v => [v.id, v.codigo]), true)}</label>
        <label>Gerência solicitante${t('gerencia')}</label>
        <label>Área / Gerência de área${t('area')}</label>
        <label>Origem${t('origem')}</label>
        <label>Destino${t('destino')}</label>
        <label>Hydro / Terceiro${s2('vinculo', [['Hydro', 'Hydro'], ['Terceiro', 'Terceiro']], true)}</label>
        <label>Avaliação${s2('avaliacao', [1, 2, 3, 4, 5].map(n => [String(n), estrelas(n)]), true)}</label>
        <label class="full">Observação (substitui a atual)${t('observacao')}</label>
      </div>`, {
      salvar: async m => {
        const patch = {};
        $$('[name]', m).forEach(el => {
          const v = el.value.trim();
          if (!v || v === NA) return;
          patch[el.name] = v === RM ? null : (['gerencia', 'area'].includes(el.name) ? v.toUpperCase() : el.name === 'avaliacao' ? +v : v);
        });
        if (!Object.keys(patch).length) { toast('Preencha ao menos um campo.', 'erro'); return false; }
        if (!confirm(`Alterar ${Object.keys(patch).length} campo(s) em ${num(ids.length)} demanda(s)?`)) return false;
        try {
          for (let i = 0; i < ids.length; i += 200) {
            const { data, error } = await sb.from('demandas').update(patch).in('id', ids.slice(i, i + 200)).select();
            if (error) throw error;
            data.forEach(r => aplicar('demandas', 'UPDATE', r));
          }
          toast(`${num(ids.length)} demanda(s) atualizada(s).`, 'ok'); S.sel.clear(); render(true);
        } catch (e) { erro(e, 'Editar em massa'); return false; }
      }
    });
  }
  function horasTxt(d) {
    const h = x => x ? x.slice(0, 5) : '';
    const dest = d.hora_destino ? ` → ${d.chegada_gps ? '📍' : d.hora_destino_estimada ? '≈' : ''}${h(d.hora_destino)}` : '';
    if (d.hora || d.hora_fim || d.hora_destino) return `<br><small title="Solicitou – POOL chegou no passageiro → chegada no destino${d.hora_destino_estimada ? ' (estimada pelo tempo médio da rota)' : ''}">${h(d.hora) || '--:--'}${d.hora_fim ? '–' + h(d.hora_fim) : ''}${dest}</small>`;
    return '';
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
        <div class="acoes">${ed ? '<button class="btn verde" id="novaHE">＋ Lançar horas</button><button class="btn claro" id="importarHE" title="Envie uma planilha com Colaborador, Data, Horas e Motivo: adiciona as novas e atualiza as que já existem">⬆ Importar Excel</button><input type="file" id="arqHE" accept=".xlsx,.xls,.csv" hidden>' : ''}<button class="btn claro" id="exportarHE">⬇ Exportar Excel</button></div></div>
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
    $('#exportarHE').addEventListener('click', () => exportar(S._heFiltradas.map(h => ({ Colaborador: nomeMot(h.motorista_id), Data: fmtData(h.data), Horas: Number(h.horas), Motivo: h.motivo || '', ID: h.id })), 'horas-extras'));
    $('#importarHE')?.addEventListener('click', () => $('#arqHE').click());
    $('#arqHE')?.addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) importarHoras(f); });
    $$('[data-he]').forEach(b => b.addEventListener('click', () => formHE(byId('horas', b.dataset.he))));
    $$('[data-heexc]').forEach(b => b.addEventListener('click', async () => {
      if (!confirm('Excluir este lançamento de horas extras?')) return;
      const { error } = await sb.from('horas_extras').delete().eq('id', b.dataset.heexc);
      if (error) return erro(error, 'Excluir');
      aplicar('horas_extras', 'DELETE', null, { id: b.dataset.heexc }); toast('Lançamento excluído.', 'ok'); render();
    }));
  };

  // Importar planilha de horas extras: novas linhas entram, as que já existem são atualizadas (nada é apagado).
  // Colunas reconhecidas: Colaborador/Nome/Motorista/Matrícula · Data · Horas · Motivo · ID (vem no "Exportar Excel")
  async function importarHoras(arq) {
    const chave = t => semAcento(t).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
    const dataISO = (v, txt) => {
      if (v instanceof Date && !isNaN(v)) return new Date(v.getTime() - v.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      if (typeof v === 'number' && v > 20000 && v < 80000) { const d = XLSX.SSF.parse_date_code(v); return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`; }
      const t = String(txt || v || '').trim(); let m;
      if ((m = t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/))) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      if ((m = t.match(/^(\d{4})-(\d{2})-(\d{2})/))) return `${m[1]}-${m[2]}-${m[3]}`;
      return null;
    };
    const horasDe = (v, txt) => {
      const t = String(txt ?? '').trim(); let m;
      if ((m = t.match(/^(\d+):(\d{2})(?::\d{2})?$/))) return +m[1] + +m[2] / 60; // 1:43 = 1h43min
      if (typeof v === 'number') return v;
      const n = Number(t.replace(/h$/i, '').replace(/\./g, t.includes(',') ? '' : '.').replace(',', '.'));
      return isNaN(n) ? null : n;
    };
    // colaborador: nome completo, primeiro + último nome, só o primeiro nome (se único) ou matrícula
    const pessoas = S.motoristas.map(m => ({ m, n: chave(m.nome), p: chave(m.nome).split(' ') }));
    const acharPessoa = txt => {
      const k = chave(txt); if (!k) return null;
      const mat = S.motoristas.find(m => m.matricula && String(m.matricula) === k); if (mat) return mat;
      let c = pessoas.filter(x => x.n === k); if (c.length === 1) return c[0].m;
      const w = k.split(' ');
      c = pessoas.filter(x => w.every(p => x.p.includes(p))); if (c.length === 1) return c[0].m;
      c = pessoas.filter(x => x.p[0] === w[0] && (w.length === 1 || x.p.includes(w[w.length - 1]))); if (c.length === 1) return c[0].m;
      return null;
    };
    try {
      toast('Lendo a planilha…');
      const wb = XLSX.read(await arq.arrayBuffer(), { type: 'array', cellDates: true });
      const linhas = []; const naoAchei = new Map(); let invalidas = 0;
      wb.SheetNames.forEach(aba => {
        const ws = wb.Sheets[aba];
        const RAW = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' }), TXT = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
        const hi = RAW.slice(0, 15).findIndex(r => { const h = r.map(chave); return h.some(x => /^(colaborador|nome|motorista|funcionario|matricula)/.test(x)) && h.some(x => /^data/.test(x)) && h.some(x => /^(horas?|he|qtd|quantidade|total)/.test(x)); });
        if (hi < 0) return;
        const H = RAW[hi].map(chave), col = re => H.findIndex(x => re.test(x));
        const ic = col(/^(colaborador|nome|motorista|funcionario)/), im = col(/^matricula/), idt = col(/^data/), ih = col(/^(horas?|he|qtd|quantidade|total)/), imo = col(/^(motivo|descricao|observacao|obs|atividade|justificativa)/), iid = col(/^id$/);
        for (let r = hi + 1; r < RAW.length; r++) {
          const R = RAW[r], T = TXT[r] || [];
          if (!R.some(x => String(x).trim())) continue;
          const nome = ic >= 0 ? R[ic] : '', pessoa = acharPessoa(nome) || (im >= 0 ? acharPessoa(R[im]) : null);
          const data = dataISO(R[idt], T[idt]), horas = horasDe(R[ih], T[ih]);
          if (!data || horas == null || horas < 0 || horas > 24) { invalidas++; continue; }
          if (!pessoa) { const k = String(nome || R[im] || '').trim() || '(sem nome)'; naoAchei.set(k, (naoAchei.get(k) || 0) + 1); continue; }
          linhas.push({ id: iid >= 0 && String(R[iid]).length > 30 ? String(R[iid]).trim() : null, motorista_id: pessoa.id, data, horas: Math.round(horas * 100) / 100, motivo: imo >= 0 ? String(T[imo] || R[imo] || '').trim() || null : null });
        }
      });
      if (!linhas.length && !naoAchei.size) return toast('Não achei as colunas Colaborador, Data e Horas na planilha.', 'erro');
      // compara com o que já está salvo
      const porId = new Map(S.horas.map(h => [h.id, h]));
      const k3 = h => h.motorista_id + '|' + h.data + '|' + chave(h.motivo);
      const porChave = new Map(); S.horas.forEach(h => { if (!porChave.has(k3(h))) porChave.set(k3(h), h); });
      const novos = [], muda = []; let iguais = 0; const vistos = new Set();
      linhas.forEach(l => {
        const ex = (l.id && porId.get(l.id)) || porChave.get(k3(l));
        if (ex) {
          if (vistos.has(ex.id)) return; vistos.add(ex.id);
          const dif = Number(ex.horas) !== l.horas || ex.data !== l.data || ex.motorista_id !== l.motorista_id || (l.motivo || '') !== (ex.motivo || '');
          if (dif) muda.push({ id: ex.id, motorista_id: l.motorista_id, data: l.data, horas: l.horas, motivo: l.motivo }); else iguais++;
        } else { const { id, ...v } = l; novos.push(v); }
      });
      const somaN = novos.reduce((a, x) => a + x.horas, 0);
      modal('Importar horas extras', `<div class="imp-he">
        <p>Planilha <b>${esc(arq.name)}</b> — ${num(linhas.length)} linha(s) lidas.</p>
        <div class="cards"><div class="card c3"><small>Novas</small><b>${num(novos.length)}</b><em>${num(somaN, 1)}h a adicionar</em></div>
          <div class="card c4"><small>Atualizadas</small><b>${num(muda.length)}</b><em>já existiam, com mudança</em></div>
          <div class="card"><small>Iguais</small><b>${num(iguais)}</b><em>nada muda</em></div></div>
        ${naoAchei.size ? `<p class="aviso-imp">⚠ <b>${num([...naoAchei.values()].reduce((a, b) => a + b, 0))}</b> linha(s) com colaborador que não está cadastrado (não serão importadas): ${[...naoAchei.keys()].slice(0, 8).map(esc).join(', ')}${naoAchei.size > 8 ? '…' : ''}</p>` : ''}
        ${invalidas ? `<p class="aviso-imp">⚠ ${num(invalidas)} linha(s) sem data ou horas válidas foram ignoradas.</p>` : ''}
        ${novos.length ? `<div class="tabela" style="max-height:240px"><table><thead><tr><th>Colaborador</th><th>Data</th><th>Horas</th><th>Motivo</th></tr></thead><tbody>${novos.slice(0, 50).map(v => `<tr><td>${esc(nomeMot(v.motorista_id))}</td><td>${fmtData(v.data)}</td><td>${num(v.horas, 2)}</td><td>${esc(v.motivo || '')}</td></tr>`).join('')}</tbody></table></div>` : ''}
        <p class="sub">Nada é apagado. Linhas com o mesmo colaborador, data e motivo (ou o mesmo ID do "Exportar Excel") são atualizadas.</p></div>`, {
        salvar: async () => {
          if (!novos.length && !muda.length) { toast('Nada novo para salvar.'); return; }
          let feitos = 0;
          for (let i = 0; i < novos.length; i += 200) {
            const { data, error } = await sb.from('horas_extras').insert(novos.slice(i, i + 200)).select();
            if (error) { erro(error, 'Importar horas'); return false; }
            data.forEach(r => aplicar('horas_extras', 'INSERT', r)); feitos += data.length;
          }
          for (const u of muda) {
            const { id, ...v } = u;
            const { data, error } = await sb.from('horas_extras').update(v).eq('id', id).select();
            if (error) { erro(error, 'Atualizar horas'); return false; }
            data.forEach(r => aplicar('horas_extras', 'UPDATE', r)); feitos++;
          }
          toast(`Planilha importada: ${novos.length} nova(s), ${muda.length} atualizada(s).`, 'ok'); render();
        }
      });
    } catch (e) { erro(e, 'Ler planilha'); }
  }

  // ---------- Equipe ----------
  // tempo entre uma data e hoje, por extenso ("2 anos e 3 meses")
  function duracao(iso) {
    if (!iso) return '';
    const a = new Date(iso + 'T12:00:00'), h = new Date();
    let m = (h.getFullYear() - a.getFullYear()) * 12 + h.getMonth() - a.getMonth(); if (h.getDate() < a.getDate()) m--;
    if (m < 0) return 'começa em ' + fmtData(iso);
    const an = Math.floor(m / 12), me = m % 12;
    return [an ? `${an} ano${an > 1 ? 's' : ''}` : '', me || !an ? `${me} ${me === 1 ? 'mês' : 'meses'}` : ''].filter(Boolean).join(' e ');
  }
  const diasAte = iso => iso ? Math.round((new Date(iso + 'T12:00:00') - new Date(hojeISO() + 'T12:00:00')) / 864e5) : null;
  function situacao(vence) {
    const d = diasAte(vence);
    if (d == null) return { cls: 'sem', txt: 'sem vencimento' };
    if (d < 0) return { cls: 'vencido', txt: `vencido há ${-d} dia${d === -1 ? '' : 's'}`, d };
    if (d <= 30) return { cls: 'vence', txt: d === 0 ? 'vence hoje' : `vence em ${d} dia${d === 1 ? '' : 's'}`, d };
    return { cls: 'ok', txt: `válido até ${fmtData(vence)}`, d };
  }
  const chipVenc = (vence, realizado) => { const s2 = situacao(vence); return `<span class="venc ${s2.cls}" title="${realizado ? 'Realizado em ' + fmtData(realizado) + ' · ' : ''}${vence ? 'Vence em ' + fmtData(vence) : 'Sem data de vencimento'}">${s2.txt}</span>`; };
  // tudo que tem validade de um colaborador: CNH, liberações e treinamentos
  function itensValidade(m) {
    return [
      { tipo: 'CNH', nome: `CNH ${m.cnh || ''}`.trim(), realizado: m.primeira_habilitacao, vence: m.cnh_vencimento },
      { tipo: 'LIB_USINA', nome: 'Liberação para dirigir · Usina', realizado: m.lib_usina_em, vence: m.lib_usina_vence },
      { tipo: 'LIB_MINA', nome: 'Liberação para dirigir · Mina', realizado: m.lib_mina_em, vence: m.lib_mina_vence },
      ...S.treinamentos.filter(t => t.motorista_id === m.id).map(t => ({ tipo: 'TREIN', id: t.id, nome: t.nome, realizado: t.realizado_em, vence: t.vence_em }))
    ];
  }
  VIEWS.equipe = () => {
    const mesAtual = hojeISO().slice(0, 7);
    const ativos = S.motoristas.filter(m => m.ativo);
    const alertas = ativos.flatMap(m => itensValidade(m).filter(x => x.vence && diasAte(x.vence) <= 30).map(x => ({ ...x, m })))
      .sort((a, b) => a.vence.localeCompare(b.vence));
    const vencidos = alertas.filter(a => diasAte(a.vence) < 0).length;
    const cards = [...S.motoristas].sort((a, b) => (b.ativo - a.ativo) || a.nome.localeCompare(b.nome)).map(m => {
      const minhas = S.demandas.filter(d => d.motorista_id === m.id);
      const he = S.horas.filter(h => h.motorista_id === m.id).reduce((s, h) => s + Number(h.horas), 0);
      const tr = S.treinamentos.filter(t => t.motorista_id === m.id).sort((a, b) => a.nome.localeCompare(b.nome));
      const linhas = [['Matrícula', esc(m.matricula)],
        ['Admissão', m.admissao ? `${fmtData(m.admissao)} <small>(${duracao(m.admissao)} de empresa)</small>` : ''],
        ['Tempo no POOL', m.inicio_pool_data ? `<b>${duracao(m.inicio_pool_data)}</b> <small>desde ${fmtData(m.inicio_pool_data)}</small>` : esc(m.inicio_pool)],
        ['Área de atuação', esc(m.area_atuacao)],
        ['CNH', m.cnh || m.cnh_vencimento ? `${esc(m.cnh || '—')} ${chipVenc(m.cnh_vencimento)}` : ''],
        ['1ª habilitação', m.primeira_habilitacao ? `${fmtData(m.primeira_habilitacao)} <small>(${duracao(m.primeira_habilitacao)} habilitado)</small>` : ''],
        ['Liberação Usina', m.lib_usina_em || m.lib_usina_vence ? `${m.lib_usina_em ? fmtData(m.lib_usina_em) : '—'} ${chipVenc(m.lib_usina_vence, m.lib_usina_em)}` : ''],
        ['Liberação Mina', m.lib_mina_em || m.lib_mina_vence ? `${m.lib_mina_em ? fmtData(m.lib_mina_em) : '—'} ${chipVenc(m.lib_mina_vence, m.lib_mina_em)}` : ''],
        ['Escolaridade', esc(m.escolaridade)],
        ['Atendimentos', `${num(minhas.length)} (${num(minhas.filter(d => mesDe(d.data) === mesAtual).length)} no mês)`], ['Horas extras', num(he, 1) + 'h']].filter(l => l[1]);
      return `<article class="pessoa ${m.ativo ? '' : 'inativo'}">
        <div class="foto">${m.foto ? `<img src="${esc(m.foto)}" alt="Foto de ${esc(m.nome)}">` : iniciais(m.nome)}</div>
        <div class="info"><h3>${esc(m.nome)}</h3><div class="papel">${esc(m.funcao || '')}${m.ativo ? '' : ' · inativo'}</div>
          <dl>${linhas.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('')}</dl>
          ${m.ativo && !/^\d{4}$/.test((m.matricula || '').trim()) ? '<div class="aviso-mat">⚠ Sem matrícula de 4 números: não consegue entrar no app do POOL</div>' : ''}
          ${tr.length ? `<div class="trein"><b>Treinamentos</b>${tr.map(t => `<div><span>${esc(t.nome)}${t.realizado_em ? ` <small>· feito em ${fmtData(t.realizado_em)}</small>` : ' <small>· sem data de realização</small>'}</span>${chipVenc(t.vence_em, t.realizado_em)}</div>`).join('')}</div>` : ''}
          ${ehAdmin() ? `<div class="rodape-p"><button class="btn claro mini" data-mot="${m.id}">✎ Editar</button></div>` : ''}
        </div></article>`;
    }).join('');
    const email = S.config?.email_avisos;
    return `<div class="topo"><div><h1>Equipe do processo</h1><p class="sub">Cadastro dos colaboradores do POOL · ${ativos.length} ativos</p></div>
      <div class="acoes">${ehAdmin() ? '<button class="btn claro" id="cfgAviso">✉ Avisos por e-mail</button><button class="btn verde" id="novoMot">＋ Novo colaborador</button>' : ''}</div></div>
      <div class="painel venc-painel"><h3>Vencimentos <span>CNH, liberações e treinamentos · aviso por e-mail${destinatarios().length ? ' para ' + esc(destinatarios().map(d => `${d.funcao ? d.funcao + ' ' : ''}(${d.dias}d)`).join(', ')) : ' (configure os destinatários)'}</span></h3>
        ${alertas.length ? `<div class="cards"><div class="card c4"><small>Vencidos</small><b>${vencidos}</b><em>precisam ser refeitos</em></div><div class="card c5"><small>Vencem em até 30 dias</small><b>${alertas.length - vencidos}</b><em>programar a realização</em></div></div>
        <div class="tabela"><table><thead><tr><th>Colaborador</th><th>Item</th><th>Realizado em</th><th>Vence em</th><th>Situação</th><th></th></tr></thead><tbody>
        ${alertas.map(a => `<tr><td>${esc(a.m.nome)}</td><td>${esc(a.nome)}</td><td>${fmtData(a.realizado) || '—'}</td><td>${fmtData(a.vence)}</td><td>${chipVenc(a.vence)}</td><td>${ehAdmin() ? `<button class="btn claro mini" data-mot="${a.m.id}">✎</button>` : ''}</td></tr>`).join('')}
        </tbody></table></div>` : '<div class="vazio">✔ Nada vencido nem vencendo nos próximos 30 dias.</div>'}</div>
      <div class="equipe">${cards || '<div class="vazio">Nenhum colaborador cadastrado.</div>'}</div>`;
  };
  VIEWS.equipe.ligar = () => {
    $('#novoMot')?.addEventListener('click', () => formMotorista());
    $('#cfgAviso')?.addEventListener('click', configurarAviso);
    $$('[data-mot]').forEach(b => b.addEventListener('click', () => formMotorista(byId('motoristas', b.dataset.mot))));
  };
  // destinatários dos avisos: cada um com a sua antecedência (ex.: técnico de segurança 30 dias, preposto 7 dias)
  function destinatarios() {
    try { const d = JSON.parse(S.config?.avisos_destinatarios || '[]'); if (d.length) return d; } catch { }
    return (S.config?.email_avisos || '').split(/[;,\s]+/).filter(Boolean).map(email => ({ email, funcao: '', dias: 30, no_vencimento: true }));
  }
  const emailOk = e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);
  async function checarAvisos(teste) {
    const r = await fetch(`${CFG.SUPABASE_URL}/functions/v1/avisar-vencimentos${teste ? '?teste=1' : ''}`, { method: 'POST', headers: { apikey: CFG.SUPABASE_KEY, 'Content-Type': 'application/json' }, body: '{}' });
    return r.json();
  }
  function configurarAviso() {
    const D = destinatarios().map(d => ({ ...d }));
    if (!D.length) D.push({ email: '', funcao: 'Técnico de segurança', dias: 30, no_vencimento: true }, { email: '', funcao: 'Preposto', dias: 7, no_vencimento: true });
    const md = modal('Avisos de vencimento por e-mail', `<div class="form">
      <div class="full aviso">Todo dia às 8h (e logo depois de salvar um colaborador) o sistema confere CNH, liberações e treinamentos.
        Cada pessoa abaixo recebe <b>uma vez</b> quando o item entra na antecedência dela e, se marcado, de novo <b>no dia do vencimento</b>.</div>
      <div class="full" id="destBox"></div>
      <div class="full"><button type="button" class="btn claro" id="maisDest">＋ Adicionar destinatário</button></div>
      <div class="full"><button type="button" class="btn verde" id="testeAviso">✉ Salvar e enviar e-mail de teste agora</button><div id="testeRes" class="sub" style="margin-top:6px"></div></div></div>`, {
      salvar: async () => { const ok = await salvarDest(); if (!ok) return false; toast('Destinatários salvos.', 'ok'); render(); checarAvisos(false).catch(() => { }); }
    });
    const ler = () => $$('#destBox .dest-l', md).forEach((l, i) => Object.assign(D[i], {
      email: $('[data-d=email]', l).value.trim(), funcao: $('[data-d=funcao]', l).value.trim(),
      dias: +$('[data-d=dias]', l).value || 0, no_vencimento: $('[data-d=venc]', l).checked
    }));
    const pinta = () => {
      $('#destBox', md).innerHTML = `<div class="dest-cab"><span>E-mail</span><span>Função</span><span>Avisar com</span><span>No vencimento</span><span></span></div>` +
        D.map((d, i) => `<div class="dest-l">
          <input data-d="email" type="email" value="${esc(d.email)}" placeholder="nome@empresa.com">
          <input data-d="funcao" value="${esc(d.funcao || '')}" placeholder="Ex.: Preposto" list="lFuncAv">
          <span class="dias-in"><input data-d="dias" type="number" min="0" max="365" value="${d.dias}"> dias antes</span>
          <label class="chk"><input data-d="venc" type="checkbox" ${d.no_vencimento ? 'checked' : ''}> sim</label>
          <button type="button" class="btn claro mini" data-dx="${i}" title="Remover">✕</button></div>`).join('') +
        '<datalist id="lFuncAv"><option value="Técnico de segurança"><option value="Preposto"><option value="Coordenação"><option value="Supervisor"></datalist>';
      $$('[data-dx]', md).forEach(b => b.addEventListener('click', () => { ler(); D.splice(+b.dataset.dx, 1); pinta(); }));
    };
    pinta();
    $('#maisDest', md).addEventListener('click', () => { ler(); D.push({ email: '', funcao: '', dias: 30, no_vencimento: true }); pinta(); });
    async function salvarDest() {
      ler();
      const lista = D.filter(d => d.email);
      const ruim = lista.find(d => !emailOk(d.email));
      if (ruim) { toast(`E-mail inválido: ${ruim.email}`, 'erro'); return false; }
      const valor = JSON.stringify(lista);
      const { error } = await sb.from('configuracoes').upsert([{ chave: 'avisos_destinatarios', valor, updated_at: new Date().toISOString() }, { chave: 'email_avisos', valor: lista.map(d => d.email).join(', ') || null, updated_at: new Date().toISOString() }]);
      if (error) { erro(error, 'Salvar destinatários'); return false; }
      S.config = { ...S.config, avisos_destinatarios: valor, email_avisos: lista.map(d => d.email).join(', ') };
      return true;
    }
    $('#testeAviso', md).addEventListener('click', async () => {
      const res = $('#testeRes', md);
      if (!(await salvarDest())) return;
      if (!D.some(d => d.email)) return toast('Cadastre ao menos um e-mail.', 'erro');
      res.textContent = 'Enviando…';
      try {
        const j = await checarAvisos(true);
        res.innerHTML = j.resultado ? Object.entries(j.resultado).map(([e, v]) => `${v.startsWith('erro') ? '⚠' : '✔'} <b>${esc(e)}</b>: ${esc(v.replace(/^erro: /, ''))}`).join('<br>') : '⚠ ' + esc(j.motivo || 'não foi possível enviar');
      } catch (e) { res.textContent = '⚠ ' + (e.message || e); }
    });
  }


  // ---------- Cadastros ----------
  VIEWS.cadastros = () => {
    const adm = ehAdmin();
    const uso = (campo, id) => S.demandas.filter(d => d[campo] === id).length;
    return `<div class="topo"><div><h1>Cadastros</h1><p class="sub">Tipos de demanda, veículos, usuários e locais/cercas${adm ? '' : ' · somente administradores podem alterar'}</p></div></div>
      <div class="sub-abas"><button type="button" class="seg-b on">📇 Cadastros gerais</button><a class="seg-b" href="#locais">🗺 Locais e cercas (mapa)</a></div>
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
      <div class="painel"><h3>Locais com cerca (GPS do app) <button class="btn verde mini" id="irMapaCercas">🗺 Abrir o mapa para criar e conferir cercas</button></h3>
        <p class="sub">O app usa estes locais para preencher a origem pelo GPS e registrar a hora real de chegada no destino. Os sinônimos ajudam o ditado.</p>
        <div id="cercasBox" class="vazio">Carregando…</div></div>
      <div class="painel"><h3>Tempo médio de viagem por rota ${podeEditar() ? '<label class="btn verde mini" style="cursor:pointer">⬆ Importar planilha de tempos<input type="file" id="tempoArq" accept=".xlsx,.xls" hidden></label>' : ''}</h3>
        <p class="sub">Usado pelo app do motorista para estimar a hora de chegada no destino. Rotas sem histórico usam a média geral. Importe a planilha "CONTROLE DO ATENDIMENTO POOL" (abas com as colunas ORIGEM, DESTINO e tempo) para atualizar.</p>
        <div id="temposBox" class="vazio">Carregando…</div></div>
      ${SEM_LOGIN ? '' : `<div class="painel"><h3>Usuários com acesso</h3>
        <div class="aviso">Para dar acesso a alguém: no Supabase, abra <b>Authentication → Users → Add user</b> e cadastre e-mail e senha. A pessoa entra como <b>Editor</b>; aqui você pode mudar o nível.</div>
        <div class="tabela"><table><thead><tr><th>E-mail</th><th>Nome</th><th>Nível</th></tr></thead><tbody>
        ${S.perfis.map(p => `<tr><td>${esc(p.email)}</td><td>${esc(p.nome || '')}</td><td>${adm && p.id !== S.user.id
          ? `<select data-papel="${p.id}">${['admin', 'editor', 'leitor'].map(r => `<option value="${r}" ${r === p.papel ? 'selected' : ''}>${{ admin: 'Administrador', editor: 'Editor', leitor: 'Somente leitura' }[r]}</option>`).join('')}</select>`
          : esc({ admin: 'Administrador', editor: 'Editor', leitor: 'Somente leitura' }[p.papel])}</td></tr>`).join('')}</tbody></table></div></div>`}`;
  };
  async function mostrarTempos() {
    const box = $('#temposBox'); if (!box) return;
    const { data, error, count } = await sb.from('tempos_rota').select('origem,destino,minutos,viagens', { count: 'exact' }).order('viagens', { ascending: false }).limit(12);
    if (error) { box.textContent = 'Não foi possível ler os tempos: ' + error.message; return; }
    const geral = (await sb.from('tempos_rota').select('minutos,viagens').eq('origem', '*').maybeSingle()).data;
    box.className = '';
    box.innerHTML = `<p><b>${num(Math.max(0, (count || 0) - (geral ? 1 : 0)))}</b> rotas com tempo · média geral <b>${geral ? String(geral.minutos).replace('.', ',') + ' min' : '—'}</b>${geral ? ` (${num(geral.viagens)} viagens)` : ''}</p>
      <div class="tabela"><table><thead><tr><th>Rota mais frequente</th><th>Tempo médio</th><th>Viagens</th></tr></thead><tbody>
      ${(data || []).filter(r => r.origem !== '*').map(r => `<tr><td>${esc(r.origem)} → ${esc(r.destino)}</td><td>${String(r.minutos).replace('.', ',')} min</td><td>${num(r.viagens)}</td></tr>`).join('')}</tbody></table></div>`;
  }
  async function importarTempos(arq) {
    const chave = t => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
    const minutos = v => {
      if (typeof v === 'number') return v > 0 && v < 1 ? v * 1440 : null;
      const m = String(v || '').match(/^(\d+):(\d{2})(?::(\d{2}))?$/); return m ? +m[1] * 60 + +m[2] + (+m[3] || 0) / 60 : null;
    };
    try {
      toast('Lendo a planilha…');
      const wb = XLSX.read(await arq.arrayBuffer(), { type: 'array' });
      const R = new Map(); let todos = 0, soma = 0, abas = 0;
      wb.SheetNames.forEach(nome => {
        const L = XLSX.utils.sheet_to_json(wb.Sheets[nome], { header: 1, raw: true, defval: '' });
        const hi = L.slice(0, 10).findIndex(r => r.map(chave).includes('ORIGEM') && r.map(chave).includes('DESTINO') && r.map(chave).includes('TEMPO'));
        if (hi < 0) return;
        abas++;
        const H = L[hi].map(chave), io = H.indexOf('ORIGEM'), id = H.indexOf('DESTINO'), it = H.indexOf('TEMPO');
        L.slice(hi + 1).forEach(r => {
          const o = chave(r[io]).replace('LABORAT0RIO', 'LABORATORIO'), d = chave(r[id]).replace('LABORAT0RIO', 'LABORATORIO'), t = minutos(r[it]);
          if (!o || !d || !t || t >= 240) return;
          const k = o + '|' + d, x = R.get(k) || [0, 0]; x[0] += t; x[1]++; R.set(k, x); todos++; soma += t;
        });
      });
      if (!todos) return toast('Não encontrei abas com as colunas ORIGEM, DESTINO e tempo.', 'erro');
      const linhas = [...R.entries()].map(([k, [t, n]]) => { const [o, d] = k.split('|'); return { origem: o, destino: d, minutos: Math.round(t / n * 10) / 10, viagens: n, updated_at: new Date().toISOString() }; });
      linhas.push({ origem: '*', destino: '*', minutos: Math.round(soma / todos * 10) / 10, viagens: todos, updated_at: new Date().toISOString() });
      if (!confirm(`Encontrei ${num(todos)} viagens com tempo em ${abas} aba(s): ${num(linhas.length - 1)} rotas, média geral ${String(linhas[linhas.length - 1].minutos).replace('.', ',')} min. Atualizar os tempos?`)) return;
      for (let i = 0; i < linhas.length; i += 500) {
        const { error } = await sb.from('tempos_rota').upsert(linhas.slice(i, i + 500), { onConflict: 'origem,destino' });
        if (error) throw error;
      }
      toast(`Tempos atualizados: ${num(linhas.length - 1)} rotas.`, 'ok'); mostrarTempos();
    } catch (e) { erro(e, 'Importar tempos'); }
  }
  async function mostrarCercas() {
    const box = $('#cercasBox'); if (!box) return;
    const { data, error } = await sb.from('locais').select('*').order('nome');
    if (error) { box.textContent = 'Não foi possível ler os locais: ' + error.message; return; }
    box.className = '';
    box.innerHTML = `<p><b>${num(data.length)}</b> locais</p><div class="tabela" style="max-height:320px;overflow:auto"><table><thead><tr><th>Local</th><th>Raio</th><th>Sinônimos (ditado)</th><th></th></tr></thead><tbody>
      ${data.map(l => `<tr><td><b>${esc(l.nome)}</b></td><td>${l.raio_m} m</td><td class="quebra"><small>${esc((l.sinonimos || []).join(', '))}</small></td><td><a href="#locais" data-vermapa="${esc(l.id)}">ver no mapa</a></td></tr>`).join('')}</tbody></table></div>`;
  }
  async function importarCercas(arq) {
    try {
      const J = JSON.parse(await arq.text());
      const linhas = (Array.isArray(J) ? J : []).filter(c => c.id && c.centro?.length === 2 && c.nomes?.length).map(c => ({
        id: String(c.id), nome: String(c.nomes[0]), sinonimos: [...new Set(c.nomes.slice(1).map(String))], lat: +c.centro[0], lng: +c.centro[1], raio_m: Math.round(+c.raio_m || 30), ativo: true, updated_at: new Date().toISOString() }));
      if (!linhas.length) return toast('Arquivo sem locais no formato esperado (id, nomes, centro, raio_m).', 'erro');
      if (!confirm(`Importar/atualizar ${linhas.length} locais com cerca?`)) return;
      const { error } = await sb.from('locais').upsert(linhas, { onConflict: 'id' });
      if (error) throw error;
      toast(`${linhas.length} locais atualizados.`, 'ok'); mostrarCercas();
    } catch (e) { erro(e, 'Importar cercas'); }
  }
  VIEWS.cadastros.ligar = () => {
    mostrarTempos(); mostrarCercas();
    $('#irMapaCercas')?.addEventListener('click', () => ir('locais'));
    $('#cercasBox')?.addEventListener('click', e => { const a = e.target.closest('[data-vermapa]'); if (!a) return; e.preventDefault(); S._focoLocal = a.dataset.vermapa; ir('locais'); });
    $('#cercaArq')?.addEventListener('change', e => { if (e.target.files[0]) importarCercas(e.target.files[0]); e.target.value = ''; });
    $('#tempoArq')?.addEventListener('change', e => { if (e.target.files[0]) importarTempos(e.target.files[0]); e.target.value = ''; });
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
  // ---------- Estrutura do contrato (Araújo Abreu × Hydro MPSA) — textos e números editáveis, guardados em configuracoes ----------
  const ESTRUTURA_PADRAO = {
    titulo: 'Central de Transportes MPSA – Transporte Interno (POOL) e Externo de Colaboradores',
    interno: 'Atendimento aos deslocamentos internos na MPSA: transporte de colaboradores entre áreas, transporte de materiais, veículos para manutenção e lavagem, e demandas operacionais do dia a dia.',
    externo: 'Transporte de funcionários em viagens a serviço entre municípios e unidades (ex.: Paragominas × Belém × Barcarena), deslocamentos para TFD e atendimentos externos programados.',
    obj_interno: 'O POOL é um serviço de atendimento interno da MPSA. O processo foi criado para otimizar os deslocamentos e apoiar as atividades operacionais, proporcionando maior agilidade, segurança e eficiência no atendimento às demandas do dia a dia. Dessa forma, o POOL contribui para a otimização do tempo de deslocamento e melhor direcionamento dos recursos, garantindo suporte adequado às necessidades da operação.',
    obj_externo: 'O serviço de Táxi é destinado ao transporte de colaboradores em viagens a serviço, garantindo o deslocamento entre municípios e unidades operacionais. Também contempla o atendimento de TFD (Tratamento Fora de Domicílio), além de deslocamentos para atividades profissionais, desde que devidamente programados e aprovados pelas respectivas gerências.',
    vigencia_anos: 5, inicio: '', medicao: 'Unidade de Posto de Trabalho',
    frota_pool: 5, frota_externa: 2,
    equipe: [
      { funcao: 'Preposto', qtd: 1, chefe: '' },
      { funcao: 'Analista de Planejamento', qtd: 1, chefe: 'Preposto' },
      { funcao: 'TST', qtd: 1, chefe: 'Preposto' },
      { funcao: 'Motoristas – Pool', qtd: 5, chefe: 'Analista de Planejamento' },
      { funcao: 'Motoristas – Externo', qtd: 2, chefe: 'Analista de Planejamento' }
    ]
  };
  function estrutura() {
    let e = S.config?.estrutura_contrato;
    if (typeof e === 'string') try { e = JSON.parse(e); } catch { e = null; }
    return { ...ESTRUTURA_PADRAO, ...(e || {}) };
  }
  VIEWS.estrutura = () => {
    const E = estrutura(), eq = (E.equipe || []).filter(x => !/frentist/i.test(x.funcao)); // só o processo de transporte
    const total = eq.reduce((a, x) => a + (+x.qtd || 0), 0);
    const qtdDe = re => eq.filter(x => re.test(x.funcao)).reduce((a, x) => a + (+x.qtd || 0), 0);
    const motPool = qtdDe(/motorist.*pool/i), motExt = qtdDe(/motorist.*(extern|viag|t[aá]xi)/i);
    // o que está no cadastro hoje, para comparar com o contratado
    const vAtivos = S.veiculos.filter(v => v.ativo !== false), mAtivos = S.motoristas.filter(m => m.ativo !== false && !/analista|preposto|t[eé]cnico|tst/i.test(m.funcao || ''));
    const vPool = vAtivos.filter(v => /pool/i.test(v.categoria || '')).length, vExt = vAtivos.filter(v => /t[aá]xi|extern/i.test(v.categoria || '')).length;
    const conf = (cad, contr) => cad === contr ? `<span class="ec-ok">✔ ${cad} no cadastro</span>` : `<span class="ec-dif">⚠ ${cad} no cadastro</span>`;
    let fim = '', resta = '';
    if (E.inicio) {
      const i = new Date(E.inicio + 'T12:00:00'), f = new Date(i); f.setFullYear(f.getFullYear() + (+E.vigencia_anos || 0));
      fim = f.toLocaleDateString('pt-BR'); const meses = Math.round((f - new Date()) / (30.44 * 864e5));
      resta = meses > 0 ? `faltam ${meses >= 12 ? Math.floor(meses / 12) + ' ano(s) e ' + (meses % 12) + ' mês(es)' : meses + ' mês(es)'}` : 'vigência encerrada';
    }
    // organograma a partir de "reporta a"
    const filhos = nome => eq.filter(x => (x.chefe || '') === nome);
    const no = (x, nivel) => `<li><div class="ec-no n${Math.min(nivel, 2)}">${esc(x.funcao)}${(+x.qtd || 0) > 1 ? ` <b>(${x.qtd})</b>` : ''}</div>${filhos(x.funcao).length ? `<ul>${filhos(x.funcao).map(f => no(f, nivel + 1)).join('')}</ul>` : ''}</li>`;
    const raizes = eq.filter(x => !x.chefe || !eq.some(y => y.funcao === x.chefe));
    const icones = n => Array.from({ length: Math.min(n, 12) }, () => '<i class="ec-pessoa"></i>').join('');
    const logo = S.config?.logo_empresa;
    return `<div class="ec-pagina"><div class="ec-cab">
        <div class="ec-logo" id="ecLogo" title="Clique para colocar ou trocar a imagem da Araújo Abreu">${logo ? `<img src="${esc(logo)}" alt="Araújo Abreu">` : '<span>🖼<br>Clique para colocar a<br>imagem da Araújo Abreu</span>'}</div>
        <div class="ec-cab-t"><h1>Estrutura do contrato</h1><p>${esc(E.titulo)}</p></div>
        <div class="acoes"><button class="btn claro" id="trocarLogo">🖼 ${logo ? 'Trocar imagem' : 'Colocar imagem'}</button>${logo ? '<button class="btn claro" id="tirarLogo">Remover</button>' : ''}<button class="btn claro" id="editarEstrutura">✎ Editar</button></div>
        <input type="file" id="arqLogo" accept="image/*" hidden></div>
      <div class="ec-grid">
        <div class="painel ec-escopo"><h3 class="ec-tit">Escopo da atuação</h3>
          <div class="ec-bloco"><h4>Transporte interno – POOL</h4>${E.obj_interno ? `<p>${esc(E.obj_interno)}</p>` : ''}${E.interno ? `<p class="ec-atende"><b>Atende:</b> ${esc(E.interno)}</p>` : ''}</div>
          <div class="ec-bloco ext"><h4>Transporte externo – Viagens (Táxi)</h4>${E.obj_externo ? `<p>${esc(E.obj_externo)}</p>` : ''}${E.externo ? `<p class="ec-atende"><b>Atende:</b> ${esc(E.externo)}</p>` : ''}</div>
          <div class="ec-contrato"><div><b>${esc(E.vigencia_anos)}</b><small>anos de vigência${fim ? `<br>até ${fim} · ${resta}` : ''}</small></div><div><small>Medição por</small><strong>${esc(E.medicao)}</strong></div></div>
        </div>
        <div class="ec-dir">
          <div class="painel"><h3 class="ec-tit">Frota em operação</h3>
            <div class="ec-frota">
              <div><b>${esc(E.frota_pool)}</b><span>Veículos 4x2<br>POOL (MPSA)</span>${conf(vPool, +E.frota_pool)}</div>
              <div><b>${esc(E.frota_externa)}</b><span>Veículos<br>viagens externas</span>${conf(vExt, +E.frota_externa)}</div>
              <div><b>${motPool + motExt}</b><span>Motoristas<br>${motPool} POOL + ${motExt} externo</span>${conf(mAtivos.length, motPool + motExt)}</div>
            </div></div>
          <div class="ec-lin2">
            <div class="painel"><h3 class="ec-tit">Equipe direta</h3>
              <div class="ec-equipe"><ul>${eq.map(x => `<li><span>${esc(x.funcao)}</span><b>${esc(x.qtd)}</b></li>`).join('')}</ul>
                <div class="ec-total"><b>${total}</b><small>profissionais</small><div class="ec-pessoas">${icones(total)}</div></div></div></div>
            <div class="painel"><h3 class="ec-tit">Estrutura</h3><div class="ec-org"><ul>${raizes.map(r => no(r, 0)).join('')}</ul></div></div>
          </div>
        </div>
      </div>
      <p class="sub">"no cadastro" compara o contrato com os veículos e motoristas ativos em Cadastros/Equipe (veículos pela categoria POOL ou Táxi).</p></div>`;
  };
  VIEWS.estrutura.ligar = () => {
    // imagem/logo da Araújo Abreu: reduzida no navegador e guardada nas configurações (aparece para todos)
    const salvarLogo = async valor => {
      const { error } = await sb.from('configuracoes').upsert({ chave: 'logo_empresa', valor, updated_at: new Date().toISOString() });
      if (error) { erro(error, 'Salvar imagem'); return; }
      S.config = { ...S.config, logo_empresa: valor }; toast(valor ? 'Imagem salva.' : 'Imagem removida.', 'ok'); render();
    };
    const escolher = () => $('#arqLogo').click();
    $('#ecLogo').onclick = escolher; $('#trocarLogo').onclick = escolher;
    if ($('#tirarLogo')) $('#tirarLogo').onclick = () => confirm('Remover a imagem da Araújo Abreu?') && salvarLogo(null);
    $('#arqLogo').onchange = e => {
      const f = e.target.files[0]; if (!f) return;
      const img = new Image();
      img.onload = () => {
        const esc2 = Math.min(1, 900 / img.width, 400 / img.height), c = document.createElement('canvas');
        c.width = Math.round(img.width * esc2); c.height = Math.round(img.height * esc2);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        const png = /png|svg|gif|webp/i.test(f.type); // mantém o fundo transparente do logo
        salvarLogo(c.toDataURL(png ? 'image/png' : 'image/jpeg', .9)); URL.revokeObjectURL(img.src);
      };
      img.onerror = () => toast('Não consegui abrir essa imagem.', 'erro');
      img.src = URL.createObjectURL(f);
    };
    $('#editarEstrutura').onclick = () => {
      const E = estrutura();
      modal('Editar estrutura do contrato', `<div class="form">
        <label class="full">Título<input name="titulo" value="${esc(E.titulo)}"></label>
        <label class="full">Objetivo / descrição – POOL<textarea name="obj_interno" rows="4">${esc(E.obj_interno || '')}</textarea></label>
        <label class="full">Principais atendimentos – POOL<textarea name="interno" rows="3">${esc(E.interno)}</textarea></label>
        <label class="full">Objetivo / descrição – Táxi (viagens)<textarea name="obj_externo" rows="4">${esc(E.obj_externo || '')}</textarea></label>
        <label class="full">Principais atendimentos – Táxi (viagens)<textarea name="externo" rows="3">${esc(E.externo)}</textarea></label>
        <label>Vigência (anos)<input name="vigencia_anos" type="number" min="0" value="${esc(E.vigencia_anos)}"></label>
        <label>Início do contrato<input name="inicio" type="date" value="${esc(E.inicio || '')}"></label>
        <label class="full">Medição por<input name="medicao" value="${esc(E.medicao)}"></label>
        <label>Veículos POOL<input name="frota_pool" type="number" min="0" value="${esc(E.frota_pool)}"></label>
        <label>Veículos viagens externas<input name="frota_externa" type="number" min="0" value="${esc(E.frota_externa)}"></label>
        <label class="full">Equipe (uma função por linha: <b>Função ; quantidade ; reporta a</b>)<textarea name="equipe" rows="7">${esc((E.equipe || []).map(x => `${x.funcao} ; ${x.qtd} ; ${x.chefe || ''}`).join('\n'))}</textarea></label></div>`, {
        salvar: async m => {
          const g = n => $(`[name=${n}]`, m).value.trim();
          const equipe = g('equipe').split('\n').map(l => l.split(';').map(x => x.trim())).filter(c => c[0]).map(c => ({ funcao: c[0], qtd: +c[1] || 0, chefe: c[2] || '' }));
          const novo = { titulo: g('titulo'), obj_interno: g('obj_interno'), obj_externo: g('obj_externo'), interno: g('interno'), externo: g('externo'), vigencia_anos: +g('vigencia_anos') || 0, inicio: g('inicio'), medicao: g('medicao'), frota_pool: +g('frota_pool') || 0, frota_externa: +g('frota_externa') || 0, equipe };
          const valor = JSON.stringify(novo);
          const { error } = await sb.from('configuracoes').upsert({ chave: 'estrutura_contrato', valor, updated_at: new Date().toISOString() });
          if (error) { erro(error, 'Salvar estrutura do contrato'); return false; }
          S.config = { ...S.config, estrutura_contrato: valor }; toast('Estrutura do contrato salva.', 'ok'); render();
        }
      });
    };
  };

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
      <label>Hora solicitou / POOL chegou<span style="display:flex;gap:6px"><input type="time" name="hora" value="${esc((d.hora || '').slice(0, 5))}" style="flex:1"><input type="time" name="hora_fim" value="${esc((d.hora_fim || '').slice(0, 5))}" style="flex:1"></span></label>
      <label>Hora que chegou no destino (≈ estimada no app)<input type="time" name="hora_destino" value="${esc((d.hora_destino || '').slice(0, 5))}"></label>
      <label>Canal${sel('canal', CANAIS.map(c => [c, c]), d.canal)}</label>
      <label>Tipo de demanda${sel('tipo_id', S.tipos.filter(t => t.ativo || t.id === d.tipo_id).map(t => [t.id, t.nome]), d.tipo_id, '— não classificado —')}</label>
      <label>Status${sel('status', STATUS.map(s => [s, s]), d.status)}</label>
      <label>Prioridade${sel('prioridade', PRIORIDADES.map(p => [p, p]), d.prioridade)}</label>
      <label>Atendimento Araújo Abreu${sel('atendimento', ATENDIMENTOS.map(a => [a, a]), atend(d))}</label>
      <label>Avaliação do atendimento${sel('avaliacao', [1, 2, 3, 4, 5].map(n => [String(n), estrelas(n) + ' (' + n + ')']), d.avaliacao ? String(d.avaliacao) : '', '— sem avaliação —')}</label>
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
        // daqui para frente, atendimento do POOL realizado sempre com motorista e veículo
        if (['POOL Interno', 'Extra POOL'].includes(v.canal) && ['Concluído', 'Aprovado'].includes(v.status) && (!v.motorista_id || !v.veiculo_id)) {
          toast(`Informe o ${!v.motorista_id ? 'motorista' : 'veículo'}: atendimento do POOL realizado precisa de motorista e veículo.`, 'erro'); return false;
        }
        if (v.motorista_id && v.motorista_id !== d.motorista_id) v.motorista_estimado = false;
        if (v.veiculo_id && v.veiculo_id !== d.veiculo_id) v.veiculo_estimado = false;
        if (v.gerencia) v.gerencia = v.gerencia.toUpperCase();
        v.avaliacao = v.avaliacao ? +v.avaliacao : null;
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
      <label>Matrícula (4 números · acesso ao app)<input name="matricula" value="${esc(m.matricula || '')}" inputmode="numeric" maxlength="4" placeholder="0000"></label>
      <label>Data de admissão<input type="date" name="admissao" value="${esc(m.admissao || '')}"></label>
      <label>Escolaridade<input name="escolaridade" value="${esc(m.escolaridade || '')}"></label>
      <label>Área de atuação${sel('area_atuacao', ['Interno', 'Externo', 'Interno e Externo'].map(x => [x, x]), m.area_atuacao, '—')}</label>
      <label>Início no POOL<input type="date" name="inicio_pool_data" value="${esc(m.inicio_pool_data || '')}"><small id="tempoPool">${m.inicio_pool_data ? duracao(m.inicio_pool_data) + ' no POOL' : m.inicio_pool ? 'antes: ' + esc(m.inicio_pool) : ''}</small></label>
      <label style="flex-direction:row;align-items:center;gap:8px">Ativo <input type="checkbox" name="ativo" ${m.ativo ? 'checked' : ''}></label>
      <h4 class="full sec">Habilitação</h4>
      <label>Categoria da CNH<input name="cnh" value="${esc(m.cnh || '')}" placeholder="Ex.: AD"></label>
      <label>Data da 1ª habilitação<input type="date" name="primeira_habilitacao" value="${esc(m.primeira_habilitacao || '')}"></label>
      <label>Vencimento da CNH<input type="date" name="cnh_vencimento" value="${esc(m.cnh_vencimento || '')}"></label>
      <h4 class="full sec">Liberação para dirigir ${m.liberacao_dirigir ? `<small>(registro anterior: ${esc(m.liberacao_dirigir)})</small>` : ''}</h4>
      <label>Usina · realizada em<input type="date" name="lib_usina_em" value="${esc(m.lib_usina_em || '')}"></label>
      <label>Usina · vence em<input type="date" name="lib_usina_vence" value="${esc(m.lib_usina_vence || '')}"></label>
      <label>Mina · realizada em<input type="date" name="lib_mina_em" value="${esc(m.lib_mina_em || '')}"></label>
      <label>Mina · vence em<input type="date" name="lib_mina_vence" value="${esc(m.lib_mina_vence || '')}"></label>
      <h4 class="full sec">Treinamentos <small>deixe "vence em" vazio quando o treinamento não tiver validade</small></h4>
      <div class="full" id="treinBox"></div>
      <div class="full"><button type="button" class="btn claro" id="maisTrein">＋ Adicionar treinamento</button></div>
      <datalist id="lTrein">${[...new Set(S.treinamentos.map(t => t.nome))].sort().map(n => `<option value="${esc(n)}">`).join('')}</datalist></div>`;
    const md = modal(novo ? 'Novo colaborador' : 'Editar colaborador', corpo, {
      salvar: async el => {
        lerTrein();
        const v = { ...lerForm(el), foto };
        const tr = T.filter(t => t.nome.trim());
        if (tr.some(t => t.vence_em && t.realizado_em && t.vence_em < t.realizado_em)) { toast('Há treinamento com vencimento antes da realização.', 'erro'); return false; }
        v.treinamentos = tr.map(t => t.nome.trim()).join('; ') || null;
        if (!v.nome) { toast('Informe o nome.', 'erro'); return false; }
        v.matricula = (v.matricula || '').trim() || null;
        if (v.matricula && !/^\d{4}$/.test(v.matricula)) { toast('A matrícula deve ter 4 números (é a senha de acesso ao app).', 'erro'); return false; }
        if (v.matricula && S.motoristas.some(x => x.id !== m.id && (x.matricula || '').trim() === v.matricula)) { toast('Esta matrícula já é de outro colaborador.', 'erro'); return false; }
        const q = novo ? sb.from('motoristas').insert(v) : sb.from('motoristas').update(v).eq('id', m.id);
        const { data, error } = await q.select();
        if (error) { erro(error, 'Salvar colaborador'); return false; }
        data.forEach(r => aplicar('motoristas', novo ? 'INSERT' : 'UPDATE', r));
        // treinamentos: apaga os removidos, atualiza os existentes e cria os novos
        const mid = data[0].id;
        const antes = S.treinamentos.filter(t => t.motorista_id === mid).map(t => t.id);
        const ficam = tr.filter(t => t.id).map(t => t.id);
        const tirar = antes.filter(id => !ficam.includes(id));
        try {
          if (tirar.length) { const r = await sb.from('treinamentos').delete().in('id', tirar); if (r.error) throw r.error; tirar.forEach(id => aplicar('treinamentos', 'DELETE', null, { id })); }
          const linhas = tr.map(t => ({ ...(t.id ? { id: t.id } : {}), motorista_id: mid, nome: t.nome.trim(), realizado_em: t.realizado_em || null, vence_em: t.vence_em || null, updated_at: new Date().toISOString() }));
          for (const l of linhas) {
            const r = l.id ? await sb.from('treinamentos').update(l).eq('id', l.id).select() : await sb.from('treinamentos').insert(l).select();
            if (r.error) throw r.error; r.data.forEach(x => aplicar('treinamentos', l.id ? 'UPDATE' : 'INSERT', x));
          }
        } catch (e) { erro(e, 'Salvar treinamentos'); return false; }
        toast('Colaborador salvo.', 'ok'); render();
        checarAvisos(false).catch(() => { }); // se algo entrou no prazo de aviso, já manda o e-mail
      }
    });
    $('#fotoArq', md).addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      try { foto = await reduzirFoto(f); $('#fotoPrev', md).innerHTML = `<img src="${foto}" style="width:100%;height:100%;object-fit:cover">`; }
      catch (err) { erro(err, 'Foto'); }
    });
    $('#fotoRem', md).addEventListener('click', () => { foto = null; $('#fotoPrev', md).textContent = iniciais(m.nome); });
    // editor de treinamentos (um por linha, com datas)
    const T = S.treinamentos.filter(t => t.motorista_id === m.id).sort((a, b) => a.nome.localeCompare(b.nome)).map(t => ({ ...t }));
    function lerTrein() { $$('#treinBox .tr-l', md).forEach((l, i) => { T[i].nome = $('[data-t=nome]', l).value; T[i].realizado_em = $('[data-t=realizado_em]', l).value || null; T[i].vence_em = $('[data-t=vence_em]', l).value || null; }); }
    function pintarTrein() {
      $('#treinBox', md).innerHTML = T.length ? `<div class="tr-cab"><span>Treinamento</span><span>Realizado em</span><span>Vence em</span><span></span></div>` + T.map((t, i) => `<div class="tr-l">
        <input data-t="nome" value="${esc(t.nome || '')}" list="lTrein" placeholder="Ex.: NR20 - Básico">
        <input data-t="realizado_em" type="date" value="${esc(t.realizado_em || '')}">
        <input data-t="vence_em" type="date" value="${esc(t.vence_em || '')}">
        <button type="button" class="btn claro mini" data-trx="${i}" title="Remover">✕</button>
        <span class="tr-st">${t.vence_em ? chipVenc(t.vence_em) : ''}</span></div>`).join('') : '<div class="vazio">Nenhum treinamento cadastrado.</div>';
      $$('[data-trx]', md).forEach(b => b.addEventListener('click', () => { lerTrein(); T.splice(+b.dataset.trx, 1); pintarTrein(); }));
    }
    pintarTrein();
    $('#maisTrein', md).addEventListener('click', () => { lerTrein(); T.push({ nome: '', realizado_em: null, vence_em: null }); pintarTrein(); $$('#treinBox [data-t=nome]', md).pop()?.focus(); });
    $('[name=inicio_pool_data]', md).addEventListener('change', e => { $('#tempoPool', md).textContent = e.target.value ? duracao(e.target.value) + ' no POOL' : ''; });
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
        if (!/^[A-ZÁÉÍÓÚÂÊÔÃÕÇ]+ \d{3}$/.test(d.codigo)) { toast('Código fora do padrão: use PALAVRA + 3 números (ex.: RESERVA 008).', 'erro'); return false; }
        const q = novo ? sb.from('veiculos').insert(d) : sb.from('veiculos').update(d).eq('id', v.id);
        const { data, error } = await q.select();
        if (error) { erro(error, 'Salvar veículo'); return false; }
        data.forEach(r => aplicar('veiculos', novo ? 'INSERT' : 'UPDATE', r)); toast('Veículo salvo.', 'ok'); render();
      }
    });
  }

  // ===================================================================
  // Folhas do POOL — digitalização da folha "Controle de Viagem Serviço POOL"
  // ===================================================================
  const STATUS_FOLHA = { 'Enviada': 'Pendente', 'Lendo': 'Em-andamento', 'Em revisão': 'Em-tratamento', 'Concluída': 'Concluído', 'Erro': 'Rejeitado' };
  const urlArquivo = f => f?.arquivo_path ? `${CFG.SUPABASE_URL || ''}/storage/v1/object/public/folhas/${encodeURI(f.arquivo_path)}` : '';
  const linhasDe = f => (f.conteudo?.paginas || []).reduce((s, p) => s + (p?.linhas?.length || 0), 0);
  const CAMPOS_LINHA = [
    ['motorista', 'Motorista', 125], ['origem', 'Origem', 95], ['destino', 'Destino', 95],
    ['hora_solicitada', 'Solicitou', 84], ['hora_chegada', 'POOL chegou', 84], ['gerencia', 'Gerência', 70],
    ['vinculo', 'Hydro/Terc.', 82], ['nome_cliente', 'Passageiro', 120]
  ];

  VIEWS.folhas = () => {
    const ed = podeEditar();
    const L = [...S.folhas].sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    const pend = L.filter(f => ['Enviada', 'Lendo', 'Em revisão', 'Erro'].includes(f.status)).length;
    return `<div class="topo"><div><h1>Folhas do POOL</h1><p class="sub">Anexe a folha "Controle de Viagem Serviço POOL" digitalizada · o painel lê, você confere e salva no POOL Interno</p></div></div>
      ${ed ? `<label class="soltar" id="soltar">
        <input type="file" id="folhaArq" accept="application/pdf,image/jpeg,image/png,image/webp" multiple hidden>
        <b>📄 Clique aqui ou arraste o PDF da folha</b>
        <span>PDF (uma ou várias páginas) ou foto (JPG/PNG) · até 25 MB · até 30 páginas por arquivo · leitura gratuita com Google Gemini</span>
      </label>` : ''}
      <div class="cards">
        <div class="card"><small>Folhas enviadas</small><b>${L.length}</b><em>no total</em></div>
        <div class="card c5"><small>Aguardando conferência</small><b>${pend}</b><em>lendo, em revisão ou com erro</em></div>
        <div class="card c3"><small>Salvas no POOL</small><b>${L.filter(f => f.status === 'Concluída').length}</b><em>${num(L.reduce((s, f) => s + (f.demandas_salvas || 0), 0))} viagens lançadas</em></div>
      </div>
      <h2 style="margin-top:20px">Indicadores das folhas lançadas</h2>
      ${barraFiltros()}
      ${(() => { const R = filtrar(S.demandas, { ...S.f, registro: 'folha' }); return cardsIndicadores(indicadores(R)) + graficosFonte(R, false) + `<p><button class="btn claro" id="editarFolhasDem">✎ Editar lançamentos das folhas (${num(R.length)}) em Demandas</button></p>`; })()}
      <h2>Arquivos enviados</h2>
      <div class="tabela"><table><thead><tr><th>Enviada em</th><th>Arquivo</th><th>Páginas</th><th>Datas / carros</th><th>Linhas lidas</th><th>Status</th><th>Viagens salvas</th><th></th></tr></thead><tbody>
      ${L.map(f => {
        const pags = f.conteudo?.paginas || [];
        const info = [...new Set(pags.map(p => [p?.data, p?.numero_carro].filter(Boolean).join(' · ')).filter(Boolean))].join('<br>');
        return `<tr data-folha="${f.id}">
          <td>${f.created_at ? new Date(f.created_at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : ''}</td>
          <td class="quebra"><a href="${esc(urlArquivo(f))}" target="_blank" rel="noopener">${esc(f.nome_arquivo || 'arquivo')}</a></td>
          <td>${f.paginas ?? '—'}</td><td>${info || '—'}</td><td>${linhasDe(f) || '—'}</td>
          <td>${barraProgresso(f) || `<span class="tag st-${STATUS_FOLHA[f.status] || ''}">${esc(f.status)}</span>`}${f.erro ? `<br><small style="color:${f.status === 'Erro' ? 'var(--tijolo)' : 'var(--suave)'}">${esc(f.erro)}</small>` : ''}</td>
          <td>${f.demandas_salvas || 0}</td>
          <td><div class="mini-acoes">
            ${['Em revisão', 'Concluída'].includes(f.status) ? `<button class="btn ${f.status === 'Concluída' ? 'claro' : 'verde'} mini" data-revisar="${f.id}">${f.status === 'Concluída' ? '✎ Corrigir' : '✔ Conferir'}</button>` : ''}
            ${ed && (f.status !== 'Lendo' || Date.now() - new Date(f.updated_at).getTime() > 3 * 60e3) ? `<button class="btn claro mini" data-reler="${f.id}" title="Ler o arquivo de novo">↻ Ler</button>` : ''}
            ${ed ? `<button class="btn claro mini" data-excfolha="${f.id}" title="Excluir folha">🗑</button>` : ''}
          </div></td></tr>`;
      }).join('') || '<tr><td colspan="8" class="vazio">Nenhuma folha enviada ainda.</td></tr>'}
      </tbody></table></div>`;
  };
  // ===================================================================
  // App do POOL (lançado pelo motorista no celular) — separado das folhas
  // ===================================================================
  VIEWS.app = () => {
    const ed = podeEditar();
    const R = filtrar(S.demandas, { ...S.f, registro: 'app' });
    const V = viagensDe(R).sort((a, b) => (b[0].data || '').localeCompare(a[0].data || '') || (b[0].folha_numero || 0) - (a[0].folha_numero || 0) || (b[0].folha_linha || 0) - (a[0].folha_linha || 0));
    S._appPag = Math.min(S._appPag || 0, Math.max(0, Math.ceil(V.length / 30) - 1));
    const P = V.slice(S._appPag * 30, S._appPag * 30 + 30);
    const h = x => x ? x.slice(0, 5) : '--:--';
    return `<div class="topo"><div><h1>📱 App do POOL</h1><p class="sub">Viagens lançadas pelos motoristas no celular · <a href="motorista.html" target="_blank" rel="noopener">abrir o app</a></p></div></div>
      ${barraFiltros()}
      ${cardsIndicadores(indicadores(R), ' (embarques)')}
      ${graficosFonte(R, true)}
      ${blocoGps(R)}
      ${folhasDoApp(R)}
      <h2>Viagens</h2>
      <div class="tabela"><table><thead><tr><th>Folha · linha</th><th>Data</th><th>Motorista / carro</th><th>Rota</th><th>Lançado pelo motorista<br><small>solicitou → chegou → destino</small></th><th>Conferência pelo GPS</th><th>Passageiros</th><th></th></tr></thead><tbody>
      ${P.map(v => { const d = v[0]; const dests = [...new Set(v.map(x => x.destino))]; return `<tr>
        <td><b>Folha ${d.folha_numero || '?'}</b><br><small>linha ${d.folha_linha || '?'}</small></td><td>${fmtData(d.data)}</td>
        <td>${esc(primeiroNome(nomeMot(d.motorista_id)) || '—')}<br><small>${esc(codVei(d.veiculo_id) || '')}</small></td>
        <td class="quebra">${esc(d.origem || '?')} → ${esc(dests.join(', '))}</td>
        <td>${h(d.hora)} → ${h(d.hora_fim)} → ≈${h(d.hora_destino)}${minutosEntre(d.hora, d.hora_fim) != null ? `<br><small>espera ${minutosEntre(d.hora, d.hora_fim)} min</small>` : ''}</td>
        <td>${celulaConferencia(d)}</td>
        <td class="quebra">${v.map(x => `<div class="pass-l">👤 ${esc(x.solicitante || 'sem nome')} · <b>${esc(x.area || '—')}</b> · ${esc(x.vinculo || '—')}${dests.length > 1 ? ` · ${esc(x.destino)}` : ''} ${ed ? `<button class="btn claro mini" data-edpass="${x.id}" title="Editar este passageiro">✎</button>` : ''}</div>`).join('')}</td>
        <td>${ed ? `<button class="btn claro mini" data-excviagem="${esc(d.viagem_id || d.id)}" title="Excluir a viagem inteira">🗑</button>` : ''}</td></tr>`; }).join('') || '<tr><td colspan="8" class="vazio">Nenhuma viagem do app no filtro.</td></tr>'}
      </tbody></table></div>
      ${V.length > 30 ? `<div class="pag"><span>${num(V.length)} viagens</span><span class="acoes"><button class="btn claro mini" id="apAnt" ${S._appPag === 0 ? 'disabled' : ''}>‹ Anterior</button> página ${S._appPag + 1} de ${Math.ceil(V.length / 30)} <button class="btn claro mini" id="apProx" ${(S._appPag + 1) * 30 >= V.length ? 'disabled' : ''}>Próxima ›</button></span></div>` : ''}
      ${blocoPassagens()}`;
  };
  VIEWS.app.ligar = () => {
    ligarFiltros(); ligarBarras(); ligarFolhasApp();
    ligarGps(filtrar(S.demandas, { ...S.f, registro: 'app' })).catch(() => { });
    $$('[data-edpass]').forEach(b => b.addEventListener('click', () => formDemanda(byId('demandas', b.dataset.edpass))));
    $$('[data-excviagem]').forEach(b => b.addEventListener('click', () => excluirDemandas(S.demandas.filter(d => (d.viagem_id || d.id) === b.dataset.excviagem).map(d => d.id))));
    $('#apAnt')?.addEventListener('click', () => { S._appPag--; render(true); });
    $('#pasCarro')?.addEventListener('change', e => { S._pasCarro = e.target.value; render(true); });
    $('#pasLocal')?.addEventListener('change', e => { S._pasLocal = e.target.value; render(true); });
    $('#apProx')?.addEventListener('click', () => { S._appPag++; render(true); });
  };
  function ligarFolhasApp() {
    $$('[data-verfolha]').forEach(b => b.addEventListener('click', () => {
      S.f = { ...S.f, mes: 'todos', dia: '', canal: '', tipo: '', status: '', atendimento: '', motorista: '', gerencia: '', busca: 'folha ' + b.dataset.verfolha, registro: 'app' };
      S.page = 0; ir('demandas');
    }));
    $$('[data-excapp]').forEach(b => b.addEventListener('click', () => {
      excluirDemandas(S.demandas.filter(d => d.origem_registro === 'app' && String(d.folha_numero) === b.dataset.excapp).map(d => d.id));
    }));
  }
  // ===================================================================
  // GPS e cercas: indicadores da gestão (passagens do app do motorista)
  // ===================================================================
  const minDe = h => { if (!h) return null; const [a, b] = h.split(':').map(Number); return a * 60 + b; };
  const minTs = ts => { const d = new Date(ts); return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60; };
  const chv = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
  function localDoNome(nome) {
    const k = chv(nome); if (!k) return null;
    return (S.locais || []).find(l => l.ativo && (chv(l.nome) === k || (l.sinonimos || []).some(x => chv(x) === k)));
  }
  function indicadoresGps(R) {
    const datas = new Set(R.map(d => d.data));
    const P = (S.passagens || []).filter(p => S.f.dia ? p.data === S.f.dia : S.f.mes === 'todos' ? true : mesDe(p.data) === S.f.mes);
    // 1) tempo dentro de cada área
    const porLocal = new Map();
    P.filter(p => p.saida && !p.sem_dados && p.permanencia_s != null).forEach(p => { const x = porLocal.get(p.local_nome) || [0, 0]; x[0] += p.permanencia_s / 60; x[1]++; porLocal.set(p.local_nome, x); });
    const area = [...porLocal.entries()].map(([k, [t, n]]) => [k, t / n, n]).sort((a, b) => b[1] - a[1]);
    // 2) chegada digitada × cerca (origem): diferença entre a hora informada e a entrada do carro na cerca
    const comp = [];
    R.filter(d => d.hora_fim && d.veiculo_id).forEach(d => {
      const L = localDoNome(d.origem); if (!L) return;
      const alvo = minDe(d.hora_fim);
      const cand = (S.passagens || []).filter(p => p.data === d.data && p.veiculo_id === d.veiculo_id && p.local_id === L.id)
        .map(p => ({ p, dif: alvo - minTs(p.entrada) })).filter(x => Math.abs(x.dif) <= 30).sort((a, b) => Math.abs(a.dif) - Math.abs(b.dif))[0];
      if (cand) comp.push({ d, dif: cand.dif });
    });
    const compV = [...new Map(comp.map(c => [c.d.viagem_id || c.d.id, c])).values()];
    // 3) tempo entre viagens (mesmo carro e dia): chegada no destino → POOL chegar no próximo passageiro
    const viag = viagensDe(R.filter(d => d.veiculo_id)).map(v => v[0]).sort((a, b) => (a.veiculo_id + a.data + (a.hora_fim || '')).localeCompare(b.veiculo_id + b.data + (b.hora_fim || '')));
    const entre = [];
    for (let i = 1; i < viag.length; i++) {
      const a = viag[i - 1], b = viag[i];
      if (a.veiculo_id !== b.veiculo_id || a.data !== b.data) continue;
      const ca = conferencia(a)?.d?.h; // chegada no destino vista pela cerca, se houver
      const t = minDe(b.hora_fim) - minDe(ca || a.hora_destino || a.hora_fim);
      if (t >= 0 && t < 240) entre.push({ t, gps: !!a.chegada_gps });
    }
    // 4) tempo real por rota (chegada no destino registrada pelo GPS)
    const rotas = new Map();
    viagensDe(R).map(v => v[0]).forEach(d => [d].forEach(d => {
      const c = conferencia(d); const t = c?.d?.viagem; if (t == null || t < 0 || t > 180) return;
      const k = chv(d.origem) + '|' + chv(d.destino); const x = rotas.get(k) || { o: d.origem, de: d.destino, s: 0, n: 0 }; x.s += t; x.n++; rotas.set(k, x);
    }));
    const media = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
    return { area, comp: compV, entre, rotas: [...rotas.entries()].map(([k, x]) => ({ k, ...x, m: x.s / x.n })).sort((a, b) => b.n - a.n), media, nPass: P.length };
  }
  // conferência de uma viagem com as passagens do carro pelas cercas (não altera o que o motorista lançou)
  const hhTs = ts => { const d = new Date(ts); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  function conferencia(d) {
    if (!d.veiculo_id || !d.hora_fim) return null;
    const P = (S.passagens || []).filter(p => p.data === d.data && p.veiculo_id === d.veiculo_id);
    if (!P.length) return { semGps: true };
    const lo = localDoNome(d.origem), ld = localDoNome(d.destino), hf = minDe(d.hora_fim);
    const o = lo && P.filter(p => p.local_id === lo.id).map(p => ({ p, dif: hf - minTs(p.entrada) })).filter(x => Math.abs(x.dif) <= 60).sort((a, b) => Math.abs(a.dif) - Math.abs(b.dif))[0];
    const dd = ld && P.filter(p => p.local_id === ld.id && minTs(p.entrada) >= hf - 2 && minTs(p.entrada) <= hf + 180).sort((a, b) => a.entrada.localeCompare(b.entrada))[0];
    return { lo, ld, o: o ? { h: hhTs(o.p.entrada), dif: Math.round(o.dif) } : null, d: dd ? { h: hhTs(dd.entrada), dif: d.hora_destino ? Math.round(minDe(d.hora_destino) - minTs(dd.entrada)) : null, viagem: Math.round(minTs(dd.entrada) - hf) } : null };
  }
  function celulaConferencia(d) {
    const c = conferencia(d);
    if (!c) return '<small class="sub">—</small>';
    if (c.semGps) return '<small class="sub">sem GPS do carro neste dia</small>';
    const sinal = x => x > 0 ? `+${x}` : `${x}`;
    const cl = x => Math.abs(x) <= 2 ? 'ok' : Math.abs(x) <= 10 ? 'vence' : 'vencido';
    return `<div class="conf-gps">
      <div>Chegou no passageiro: ${c.o ? `<b>${c.o.h}</b> pela cerca <span class="venc ${cl(c.o.dif)}">${sinal(c.o.dif)} min</span>` : c.lo ? '<span class="sub">não passou na cerca</span>' : '<span class="sub">origem sem cerca</span>'}</div>
      <div>Chegou no destino: ${c.d ? `<b>${c.d.h}</b> pela cerca <small>(${c.d.viagem} min de viagem)</small>` : c.ld ? '<span class="sub">não passou na cerca</span>' : '<span class="sub">destino sem cerca</span>'}</div></div>`;
  }
  function blocoPassagens() {
    const P = (S.passagens || []).filter(p => S.f.dia ? p.data === S.f.dia : S.f.mes === 'todos' ? true : mesDe(p.data) === S.f.mes)
      .filter(p => !S._pasCarro || p.veiculo_id === S._pasCarro).filter(p => !S._pasLocal || p.local_id === S._pasLocal)
      .sort((a, b) => b.entrada.localeCompare(a.entrada));
    const carros = [...new Set((S.passagens || []).map(p => p.veiculo_id).filter(Boolean))];
    const locais = [...new Set((S.passagens || []).map(p => p.local_id).filter(Boolean))];
    const dur = s2 => s2 == null ? '—' : s2 < 60 ? `${s2} s` : `${Math.round(s2 / 60)} min`;
    return `<h2 class="secao"><i style="background:var(--c-taxi)"></i>Consultar passagens pelas cercas <small>a que horas cada carro entrou e saiu de cada área</small></h2>
      <div class="filtros"><label>Carro<select id="pasCarro"><option value="">Todos</option>${carros.map(id => `<option value="${id}" ${S._pasCarro === id ? 'selected' : ''}>${esc(codVei(id) || id)}</option>`).join('')}</select></label>
        <label>Local<select id="pasLocal"><option value="">Todos</option>${locais.map(id => `<option value="${esc(id)}" ${S._pasLocal === id ? 'selected' : ''}>${esc((S.locais || []).find(l => l.id === id)?.nome || id)}</option>`).join('')}</select></label>
        <span class="sub">${num(P.length)} passagem(ns) · use também o filtro de mês/dia acima</span></div>
      <div class="tabela" style="max-height:420px;overflow:auto"><table><thead><tr><th>Data</th><th>Carro</th><th>Motorista</th><th>Local</th><th>Entrou</th><th>Saiu</th><th>Ficou</th></tr></thead><tbody>
      ${P.slice(0, 300).map(p => `<tr><td>${fmtData(p.data)}</td><td>${esc(codVei(p.veiculo_id) || '—')}</td><td>${esc(primeiroNome(nomeMot(p.motorista_id)) || '—')}</td><td><b>${esc(p.local_nome || '')}</b></td><td>${hhTs(p.entrada)}</td><td>${p.saida ? hhTs(p.saida) : p.sem_dados ? '<span class="sub">sem dados</span>' : '<span class="sub">ainda dentro</span>'}</td><td>${dur(p.permanencia_s)}${p.sem_dados ? ' <span class="venc vence">sem sinal</span>' : ''}</td></tr>`).join('') || '<tr><td colspan="7" class="vazio">Nenhuma passagem no filtro.</td></tr>'}
      </tbody></table></div>`;
  }
  function blocoGps(R) {
    const G = indicadoresGps(R);
    const difs = G.comp.map(c => c.dif), dentro2 = difs.filter(x => Math.abs(x) <= 2).length;
    const entreM = G.media(G.entre.map(x => x.t));
    return `<h2 class="secao"><i style="background:var(--c-interno)"></i>GPS e cercas <small>${num(G.nPass)} passagens registradas pelo app no período</small></h2>
      <div class="cards">
        <div class="card c3"><small>Chegada digitada × cerca</small><b>${difs.length ? dec(G.media(difs)) + ' min' : '—'}</b><em>${difs.length ? `${num(dentro2)} de ${num(difs.length)} viagens com até 2 min de diferença · positivo = digitou depois` : 'sem viagens com passagem na origem'}</em></div>
        <div class="card c5"><small>Tempo entre viagens</small><b>${entreM == null ? '—' : dec(entreM) + ' min'}</b><em>da chegada no destino até o POOL chegar no próximo passageiro · ${num(G.entre.length)} intervalos</em></div>
        <div class="card"><small>Rotas com tempo real (GPS)</small><b>${num(G.rotas.length)}</b><em>${num(G.rotas.reduce((a, r) => a + r.n, 0))} viagens com chegada no destino vista pela cerca</em></div>
      </div>
      <div class="grid g2">
        <div class="painel"><h3>Tempo dentro de cada área <span>média por passagem</span></h3>${G.area.length ? barras(G.area.map(([k, m, n]) => [k, m, n]), { cor: 'var(--c-interno)', valor: v => dec(v) + ' min', total: 0, limite: 15 }).replace(/<small>[^<]*%<\/small>/g, '') : '<div class="vazio">Ainda sem passagens com entrada e saída.</div>'}</div>
        <div class="painel"><h3>Tempo real por rota × planilha ${podeEditar() && G.rotas.some(r => r.n >= 3) ? '<button class="btn claro mini" id="gpsTempos">Atualizar tempos com o GPS</button>' : ''}</h3>
          ${G.rotas.length ? `<div class="tabela" style="max-height:330px;overflow:auto"><table><thead><tr><th>Rota</th><th>Viagens GPS</th><th>Média GPS</th><th>Planilha</th></tr></thead><tbody>
          ${G.rotas.slice(0, 40).map(r => `<tr><td>${esc(r.o)} → ${esc(r.de)}</td><td>${num(r.n)}</td><td><b>${dec(r.m)} min</b></td><td data-tplan="${esc(r.k)}">…</td></tr>`).join('')}</tbody></table></div>` : '<div class="vazio">Ainda sem viagens com chegada registrada pela cerca.</div>'}</div>
      </div>`;
  }
  async function ligarGps(R) {
    const G = indicadoresGps(R);
    if (!G.rotas.length) return;
    const { data } = await sb.from('tempos_rota').select('origem,destino,minutos,viagens').in('origem', [...new Set(G.rotas.map(r => chv(r.o)))]);
    const M = new Map((data || []).map(t => [t.origem + '|' + t.destino, t]));
    $$('[data-tplan]').forEach(td => { const t = M.get(td.dataset.tplan); td.textContent = t ? `${dec(+t.minutos)} min (${num(t.viagens)})` : '—'; });
    $('#gpsTempos')?.addEventListener('click', async () => {
      const novas = G.rotas.filter(r => r.n >= 3).map(r => { const [o, d] = r.k.split('|'), t = M.get(r.k); const n0 = t ? +t.viagens : 0, m0 = t ? +t.minutos : 0;
        return { origem: o, destino: d, minutos: Math.round((m0 * n0 + r.s) / (n0 + r.n) * 10) / 10, viagens: n0 + r.n, fonte: 'planilha + GPS do app', updated_at: new Date().toISOString() }; });
      if (!confirm(`Atualizar o tempo médio de ${novas.length} rota(s) somando as viagens medidas pelo GPS?`)) return;
      const { error } = await sb.from('tempos_rota').upsert(novas, { onConflict: 'origem,destino' });
      if (error) return erro(error, 'Atualizar tempos');
      toast('Tempos das rotas atualizados com o GPS.', 'ok'); render(true);
    });
  }

  // ===================================================================
  // Locais e cercas: mapa satélite para criar, nomear e ajustar as áreas
  // ===================================================================
  let LF = null;
  function carregarLeaflet() {
    if (window.L) return Promise.resolve(window.L);
    if (LF) return LF;
    LF = new Promise((ok, falha) => {
      const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'; document.head.appendChild(css);
      const js = document.createElement('script'); js.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'; js.onload = () => ok(window.L); js.onerror = () => falha(new Error('Não consegui abrir o mapa (sem internet?).')); document.head.appendChild(js);
    });
    return LF;
  }
  // ---------- Visão Geral: mapa das rotas mais feitas (pelas estradas) e mapa de calor ----------
  let HEAT = null;
  function carregarHeat(L) {
    if (L.heatLayer) return Promise.resolve();
    if (HEAT) return HEAT;
    HEAT = new Promise(ok => { const js = document.createElement('script'); js.src = 'https://unpkg.com/leaflet.heat@0.2.0/dist/leaflet-heat.js'; js.onload = ok; js.onerror = ok; document.head.appendChild(js); });
    return HEAT;
  }
  // traçado pela estrada (OSRM, grátis). Se a estrada interna não existir no mapa, usa linha reta. Fica guardado no navegador.
  const cacheRotas = (() => { try { return JSON.parse(localStorage.getItem('painel-rotas-osrm') || '{}'); } catch { return {}; } })();
  async function tracado(o, d) {
    const k = `${o.lat.toFixed(5)},${o.lng.toFixed(5)}>${d.lat.toFixed(5)},${d.lng.toFixed(5)}`;
    if (cacheRotas[k]) return cacheRotas[k];
    let pts = [[o.lat, o.lng], [d.lat, d.lng]];
    try {
      const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${o.lng},${o.lat};${d.lng},${d.lat}?overview=full&geometries=geojson`);
      const j = await r.json(), rt = j.routes?.[0];
      const reto = distM(o.lat, o.lng, d.lat, d.lng);
      if (rt && rt.distance < reto * 3 + 600) pts = rt.geometry.coordinates.map(([lng, lat]) => [+lat.toFixed(6), +lng.toFixed(6)]);
      cacheRotas[k] = pts;
      try { localStorage.setItem('painel-rotas-osrm', JSON.stringify(cacheRotas)); } catch { }
    } catch { /* sem rede: fica a linha reta */ }
    return pts;
  }
  async function mapaRotas(lista) {
    const el = $('#mapaRotas'); if (!el) return;
    const L = await carregarLeaflet(); await carregarHeat(L);
    if (!document.body.contains(el)) return;
    const mapa = L.map(el, { zoomControl: true, scrollWheelZoom: true, attributionControl: true });
    camadaSatelite(L, mapa);
    const rotas = new Map(), mov = new Map(); let comLocal = 0;
    lista.forEach(d => {
      const o = localDoNome(d.origem), de = localDoNome(d.destino);
      if (o) mov.set(o.id, (mov.get(o.id) || 0) + 1);
      if (de) mov.set(de.id, (mov.get(de.id) || 0) + 1);
      if (!o || !de || o.id === de.id) return;
      comLocal++;
      const k = o.id + '>' + de.id, r = rotas.get(k) || { o, de, n: 0, v: [] }; r.n++; r.v.push(d); rotas.set(k, r);
    });
    const R = [...rotas.values()].sort((a, b) => b.n - a.n).slice(0, 20);
    const maxR = R[0]?.n || 1, maxM = Math.max(1, ...mov.values());
    // enquadra a área principal (minas e barragem distantes ficam fora do zoom inicial)
    let pts = [...mov.keys()].map(id => S.locais.find(x => x.id === id)).filter(Boolean).map(l => [l.lat, l.lng]);
    if (pts.length > 2) { const med = i => [...pts].map(p => p[i]).sort((a, b) => a - b)[Math.floor(pts.length / 2)]; const c = [med(0), med(1)]; const perto = pts.filter(p => distM(p[0], p[1], c[0], c[1]) < 2500); if (perto.length >= 2) pts = perto; }
    if (pts.length) mapa.fitBounds(L.latLngBounds(pts).pad(.1)); else mapa.setView([-3.2505, -47.735], 15);
    setTimeout(() => mapa.invalidateSize(), 150);
    // cor pela intensidade (verde → amarelo → vermelho), igual ao mapa de calor
    const corDe = f => f > .66 ? '#e53935' : f > .33 ? '#fbc02d' : '#43a047';
    const linhas = L.layerGroup().addTo(mapa);
    S._carrosMapa = { L, el, camada: L.layerGroup().addTo(mapa), marcas: new Map() };
    atualizarCarros();
    let calor = null, sel = null, geosAtual = null, linhasRota = [];
    const desenhar = geos => {
      geosAtual = geos; linhasRota = [];
      linhas.clearLayers(); if (calor) mapa.removeLayer(calor);
      const pc = [];
      // calor: locais (peso pelo movimento) + pontos ao longo das rotas (peso pelas viagens)
      [...mov.entries()].forEach(([id, n]) => { const l = S.locais.find(x => x.id === id); if (l) pc.push([l.lat, l.lng, n / maxM]); });
      R.forEach((r, i) => { const g = geos[i]; const passo = Math.max(1, Math.floor(g.length / 40)); for (let k = 0; k < g.length; k += passo) pc.push([g[k][0], g[k][1], .35 * r.n / maxR]); });
      if (L.heatLayer) calor = L.heatLayer(pc, { radius: 28, blur: 22, maxZoom: 17, minOpacity: .25, gradient: { .2: '#2e7d32', .45: '#9ccc65', .6: '#fdd835', .8: '#fb8c00', 1: '#d32f2f' } }).addTo(mapa);
      [...R].reverse().forEach(r => {
        const g = geos[R.indexOf(r)], f = r.n / maxR;
        L.polyline(g, { color: '#ffffff', weight: 3 + 7 * f, opacity: .55, interactive: false }).addTo(linhas);
        const ln = L.polyline(g, { color: corDe(f), weight: Math.max(5, 1.5 + 6 * f), opacity: .95 }).bindTooltip(`${esc(r.o.nome)} → ${esc(r.de.nome)}: ${num(r.n)} viagem(ns) · clique para ver`, { sticky: true }).addTo(linhas);
        ln.on('click', e => { L.DomEvent.stopPropagation(e); selecionar(R.indexOf(r)); });
        linhasRota[R.indexOf(r)] = ln;
      });
      if (sel != null) selecionar(sel, false);
      [...mov.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).forEach(([id, n]) => { const l = S.locais.find(x => x.id === id); if (l) L.marker([l.lat, l.lng], { icon: L.divIcon({ className: 'rotulo-calor', html: `${esc(l.nome)}<b>${num(n)}</b>` }), interactive: false }).addTo(linhas); });
    };
    // selecionar uma rota: destaca no mapa e mostra as viagens dela com os horários
    const hm = x => x ? String(x).slice(0, 5) : '—';
    function selecionar(i, enquadrar = true) {
      sel = i; const r = R[i];
      linhasRota.forEach((ln, j) => ln && ln.setStyle(j === i ? { color: '#1565c0', weight: 9, opacity: 1 } : { color: corDe(R[j].n / maxR), weight: Math.max(5, 1.5 + 6 * R[j].n / maxR), opacity: i == null ? .95 : .18 }));
      if (i == null) { if (calor) calor.setOptions({ minOpacity: .25 }); $('#mapaRotaSel').innerHTML = ''; $$('[data-rota]').forEach(b => b.classList.remove('on')); return; }
      linhasRota[i]?.bringToFront();
      if (enquadrar && geosAtual?.[i]) mapa.fitBounds(L.latLngBounds(geosAtual[i]).pad(.25));
      $$('[data-rota]').forEach(b => b.classList.toggle('on', +b.dataset.rota === i));
      const V = [...r.v].sort((a, b) => (b.data + (b.hora || '')).localeCompare(a.data + (a.hora || '')));
      const esp = V.map(d => minutosEntre(d.hora, d.hora_fim)).filter(x => x != null && x >= 0 && x < 180);
      const via = V.map(d => minutosEntre(d.hora_fim, d.hora_destino)).filter(x => x != null && x >= 0 && x < 180);
      const media = a => a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length) : null;
      const hs = {}; V.forEach(d => { const h = parseInt(d.hora_fim || d.hora); if (!isNaN(h)) hs[h] = (hs[h] || 0) + 1; });
      const pico = Object.entries(hs).sort((a, b) => b[1] - a[1])[0];
      $('#mapaRotaSel').innerHTML = `<div class="rota-sel"><div class="rs-cab"><div><b>${esc(r.o.nome)} → ${esc(r.de.nome)}</b>
          <span>${num(r.n)} viagem(ns)${media(esp) != null ? ` · espera média <b>${media(esp)} min</b>` : ''}${media(via) != null ? ` · viagem média <b>${media(via)} min</b>` : ''}${pico ? ` · horário mais comum <b>${pico[0]}h</b>` : ''}</span></div>
          <button class="btn claro" id="rsFechar">✕ Ver todas as rotas</button></div>
        <div class="tabela"><table><thead><tr><th>Data</th><th>Solicitou</th><th>POOL chegou no passageiro</th><th>Chegou no destino</th><th>Conferência pelo GPS (cercas)</th><th>Motorista · carro</th></tr></thead><tbody>
        ${V.slice(0, 30).map(d => { const c = conferencia(d);
          const gps = !c ? '<small class="sub">—</small>' : c.semGps ? '<small class="sub">sem GPS do carro no dia</small>'
            : `origem ${c.o ? `<b>${c.o.h}</b>` : '<span class="venc vencido">não passou</span>'} · destino ${c.d ? `<b>${c.d.h}</b>` : '<span class="venc vencido">não passou</span>'}`;
          return `<tr><td>${fmtData(d.data)}</td><td>${hm(d.hora)}</td><td>${hm(d.hora_fim)}</td><td>${d.hora_destino ? (d.chegada_gps ? '📍 ' : d.hora_destino_estimada ? '≈ ' : '') + hm(d.hora_destino) : '—'}</td><td>${gps}</td><td>${esc(primeiroNome(nomeMot(d.motorista_id)) || '—')}${d.veiculo_id ? ' · ' + esc(codVei(d.veiculo_id)) : ''}</td></tr>`; }).join('')}</tbody></table></div>
        <p class="sub">Horários anotados pelo motorista (app) ou da folha. ≈ = chegada estimada pelo tempo médio da rota · 📍 = chegada medida pela cerca. A conferência mostra a hora em que o GPS viu o carro entrar na cerca da origem e do destino.${V.length > 30 ? ` Mostrando as 30 mais recentes de ${num(V.length)}.` : ''}</p></div>`;
      $('#rsFechar').onclick = () => { selecionar(null); };
      $('#mapaRotaSel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    mapa.on('click', () => sel != null && selecionar(null));
    desenhar(R.map(r => [[r.o.lat, r.o.lng], [r.de.lat, r.de.lng]]));
    // legenda
    const leg = L.control({ position: 'bottomleft' });
    leg.onAdd = () => { const d = L.DomUtil.create('div', 'leg-mapa'); d.innerHTML = '<b>Movimento</b><span style="background:linear-gradient(90deg,#2e7d32,#9ccc65,#fdd835,#fb8c00,#d32f2f)"></span><small>menos</small><small style="float:right">mais</small><div class="leg-carro">🚐 carro ao vivo pelo celular<br><i>cinza = sem sinal há mais de 10 min</i></div>'; return d; };
    leg.addTo(mapa);
    $('#mapaRotasTop').innerHTML = `<h4>Rotas mais feitas</h4>${R.slice(0, 10).map((r, i) => `<button type="button" class="mr-l" data-rota="${i}" title="Ver esta rota no mapa e as viagens dela"><span class="mr-n" style="background:${corDe(r.n / maxR)}">${i + 1}</span><span>${esc(r.o.nome)} → ${esc(r.de.nome)}</span><b>${num(r.n)}</b></button>`).join('') || '<div class="vazio">Sem rotas com locais cadastrados.</div>'}
      <p class="sub"><b>Clique numa rota</b> (aqui ou no mapa) para ver as viagens e os horários dela. ${lista.length ? `${num(Math.round(comLocal / lista.length * 100))}% das viagens do filtro têm origem e destino cadastrados como cerca.` : ''} Traçado pelas estradas do OpenStreetMap; onde a via interna não existe no mapa, a rota aparece em linha reta.</p>`;
    $$('[data-rota]').forEach(b => b.onclick = () => selecionar(sel === +b.dataset.rota ? null : +b.dataset.rota));
    // depois busca o traçado pelas estradas
    const geos = await Promise.all(R.map(r => tracado(r.o, r.de)));
    if (document.body.contains(el)) desenhar(geos);
  }

  // carros ao vivo: posição enviada pelo celular do motorista (app/APK) a cada ~15 s
  function atualizarCarros() {
    const M = S._carrosMapa; if (!M) return;
    if (!document.body.contains(M.el)) { S._carrosMapa = null; return; }
    const { L } = M, vivos = new Set();
    (S.carros || []).forEach(c => {
      const min = Math.max(0, Math.round((Date.now() - new Date(c.em)) / 60000));
      if (min > 12 * 60) return; // posição de mais de 12 h: não mostra
      vivos.add(c.veiculo_id);
      const v = byId('veiculos', c.veiculo_id), m = byId('motoristas', c.motorista_id);
      const quando = min < 1 ? 'agora' : min < 60 ? `há ${min} min` : `há ${Math.floor(min / 60)} h ${min % 60 ? (min % 60) + ' min' : ''}`;
      const hora = hhTs(c.em), vivo = min <= 10;
      const html = `<div class="carro-vivo${vivo ? '' : ' parado'}"><span>🚐</span><b>${esc(v?.codigo || 'carro')}</b><small>${vivo ? quando : 'sem sinal desde ' + hora}</small></div>`;
      // a velocidade só vale para a posição recente (senão parece que o carro ainda está andando)
      const vel = c.velocidade != null && min <= 3 ? ` · ${num(Math.round(c.velocidade * 3.6))} km/h` : '';
      const dica = `<b>${esc(v?.codigo || 'Carro')}</b>${m ? ' · ' + esc(m.nome) : ''}<br>${c.local_nome ? '📍 ' + (vivo ? 'está em ' : 'estava em ') + esc(c.local_nome) + '<br>' : ''}Última posição recebida às <b>${hora}</b> (${quando})${vel}${vivo ? '' : '<br><i>O celular parou de mandar a localização</i>'}`;
      let mk = M.marcas.get(c.veiculo_id);
      if (!mk) { mk = L.marker([c.lat, c.lng], { zIndexOffset: 1000 }).bindTooltip('', { direction: 'top', offset: [0, -14] }).addTo(M.camada); M.marcas.set(c.veiculo_id, mk); }
      mk.setLatLng([c.lat, c.lng]);
      mk.setIcon(L.divIcon({ className: '', html, iconSize: null, iconAnchor: [18, 14] }));
      mk.setTooltipContent(dica);
    });
    [...M.marcas.keys()].forEach(k => { if (!vivos.has(k)) { M.camada.removeLayer(M.marcas.get(k)); M.marcas.delete(k); } });
    const agora = (S.carros || []).filter(c => Date.now() - new Date(c.em) < 10 * 60000).length;
    const inf = document.getElementById('carrosInfo');
    if (inf) inf.innerHTML = agora ? `🚐 <b>${agora}</b> carro(s) ao vivo agora` : vivos.size ? `🚐 ${vivos.size} carro(s) sem sinal há mais de 10 min` : '🚐 Nenhum celular enviando localização agora — abra o app POOL Motorista (APK) e escolha o carro';
  }
  setInterval(atualizarCarros, 30000);
  // painel novo publicado: recarrega sozinho (se nenhuma janela de edição estiver aberta)
  const VERSAO = '202612171610';
  setInterval(async () => {
    try { const v = (await (await fetch('versao.txt?t=' + Date.now(), { cache: 'no-store' })).text()).trim(); if (v && v !== VERSAO && $('#modal').classList.contains('hidden')) location.reload(); } catch { }
  }, 5 * 60000);

  // satélite: MapTiler (se a chave foi cadastrada no painel) ou Esri (grátis, sem chave)
  function camadaSatelite(L, mapa) {
    // Esri não tem foto em zoom alto em toda região ("Map data not yet available"):
    // quando falta o pedaço, usa a foto do zoom anterior ampliada, em vez do quadro cinza.
    const Recuo = L.TileLayer.extend({
      createTile(c, done) {
        const box = document.createElement('div'); box.style.overflow = 'hidden';
        const img = document.createElement('img'); img.alt = ''; img.style.position = 'absolute'; box.appendChild(img);
        const tentar = n => {
          const f = 2 ** n, u = this._url.replace('{z}', c.z - n).replace('{y}', Math.floor(c.y / f)).replace('{x}', Math.floor(c.x / f));
          img.onload = () => { img.style.width = img.style.height = 256 * f + 'px'; img.style.left = -(c.x % f) * 256 + 'px'; img.style.top = -(c.y % f) * 256 + 'px'; done(null, box); };
          img.onerror = () => { if (n < 5 && c.z - n > 1) tentar(n + 1); else done(null, box); };
          img.src = u + '?blankTile=false';
        };
        tentar(0); return box;
      }
    });
    const esri = () => { new Recuo('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 19, attribution: 'Imagens © Esri' }).addTo(mapa);
      new Recuo('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 19, opacity: .7 }).addTo(mapa); };
    const chave = (S.config?.maptiler_key || '').trim();
    if (!chave) return esri();
    let erros = 0;
    const mt = L.tileLayer(`https://api.maptiler.com/maps/hybrid/256/{z}/{x}/{y}.jpg?key=${encodeURIComponent(chave)}`, { maxZoom: 21, attribution: '© MapTiler © OpenStreetMap' }).addTo(mapa);
    mt.on('tileerror', () => { if (++erros === 6) { mapa.removeLayer(mt); esri(); toast('A chave do MapTiler não funcionou aqui; usando o satélite Esri.', 'erro'); } });
  }
  const distM = (a, b, c, d) => { const R = 6371000, r = x => x * Math.PI / 180, dl = r(c - a), dg = r(d - b); const h = Math.sin(dl / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(dg / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
  // ---------- Histórico do carro: trajeto do dia pelo GPS, passagens nas cercas e conferência das viagens ----------
  async function posicoesDoDia(campo, id, dia) {
    const ini = dia + 'T00:00:00-03:00', fim = dia + 'T23:59:59.999-03:00', T = [];
    for (let de = 0; de < 20000; de += 1000) {
      const { data, error } = await sb.from('posicoes').select('lat,lng,em,velocidade,precisao,motorista_id,veiculo_id').eq(campo, id).gte('em', ini).lte('em', fim).order('em').range(de, de + 999);
      if (error) throw error; T.push(...(data || [])); if (!data || data.length < 1000) break;
    }
    return T;
  }
  VIEWS.trajeto = () => {
    const H = S.hist || (S.hist = { dia: hojeISO(), vei: '', mot: '', modo: 'carro', de: '', ate: '' });
    const comPos = new Set([...(S.carros || []).map(c => c.veiculo_id), ...(S.passagens || []).map(p => p.veiculo_id)]);
    const motPos = new Set([...(S.carros || []).map(c => c.motorista_id), ...(S.passagens || []).map(p => p.motorista_id)]);
    const veis = [...S.veiculos].sort((a, b) => (comPos.has(b.id) - comPos.has(a.id)) || String(a.codigo).localeCompare(String(b.codigo)));
    const mots = S.motoristas.filter(m => m.ativo !== false || motPos.has(m.id)).sort((a, b) => (motPos.has(b.id) - motPos.has(a.id)) || String(a.nome).localeCompare(String(b.nome)));
    if (!H.vei) H.vei = veis.find(v => comPos.has(v.id))?.id || veis[0]?.id || '';
    if (!H.mot) H.mot = mots.find(m => motPos.has(m.id))?.id || mots[0]?.id || '';
    const porMot = H.modo === 'motorista';
    return `<div class="topo"><div><h1>Histórico ${porMot ? 'do motorista' : 'do carro'}</h1><p class="sub">Caminho feito ${porMot ? 'pelo motorista (em qualquer carro)' : 'pelo carro'} no dia (GPS do celular), a hora em que entrou e saiu de cada cerca e se as viagens passaram pelas cercas</p></div></div>
      <div class="filtros hist-f"><div class="seg" role="group" aria-label="Ver por">${[['carro', '🚐 Por carro'], ['motorista', '👤 Por motorista']].map(([k, t]) => `<button type="button" class="seg-b ${H.modo === k ? 'on' : ''}" data-hmodo="${k}">${t}</button>`).join('')}</div>
        ${porMot ? `<label>Motorista<select id="hMot">${mots.map(m => `<option value="${m.id}" ${H.mot === m.id ? 'selected' : ''}>${esc(primeiroNome(m.nome))}${motPos.has(m.id) ? ' 📡' : ''}</option>`).join('')}</select></label>`
        : `<label>Carro<select id="hVei">${veis.map(v => `<option value="${v.id}" ${H.vei === v.id ? 'selected' : ''}>${esc(v.codigo)}${comPos.has(v.id) ? ' 📡' : ''}</option>`).join('')}</select></label>`}
        <label>Dia<input type="date" id="hDia" value="${H.dia}"></label>
        <label>Das<input type="time" id="hDe" value="${H.de}"></label><label>Até<input type="time" id="hAte" value="${H.ate}"></label>
        <button class="btn claro" id="hHoje">Hoje</button><button class="btn claro" id="hAtualizar">↻ Atualizar</button>
        <span class="sub" id="hResumo">Carregando…</span></div>
      <div class="hist-wrap"><div class="painel mapa-p"><div id="mapaTrajeto"></div></div>
        <div class="painel lado-p"><h3>Passagens pelas cercas</h3><div id="hPassagens" class="hist-lista"></div></div></div>
      <h2 class="secao"><i style="background:var(--c-interno)"></i>Viagens do dia${porMot ? ' do motorista' : ''} × cercas <small>a viagem passou na cerca da origem e do destino?</small></h2>
      <div id="hViagens"></div>`;
  };
  VIEWS.trajeto.ligar = async () => {
    const H = S.hist;
    const mudou = () => { S._redesenharTrajeto = true; render(); };
    $$('[data-hmodo]').forEach(b => b.onclick = () => { H.modo = b.dataset.hmodo; mudou(); });
    const porMot = H.modo === 'motorista', campo = porMot ? 'motorista_id' : 'veiculo_id', alvo = porMot ? H.mot : H.vei;
    if ($('#hVei')) $('#hVei').onchange = e => { H.vei = e.target.value; mudou(); };
    if ($('#hMot')) $('#hMot').onchange = e => { H.mot = e.target.value; mudou(); };
    $('#hDia').onchange = e => { H.dia = e.target.value || hojeISO(); mudou(); };
    $('#hDe').onchange = e => { H.de = e.target.value; mudou(); };
    $('#hAte').onchange = e => { H.ate = e.target.value; mudou(); };
    $('#hHoje').onclick = () => { H.dia = hojeISO(); H.de = H.ate = ''; mudou(); };
    $('#hAtualizar').onclick = mudou;
    const noHorario = ts => { const m = minTs(ts); return (!H.de || m >= minDe(H.de)) && (!H.ate || m <= minDe(H.ate) + .99); };
    const pegarP = () => (S.passagens || []).filter(p => p[campo] === alvo && p.data === H.dia && noHorario(p.entrada)).sort((a, b) => b.entrada.localeCompare(a.entrada)); // mais recente primeiro
    let P = pegarP();
    const dur = s2 => s2 == null ? '' : s2 < 60 ? `${s2} s` : `${Math.round(s2 / 60)} min`;
    // viagens do dia deste carro, conferidas com as cercas
    const V = (S.demandas || []).filter(d => d[campo] === alvo && d.data === H.dia && (!d.hora_fim || noHorario(H.dia + 'T' + d.hora_fim + ':00-03:00'))).sort((a, b) => String(b.hora_fim || b.hora || '').localeCompare(String(a.hora_fim || a.hora || ''))); // última viagem primeiro
    // uma linha por viagem (vários passageiros = mesma viagem)
    const porViagem = new Map(); V.forEach(d => { const k = d.viagem_id || d.id; const g = porViagem.get(k); if (g) g.pax++; else porViagem.set(k, { d, pax: 1 }); });
    let selV = null, Tvivo = null;
    const pintarViagens = T => {
    // o GPS estava mandando posição nesse horário? (senão não dá para dizer que "não passou")
    const minsGps = T ? T.map(t => minTs(t.em)) : null;
    const cobre = (de, ate) => !minsGps || minsGps.filter(m => m >= de && m <= ate).length >= 2;
    const marca = (x, l, rot, de, ate) => x ? `<span class="venc ok">✔ ${rot} ${x.h}</span>` : !l ? '<span class="sub">sem cerca cadastrada</span>'
      : !T ? '<span class="sub">conferindo…</span>' : cobre(de, ate) ? `<span class="venc vencido">✘ não passou na cerca</span>` : '<span class="venc alerta">⚠ sem GPS nesse horário</span>';
    const conf = [...porViagem.values()].map(({ d, pax }) => { const hf = minDe(d.hora_fim || d.hora); return { d, pax, c: conferencia(d), jo: [hf - 20, hf + 20], jd: [hf, hf + 60] }; });
    const naoPassou = conf.filter(({ c, jo, jd }) => c && !c.semGps && ((c.lo && !c.o && cobre(...jo)) || (c.ld && !c.d && cobre(...jd)))).length;
    const semGps = conf.filter(({ c, jo, jd }) => c && !c.semGps && ((c.lo && !c.o && !cobre(...jo)) || (c.ld && !c.d && !cobre(...jd)))).length;
    $('#hViagens').innerHTML = V.length ? `<div class="tabela"><table><thead><tr><th>Hora anotada <small>(clique para ver no mapa)</small></th><th>Fonte</th><th>${porMot ? 'Carro' : 'Motorista'}</th><th>Origem</th><th>Na cerca da origem</th><th>Destino</th><th>Na cerca do destino</th></tr></thead><tbody>
      ${conf.map(({ d, c, pax, jo, jd }, iv) => `<tr class="linha-viagem${selV === iv ? ' on' : ''}" data-hv="${iv}" title="Clique para ver o caminho desta viagem no mapa"><td>${esc(String(d.hora_fim || d.hora || '—').slice(0, 5))}${pax > 1 ? ` <small class="sub">· ${pax} passageiros</small>` : ''}</td><td>${esc(fonteDe(d) === 'app' ? 'App' : 'Folha')}</td><td>${esc((porMot ? codVei(d.veiculo_id) : primeiroNome(nomeMot(d.motorista_id))) || '—')}</td>
        <td>${esc(d.origem || '—')}</td><td>${!c || c.semGps ? '<span class="sub">sem GPS do carro</span>' : marca(c.o, c.lo, 'chegou', ...jo)}${c?.o && Math.abs(c.o.dif) > 10 ? ` <small class="sub">(${c.o.dif > 0 ? '+' : ''}${c.o.dif} min do anotado)</small>` : ''}</td>
        <td>${esc(d.destino || '—')}</td><td>${!c || c.semGps ? '<span class="sub">sem GPS do carro</span>' : marca(c.d, c.ld, 'chegou', ...jd)}</td></tr>`).join('')}</tbody></table></div>
      <p class="sub">${naoPassou ? `<b>${naoPassou}</b> viagem(ns) com origem ou destino que o GPS não viu o carro passar.` : 'Nenhuma viagem com GPS ligado deixou de passar pelas cercas.'}${semGps ? ` <b>${semGps}</b> viagem(ns) num horário em que o celular não estava mandando a localização (⚠ sem GPS).` : ''} A conferência usa a hora anotada (até 60 min de diferença na origem e até 3 h para chegar no destino).</p>`
      : `<div class="vazio">Nenhuma viagem lançada para este ${porMot ? 'motorista' : 'carro'} neste dia.</div>`;
    $$('[data-hv]').forEach(tr => tr.onclick = () => selecionarViagem(selV === +tr.dataset.hv ? null : +tr.dataset.hv, conf));
    };
    let selecionarViagem = () => { };
    pintarViagens(null);
    // lista das passagens
    const pintarPassagens = () => { $('#hPassagens').innerHTML = P.length ? P.map((p, i) => `<button type="button" class="hp" data-hp="${i}"><b>${hhTs(p.entrada)}</b><span>${esc(p.local_nome || '')}</span><small>${p.saida ? 'saiu ' + hhTs(p.saida) + ' · ficou ' + dur(p.permanencia_s) : p.sem_dados ? 'sem sinal depois' : 'ainda dentro'}${porMot ? (p.veiculo_id ? ' · ' + esc(codVei(p.veiculo_id)) : '') : p.motorista_id ? ' · ' + esc(primeiroNome(nomeMot(p.motorista_id))) : ''}</small></button>`).join('')
      : '<div class="vazio">Não passou por nenhuma cerca neste dia/horário.</div>';
      $$('[data-hp]').forEach(b => b.onclick = () => { const p = P[+b.dataset.hp], l = (S.locais || []).find(x => x.id === p.local_id); if (l && mapaH) mapaH.setView([l.lat, l.lng], 18); });
    };
    let mapaH = null;
    pintarPassagens();
    // mapa com o trajeto
    let L; try { L = await carregarLeaflet(); } catch (e) { $('#mapaTrajeto').innerHTML = `<div class="vazio">${esc(e.message)}</div>`; return; }
    const el = $('#mapaTrajeto'); if (!el) return;
    const mapa = mapaH = L.map(el, { zoomControl: true }).setView([-3.2505, -47.735], 14);
    camadaSatelite(L, mapa);
    const cercas = L.layerGroup().addTo(mapa), passou = new Set(P.map(p => p.local_id));
    (S.locais || []).filter(l => l.ativo).forEach(l => {
      const cor = passou.has(l.id) ? '#22c55e' : '#94a3b8', op = { color: cor, weight: passou.has(l.id) ? 2.5 : 1.5, fillOpacity: passou.has(l.id) ? .22 : .08 };
      const f = Array.isArray(l.poligono) && l.poligono.length >= 3 ? L.polygon(l.poligono, op) : L.circle([l.lat, l.lng], { radius: l.raio_m, ...op });
      f.bindTooltip(l.nome, { direction: 'center', className: 'rotulo-cerca', permanent: passou.has(l.id) }).addTo(cercas);
    });
    let T = [];
    try { T = (await posicoesDoDia(campo, alvo, H.dia)).filter(t => noHorario(t.em)); } catch (e) { $('#hResumo').textContent = 'Erro ao buscar o GPS: ' + (e.message || e); }
    if (!document.body.contains(el)) { mapa.remove(); return; }
    const camTraj = L.layerGroup().addTo(mapa), camSel = L.layerGroup().addTo(mapa);
    const ponto = (cam, t, txt, cor) => L.marker([t.lat, t.lng], { zIndexOffset: 900, icon: L.divIcon({ className: '', html: `<div class="carro-vivo" style="background:${cor}"><span>${txt}</span><small>${hhTs(t.em)}</small></div>`, iconSize: null, iconAnchor: [12, 36] }) }).addTo(cam);
    const aoVivo = () => H.dia === hojeISO() && !H.ate;
    function desenhar(enquadrar) {
      camTraj.clearLayers();
      const linha = T.map(t => [t.lat, t.lng]);
      if (linha.length > 1) {
        // trechos separados quando o celular ficou mais de 5 min sem mandar posição
        let tr = [linha[0]];
        for (let i = 1; i < T.length; i++) {
          if (T[i].veiculo_id !== T[i - 1].veiculo_id) { if (tr.length > 1) L.polyline(tr, { color: '#2563eb', weight: 4, opacity: .9 }).addTo(camTraj); tr = []; }
          else if (new Date(T[i].em) - new Date(T[i - 1].em) > 5 * 60000) { L.polyline(tr, { color: '#2563eb', weight: 4, opacity: .9 }).addTo(camTraj); L.polyline([linha[i - 1], linha[i]], { color: '#f59e0b', weight: 3, dashArray: '6 8', opacity: .9 }).bindTooltip(`Sem sinal de ${hhTs(T[i - 1].em)} a ${hhTs(T[i].em)}`, { sticky: true }).addTo(camTraj); tr = []; }
          tr.push(linha[i]);
        }
        if (tr.length > 1) L.polyline(tr, { color: '#2563eb', weight: 4, opacity: .9 }).addTo(camTraj);
        // bolinhas com a hora a cada ~5 min (passe o mouse para ver)
        let ult = 0;
        T.forEach(t => { const ms = new Date(t.em).getTime(); if (ms - ult < 5 * 60000) return; ult = ms;
          L.circleMarker([t.lat, t.lng], { radius: 4, color: '#fff', weight: 1.5, fillColor: '#2563eb', fillOpacity: 1 }).bindTooltip(`${hhTs(t.em)}${t.velocidade != null ? ' · ' + num(Math.round(t.velocidade * 3.6)) + ' km/h' : ''}`).addTo(camTraj); });
        ponto(camTraj, T[0], '▶ início', '#15803d');
        const ultT = T[T.length - 1], vivo = aoVivo() && Date.now() - new Date(ultT.em) < 10 * 60000;
        ponto(camTraj, ultT, vivo ? '🚐 agora' : '■ fim', vivo ? '#1565c0' : '#b91c1c');
        if (porMot) for (let i = 1; i < T.length; i++) if (T[i].veiculo_id !== T[i - 1].veiculo_id) ponto(camTraj, T[i], '🔁 ' + esc(codVei(T[i].veiculo_id) || 'outro carro'), '#7c3aed');
        if (enquadrar) mapa.fitBounds(L.latLngBounds(linha).pad(.15));
      } else if (enquadrar) {
        const pts = (S.locais || []).filter(l => l.ativo).map(l => [l.lat, l.lng]);
        if (pts.length) mapa.fitBounds(L.latLngBounds(pts).pad(.05)); else mapa.setView([-3.2505, -47.735], 14);
      }
      let km = 0; for (let i = 1; i < T.length; i++) { if (T[i].veiculo_id !== T[i - 1].veiculo_id) continue; const d = distM(T[i - 1].lat, T[i - 1].lng, T[i].lat, T[i].lng); if (d < 3000) km += d; }
      $('#hResumo').innerHTML = (aoVivo() ? '<span class="ao-vivo">● ao vivo</span> ' : '') + (T.length ? `<b>${num(T.length)}</b> posições · ${hhTs(T[0].em)} às ${hhTs(T[T.length - 1].em)} · <b>${dec(km / 1000)} km</b> rodados · ${num(P.length)} passagem(ns) em cercas${porMot ? ' · carro(s): ' + esc([...new Set(T.map(t => codVei(t.veiculo_id)).filter(Boolean))].join(', ')) : ''}`
        : (porMot ? 'Sem posições de GPS deste motorista neste dia' : 'Sem posições de GPS deste carro neste dia') + ' (o celular precisa estar com o app POOL aberto ou com o APK e o carro escolhido).');
    }
    // clicar numa viagem: destaca no mapa o caminho feito entre o pedido e a chegada no destino
    selecionarViagem = (iv, conf) => {
      selV = iv; camSel.clearLayers();
      $$('[data-hv]').forEach(tr => tr.classList.toggle('on', +tr.dataset.hv === iv));
      if (iv == null) return;
      const { d, c } = conf[iv];
      const ini = minDe(d.hora || d.hora_fim) - 5;
      const fimV = c?.d ? minDe(c.d.h) + 3 : minDe(d.hora_destino || d.hora_fim) + 15;
      const seg = T.filter(t => { const m = minTs(t.em); return m >= ini && m <= fimV; });
      const realce = nome => { const l = localDoNome(nome); if (!l) return; const op = { color: '#f97316', weight: 3, fillOpacity: .25 };
        (Array.isArray(l.poligono) && l.poligono.length >= 3 ? L.polygon(l.poligono, op) : L.circle([l.lat, l.lng], { radius: l.raio_m, ...op })).addTo(camSel); return l; };
      const lo = realce(d.origem), ld = realce(d.destino);
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      if (seg.length < 2) {
        toast(`Sem GPS do carro entre ${String(d.hora || d.hora_fim).slice(0, 5)} e o destino. Mostrando só as cercas da viagem.`, 'aviso');
        const pts = [lo, ld].filter(Boolean).map(l => [l.lat, l.lng]); if (pts.length) mapa.fitBounds(L.latLngBounds(pts).pad(.4)); return;
      }
      L.polyline(seg.map(t => [t.lat, t.lng]), { color: '#fff', weight: 11, opacity: .9 }).addTo(camSel);
      L.polyline(seg.map(t => [t.lat, t.lng]), { color: '#f97316', weight: 7, opacity: 1 }).bindTooltip(`${esc(d.origem || '?')} → ${esc(d.destino || '?')}`, { sticky: true }).addTo(camSel);
      ponto(camSel, seg[0], '🟢 ' + esc(d.origem || 'saída'), '#15803d');
      ponto(camSel, seg[seg.length - 1], '🏁 ' + esc(d.destino || 'chegada'), '#c2410c');
      mapa.fitBounds(L.latLngBounds(seg.map(t => [t.lat, t.lng])).pad(.25));
    };
    pintarViagens(T);
    desenhar(true);
    setTimeout(() => mapa.invalidateSize(), 150);
    // hoje: o trajeto cresce sozinho com as posições novas (a cada 20 s)
    if (aoVivo()) {
      const vigia = setInterval(async () => {
        if (!document.body.contains(el)) { clearInterval(vigia); return; }
        try {
          const desde = T.length ? T[T.length - 1].em : H.dia + 'T00:00:00-03:00';
          const { data } = await sb.from('posicoes').select('lat,lng,em,velocidade,precisao,motorista_id,veiculo_id').eq(campo, alvo).gt('em', desde).order('em').limit(1000);
          const novas = (data || []).filter(t => noHorario(t.em));
          const P2 = pegarP(), mudouP = P2.length !== P.length || (P2[0] && P[0] && (P2[0].id !== P[0].id || P2[0].saida !== P[0].saida));
          if (!novas.length && !mudouP) return;
          T.push(...novas); P = P2;
          desenhar(false); pintarPassagens(); pintarViagens(T);
          if (selV != null) $$('[data-hv]').forEach(tr => tr.classList.toggle('on', +tr.dataset.hv === selV));
        } catch { }
      }, 20000);
    }
  };

  VIEWS.locais = () => `
    <div class="sub-abas"><a class="seg-b" href="#cadastros">📇 Cadastros gerais</a><button type="button" class="seg-b on">🗺 Locais e cercas (mapa)</button></div>
    <div class="topo"><div><h1>Locais e cercas</h1><p class="sub">Áreas usadas pelo GPS do app (origem, chegada e passagens) e nomes usados no ditado · clique num local para editar</p></div>
      <div class="acoes">${podeEditar() ? `<button class="btn verde" id="novoLocal">＋ Novo local</button>
        <label class="btn claro" style="cursor:pointer">⬆ Importar KML/JSON<input type="file" id="impLocais" accept=".kml,.json" hidden></label>` : ''}
        <button class="btn claro" id="expKml">⬇ KML</button><button class="btn claro" id="expJson">⬇ JSON</button>${podeEditar() ? '<button class="btn claro" id="cfgMapa" title="Imagem de satélite do mapa">⚙ Mapa</button>' : ''}</div></div>
    <div class="locais-wrap">
      <div class="painel mapa-p"><div id="mapaLocais"></div><div id="dicaMapa" class="dica-mapa" hidden></div></div>
      <div class="painel lado-p"><div id="avisosLocais"></div><input type="search" id="buscaLocal" placeholder="Procurar local ou apelido…"><div id="listaLocais"></div><div id="fichaLocal"></div></div>
    </div>`;
  VIEWS.locais.ligar = async () => {
    const ed = podeEditar();
    let L;
    try { L = await carregarLeaflet(); } catch (e) { $('#mapaLocais').innerHTML = `<div class="vazio">${esc(e.message)}</div>`; return; }
    const mapa = L.map('mapaLocais', { zoomControl: true });
    camadaSatelite(L, mapa);

    const camada = L.layerGroup().addTo(mapa);
    let sel = null, modo = null, desenho = [], temp = null;
    const ativos = () => (S.locais || []).filter(l => l.ativo);
    const forma = l => Array.isArray(l.poligono) && l.poligono.length >= 3;
    function conflitos() {
      const A = ativos(), dono = new Map(), rep = [], sob = [];
      A.forEach(l => [l.nome, ...(l.sinonimos || [])].forEach(n => { const k = chv(n); if (!k) return; if (dono.has(k) && dono.get(k).id !== l.id) rep.push([n, dono.get(k).nome, l.nome]); else dono.set(k, l); }));
      for (let i = 0; i < A.length; i++) for (let j = i + 1; j < A.length; j++) {
        const a = A[i], b = A[j], d = distM(a.lat, a.lng, b.lat, b.lng);
        if (!forma(a) && !forma(b) && d < a.raio_m + b.raio_m) sob.push([a.nome, b.nome, Math.round(a.raio_m + b.raio_m - d)]);
      }
      return { rep, sob };
    }
    function pintar(ajustar) {
      camada.clearLayers();
      ativos().forEach(l0 => {
        const l = sel && sel.id === l0.id ? sel : l0; // o que está sendo editado aparece na hora
        if (sel && sel.id === l0.id && modo === 'desenho') return;
        const cor = sel?.id === l.id ? '#ffd400' : '#22d3ee';
        const f = forma(l) ? L.polygon(l.poligono, { color: cor, weight: 2, fillOpacity: .18 }) : L.circle([l.lat, l.lng], { radius: l.raio_m, color: cor, weight: 2, fillOpacity: .18 });
        f.bindTooltip(l.nome, { permanent: true, direction: 'center', className: 'rotulo-cerca' }).on('click', () => { if (modo !== 'desenho') selecionar(l.id); }).addTo(camada);
      });
      // local selecionado (ou novo): contorno com os cantos arrastáveis + ponto do meio para mover tudo
      if (sel && ed && modo !== 'desenho') {
        if (forma(sel)) {
          if (sel.novo) L.polygon(sel.poligono, { color: '#ffd400', weight: 3, fillOpacity: .22 }).addTo(camada);
          sel.poligono.forEach((pt, i) => {
            const v = L.marker(pt, { draggable: true, icon: L.divIcon({ className: 'vertice', iconSize: [14, 14] }), title: 'Arraste o canto' }).addTo(camada);
            v.on('drag', e => { const p = e.latlng; sel.poligono[i] = [+p.lat.toFixed(6), +p.lng.toFixed(6)]; });
            v.on('dragend', () => { centralizar(); sujo(); pintar(); });
            v.on('contextmenu', () => { if (sel.poligono.length > 3) { sel.poligono.splice(i, 1); centralizar(); sujo(); pintar(); } });
          });
          // meio de cada lado: clique para criar um canto novo
          sel.poligono.forEach((pt, i) => {
            const q = sel.poligono[(i + 1) % sel.poligono.length];
            L.marker([(pt[0] + q[0]) / 2, (pt[1] + q[1]) / 2], { icon: L.divIcon({ className: 'vertice meio', iconSize: [10, 10] }), title: 'Clique para criar um canto aqui' })
              .on('click', () => { sel.poligono.splice(i + 1, 0, [+((pt[0] + q[0]) / 2).toFixed(6), +((pt[1] + q[1]) / 2).toFixed(6)]); sujo(); pintar(); }).addTo(camada);
          });
        }
        const m = L.marker([sel.lat, sel.lng], { draggable: true, title: 'Arraste para mover a área inteira' }).addTo(camada);
        m.on('dragend', () => {
          const p = m.getLatLng(), dl = p.lat - sel.lat, dg = p.lng - sel.lng;
          if (forma(sel)) sel.poligono = sel.poligono.map(([a, b]) => [+(a + dl).toFixed(6), +(b + dg).toFixed(6)]);
          sel.lat = +p.lat.toFixed(6); sel.lng = +p.lng.toFixed(6); sujo(); pintar();
        });
      }
      if (temp) camada.addLayer(temp);
      if (ajustar && ativos().length) mapa.fitBounds(L.latLngBounds(ativos().map(l => [l.lat, l.lng])).pad(.08));
      const C = conflitos();
      $('#avisosLocais').innerHTML = (C.rep.length ? `<div class="aviso erro"><b>Apelido em mais de um local:</b> ${C.rep.map(([n, a, b]) => `"${esc(n)}" (${esc(a)} e ${esc(b)})`).join('; ')}</div>` : '') +
        (C.sob.length ? `<div class="aviso"><b>Cercas que se sobrepõem:</b> ${C.sob.map(([a, b, m]) => `${esc(a)} × ${esc(b)} (${m} m)`).join('; ')}</div>` : '');
      lista();
    }
    function lista() {
      const q = chv($('#buscaLocal').value);
      const P7 = new Map(); (S.passagens || []).forEach(p => P7.set(p.local_id, (P7.get(p.local_id) || 0) + 1));
      $('#listaLocais').innerHTML = `<div class="lista-locais">${(S.locais || []).filter(l => !q || chv(l.nome).includes(q) || (l.sinonimos || []).some(x => chv(x).includes(q))).sort((a, b) => (b.ativo - a.ativo) || a.nome.localeCompare(b.nome))
        .map(l => `<button type="button" class="ll ${sel?.id === l.id ? 'on' : ''} ${l.ativo ? '' : 'inativo'}" data-loc="${esc(l.id)}"><b>${esc(l.nome)}</b><small>${forma(l) ? 'contorno' : l.raio_m + ' m'} · ${(l.sinonimos || []).length} apelido(s)${P7.get(l.id) ? ` · ${P7.get(l.id)} passagem(ns)` : ''}${l.ativo ? '' : ' · inativo'}</small></button>`).join('')}</div>`;
      $$('[data-loc]').forEach(b => b.addEventListener('click', () => selecionar(b.dataset.loc, true)));
    }
    let alterado = false;
    const centralizar = () => { const P = sel.poligono; sel.lat = +(P.reduce((a, p) => a + p[0], 0) / P.length).toFixed(6); sel.lng = +(P.reduce((a, p) => a + p[1], 0) / P.length).toFixed(6);
      sel.raio_m = Math.max(10, Math.round(Math.max(...P.map(p => distM(sel.lat, sel.lng, p[0], p[1]))))); };
    const sujo = () => { alterado = true; const b = $('#salvarLocal'); if (b) b.classList.add('pulsa'); };
    function selecionar(id, voar) {
      if (alterado && sel && !confirm('Há alterações não salvas neste local. Descartar?')) return;
      alterado = false; modo = null; desenho = []; temp = null;
      sel = id ? { ...(S.locais.find(l => l.id === id)) } : null;
      if (sel) sel.sinonimos = [...(sel.sinonimos || [])];
      if (sel && voar) mapa.flyTo([sel.lat, sel.lng], Math.max(mapa.getZoom(), 17), { duration: .5 });
      ficha(); pintar();
    }
    function ficha() {
      const f = $('#fichaLocal');
      if (!sel) { f.innerHTML = '<div class="vazio">Selecione um local no mapa ou na lista.</div>'; return; }
      const pas = (S.passagens || []).filter(p => p.local_id === sel.id);
      const perm = pas.filter(p => p.permanencia_s != null && !p.sem_dados);
      f.innerHTML = `<div class="ficha">
        <label>Nome oficial<input id="lfNome" value="${esc(sel.nome)}" ${ed ? '' : 'disabled'}></label>
        <label>Outros nomes / apelidos <small>(Enter para adicionar)</small></label>
        <div class="etiquetas">${sel.sinonimos.map((n, i) => `<span>${esc(n)}${ed ? `<button type="button" data-tx="${i}" aria-label="Remover">✕</button>` : ''}</span>`).join('')}${ed ? '<input id="lfApelido" placeholder="novo apelido…">' : ''}</div>
        ${forma(sel) ? `<p class="sub">Área (polígono) com ${sel.poligono.length} cantos. ${ed ? 'Arraste os cantos amarelos para ajustar; clique no ponto pequeno do meio de um lado para criar um canto; botão direito num canto apaga.' : ''}</p>` : `<p class="sub">Este local ainda está como círculo de ${sel.raio_m} m. Clique em <b>Desenhar contorno</b> para marcar a área certinha.</p>`}
        ${ed ? `<div class="botoes-f">
          <button type="button" class="btn ${modo === 'desenho' ? 'verde' : 'claro'} mini" id="lfDesenhar">${modo === 'desenho' ? '✔ Concluir contorno' : forma(sel) ? '✏ Redesenhar contorno' : '✏ Desenhar contorno'}</button>
          ${modo === 'desenho' && desenho.length ? '<button type="button" class="btn claro mini" id="lfDesfaz">↶ Desfazer ponto</button>' : ''}
          <label class="chk"><input type="checkbox" id="lfAtivo" ${sel.ativo ? 'checked' : ''}> ativo</label></div>
          ${modo === 'desenho' ? `<div class="aviso">Clique no mapa para marcar os cantos da área (${desenho.length} ponto(s)). Depois clique em <b>Concluir contorno</b>.</div>` : ''}
          <div class="botoes-f"><button type="button" class="btn verde" id="salvarLocal">Salvar local</button><button type="button" class="btn claro" id="cancelaLocal">Cancelar</button></div>` : ''}
        <p class="sub">📍 ${num(pas.length)} passagem(ns) registradas${perm.length ? ` · permanência média ${dec(perm.reduce((a, p) => a + p.permanencia_s, 0) / perm.length / 60)} min` : ''} · <a href="#" id="lfCentro">centralizar no mapa</a></p></div>`;
      $('#lfCentro')?.addEventListener('click', e => { e.preventDefault(); mapa.flyTo([sel.lat, sel.lng], 18, { duration: .5 }); });
      if (!ed) return;
      $('#lfNome').oninput = e => { sel.nome = e.target.value; sujo(); };
      $('#lfApelido').onkeydown = e => {
        if (e.key !== 'Enter') return; e.preventDefault();
        const v = e.target.value.trim().toLowerCase(); if (!v) return;
        const dono = ativos().find(l => l.id !== sel.id && (chv(l.nome) === chv(v) || (l.sinonimos || []).some(x => chv(x) === chv(v))));
        if (dono && !confirm(`"${v}" já é apelido de ${dono.nome}. Adicionar mesmo assim?`)) return;
        if (!sel.sinonimos.some(x => chv(x) === chv(v))) sel.sinonimos.push(v); sujo(); ficha(); $('#lfApelido').focus();
      };
      $$('[data-tx]').forEach(b => b.onclick = () => { sel.sinonimos.splice(+b.dataset.tx, 1); sujo(); ficha(); });
      $('#lfRaio')?.addEventListener('input', e => { sel.raio_m = +e.target.value; $('#lfRaioV').textContent = sel.raio_m + ' m'; sujo(); pintar(); });
      $('#lfAtivo').onchange = e => { sel.ativo = e.target.checked; sujo(); };
      $('#lfDesenhar').onclick = () => {
        if (modo === 'desenho') { if (desenho.length >= 3) { sel.poligono = desenho.map(p => [+p[0].toFixed(6), +p[1].toFixed(6)]); centralizar(); sujo(); } else if (desenho.length) { toast('Marque pelo menos 3 cantos.', 'erro'); return; } modo = null; desenho = []; temp = null; $('#dicaMapa').hidden = true; }
        else { modo = 'desenho'; desenho = []; const d = $('#dicaMapa'); d.textContent = 'Clique nos cantos da área, em volta; depois clique em Concluir contorno.'; d.hidden = false; }
        ficha(); pintar();
      };
      $('#lfDesfaz')?.addEventListener('click', () => { desenho.pop(); temp = desenho.length ? L.polygon(desenho, { color: '#ffd400', dashArray: '4 4' }) : null; ficha(); pintar(); });
      $('#cancelaLocal').onclick = () => { alterado = false; selecionar(sel.novo ? null : sel.id); };
      $('#salvarLocal').onclick = async () => {
        if (!sel.nome.trim()) return toast('Informe o nome do local.', 'erro');
        const id = sel.id || chv(sel.nome).toLowerCase().replace(/[^a-z0-9]+/g, '') || 'local' + Date.now();
        const reg = { id, nome: sel.nome.trim(), sinonimos: [...new Set(sel.sinonimos.map(x => x.trim()).filter(Boolean))], lat: sel.lat, lng: sel.lng, raio_m: Math.round(sel.raio_m), poligono: forma(sel) ? sel.poligono : null, ativo: sel.ativo !== false, updated_at: new Date().toISOString() };
        if (sel.novo && S.locais.some(l => l.id === id)) return toast('Já existe um local com esse identificador; mude o nome.', 'erro');
        const { data, error } = await sb.from('locais').upsert(reg, { onConflict: 'id' }).select();
        if (error) return erro(error, 'Salvar local');
        const i = S.locais.findIndex(l => l.id === id); if (i >= 0) S.locais[i] = data[0]; else S.locais.push(data[0]);
        alterado = false; toast('Local salvo. O app passa a usar na próxima abertura.', 'ok'); selecionar(id);
      };
    }
    mapa.on('click', e => {
      if (modo === 'desenho') { desenho.push([e.latlng.lat, e.latlng.lng]); temp = L.polygon(desenho, { color: '#ffd400', dashArray: '4 4' }); ficha(); pintar(); return; }

    });
    $('#novoLocal')?.addEventListener('click', () => {
      if (alterado && !confirm('Descartar alterações?')) return;
      const c = mapa.getCenter();
      sel = { novo: true, id: null, nome: 'Novo local', sinonimos: [], lat: +c.lat.toFixed(6), lng: +c.lng.toFixed(6), raio_m: 30, poligono: null, ativo: true };
      alterado = true; modo = 'desenho'; desenho = []; temp = null; ficha(); pintar();
      const d = $('#dicaMapa'); d.textContent = 'Novo local: clique nos cantos da área, em volta; depois clique em Concluir contorno.'; d.hidden = false;
    });
    $('#buscaLocal').addEventListener('input', lista);
    $('#cfgMapa')?.addEventListener('click', () => {
      modal('Imagem de satélite do mapa', `<div class="form">
        <div class="full aviso">Sem chave, o mapa usa o satélite da Esri (grátis). Com a chave do <b>MapTiler</b>, usa o satélite híbrido do MapTiler (com nomes de ruas).
          No site do MapTiler, em <b>Allowed HTTP origins</b>, deixe só <b>araujoabreu.github.io</b>, para a chave não funcionar em outros sites.</div>
        <label class="full">Chave do MapTiler (deixe vazio para usar a Esri)<input name="maptiler_key" value="${esc(S.config?.maptiler_key || '')}" autocomplete="off" spellcheck="false"></label></div>`, {
        salvar: async m => {
          const v = $('[name=maptiler_key]', m).value.trim();
          const { error } = await sb.from('configuracoes').upsert({ chave: 'maptiler_key', valor: v || null, updated_at: new Date().toISOString() });
          if (error) { erro(error, 'Salvar chave do mapa'); return false; }
          S.config = { ...S.config, maptiler_key: v }; toast('Mapa atualizado.', 'ok'); S._redesenharLocais = true; render();
        }
      });
    });
    // exportar
    const baixar = (nome, txt, tipo) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([txt], { type: tipo })); a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
    const xml = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const circulo = (l, n = 36) => Array.from({ length: n + 1 }, (_, i) => { const a = i / n * 2 * Math.PI, dy = l.raio_m * Math.cos(a) / 111320, dx = l.raio_m * Math.sin(a) / (111320 * Math.cos(l.lat * Math.PI / 180)); return [l.lat + dy, l.lng + dx]; });
    $('#expJson').addEventListener('click', () => baixar('pool-cercas.json', JSON.stringify(ativos().map(l => ({ id: l.id, nomes: [l.nome, ...(l.sinonimos || [])], centro: [l.lat, l.lng], raio_m: l.raio_m, poligono: forma(l) ? l.poligono : null })), null, 1), 'application/json'));
    $('#expKml').addEventListener('click', () => baixar('pool-cercas.kml', `<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>POOL - Cercas dos locais</name>\n` +
      ativos().map(l => `<Placemark><name>${xml(l.nome)}</name><description>Também chamado de: ${xml((l.sinonimos || []).join(', '))}</description><ExtendedData><Data name="id"><value>${xml(l.id)}</value></Data><Data name="nome"><value>${xml(l.nome)}</value></Data><Data name="apelidos"><value>${xml((l.sinonimos || []).join(' | '))}</value></Data><Data name="raio_m"><value>${l.raio_m}</value></Data></ExtendedData><MultiGeometry><Point><coordinates>${l.lng},${l.lat},0</coordinates></Point><Polygon><outerBoundaryIs><LinearRing><coordinates>${(forma(l) ? [...l.poligono, l.poligono[0]] : circulo(l)).map(([a, b]) => `${b.toFixed(6)},${a.toFixed(6)},0`).join(' ')}</coordinates></LinearRing></outerBoundaryIs></Polygon></MultiGeometry></Placemark>`).join('\n') + '\n</Document></kml>', 'application/vnd.google-earth.kml+xml'));
    // importar
    $('#impLocais')?.addEventListener('change', async e => {
      const arq = e.target.files[0]; e.target.value = ''; if (!arq) return;
      try {
        const txt = await arq.text(); let regs = [];
        if (/\.json$/i.test(arq.name)) {
          regs = JSON.parse(txt).filter(c => c.id && c.centro?.length === 2 && c.nomes?.length).map(c => ({ id: String(c.id), nome: String(c.nomes[0]), sinonimos: [...new Set(c.nomes.slice(1).map(String))], lat: +c.centro[0], lng: +c.centro[1], raio_m: Math.round(+c.raio_m || 30), poligono: Array.isArray(c.poligono) && c.poligono.length >= 3 ? c.poligono : null }));
        } else {
          const D = new DOMParser().parseFromString(txt, 'text/xml'), por = new Map();
          [...D.getElementsByTagName('Placemark')].forEach(pm => {
            const dado = n => [...pm.getElementsByTagName('Data')].find(x => x.getAttribute('name') === n)?.textContent.trim();
            const nome = dado('nome') || pm.getElementsByTagName('name')[0]?.textContent.trim(); if (!nome) return;
            const id = dado('id') || chv(nome).toLowerCase().replace(/[^a-z0-9]+/g, '');
            const r = por.get(id) || { id, nome, sinonimos: (dado('apelidos') || '').split('|').map(x => x.trim()).filter(x => x && chv(x) !== chv(nome)), raio_m: Math.round(+dado('raio_m') || 30), poligono: null };
            const pt = pm.getElementsByTagName('Point')[0]?.getElementsByTagName('coordinates')[0]?.textContent.trim();
            if (pt) { const [lng, lat] = pt.split(',').map(Number); r.lat = lat; r.lng = lng; }
            const pol = pm.getElementsByTagName('Polygon')[0]?.getElementsByTagName('coordinates')[0]?.textContent.trim();
            if (pol && !dado('raio_m')) r.poligono = pol.split(/\s+/).map(x => x.split(',').map(Number)).map(([lng, lat]) => [lat, lng]);
            if (pol && r.lat == null) { const P = pol.split(/\s+/).map(x => x.split(',').map(Number)); r.lat = P.reduce((a, p) => a + p[1], 0) / P.length; r.lng = P.reduce((a, p) => a + p[0], 0) / P.length; }
            por.set(id, r);
          });
          regs = [...por.values()].filter(r => r.lat != null);
        }
        if (!regs.length) return toast('Não encontrei locais no arquivo.', 'erro');
        const novos = regs.filter(r => !S.locais.some(l => l.id === r.id)).length;
        if (!confirm(`Importar ${regs.length} locais (${novos} novos, ${regs.length - novos} atualizados)? Locais que juntamos (inativos) continuam como estão.`)) return;
        const linhas = regs.map(r => ({ ...r, ativo: S.locais.find(l => l.id === r.id)?.ativo ?? true, updated_at: new Date().toISOString() }));
        const { data, error } = await sb.from('locais').upsert(linhas, { onConflict: 'id' }).select();
        if (error) throw error;
        data.forEach(d => { const i = S.locais.findIndex(l => l.id === d.id); if (i >= 0) S.locais[i] = d; else S.locais.push(d); });
        toast(`${data.length} locais importados.`, 'ok'); pintar(true);
      } catch (er) { erro(er, 'Importar locais'); }
    });
    ficha(); pintar(true);
    if (S._focoLocal) { const id = S._focoLocal; S._focoLocal = null; setTimeout(() => selecionar(id, true), 300); }
    setTimeout(() => mapa.invalidateSize(), 200);
  };

  // folhas preenchidas pelo app do motorista (agrupadas pelo nº da folha)
  function folhasDoApp(base) {
    const G = new Map();
    (base || S.demandas.filter(d => d.origem_registro === 'app')).filter(d => d.folha_numero).forEach(d => {
      const g = G.get(d.folha_numero) || { n: d.folha_numero, data: d.data, mot: d.motorista_id, vei: d.veiculo_id, v: [] };
      g.v.push(d); G.set(d.folha_numero, g);
    });
    const L = [...G.values()].sort((a, b) => (b.data || '').localeCompare(a.data || '') || b.n - a.n);
    const hs = g => g.v.map(d => d.hora_fim || d.hora).filter(Boolean).sort();
    return `<h2>Folhas do app</h2>
      <div class="tabela"><table><thead><tr><th>Folha nº</th><th>Data</th><th>Motorista</th><th>Carro</th><th>Viagens</th><th>Passageiros</th><th>Paradas</th><th>Horário</th><th></th></tr></thead><tbody>
      ${L.map(g => { const h = hs(g); return `<tr>
        <td><b>Folha ${g.n}</b></td><td>${fmtData(g.data)}</td><td>${esc(nomeMot(g.mot) || '—')}</td><td>${esc(codVei(g.vei) || '—')}</td>
        <td>${viagensDe(g.v).length}</td><td>${g.v.length}</td><td>${viagensDe(g.v).reduce((s, v) => s + new Set(v.map(d => d.destino)).size, 0)}</td><td>${h.length ? h[0].slice(0, 5) + ' – ' + h[h.length - 1].slice(0, 5) : '—'}</td>
        <td><div class="mini-acoes"><button class="btn verde mini" data-verfolha="${g.n}">Ver viagens</button>
          ${podeEditar() ? `<button class="btn claro mini" data-excapp="${g.n}" title="Excluir esta folha e suas viagens">🗑</button>` : ''}</div></td></tr>`; }).join('')
        || '<tr><td colspan="9" class="vazio">Nenhuma folha lançada pelo app ainda.</td></tr>'}
      </tbody></table></div>`;
  }
  VIEWS.folhas.ligar = () => {
    ligarFiltros(); ligarBarras();
    $('#editarFolhasDem')?.addEventListener('click', () => { S.f.registro = 'folha'; S.page = 0; ir('demandas'); });
    const z = $('#soltar');
    if (z) {
      $('#folhaArq').addEventListener('change', e => enviarFolhas([...e.target.files]));
      z.addEventListener('dragover', e => { e.preventDefault(); z.classList.add('alvo'); });
      z.addEventListener('dragleave', () => z.classList.remove('alvo'));
      z.addEventListener('drop', e => { e.preventDefault(); z.classList.remove('alvo'); enviarFolhas([...e.dataTransfer.files]); });
    }
    $$('[data-revisar]').forEach(b => b.addEventListener('click', () => revisarFolha(byId('folhas', b.dataset.revisar))));
    $$('[data-reler]').forEach(b => b.addEventListener('click', () => {
      const f = byId('folhas', b.dataset.reler);
      if (f.demandas_salvas && !confirm('Esta folha já foi salva no POOL. Ler de novo apaga as correções feitas na conferência (as viagens já salvas continuam). Continuar?')) return;
      lerFolha(f.id);
    }));
    $$('[data-excfolha]').forEach(b => b.addEventListener('click', () => excluirFolha(byId('folhas', b.dataset.excfolha))));
  };

  async function enviarFolhas(arquivos) {
    const ok = arquivos.filter(f => /pdf|jpe?g|png|webp/i.test(f.type));
    if (!ok.length) return toast('Envie um PDF ou uma imagem (JPG/PNG).', 'erro');
    if (ok.length === 1) S.abrirAoLer = true;  // uma folha só: abre a conferência ao terminar a leitura
    for (const arq of ok) {
      if (arq.size > 25 * 1024 * 1024) { toast(`${arq.name}: arquivo maior que 25 MB.`, 'erro'); continue; }
      try {
        const { data: [f], error } = await sb.from('folhas').insert({ nome_arquivo: arq.name, tipo_arquivo: arq.type || 'application/pdf', status: 'Enviada' }).select();
        if (error) throw error;
        aplicar('folhas', 'INSERT', f);
        const ext = (arq.name.split('.').pop() || 'pdf').toLowerCase().replace(/[^a-z0-9]/g, '');
        const path = `${f.created_at.slice(0, 7)}/${f.id}.${ext}`;
        S.envios = S.envios || {}; S.envios[f.id] = 0; render(true);
        await enviarComProgresso(path, arq, pct => { S.envios[f.id] = pct; atualizarBarra(f.id, pct, `Enviando ${pct}%`); });
        delete S.envios[f.id];
        const { data: [f2], error: e2 } = await sb.from('folhas').update({ arquivo_path: path }).eq('id', f.id).select();
        if (e2) throw e2;
        aplicar('folhas', 'UPDATE', f2);
        if (S.abrirAoLer) (S.esperando = S.esperando || new Set()).add(f.id);
        render(true);
        await lerFolha(f.id, true);
      } catch (e) { erro(e, arq.name); }
    }
    S.abrirAoLer = false;
    render(true);
  }
  // envio com porcentagem (XHR direto na API de arquivos do Supabase)
  function enviarComProgresso(path, arq, aoProgredir) {
    if (!CFG.SUPABASE_URL || !CFG.SUPABASE_KEY || !window.XMLHttpRequest) {
      return sb.storage.from('folhas').upload(path, arq, { contentType: arq.type, upsert: true }).then(r => { if (r.error) throw r.error; aoProgredir(100); });
    }
    return new Promise((ok, falha) => {
      const x = new XMLHttpRequest();
      x.open('POST', `${CFG.SUPABASE_URL}/storage/v1/object/folhas/${path}`);
      x.setRequestHeader('apikey', CFG.SUPABASE_KEY);
      x.setRequestHeader('Authorization', 'Bearer ' + CFG.SUPABASE_KEY);
      x.setRequestHeader('x-upsert', 'true');
      x.setRequestHeader('Content-Type', arq.type || 'application/pdf');
      x.upload.onprogress = e => { if (e.lengthComputable) aoProgredir(Math.round(e.loaded / e.total * 100)); };
      x.onload = () => x.status < 300 ? (aoProgredir(100), ok()) : falha(new Error(`Envio do arquivo falhou (${x.status}): ${x.responseText.slice(0, 150)}`));
      x.onerror = () => falha(new Error('Falha de conexão ao enviar o arquivo.'));
      x.send(arq);
    });
  }
  function atualizarBarra(id, pct, texto) {
    const el = $(`[data-prog="${id}"]`); if (!el) return;
    $('b', el).style.width = pct + '%'; $('span', el).textContent = texto;
  }
  function barraProgresso(f) {
    let pct = null, txt = '';
    if (S.envios && S.envios[f.id] != null) { pct = S.envios[f.id]; txt = `Enviando ${pct}%`; }
    else if (f.status === 'Lendo') {
      const lidas = (f.conteudo?.paginas || []).length, tot = f.paginas || 0;
      pct = tot ? Math.round(lidas / tot * 100) : 3; txt = tot ? `Lendo ${lidas}/${tot} páginas · ${pct}%` : 'Preparando leitura…';
    }
    if (pct == null) return '';
    return `<div class="prog ${f.status === 'Lendo' ? 'lendo' : ''}" data-prog="${f.id}"><b style="width:${Math.max(pct, 3)}%"></b><span>${txt}</span></div>`;
  }
  async function lerFolha(id, silencioso) {
    try {
      const { data, error } = await sb.functions.invoke('ler-folha', { body: { folha_id: id } });
      if (error) {
        let msg = error.message;
        try { msg = (await error.context.json()).erro || msg; } catch (_) { }
        throw new Error(msg);
      }
      const f = byId('folhas', id); if (f) f.status = data?.status || 'Lendo';
      if (!silencioso) toast('Lendo a folha… o status atualiza sozinho.', 'ok');
      render(true);
    } catch (e) { erro(e, 'Leitura da folha'); }
  }
  async function excluirFolha(f) {
    const n = S.demandas.filter(d => d.folha_id === f.id).length;
    const apagarViagens = n ? confirm(`Esta folha tem ${n} viagem(ns) salva(s) no POOL.\n\nOK = excluir a folha E as viagens\nCancelar = não excluir nada`) : confirm('Excluir esta folha?');
    if (!apagarViagens) return;
    try {
      if (n) {
        const { error } = await sb.from('demandas').delete().eq('folha_id', f.id);
        if (error) throw error;
        S.demandas.filter(d => d.folha_id === f.id).forEach(d => aplicar('demandas', 'DELETE', null, { id: d.id }));
      }
      if (f.arquivo_path) await sb.storage.from('folhas').remove([f.arquivo_path]);
      const { error } = await sb.from('folhas').delete().eq('id', f.id);
      if (error) throw error;
      aplicar('folhas', 'DELETE', null, { id: f.id }); toast('Folha excluída.', 'ok'); render(true);
    } catch (e) { erro(e, 'Excluir folha'); }
  }

  // ---------- Conferência (PDF ao lado das linhas editáveis) ----------
  function revisarFolha(f) {
    const C = JSON.parse(JSON.stringify(f.conteudo || { paginas: [] }));
    if (!C.paginas.length) C.paginas.push({ pagina: 1, data: null, numero_carro: null, linhas: [] });
    let pg = 0;
    const url = urlArquivo(f), ehPdf = (f.tipo_arquivo || '').includes('pdf');
    const md = modal(`Conferir folha · ${esc(f.nome_arquivo || '')}`, `<div class="conferir">
        <div class="conf-doc" id="confDoc"></div>
        <div class="conf-dados">
          <div class="abas" id="confAbas"></div>
          <div id="confPagina"></div>
          <div class="conf-legenda"><span class="duv">amarelo</span> = leitura incerta, confira · <span class="ok">●</span> motorista/carro reconhecido · <span class="nok">●</span> não encontrado no cadastro</div>
        </div></div>`, {
      largura: 1700,
      salvar: async () => salvarFolhaNoPool(f, C)
    });
    $('[data-salvar]', md).textContent = f.demandas_salvas ? 'Atualizar no POOL' : 'Salvar no POOL';
    const rasc = document.createElement('button'); rasc.className = 'btn claro'; rasc.textContent = 'Salvar rascunho';
    $('footer', md).insertBefore(rasc, $('[data-salvar]', md));
    rasc.addEventListener('click', async () => {
      const { data, error } = await sb.from('folhas').update({ conteudo: C }).eq('id', f.id).select();
      if (error) return erro(error, 'Rascunho');
      data.forEach(r => aplicar('folhas', 'UPDATE', r)); toast('Rascunho salvo.', 'ok');
    });

    const motNomes = S.motoristas.filter(m => m.ativo).map(m => m.nome);
    const gers = [...new Set(S.demandas.map(d => d.area || d.gerencia).filter(Boolean))].sort();
    const locais = [...new Set(S.demandas.filter(d => d.canal === 'POOL Interno').flatMap(d => [d.origem, d.destino]).filter(Boolean))].sort();

    function doc() {
      const box = $('#confDoc', md);
      box.innerHTML = !url ? '<div class="vazio">Arquivo indisponível.</div>' : ehPdf
        ? `<iframe src="${esc(url)}#page=${pg + 1}&view=FitH" title="Folha"></iframe>`
        : `<img src="${esc(url)}" alt="Folha digitalizada">`;
    }
    function abas() {
      $('#confAbas', md).innerHTML = C.paginas.map((p, i) => `<button class="aba ${i === pg ? 'ativa' : ''}" data-pg="${i}">${p.numero_folha ? `Folha nº ${p.numero_folha}` : `Página ${p.pagina || i + 1}`}<small>${esc(p.data || 'sem data')} · ${(p.linhas || []).length} linhas</small></button>`).join('');
      $$('[data-pg]', md).forEach(b => b.addEventListener('click', () => { pg = +b.dataset.pg; abas(); pagina(); doc(); }));
    }
    function sinal(ok) { return `<span class="${ok ? 'ok' : 'nok'}" title="${ok ? 'reconhecido' : 'não encontrado no cadastro'}">●</span>`; }
    function pagina() {
      const P = C.paginas[pg]; P.linhas = P.linhas || [];
      const vOk = !!S.veiculos.find(v => v.codigo === normVeic(P.numero_carro));
      $('#confPagina', md).innerHTML = `
        <div class="conf-cab">
          <label>Data da folha<input type="date" data-cab="data" value="${esc(lerData(P.data) || '')}"></label>
          <label><span>Número do carro ${P.numero_carro ? sinal(vOk) : ''}</span><input data-cab="numero_carro" list="cfVei" value="${esc(P.numero_carro || '')}" placeholder="ex.: POOL 002"></label>
          <span class="conf-cont"><b>${P.numero_folha ? `Folha nº ${P.numero_folha}` : 'Nº da folha: gerado ao salvar'}</b> · ${P.linhas.length} linha(s)</span>
        </div>
        <div class="conf-massa">
          <b>Preencher várias linhas desta folha:</b>
          <select id="mCampo">${[['motorista', 'Motorista'], ['origem', 'Origem'], ['destino', 'Destino'], ['gerencia', 'Gerência'], ['vinculo', 'Hydro / Terceiro']].map(([v, t]) => `<option value="${v}" ${v === (S._mCampo || 'motorista') ? 'selected' : ''}>${t}</option>`).join('')}</select>
          <span id="mValorBox"></span>
          <select id="mOnde"><option value="vazias">só nas linhas em branco</option><option value="todas">em todas as linhas</option></select>
          <button class="btn verde mini" id="mAplicar">Aplicar</button>
        </div>
        <div class="tabela conf-tab"><table><thead><tr><th>Nº</th>${CAMPOS_LINHA.map(c => `<th>${c[1]}</th>`).join('')}<th></th></tr></thead><tbody>
        ${P.linhas.map((l, i) => {
          const duv = new Set(l.duvidas || []);
          const mOk = l.motorista ? !!casarMotorista(l.motorista).id : true;
          return `<tr data-i="${i}"><td><input class="n" data-c="linha" type="number" value="${esc(l.linha ?? i + 1)}"></td>
            ${CAMPOS_LINHA.map(([c, , w]) => {
              const cls = duv.has(c) ? 'duv' : '';
              if (c === 'vinculo') return `<td><select data-c="vinculo" class="${cls}" style="width:${w}px"><option value="">—</option>${['Hydro', 'Terceiro'].map(x => `<option ${l.vinculo === x ? 'selected' : ''}>${x}</option>`).join('')}</select></td>`;
              const tipo = c.startsWith('hora') ? 'type="time"' : '';
              const lst = { motorista: 'cfMot', gerencia: 'cfGer', origem: 'cfLoc', destino: 'cfLoc' }[c];
              const val = c.startsWith('hora') ? (lerHora(l[c]) || '') : (l[c] || '');
              return `<td>${c === 'motorista' && l.motorista ? sinal(mOk) : ''}<input data-c="${c}" ${tipo} ${lst ? `list="${lst}"` : ''} class="${cls}" style="width:${w}px" value="${esc(val)}"></td>`;
            }).join('')}
            <td><button class="btn claro mini" data-rem="${i}" title="Remover linha">✕</button></td></tr>`;
        }).join('') || `<tr><td colspan="10" class="vazio">Nenhuma linha lida nesta página.</td></tr>`}
        </tbody></table></div>
        <button class="btn claro mini" id="addLinha" style="margin-top:8px">＋ Adicionar linha</button>
        <datalist id="cfMot">${motNomes.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
        <datalist id="cfGer">${gers.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
        <datalist id="cfLoc">${locais.map(n => `<option value="${esc(n)}">`).join('')}</datalist>
        <datalist id="cfVei">${S.veiculos.filter(v => v.ativo).map(v => `<option value="${esc(v.codigo)}">`).join('')}</datalist>`;
      const campoM = () => $('#mCampo', md).value;
      const caixaValor = () => {
        const c = campoM(); S._mCampo = c;
        const primeiro = P.linhas.map(l => l[c]).find(Boolean) || (c === 'vinculo' ? 'Hydro' : '');
        $('#mValorBox', md).innerHTML = c === 'vinculo'
          ? `<select id="mValor"><option ${primeiro === 'Hydro' ? 'selected' : ''}>Hydro</option><option ${primeiro === 'Terceiro' ? 'selected' : ''}>Terceiro</option></select>`
          : `<input id="mValor" list="${{ motorista: 'cfMot', gerencia: 'cfGer', origem: 'cfLoc', destino: 'cfLoc' }[c]}" value="${esc(primeiro)}" placeholder="valor">`;
      };
      caixaValor();
      $('#mCampo', md).addEventListener('change', caixaValor);
      $('#mAplicar', md).addEventListener('click', () => {
        const c = campoM(), v = $('#mValor', md).value.trim(), so = $('#mOnde', md).value === 'vazias';
        if (!v) return toast('Informe o valor a preencher.', 'erro');
        let n = 0;
        P.linhas.forEach(l => { if (!so || !l[c]) { l[c] = c === 'gerencia' ? v.toUpperCase() : v; l.duvidas = (l.duvidas || []).filter(x => x !== c); n++; } });
        toast(`${n} linha(s) preenchida(s).`, 'ok'); pagina();
      });
      $$('[data-cab]', md).forEach(el => el.addEventListener('change', () => {
        P[el.dataset.cab] = el.dataset.cab === 'data' ? (el.value ? fmtData(el.value) : null) : (el.value.trim() || null);
        if (el.dataset.cab === 'data') abas(); else pagina();
      }));
      $$('tr[data-i] [data-c]', md).forEach(el => el.addEventListener('change', () => {
        const l = P.linhas[+el.closest('tr').dataset.i], c = el.dataset.c;
        l[c] = c === 'linha' ? +el.value : (el.value.trim() || null);
        l.duvidas = (l.duvidas || []).filter(x => x !== c); el.classList.remove('duv');
        if (c === 'motorista') pagina();
      }));
      $$('[data-rem]', md).forEach(b => b.addEventListener('click', () => { P.linhas.splice(+b.dataset.rem, 1); pagina(); }));
      $('#addLinha', md).addEventListener('click', () => {
        const ult = P.linhas[P.linhas.length - 1] || {};
        P.linhas.push({ linha: (ult.linha || 0) + 1, motorista: ult.motorista || null, duvidas: [] });
        pagina();
      });
    }
    doc(); abas(); pagina();
  }

  async function salvarFolhaNoPool(f, C) {
    // número de cada folha física (um por página com linhas), reservado no banco
    const semNumero = C.paginas.filter(p => (p.linhas || []).length && !p.numero_folha);
    if (semNumero.length) {
      const { data: nums, error } = await sb.rpc('proximos_numeros_folha', { qtd: semNumero.length });
      if (error) { erro(error, 'Número da folha'); return false; }
      semNumero.forEach((p, i) => { p.numero_folha = Number(nums[i]); });
    }
    const linhas = [], problemas = [];
    C.paginas.forEach((p, pi) => {
      const data = lerData(p.data);
      if (!data && p.linhas?.length) problemas.push(`Página ${p.pagina || pi + 1}: informe a data da folha.`);
      const vc = normVeic(p.numero_carro);
      const vei = vc ? S.veiculos.find(v => v.codigo === vc)?.id || null : null;
      if (p.linhas?.length && !vei) problemas.push(`Página ${p.pagina || pi + 1}: escolha um carro cadastrado no "Número do carro".`);
      (p.linhas || []).forEach(l => {
        if (![l.motorista, l.origem, l.destino, l.nome_cliente, l.hora_solicitada].some(Boolean)) return;
        const mot = casarMotorista(l.motorista || '');
        if (!mot.id) problemas.push(`Página ${p.pagina || pi + 1}, linha ${l.linha || '?'}: escolha o motorista.`);
        const obs = [];
        if (mot.aviso) obs.push(`Motorista na folha: ${mot.aviso}`);
        if (vc && !vei) obs.push(`Carro na folha: ${vc}`);
        linhas.push({
          data, canal: 'POOL Interno', status: 'Concluído', prioridade: 'Normal',
          hora: lerHora(l.hora_solicitada), hora_fim: lerHora(l.hora_chegada),
          origem: l.origem || null, destino: l.destino || null,
          area: l.gerencia ? String(l.gerencia).toUpperCase() : null,
          vinculo: ['Hydro', 'Terceiro'].includes(l.vinculo) ? l.vinculo : null,
          solicitante: l.nome_cliente || null, motorista_id: mot.id, veiculo_id: vei,
          observacao: obs.join(' · ') || null,
          folha_id: f.id, folha_pagina: p.pagina || pi + 1, folha_linha: l.linha || null,
          folha_numero: p.numero_folha || null, origem_registro: 'folha'
        });
      });
    });
    if (problemas.length) { toast(problemas.join(' '), 'erro'); return false; }
    if (!linhas.length) { toast('Não há linhas preenchidas para salvar.', 'erro'); return false; }
    const antigas = S.demandas.filter(d => d.folha_id === f.id);
    if (antigas.length && !confirm(`Esta folha já tem ${antigas.length} viagem(ns) no POOL. Elas serão substituídas pelas ${linhas.length} linha(s) conferidas agora. Continuar?`)) return false;
    try {
      if (antigas.length) {
        const { error } = await sb.from('demandas').delete().eq('folha_id', f.id);
        if (error) throw error;
        antigas.forEach(d => aplicar('demandas', 'DELETE', null, { id: d.id }));
      }
      const { data, error } = await sb.from('demandas').insert(linhas).select();
      if (error) throw error;
      data.forEach(r => aplicar('demandas', 'INSERT', r));
      const { data: fs, error: e2 } = await sb.from('folhas').update({ conteudo: C, status: 'Concluída', demandas_salvas: data.length }).eq('id', f.id).select();
      if (e2) throw e2;
      fs.forEach(r => aplicar('folhas', 'UPDATE', r));
      toast(`${data.length} viagem(ns) salva(s) no POOL Interno.`, 'ok'); render(true);
    } catch (e) { erro(e, 'Salvar no POOL'); return false; }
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
      Data: fmtData(d.data), 'Hora solicitou': (d.hora || '').slice(0, 5), 'Hora POOL chegou': (d.hora_fim || '').slice(0, 5), 'Hora chegou destino': (d.hora_destino || '').slice(0, 5), Canal: d.canal, Tipo: tipoDe(d.tipo_id)?.nome || '', Gerência: d.gerencia || '', Área: d.area || '',
      'Passageiro/cliente': d.solicitante || '', Vínculo: d.vinculo || '', Origem: d.origem || '', Destino: d.destino || '', Rota: d.rota || '', Motorista: nomeMot(d.motorista_id), Veículo: codVei(d.veiculo_id),
      Status: d.status, 'Atendimento Araújo Abreu': ehSolicitacao(d) ? atend(d) : '', Avaliação: ehSolicitacao(d) && d.avaliacao ? d.avaliacao : '', Prioridade: d.prioridade, Observação: d.observacao || ''
    })), 'demandas');
  }

  // ===================================================================
  // Importação de planilhas (Excel / CSV)
  // ===================================================================
  // ordem importa: campos mais específicos primeiro (cada coluna da planilha é usada uma vez só)
  const SINONIMOS = {
    // "Coluna1" = data em que o atendimento será realizado (planilha de solicitações Extra POOL / Táxi)
    data: ['coluna1', 'coluna 1', 'data do atendimento', 'data da viagem', 'data', 'dia', 'data solicitacao', 'data da solicitacao', 'data do atendimento'],
    origem: ['origem', 'rota origem', 'local de origem', 'saida de', 'de'],
    destino: ['destino', 'rota destino', 'local de destino', 'para', 'chegada em'],
    hora_fim: ['pool chegou', 'horario que o pool chegou', 'horario chegada', 'hora chegada', 'hora de chegada', 'horario de chegada', 'chegada', 'hora fim', 'termino'],
    hora: ['horario de inicio', 'hora de inicio', 'passageiro solicitou', 'horario que o passageiro solicitou', 'horario saida', 'hora saida', 'hora de saida', 'horario de saida', 'horario solicitado', 'hora', 'horario', 'saida'],
    canal: ['canal', 'classificacao', 'processo', 'modalidade'],
    tipo: ['tipo de demanda', 'tipo de atendimento', 'tipo demanda', 'tipo', 'categoria'],
    gerencia: ['gerencia solicitante', 'gerencia'],
    area: ['gerencia/area', 'gerencia / area', 'area atendida', 'area', 'setor'],
    solicitante: ['nome do cliente', 'cliente', 'passageiro', 'solicitante', 'usuario', 'requisitante'],
    hydro: ['hydro'], terceiro: ['terceiro', 'terceiros'],
    rota: ['translado', 'rota', 'trajeto', 'percurso'],
    id_origem: ['id', 'codigo da solicitacao', 'n da solicitacao', 'numero da solicitacao'],
    veiculo: ['carro', 'veiculo', 'viatura', 'placa', 'frota'],
    motorista: ['motorista', 'condutor'],
    status: ['status', 'sts', 'situacao', 'aprovacao', 'status da aprovacao'],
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
          const i = cab.findIndex((c, j) => !usados.has(j) && c && (modo === 'exato' ? c.replace(/\s*:\s*$/, '') === sn : sn.length >= 6 && c.replace(/:$/, '').includes(sn)));
          if (i >= 0) { idx[campo] = i; usados.add(i); break; }
        }
      }
    }
    return idx;
  }
  const ROTULO = { id_origem: 'Id', data: 'Data', hora: 'Hora solicitou', hora_fim: 'Hora POOL chegou', hydro: 'Hydro', terceiro: 'Terceiro', canal: 'Canal', tipo: 'Tipo', gerencia: 'Gerência', area: 'Área', solicitante: 'Solicitante', origem: 'Origem', destino: 'Destino', rota: 'Rota', veiculo: 'Veículo', motorista: 'Motorista', status: 'Status', prioridade: 'Prioridade', observacao: 'Observação' };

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
    if (/aprov|approv/.test(k)) return 'Aprovado'; if (/rejeit|recus|reprov|negad|reject|declin/.test(k)) return 'Rejeitado';
    if (/tratament/.test(k)) return 'Em tratamento'; if (/andament|execu/.test(k)) return 'Em andamento';
    if (/conclu|realiz|finaliz|atendid/.test(k)) return 'Concluído'; if (/cancel/.test(k)) return 'Cancelado';
    if (/pend|aguard|sem status/.test(k)) return 'Pendente'; return padrao;
  }
  function casarCanal(v, padrao) {
    const k = semAcento(v); if (/taxi/.test(k)) return 'Táxi Externo'; if (/extra/.test(k)) return 'Extra POOL'; if (/pool|interno/.test(k)) return 'POOL Interno'; return padrao;
  }
  // Regra Extra POOL × Táxi Externo (planilha única de solicitações):
  //  1) Desligamento, lavagem do veículo, veículo para manutenção → Extra POOL
  //  2) Translado só entre Paragominas e MPSA (qualquer tipo, inclusive TFD) → Extra POOL
  //  3) Todo o resto (Trabalho, TFD, Material para Belém, Barcarena, Tomé-Açu…) → Táxi Externo
  function pontasRota(rota) {
    return new Set(String(rota || '').split(/\s+x\s+|\s*[→>]\s*|\s+-\s+/i).map(x => semAcento(x).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean));
  }
  function classificarExtraTaxi(tipoTxt, rota) {
    const t = semAcento(tipoTxt);
    if (/deslig|lavag|manuten/.test(t)) return 'Extra POOL';
    const p = pontasRota(rota);
    if (p.size && [...p].every(x => x === 'paragominas' || x === 'mpsa')) return 'Extra POOL';
    return 'Táxi Externo';
  }
  const chaveDup = d => [d.data, (d.hora || '').slice(0, 5), d.canal, semAcento(d.solicitante), semAcento(d.origem), semAcento(d.destino), semAcento(d.rota), semAcento(d.gerencia), semAcento(d.area), d.motorista_id || '', d.veiculo_id || '', d.tipo_id || ''].join('|');

  function abrirImportacao() {
    let preparado = null;
    const md = modal('Importar planilha', `
      <div class="aviso">Aceita <b>Excel (.xlsx/.xls)</b>, <b>CSV</b> ou o <b>PDF/foto da folha "Controle de Viagem Serviço POOL"</b> (o painel lê a folha e abre a conferência). O cabeçalho é encontrado sozinho. A planilha de solicitações (Extra POOL + Táxi juntos) é separada automaticamente pela regra: desligamento/lavagem/manutenção ou translado Paragominas ↔ MPSA = <b>Extra POOL</b>; o resto = <b>Táxi Externo</b>.
        Colunas reconhecidas: ${Object.values(ROTULO).join(', ')}. Motoristas, veículos, tipos e status são ajustados automaticamente para os cadastros.</div>
      <div class="form">
        <label class="full">Arquivo<input type="file" id="impArq" accept=".xlsx,.xls,.csv,.txt,.pdf,.jpg,.jpeg,.png,.webp"></label>
        <label>Processo (canal)${sel('impCanal', [['auto', 'Detectar automaticamente'], ['regra', 'Separar Extra POOL × Táxi Externo (regra)'], ...CANAIS.map(c => [c, 'Tudo como ' + c])], 'auto')}</label>
        <label>Status quando a planilha não tiver${sel('impStatus', STATUS.map(s => [s, s]), 'Concluído')}</label>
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
    $('[name=impStatus]', md).addEventListener('change', () => { md._statusMudou = true; reprocessar(); });
    $('#impDup', md).addEventListener('change', reprocessar);
    $('#impArq', md).addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      if (/pdf|image\//i.test(f.type) || /\.(pdf|jpe?g|png|webp)$/i.test(f.name)) {
        // folha digitalizada: vai para a leitura automática e abre a conferência ao terminar
        $('[data-fechar]', md).click();
        S.abrirAoLer = true;
        ir('folhas');
        toast('Folha enviada. Lendo… a conferência abre sozinha quando terminar.', 'ok');
        enviarFolhas([f]);
        return;
      }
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
      // cabeçalho = primeira linha (entre as 30 primeiras) com mais colunas reconhecidas
      let hi = -1, melhor = 0;
      rows.slice(0, 30).forEach((r, i) => { const n = Object.keys(mapearCabecalho(r.map(c => semAcento(c)))).length; if (n > melhor) { melhor = n; hi = i; } });
      if (hi < 0 || melhor < 2) { preparado = null; res.innerHTML = '<div class="aviso erro">Não encontrei a linha de cabeçalho da planilha.</div>'; return; }
      const cab = rows[hi].map(c => semAcento(c));
      const idx = mapearCabecalho(cab);
      const corpo = rows.slice(hi + 1).filter(r => r.some(c => String(c).trim()));
      if (idx.data == null) {
        // sem coluna "Data": usa a coluna com mais datas (exceto data de aprovação)
        const usados = new Set(Object.values(idx));
        let best = -1, bestN = 0;
        cab.forEach((c, j) => {
          if (usados.has(j) || /aprova/.test(c)) return;
          const n = corpo.slice(0, 40).filter(r => lerData(r[j])).length;
          if (n > bestN) { bestN = n; best = j; }
        });
        if (best >= 0) idx.data = best;
      }
      // datas em texto no formato americano (mês/dia/ano)?
      const textos = idx.data != null ? corpo.map(r => r[idx.data]).filter(v => typeof v === 'string') : [];
      const eua = textos.some(v => { const m = v.match(/^(\d{1,2})\/(\d{1,2})\//); return m && +m[2] > 12 && +m[1] <= 12; });
      const lerDataPlan = v => { if (eua && typeof v === 'string') { const m = v.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/); if (m) return lerData(`${m[2]}/${m[1]}/${m[3]}`); } return lerData(v); };
      let canalP = $('[name=impCanal]', md).value; const statusP = $('[name=impStatus]', md).value;
      let modoAuto = '';
      if (canalP === 'auto') {
        if (idx.canal != null) modoAuto = 'coluna "canal" da planilha';
        else if ((idx.rota != null || idx.tipo != null) && idx.motorista == null && idx.veiculo == null) { canalP = 'regra'; modoAuto = 'regra Extra POOL × Táxi Externo'; }
        else { canalP = 'POOL Interno'; modoAuto = 'planilha do POOL Interno'; }
      }
      // solicitações sem status na planilha ficam Pendente (a menos que você escolha outro status)
      const statusVazio = canalP === 'regra' && !md._statusMudou ? 'Pendente' : statusP;
      const existentes = new Set(S.demandas.map(chaveDup));
      const idsExistentes = new Set(S.demandas.map(d => d.id_origem).filter(Boolean));
      const ano = new Date().getFullYear();
      const avisos = { semData: 0, anoEstranho: 0, motorista: new Map(), veiculo: new Map() };
      const todas = [];
      corpo.forEach(r => {
        const g = c => idx[c] != null ? r[idx[c]] : '';
        const data = lerDataPlan(g('data'));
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
          canal: canalP === 'regra' ? (idx.canal != null && String(g('canal')).trim() ? casarCanal(g('canal'), classificarExtraTaxi(g('tipo'), g('rota'))) : classificarExtraTaxi(g('tipo'), g('rota'))) : casarCanal(g('canal'), canalP),
          id_origem: tx(g('id_origem')) ? String(g('id_origem')).trim() : null,
          tipo_id: idx.tipo != null ? casarTipo(g('tipo')) : null,
          gerencia: up(g('gerencia')), area: up(g('area')), solicitante: tx(g('solicitante')), origem: tx(g('origem')), destino: tx(g('destino')), rota: tx(g('rota')),
          motorista_id: mot.id, veiculo_id: vei, status: casarStatus(g('status'), statusVazio),
          prioridade: PRIORIDADES.find(p => semAcento(p) === semAcento(g('prioridade'))) || 'Normal',
          observacao: obs.filter(Boolean).join(' · ') || null
        };
        todas.push(d);
      });
      const vistos = new Set();
      const novas = todas.filter(d => {
        if (d.id_origem) { if (idsExistentes.has(d.id_origem) || vistos.has(d.id_origem)) return false; vistos.add(d.id_origem); return true; }
        return !existentes.has(chaveDup(d));
      });
      const porCanal = CANAIS.map(c => [c, (($('#impDup', md).checked ? novas : todas)).filter(d => d.canal === c).length]).filter(x => x[1]);
      preparado = { todas, novas };
      const usar = $('#impDup', md).checked ? novas : todas;
      const lst = m => [...m.entries()].map(([k, v]) => `${esc(k)} (${v})`).join(', ');
      res.innerHTML = `
        <div class="aviso ${usar.length ? 'ok' : ''}" style="margin-top:12px"><b>${todas.length}</b> linhas válidas · <b>${novas.length}</b> novas · <b>${todas.length - novas.length}</b> já existentes · serão importadas <b>${usar.length}</b>.
          <br>Separação: ${porCanal.map(([c, n]) => `<b>${n}</b> ${c}`).join(' · ') || '—'}${modoAuto ? ` <small>(${modoAuto})</small>` : ''}
          <br>Colunas reconhecidas: ${Object.keys(idx).map(k => ROTULO[k] || k).join(', ') || 'nenhuma'}.</div>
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
    // no mapa de cercas não redesenha a tela a cada mudança (perderia o que está sendo editado)
    if (S.view === 'locais' && $('#mapaLocais') && !S._redesenharLocais) return;
    if (S.view === 'trajeto' && $('#mapaTrajeto') && !S._redesenharTrajeto) return; // mapa do histórico: atualiza pelo botão
    S._redesenharTrajeto = false;
    S._redesenharLocais = false;
    const y = window.scrollY;
    const tabela = $('.tabela'); const ty = tabela?.scrollTop;
    const foco = document.activeElement?.dataset?.f; const pos = document.activeElement?.selectionStart;
    $$('#nav a').forEach(a => a.classList.toggle('ativo', a.dataset.view === (S.view === 'locais' ? 'cadastros' : S.view)));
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
  $$('#nav a[data-view]').forEach(a => a.addEventListener('click', () => ir(a.dataset.view)));
  window.addEventListener('hashchange', () => { const v = location.hash.slice(1); if (S.user && v !== S.view && VIEWS[v]) ir(v); });

  if (SEM_LOGIN) entrarNoApp({ user: { id: 'publico', email: '' } });
  else sb.auth.getSession().then(({ data }) => data.session ? entrarNoApp(data.session) : mostrarLogin());
  if (!SEM_LOGIN) sb.auth.onAuthStateChange((ev) => { if (ev === 'SIGNED_OUT') mostrarLogin(); });
})();
