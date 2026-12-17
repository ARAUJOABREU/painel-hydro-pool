// App do motorista: preenche a "Folha de Controle de Viagem · Serviço POOL" no celular.
// Grava direto na tabela demandas (canal POOL Interno), que aparece em tempo real no painel.
(() => {
  'use strict';
  const CFG = window.PAINEL_CONFIG || {};
  const sb = window.PAINEL_DB || window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY, { auth: { persistSession: false } });
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tela = $('#tela');
  const guarda = {
    ler(k, pad) { try { return JSON.parse(localStorage.getItem('pool-mot-' + k)) ?? pad; } catch { return pad; } },
    gravar(k, v) { try { localStorage.setItem('pool-mot-' + k, JSON.stringify(v)); } catch { /* sem armazenamento */ } }
  };
  const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const agora = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const fmtDia = iso => iso.split('-').reverse().join('/');
  const toast = (m, ms = 2600) => { const t = $('#toast'); t.textContent = m; t.style.display = 'block'; clearTimeout(toast._t); toast._t = setTimeout(() => (t.style.display = 'none'), ms); falarSeLigado(m); };

  const S = {
    mot: guarda.ler('mot', null), vei: guarda.ler('vei', null), dia: hoje(),
    motoristas: [], veiculos: [], viagens: [], locais: [], gerencias: [], folha: null
  };

  // ---------- acessibilidade ----------
  let fs = guarda.ler('fs', 18), tema = guarda.ler('tema', guarda.ler('contraste', false) ? 'contraste' : 'claro'), voz = guarda.ler('voz', false);
  const TEMAS = { claro: '☀', escuro: '☾', contraste: '◐' }, NOME_TEMA = { claro: 'claro', escuro: 'escuro', contraste: 'alto contraste' };
  const aplicarA11y = () => {
    document.documentElement.style.setProperty('--fs', fs + 'px');
    document.body.classList.toggle('contraste', tema === 'contraste');
    document.body.classList.toggle('escuro', tema === 'escuro');
    $('#aCont').textContent = TEMAS[tema]; $('#aCont').setAttribute('aria-label', `Tema ${NOME_TEMA[tema]} (toque para trocar)`);
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', tema === 'escuro' ? '#0e0b0d' : tema === 'contraste' ? '#000000' : '#4A3041');
    $('#aFalar').style.background = voz ? '#43807A' : '';
  };
  $('#aMais').onclick = () => { fs = Math.min(30, fs + 2); guarda.gravar('fs', fs); aplicarA11y(); };
  $('#aMenos').onclick = () => { fs = Math.max(14, fs - 2); guarda.gravar('fs', fs); aplicarA11y(); };
  $('#aCont').onclick = () => { tema = { claro: 'escuro', escuro: 'contraste', contraste: 'claro' }[tema]; guarda.gravar('tema', tema); aplicarA11y(); toast('Tema ' + NOME_TEMA[tema]); };
  $('#aFalar').onclick = () => {
    voz = !voz; guarda.gravar('voz', voz); aplicarA11y();
    if (voz) falar('Leitura em voz alta ligada. ' + tela.innerText.slice(0, 600)); else if (window.AndroidVoz) AndroidVoz.calar(); else window.speechSynthesis?.cancel();
  };
  function falar(txt) {
    if (window.AndroidVoz) { AndroidVoz.falar(String(txt)); return; } // voz do próprio Android (APK)
    if (!window.speechSynthesis) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(txt); u.lang = 'pt-BR'; u.rate = 1;
    speechSynthesis.speak(u);
  }
  const falarSeLigado = t => { if (voz) falar(t); };
  aplicarA11y();

  // ditado por voz (Chrome / Android)
  // No APK, usa o reconhecimento de voz do próprio Android (pode funcionar sem internet)
  function ReconhecerAndroid() {
    const r = this, id = 'v' + Date.now() + Math.random().toString(36).slice(2, 6);
    window.__vozCb = window.__vozCb || {};
    window.__vozResultado = window.__vozResultado || ((i, falas) => { const c = window.__vozCb[i]; delete window.__vozCb[i]; if (!c) return;
      const alt = falas.map(t => ({ transcript: t })); alt.isFinal = true;
      c.onresult && c.onresult({ resultIndex: 0, results: [alt] }); c.onend && c.onend(); });
    window.__vozErro = window.__vozErro || (i => { const c = window.__vozCb[i]; delete window.__vozCb[i]; if (c) { c.onerror && c.onerror(); c.onend && c.onend(); } });
    r.start = () => { window.__vozCb[id] = r; AndroidVoz.ouvir(id); };
    r.stop = () => { };
  }
  const Reconhecer = window.AndroidVoz ? ReconhecerAndroid : (window.SpeechRecognition || window.webkitSpeechRecognition);
  // ao falar, o app mostra o que entendeu e sugere o nome parecido já usado, para o motorista confirmar
  // mostra o que foi entendido e sugere o nome parecido já usado, para o motorista confirmar
  function conferir(input, dito, falas, lista, deNovo) {
    let caixa = input.closest('.campo').nextElementSibling;
    if (!caixa || !caixa.classList.contains('confirma')) { caixa = document.createElement('div'); caixa.className = 'confirma'; input.closest('.campo').after(caixa); }
    const sug = [...new Set(falas.flatMap(f => parecidos(f, lista || [])))].filter(x => x !== dito).slice(0, 4);
    caixa.hidden = false;
    caixa.innerHTML = `<p>Entendi: <b>"${esc(dito)}"</b>${sug.length ? '<br>Você quis dizer:' : ' — não achei parecido no histórico.'}</p>
      <div class="chips">${sug.map(x => `<button type="button" class="chip sug" data-v="${esc(x)}">✔ ${esc(x)}</button>`).join('')}
      <button type="button" class="chip" data-v="${esc(dito)}">Manter "${esc(dito)}"</button>
      ${deNovo ? '<button type="button" class="chip" data-de-novo>🎤 Falar de novo</button>' : ''}</div>`;
    falarSeLigado(`Entendi ${dito}. ${sug.length ? 'Você quis dizer ' + sug.join(', ou ') + '?' : 'Confirme.'}`);
    $$('[data-v]', caixa).forEach(b => b.onclick = () => { input.value = b.dataset.v; caixa.hidden = true; input.dispatchEvent(new Event('input')); falarSeLigado(b.dataset.v); });
    const dn = $('[data-de-novo]', caixa); if (dn) dn.onclick = () => { caixa.hidden = true; deNovo(); };
  }
  function microfone(btn, input, lista) {
    if (!btn) return;
    if (!Reconhecer) { btn.remove(); return; }
    const ouvir = () => {
      const r = new Reconhecer(); r.lang = 'pt-BR'; r.interimResults = false; r.maxAlternatives = 3;
      btn.classList.add('ouvindo'); btn.setAttribute('aria-label', 'Ouvindo… fale agora');
      r.onresult = e => {
        const falas = [...e.results[0]].map(x => x.transcript.replace(/\.$/, '').trim()).filter(Boolean);
        conferir(input, falas[0] || '', falas, lista, ouvir);
      };
      r.onend = () => { btn.classList.remove('ouvindo'); btn.setAttribute('aria-label', 'Falar'); };
      r.onerror = () => toast('Não consegui ouvir. Tente de novo ou digite.');
      r.start();
    };
    btn.onclick = ouvir;
  }

  // ---------- comparação "parecida" (para conferir o que o motorista falou) ----------
  const som = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ').replace(/ch/g, 'x').replace(/sh/g, 'x').replace(/qu/g, 'k').replace(/[cq]/g, 'k')
    .replace(/[zç]/g, 's').replace(/ph/g, 'f').replace(/w/g, 'v').replace(/y/g, 'i').replace(/h/g, '')
    .replace(/(.)\1+/g, '$1').replace(/\s+/g, ' ').trim();
  function distancia(a, b) {
    const m = a.length, n = b.length; if (!m || !n) return Math.max(m, n);
    let ant = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const at = [i];
      for (let j = 1; j <= n; j++) at[j] = Math.min(ant[j] + 1, at[j - 1] + 1, ant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      ant = at;
    }
    return ant[n];
  }
  function parecidos(falado, lista, n = 4) {
    const f = som(falado); if (!f) return [];
    return lista.map(x => {
      const k = som(x); if (!k) return [x, 0];
      let nota = 1 - distancia(f, k) / Math.max(f.length, k.length);
      if (k.startsWith(f) || f.startsWith(k)) nota += .25;
      else if (k.includes(f) || f.includes(k)) nota += .15;
      return [x, nota];
    }).filter(x => x[1] >= .45).sort((a, b) => b[1] - a[1])
      .filter((x, i, arr) => arr.findIndex(y => som(y[0]) === som(x[0])) === i).slice(0, n).map(x => x[0]);
  }

  // ---------- dados ----------
  const chave = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
  async function buscarTodos(tabela, campos) {
    const out = [];
    for (let i = 0; i < 20000; i += 1000) {
      const { data, error } = await sb.from(tabela).select(campos).range(i, i + 999);
      if (error) throw error;
      out.push(...data); if (data.length < 1000) break;
    }
    return out;
  }
  // sinal fraco: não deixa o motorista esperando; depois de alguns segundos usa a cópia do celular
  const comTempo = (p, ms = 8000) => Promise.race([p, new Promise((_, n) => setTimeout(() => n(new Error('sinal fraco')), ms))]);
  // cadastros: busca na internet e guarda uma cópia no celular para funcionar sem sinal
  async function carregarCadastros() {
    let raw;
    try {
      if (!navigator.onLine) throw new Error('sem internet');
      const [m, v, d, t, l] = await comTempo(Promise.all([
        sb.from('motoristas').select('id,nome,foto,ativo').eq('ativo', true).order('nome'),
        sb.from('veiculos').select('id,codigo,ativo').eq('ativo', true).order('codigo'),
        sb.from('demandas').select('origem,destino,area').eq('canal', 'POOL Interno').order('data', { ascending: false }).limit(3000),
        buscarTodos('tempos_rota', 'origem,destino,minutos').catch(() => null),
        sb.from('locais').select('id,nome,sinonimos,lat,lng,raio_m').eq('ativo', true).then(r => r.data || null).catch(() => null)
      ]), 10000);
      if (m.error) throw m.error;
      const antigo = guarda.ler('cad', null);
      raw = { m: m.data || [], v: v.data || [], d: d.data || [], t: t || antigo?.t || [], l: l || antigo?.l || [], em: new Date().toISOString() };
      guarda.gravar('cad', raw);
      if (!guarda.ler('cad', null)) guarda.gravar('cad', { ...raw, m: raw.m.map(x => ({ ...x, foto: null })) }); // sem espaço: guarda sem fotos
    } catch (e) {
      raw = guarda.ler('cad', null);
      if (!raw) throw new Error('Sem internet e sem cópia salva. Abra o app uma vez com internet.');
      S.offline = true;
    }
    montarCadastros(raw);
  }
  function montarCadastros({ m, v, d, t, l }) {
    d = { data: d }; t = t || [];
    // locais com cerca (GPS) e seus sinônimos para o ditado
    S.cercas = (l || []).map(x => ({ ...x, lat: +x.lat, lng: +x.lng, raio_m: +x.raio_m }));
    if (window.Ditado?.registrarLocais) window.Ditado.registrarLocais(S.cercas);
    S.motoristas = m || []; S.veiculos = v || [];
    const top = (vals, n) => {
      const c = new Map(); vals.filter(Boolean).forEach(x => { x = String(x).trim(); c.set(x, (c.get(x) || 0) + 1); });
      return [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(x => x[0]);
    };
    S.tempos = new Map(t.map(r => [r.origem + '|' + r.destino, Number(r.minutos)]));
    const daPlanilha = [...new Set(t.flatMap(r => [r.origem, r.destino]).filter(x => x !== '*'))];
    S.todosLocais = top((d.data || []).flatMap(x => [x.origem, x.destino]), 400);
    const ja = new Set(S.todosLocais.map(chave));
    S.cercas.forEach(c => { if (!ja.has(chave(c.nome))) { S.todosLocais.push(c.nome); ja.add(chave(c.nome)); } });
    daPlanilha.forEach(x => { if (!ja.has(chave(x))) { S.todosLocais.push(x); ja.add(chave(x)); } });
    // gerências pré-definidas primeiro (lista oficial), depois as que aparecem no histórico
    const oficiais = (window.Ditado?.GERENCIAS || []);
    S.todasGerencias = [...new Set([...oficiais, ...top((d.data || []).map(x => x.area && x.area.toUpperCase()), 200)])];
    S.locais = S.todosLocais.slice(0, 12); S.gerencias = S.todasGerencias.slice(0, 12);
  }
  // tempo estimado da rota (planilha CONTROLE DO ATENDIMENTO POOL); sem a rota, usa a média geral
  function estimar(origem, destino) {
    const k = chave(origem) + '|' + chave(destino);
    if (origem && destino && S.tempos.has(k)) return { min: S.tempos.get(k), rota: true };
    return { min: S.tempos.get('*|*') || 12, rota: false };
  }
  const somaMin = (hhmm, min) => {
    const [h, m] = hhmm.split(':').map(Number); const t = (h * 60 + m + Math.round(min)) % 1440;
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  };
  const novoId = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => (Math.random() * 16 | 0).toString(16)));

  const chaveDia = () => `${S.dia}|${S.mot.id}|${S.vei.id}`;
  async function carregarViagens() {
    let data;
    try {
      if (!navigator.onLine) throw new Error('offline');
      const r = await comTempo(sb.from('demandas').select('*')
        .eq('data', S.dia).eq('motorista_id', S.mot.id).eq('veiculo_id', S.vei.id).eq('origem_registro', 'app')
        .order('folha_linha', { ascending: true }));
      if (r.error) throw r.error;
      data = r.data || [];
      guarda.gravar('dia', { k: chaveDia(), rows: data });
    } catch (e) {
      const c = guarda.ler('dia', null);
      data = c && c.k === chaveDia() ? c.rows : [];
    }
    // o que ainda está no celular esperando internet
    const ops = fila().filter(o => o.k === chaveDia() && o.op !== 'passagem');
    const tirar = new Set(ops.map(o => o.viagem_id)), tirarIds = new Set(ops.flatMap(o => o.ids || []));
    data = data.filter(r => !tirar.has(r.viagem_id) && !tirarIds.has(r.id));
    ops.filter(o => o.op === 'salvar').forEach(o => data.push(...o.linhas.map((l, i) => ({ ...l, id: `pend-${o.viagem_id}-${i}`, _pend: true }))));
    const G = new Map();
    data.forEach(r => {
      const k = r.viagem_id || r.id;
      if (!G.has(k)) G.set(k, { key: k, viagem_id: r.viagem_id, pend: !!r._pend, linha: r.folha_linha, origem: r.origem, destino: r.destino, hora: r.hora, hora_fim: r.hora_fim, hora_destino: r.hora_destino, rows: [] });
      G.get(k).rows.push(r);
    });
    G.forEach(g => {
      const c = new Map(); g.rows.forEach(r => c.set(r.destino, (c.get(r.destino) || 0) + 1));
      g.destino = [...c.entries()].sort((a, b) => b[1] - a[1])[0][0];
      g.destinos = [...c.keys()].filter(Boolean);
    });
    S.viagens = [...G.values()].sort((a, b) => (a.linha || 0) - (b.linha || 0));
    S.folha = data.find(x => x.folha_numero)?.folha_numero || guarda.ler('folhas', {})[chaveDia()] || null;
  }

  // ---------- fila de envio (funciona sem internet) ----------
  const fila = () => guarda.ler('fila', []);
  function enfileirar(op) {
    const f = fila(); const ant = f.find(o => o.viagem_id === op.viagem_id);
    if (ant) op.ids = [...new Set([...(ant.ids || []), ...(op.ids || [])])];
    guarda.gravar('fila', [...f.filter(o => o.viagem_id !== op.viagem_id), op]);
  }
  async function numeroFolha(k, dia, mot, vei) {
    const mapa = guarda.ler('folhas', {});
    if (mapa[k]) return mapa[k];
    const ja = await sb.from('demandas').select('folha_numero').eq('data', dia).eq('motorista_id', mot).eq('veiculo_id', vei).eq('origem_registro', 'app').limit(50);
    if (ja.error) throw ja.error;
    let n = (ja.data || []).map(x => x.folha_numero).find(Boolean);
    if (!n) { const r = await sb.rpc('proximos_numeros_folha', { qtd: 1 }); if (r.error) throw r.error; n = Number(r.data[0]); }
    mapa[k] = n; guarda.gravar('folhas', mapa); return n;
  }
  let enviando = false;
  async function sincronizar() {
    if (enviando || !navigator.onLine) { statusRede(); return 0; }
    enviando = true; let n = 0;
    try {
      for (const op of fila()) {
        const [dia, mot, vei] = op.k.split('|');
        if (op.op === 'passagem') {
          const { error } = await sb.from('passagens_cerca').upsert(op.registro, { onConflict: 'id' });
          if (error) throw error;
          guarda.gravar('fila', fila().filter(o => !(o.viagem_id === op.viagem_id && o.em === op.em)));
          continue;
        }
        // apaga a versão anterior da viagem (se houver) e grava a nova: repetir o envio não duplica
        const d1 = await sb.from('demandas').delete().eq('viagem_id', op.viagem_id); if (d1.error) throw d1.error;
        if (op.ids?.length) { const d2 = await sb.from('demandas').delete().in('id', op.ids); if (d2.error) throw d2.error; }
        if (op.op === 'salvar') {
          const num = op.linhas[0].folha_numero || await numeroFolha(op.k, dia, mot, vei);
          const { error } = await sb.from('demandas').insert(op.linhas.map(l => ({ ...l, folha_numero: num })));
          if (error) throw error;
          if (op.k === (S.mot && S.vei ? chaveDia() : '')) S.folha = num;
        }
        guarda.gravar('fila', fila().filter(o => o !== op && !(o.viagem_id === op.viagem_id && o.em === op.em)));
        n++;
      }
    } catch (e) { console.warn('envio adiado:', e.message || e); }
    enviando = false; statusRede();
    return n;
  }
  // confirma de verdade: pergunta ao servidor quando ele recebeu a última posição deste carro
  let ultPosCelular = 0, ultNaCentral = null, erroGps = '';
  function statusLocalizacao() {
    if (!S.mot || !S.vei) return '';
    const seg = ultNaCentral ? Math.round((Date.now() - ultNaCentral) / 1000) : null;
    const quando = seg == null ? '' : seg < 60 ? 'há poucos segundos' : seg < 3600 ? `há ${Math.round(seg / 60)} min` : 'há mais de 1 h';
    if (erroGps) return `<div class="loc-st ruim">⚠ ${esc(erroGps)}</div>`;
    if (seg != null && seg < 180) return `<div class="loc-st bom">📡 A central está vendo o ${esc(S.vei.codigo)} no mapa · última posição ${quando}${nativo() ? ' · ligado o tempo todo' : ''}</div>`;
    if (!ultPosCelular) return '<div class="loc-st espera">📡 Procurando o sinal do GPS… (fique em local aberto)</div>';
    return `<div class="loc-st espera">📡 GPS ok, enviando para a central…${quando ? ' (última recebida ' + quando + ')' : ''}</div>`;
  }
  async function conferirNaCentral() {
    if (!S.vei || !navigator.onLine) return;
    try { const { data } = await sb.from('posicao_atual').select('em').eq('veiculo_id', S.vei.id).maybeSingle(); ultNaCentral = data?.em ? new Date(data.em).getTime() : null; } catch { }
    statusRede();
  }
  setInterval(conferirNaCentral, 20000);
  function statusRede() {
    const p = fila().filter(o => o.op !== 'passagem').length, on = navigator.onLine;
    const el = $('#rede'); if (!el) return;
    el.className = 'rede ' + (on ? (p ? 'pend' : 'ok') : 'off');
    const mon = (typeof monitores === 'function' ? monitores() : []).flatMap(m => m.destinos.filter(x => !x.hora).map(x => x.nome));
    el.innerHTML = on ? (p ? `⏳ ${p} viagem(ns) aguardando envio <button type="button" id="enviarJa">Enviar agora</button>` : '🟢 Online · tudo enviado')
      : `📴 Sem internet${p ? ` · ${p} viagem(ns) guardada(s) no celular` : ''} — pode continuar usando`;
    el.innerHTML += statusLocalizacao();
    if (mon.length) el.innerHTML += `<div class="gps-on">📍 GPS acompanhando a chegada em ${esc([...new Set(mon)].join(', '))}</div>`;
    $('#enviarJa')?.addEventListener('click', async () => { const n = await sincronizar(); toast(n ? `${n} viagem(ns) enviada(s).` : 'Ainda não deu para enviar.'); if (n && S.mot && S.vei && $('#nova')) telaPrincipal(); });
  }
  window.addEventListener('online', async () => { statusRede(); const n = await sincronizar(); if (n) { toast(`Internet voltou: ${n} viagem(ns) enviada(s). ✔`); if ($('#nova')) telaPrincipal(); } });
  window.addEventListener('offline', statusRede);
  setInterval(() => { if (fila().length) sincronizar(); }, 30000);

  // ---------- telas ----------
  // foto e nome de quem está com a sessão aberta (vem do cadastro em Equipe)
  const fotoMot = () => S.mot?.foto || S.motoristas.find(m => m.id === S.mot?.id)?.foto || null;
  function cabecalho() {
    const f = S.mot ? fotoMot() : null, el = $('#euFoto');
    if (el) { el.hidden = !S.mot; el.innerHTML = S.mot ? (f ? `<img src="${esc(f)}" alt="Foto de ${esc(S.mot.nome)}">` : esc(S.mot.nome.split(' ').map(p => p[0]).slice(0, 2).join(''))) : ''; }
    $('#sub').textContent = S.mot ? `${S.mot.nome.split(' ')[0]}${S.vei ? ' · ' + S.vei.codigo : ''} · ${fmtDia(S.dia)}` : 'Controle de Viagem · Serviço POOL';
    $('.rodape')?.remove();
  }
  const avatar = m => m.foto ? `<img src="${esc(m.foto)}" alt="">` : `<span class="av" aria-hidden="true">${esc(m.nome.split(' ').map(p => p[0]).slice(0, 2).join(''))}</span>`;

  // ---------- entrada pela matrícula (4 dígitos cadastrados em Equipe) ----------
  const resumo = async t => {
    try { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('pool:' + t)); return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''); }
    catch { return 'x' + [...t].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16); }
  };
  async function entrar(mat) {
    const h = await resumo(mat);
    const salvos = guarda.ler('acessos', {});
    try {
      if (!navigator.onLine) throw new Error('offline');
      const { data, error } = await comTempo(sb.rpc('entrar_app', { mat }), 8000);
      if (error) throw error;
      const p = (data || [])[0];
      if (!p) { delete salvos[h]; guarda.gravar('acessos', salvos); return null; }
      salvos[h] = { id: p.id, nome: p.nome, funcao: p.funcao, foto: p.foto || null }; guarda.gravar('acessos', salvos); // permite entrar sem internet depois
      return p;
    } catch (e) {
      if (salvos[h]) return salvos[h];
      throw new Error(navigator.onLine ? 'Não consegui conferir a matrícula agora. Tente de novo.' : 'Sem internet: só entra sem sinal quem já entrou uma vez neste celular.');
    }
  }
  function telaMotorista() {
    cabecalho();
    let mat = '';
    tela.innerHTML = `<div class="entrar">
      <h2>Entrar</h2><p>Digite sua <b>matrícula</b> (4 números).</p>
      <div class="caixas" id="caixas" aria-live="polite" aria-label="Matrícula digitada">${'<span></span>'.repeat(4)}</div>
      <p id="msgEntrar" class="dica" role="alert"></p>
      <div class="teclado" role="group" aria-label="Teclado numérico">
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button type="button" data-n="${n}">${n}</button>`).join('')}
        <button type="button" data-apaga aria-label="Apagar">⌫</button><button type="button" data-n="0">0</button><button type="button" data-limpa aria-label="Limpar">✕</button>
      </div></div>`;
    const pinta = () => $$('#caixas span').forEach((c, i) => { c.textContent = mat[i] ? '●' : ''; c.classList.toggle('cheia', !!mat[i]); });
    const tenta = async () => {
      $('#msgEntrar').textContent = 'Conferindo…';
      try {
        const p = await entrar(mat);
        if (!p) { $('#msgEntrar').innerHTML = '⚠ Matrícula não encontrada. Confira com a coordenação (cadastro em Equipe).'; falarSeLigado('Matrícula não encontrada'); mat = ''; pinta(); return; }
        S.mot = { id: p.id, nome: p.nome, funcao: p.funcao || '', foto: p.foto || null }; guarda.gravar('mot', S.mot);
        toast(`Olá, ${p.nome.split(' ')[0]}!`); telaVeiculo();
      } catch (e) { $('#msgEntrar').textContent = '⚠ ' + e.message; mat = ''; pinta(); }
    };
    $$('.teclado [data-n]').forEach(b => b.onclick = () => { if (mat.length < 4) { mat += b.dataset.n; pinta(); if (navigator.vibrate) navigator.vibrate(15); if (mat.length === 4) tenta(); } });
    $('[data-apaga]').onclick = () => { mat = mat.slice(0, -1); pinta(); };
    $('[data-limpa]').onclick = () => { mat = ''; pinta(); $('#msgEntrar').textContent = ''; };
    falarSeLigado('Digite sua matrícula de 4 números');
  }

  function telaVeiculo() {
    cabecalho();
    tela.innerHTML = `<h2>Olá, ${esc(S.mot.nome.split(' ')[0])}! Qual carro você está usando hoje?</h2>
      <div class="lista-sel">${S.veiculos.map(v => `<button class="pessoa" data-id="${v.id}"><span class="av" aria-hidden="true">🚐</span>${esc(v.codigo)}</button>`).join('')}</div>
      <button class="btn claro" id="novoCarro">＋ Adicionar outro carro</button>
      <div class="card" id="boxCarro" hidden>
        <label for="codCarro">Nome do carro</label>
        <input id="codCarro" placeholder="Ex.: RESERVA 008" autocomplete="off" style="text-transform:uppercase">
        <p id="prevCarro" class="dica">Padrão: primeira palavra em MAIÚSCULAS + espaço + 3 números. Ex.: POOL 004, RESERVA 008.</p>
        <button class="btn" id="salvarCarro">✔ Salvar carro</button>
      </div>
      <button class="btn claro" id="trocar">← Sair (não sou ${esc(S.mot.nome.split(' ')[0])})</button>`;
    $('#novoCarro').onclick = () => { $('#boxCarro').hidden = false; $('#codCarro').focus(); };
    $('#codCarro').oninput = () => {
      const c = codigoCarro($('#codCarro').value);
      $('#prevCarro').innerHTML = c.ok ? `Vai ficar: <b>${esc(c.codigo)}</b> ✔` : `⚠ ${esc(c.msg)}`;
    };
    $('#salvarCarro').onclick = async () => {
      const c = codigoCarro($('#codCarro').value);
      if (!c.ok) return toast(c.msg, 4000);
      const ja = S.veiculos.find(v => v.codigo === c.codigo);
      if (ja) { toast(`${c.codigo} já existe. Selecionado.`); S.vei = { id: ja.id, codigo: ja.codigo }; guarda.gravar('vei', S.vei); return telaPrincipal(); }
      const cat = { POOL: 'POOL', RESERVA: 'Reserva', TAXI: 'Táxi', 'TÁXI': 'Táxi' }[c.codigo.split(' ')[0]] || 'Outro';
      const { data, error } = await sb.from('veiculos').insert({ codigo: c.codigo, categoria: cat, ativo: true }).select().single();
      if (error) return toast('Não salvou o carro: ' + error.message, 5000);
      S.veiculos.push(data); S.vei = { id: data.id, codigo: data.codigo }; guarda.gravar('vei', S.vei);
      toast(`Carro ${data.codigo} adicionado.`); telaPrincipal();
    };
    $$('.pessoa').forEach(b => b.onclick = () => {
      const v = S.veiculos.find(x => x.id === b.dataset.id);
      S.vei = { id: v.id, codigo: v.codigo }; guarda.gravar('vei', S.vei); telaPrincipal();
    });
    $('#trocar').onclick = () => { S.mot = null; guarda.gravar('mot', null); telaMotorista(); };
  }

  // regra do nome do carro: PALAVRA + espaço + 3 dígitos (ex.: RESERVA 008)
  function codigoCarro(txt) {
    const t = String(txt || '').trim().toUpperCase().replace(/\s+/g, ' ');
    const m = t.match(/^([A-ZÁÉÍÓÚÂÊÔÃÕÇ]+)\s*-?\s*(\d{1,3})$/);
    if (!t) return { ok: false, msg: 'Digite o nome do carro.' };
    if (!m) return { ok: false, msg: 'Use uma palavra e o número. Ex.: RESERVA 008' };
    return { ok: true, codigo: `${m[1]} ${m[2].padStart(3, '0')}` };
  }

  // ---------- GPS: onde estou e chegada no destino ----------
  const distM = (a, b, c, d) => { const R = 6371000, r = x => x * Math.PI / 180, dl = r(c - a), dg = r(d - b); const h = Math.sin(dl / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(dg / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(h)); };
  // dentro da cerca: contorno desenhado (se houver) ou círculo; folga = margem para o erro do GPS
  function dentroDe(c, lat, lng, folga = 0) {
    const P = Array.isArray(c.poligono) && c.poligono.length >= 3 ? c.poligono : null;
    if (P) {
      let in_ = false;
      for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
        const [yi, xi] = P[i], [yj, xj] = P[j];
        if ((yi > lat) !== (yj > lat) && lng < (xj - xi) * (lat - yi) / (yj - yi) + xi) in_ = !in_;
      }
      if (in_ || !folga) return in_;
      return P.some(([a, b]) => distM(lat, lng, a, b) <= folga); // perto da borda
    }
    return distM(lat, lng, c.lat, c.lng) <= c.raio_m + folga;
  }
  function cercaEm(lat, lng, prec = 20) {
    let melhor = null;
    for (const c of S.cercas || []) {
      const d = distM(lat, lng, c.lat, c.lng), dentro = dentroDe(c, lat, lng, Math.min(prec, 40));
      if (dentro && (!melhor || !melhor.dentro || d < melhor.d)) melhor = { c, d, dentro };
      else if (!melhor || (!melhor.dentro && d - c.raio_m < melhor.d - melhor.c.raio_m)) melhor = melhor?.dentro ? melhor : { c, d, dentro };
    }
    return melhor;
  }
  const cercaDoNome = nome => (S.cercas || []).find(c => chave(c.nome) === chave(nome) || (c.sinonimos || []).some(x => chave(x) === chave(nome)));
  const posicao = () => new Promise((ok, falha) => {
    if (!navigator.geolocation) return falha(new Error('Este celular não tem localização.'));
    navigator.geolocation.getCurrentPosition(ok, e => falha(new Error(e.code === 1 ? 'Permita o acesso à localização para usar o GPS.' : 'Não consegui pegar a localização agora.')), { enableHighAccuracy: true, timeout: 15000, maximumAge: 20000 });
  });
  async function ondeEstou() {
    const p = await posicao(), r = cercaEm(p.coords.latitude, p.coords.longitude, p.coords.accuracy);
    return r && (r.dentro || r.d - r.c.raio_m < 150) ? r : null;
  }

  // ---------- passagens pelas cercas (entrada e saída do carro) ----------
  // Entrada: 2 posições seguidas dentro → hora da 1ª. Saída: 2 posições seguidas fora (+20 m de margem) → hora da última dentro.
  // Intervalo sem posição maior que 2 min: a passagem fecha como "sem dados" (não supõe que ficou parado).
  const monitores = () => guarda.ler('chegadas', []).filter(m => Date.now() - m.inicio < 4 * 3600e3);
  const hhmmDe = ts => { const d = new Date(ts); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  let vigia = null, travaTela = null;
  function vigiarChegadas() {
    guarda.gravar('chegadas', monitores());
    const ativo = S.mot && S.vei && navigator.geolocation;
    if (!ativo) { if (vigia != null) { navigator.geolocation.clearWatch(vigia); vigia = null; } statusRede(); return; }
    ligarRastreioNativo();
    setTimeout(conferirNaCentral, 4000);
    if (vigia == null) vigia = navigator.geolocation.watchPosition(p => { const novo = !ultPosCelular || erroGps; ultPosCelular = Date.now(); erroGps = ''; novaPosicao(p.coords, p.timestamp || Date.now()); if (novo) statusRede(); },
      e => { erroGps = e.code === 1 ? 'Localização bloqueada: permita a localização para o app POOL (Configurações → Apps → POOL Motorista → Permissões → Localização → Permitir o tempo todo)' : e.code === 2 ? 'GPS desligado: ligue a Localização do celular' : ''; statusRede(); }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
    // com chegada para acompanhar, mantém a tela acesa (o GPS do navegador para com a tela apagada)
    if (monitores().length && !nativo() && 'wakeLock' in navigator && !travaTela) navigator.wakeLock.request('screen').then(t => { travaTela = t; t.addEventListener('release', () => { travaTela = null; }); }).catch(() => { });
    if (!monitores().length && travaTela) { travaTela.release().catch(() => { }); travaTela = null; }
    statusRede();
  }
  // voltou para o app: religa o serviço de localização do Android (se o celular tiver fechado) e confere o envio
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { rastreioDe = null; vigiarChegadas(); } });
  // posições do carro: vão para o servidor, que mostra o carro no mapa do painel e registra entrada/saída nas cercas.
  // No APK, um serviço do Android envia a localização o tempo todo (mesmo com a tela apagada).
  const nativo = () => !!(window.AndroidVoz && AndroidVoz.iniciarRastreio);
  let rastreioDe = null;
  function ligarRastreioNativo() {
    if (!nativo() || !S.mot || !S.vei) return;
    const k = S.mot.id + '|' + S.vei.id; if (rastreioDe === k) return;
    rastreioDe = k;
    try { AndroidVoz.iniciarRastreio(JSON.stringify({ url: CFG.SUPABASE_URL, chave: CFG.SUPABASE_KEY, veiculo_id: S.vei.id, motorista_id: S.mot.id, carro: S.vei.codigo, nome: S.mot.nome })); } catch { }
  }
  function pararRastreio() { rastreioDe = null; if (nativo()) try { AndroidVoz.pararRastreio(); } catch { } }
  let ultimoEnvio = null, enviandoPos = false;
  async function enviarPosicoes() {
    if (enviandoPos || !navigator.onLine) return;
    const F = guarda.ler('posFila', []); if (!F.length) return;
    enviandoPos = true;
    try {
      const lote = F.slice(0, 200);
      const { error } = await sb.from('posicoes').insert(lote);
      if (!error) guarda.gravar('posFila', guarda.ler('posFila', []).slice(lote.length));
    } catch { } finally { enviandoPos = false; }
  }
  setInterval(enviarPosicoes, 15000);
  async function novaPosicao(co, ts) {
    if (co.accuracy && co.accuracy > 80) return;
    const r = cercaEm(co.latitude, co.longitude, co.accuracy);
    const el = $('#ondeAgora'); if (el) el.textContent = r?.dentro ? `📍 Agora em ${r.c.nome}` : '';
    if (nativo() || !S.mot || !S.vei) return; // o serviço do APK já está enviando
    // sem APK: envia enquanto o app está aberto (a cada 12 s ou 15 m andados)
    if (ultimoEnvio && ts - ultimoEnvio.ts < 12000 && distM(co.latitude, co.longitude, ultimoEnvio.lat, ultimoEnvio.lng) < 15) return;
    ultimoEnvio = { ts, lat: co.latitude, lng: co.longitude };
    const F = guarda.ler('posFila', []);
    F.push({ veiculo_id: S.vei.id, motorista_id: S.mot.id, lat: +co.latitude.toFixed(6), lng: +co.longitude.toFixed(6), precisao: co.accuracy ? Math.round(co.accuracy) : null, velocidade: co.speed != null ? +co.speed.toFixed(1) : null, em: new Date(ts).toISOString(), fonte: 'navegador' });
    guarda.gravar('posFila', F.slice(-3000));
    if (F.length >= 1) enviarPosicoes();
  }
  // entrou numa cerca: a passagem já foi gravada à parte (para conferência no painel);
  // a viagem fica como o motorista lançou, sem mudar nenhum horário
  async function entrouNaCerca(c, ts) {
    const M = monitores(); let mudou = false;
    for (const m of M) for (const dst of m.destinos.filter(x => !x.hora)) {
      if (cercaDoNome(dst.nome)?.id !== c.id || ts < m.inicio - 60000) continue;
      dst.hora = hhmmDe(ts); mudou = true;
      toast(`📍 Chegou em ${c.nome} (${dst.hora})`, 3000);
    }
    if (mudou) { guarda.gravar('chegadas', M.filter(m => m.destinos.some(x => !x.hora))); vigiarChegadas(); if ($('#nova')) telaPrincipal(); }
  }
  async function registrarChegada(m, dst) {
    // pega as linhas da viagem (enviadas ou ainda na fila) e grava a hora real de chegada nesse destino
    const k = m.k, op = fila().find(o => o.viagem_id === m.viagem_id && o.op === 'salvar');
    let linhas = op ? op.linhas : null;
    if (!linhas) {
      const c = guarda.ler('dia', null);
      linhas = (c && c.k === k ? c.rows : []).filter(r => r.viagem_id === m.viagem_id);
      if (navigator.onLine) { try { const r = await sb.from('demandas').select('*').eq('viagem_id', m.viagem_id); if (r?.data?.length) linhas = r.data; } catch { } }
    }
    if (!linhas?.length) return;
    const limpa = linhas.map(({ id, created_at, updated_at, _pend, ...l }) => chave(l.destino) === chave(dst.nome) || cercaDoNome(l.destino)?.id === cercaDoNome(dst.nome)?.id
      ? { ...l, hora_destino: dst.hora, hora_destino_estimada: false, chegada_gps: true } : l);
    enfileirar({ op: 'salvar', k, viagem_id: m.viagem_id, linhas: limpa, ids: [], em: Date.now() });
    await sincronizar();
  }

  async function telaPrincipal() {
    S.dia = hoje(); cabecalho(); vigiarChegadas();
    tela.innerHTML = '<div class="vazio">Carregando suas viagens…</div>';
    try { await carregarViagens(); } catch (e) { tela.innerHTML = `<div class="aviso">Sem conexão: ${esc(e.message)}</div><button class="btn" id="denovo">Tentar de novo</button>`; $('#denovo').onclick = telaPrincipal; return; }
    const h = x => x ? x.slice(0, 5) : '--:--';
    const nPass = S.viagens.reduce((s, v) => s + v.rows.length, 0);
    tela.innerHTML = `
      <div class="sessao">${fotoMot() ? `<img src="${esc(fotoMot())}" alt="">` : `<span class="av">${esc(S.mot.nome.split(' ').map(p => p[0]).slice(0, 2).join(''))}</span>`}
        <div><small>Sessão aberta de</small><b>${esc(S.mot.nome)}</b><small>${esc(S.mot.funcao || '')}</small><small id="ondeAgora" class="onde"></small></div></div>
      <div class="folha"><div>Folha de hoje<br><b>${S.folha ? 'Nº ' + S.folha : (S.viagens.length ? 'nº ao enviar' : 'Nova')}</b></div>
        <div style="text-align:right">${esc(S.vei.codigo)}<br>${fmtDia(S.dia)}<br>${S.viagens.length} viagem(ns) · ${nPass} passageiro(s)</div></div>
      <h2>Minhas viagens de hoje</h2>
      ${S.viagens.length ? S.viagens.map((v, i) => {
        const ger = [...new Set(v.rows.map(r => r.area).filter(Boolean))].join(', ');
        const vin = [...new Set(v.rows.map(r => r.vinculo).filter(Boolean))];
        const nomes = v.rows.map(r => r.solicitante).filter(Boolean);
        return `<div class="card viagem">
          <span class="n" aria-label="Linha ${v.linha || i + 1}">${v.linha || i + 1}</span>
          <div class="t"><b>${esc(v.origem || '?')} → ${esc(v.destinos.length > 1 ? v.destinos.join(', ') : v.destino || '?')}</b>
            <small>Solicitou ${h(v.hora)} · POOL chegou ${h(v.hora_fim)} · destino ${v.rows.some(r => r.chegada_gps) ? '📍' : '≈'} ${h(v.hora_destino)}</small>
            <small>👥 ${v.rows.length} passageiro(s) · ${esc(ger || 'sem gerência')} ${vin.map(x => `<span class="tag ${x === 'Terceiro' ? 't' : ''}">${esc(x)}</span>`).join(' ')}</small>
            ${nomes.length ? `<small>${esc(nomes.join(', '))}</small>` : ''}
            ${v.pend ? '<small class="pend-tag">⏳ guardada no celular, será enviada quando tiver internet</small>' : ''}</div>
          <button class="btn claro peq" data-ed="${esc(v.key)}" aria-label="Editar viagem ${i + 1}">✎</button>
        </div>`; }).join('') : '<div class="card vazio">Nenhuma viagem registrada hoje.<br>Toque em <b>Nova viagem</b> abaixo.</div>'}
      <div class="duo" style="margin-top:14px">
        <button class="btn claro" id="trocarCarro">🚐 Trocar carro</button>
        <button class="btn claro" id="sair">🚪 Sair</button>
      </div>`;
    document.body.insertAdjacentHTML('beforeend', '<div class="rodape"><button class="btn" id="nova">＋ Nova viagem</button></div>');
    $('#nova').onclick = () => telaViagem();
    $$('[data-ed]').forEach(b => b.onclick = () => telaViagem(S.viagens.find(v => v.key === b.dataset.ed)));
    $('#trocarCarro').onclick = () => { pararRastreio(); S.vei = null; guarda.gravar('vei', null); telaVeiculo(); };
    $('#sair').onclick = () => { pararRastreio(); S.mot = S.vei = null; guarda.gravar('mot', null); guarda.gravar('vei', null); telaMotorista(); };
    falarSeLigado(`Folha ${S.folha || 'nova'}. ${S.viagens.length} viagens hoje.`);
  }

  // ---------- formulário da viagem ----------
  function estadoDe(v) {
    const ult = S.viagens[S.viagens.length - 1];
    if (!v) return { origem: ult?.destino || '', destino: '', hora: '', hora_fim: '', pass: [{ nome: '', gerencia: '', vinculo: '' }] };
    return {
      origem: v.origem || '', destino: v.destino || '', hora: (v.hora || '').slice(0, 5), hora_fim: (v.hora_fim || '').slice(0, 5),
      pass: v.rows.map(x => ({ nome: x.solicitante || '', gerencia: x.area || '', vinculo: x.vinculo || '', destino: x.destino && x.destino !== v.destino ? x.destino : '' }))
    };
  }

  function telaViagem(v, F) {
    cabecalho();
    const primeira = !F;
    F = F || estadoDe(v);
    const campoTxt = (id, rot, val, chips, ph) => `
      <label for="${id}">${rot}</label>
      <div class="campo"><input id="${id}" value="${esc(val || '')}" placeholder="${ph}" autocomplete="off">${id === 'origem' && (S.cercas || []).length ? '<button class="mic" type="button" id="gpsOrigem" aria-label="Usar minha localização">📍</button>' : ''}<button class="mic" type="button" data-mic="${id}" aria-label="Falar">🎤</button></div>
      ${chips.length ? `<div class="chips rolar" data-para="${id}">${chips.map(c => `<button type="button" class="chip">${esc(c)}</button>`).join('')}</div>` : ''}`;
    const campoHora = (id, rot, val) => `
      <label for="${id}">${rot}</label>
      <div class="campo"><input id="${id}" type="time" value="${val || ''}"><button type="button" class="btn peq" data-agora="${id}">⏱ Agora</button></div>`;
    tela.innerHTML = `
      <div class="titulo-form"><h2>${v ? `Editar viagem ${v.linha || ''}` : 'Nova viagem'}</h2><button type="button" class="btn claro peq" id="limpar">🧹 Limpar tudo</button></div>
      <div class="card ditar">
        <button type="button" class="btn roxo" id="abrirDitar">🎙 Ditar a viagem inteira</button>
        <div id="ditarBox" hidden>
          <div class="dica"><b>Como falar:</b> rota, horários e depois cada pessoa começando com a palavra <b>"passageiro"</b>.<br>
            <i>"Da Usina para a Oficina, solicitou 10 e 15, cheguei 10 e 20, <b>passageiro</b> João Augusto GEMIN Hydro, <b>passageiro</b> Mário GAINF terceiro"</i><br>
            Sem nomes: <i>"… 3 passageiros, todos da GEMIN, todos Hydro"</i>.</div>
          <textarea id="ditoTxt" rows="4" placeholder="O que você falar aparece aqui. Também dá para digitar ou usar o microfone do teclado."></textarea>
          <div class="duo"><button type="button" class="btn claro" id="falarDitado">🎤 Falar</button><button type="button" class="btn" id="entenderDitado">✔ Preencher</button></div>
          <div id="ditoRes"></div>
        </div>
      </div>
      <div class="card">
        ${campoTxt('origem', '1. De onde saiu? (origem)', F.origem, S.locais, 'Ex.: Usina')}
        ${campoTxt('destino', '2. Para onde foi? (destino)', F.destino, S.locais, 'Ex.: Oficina')}
        ${campoHora('hora', '3. Hora que o passageiro solicitou o POOL', F.hora)}
        ${campoHora('hora_fim', '4. Hora que o POOL chegou no passageiro', F.hora_fim)}
        <div class="estimativa" id="estim" aria-live="polite"></div>
      </div>
      <div class="card" id="passBox"></div>
      ${v ? '<button class="btn perigo" id="apagar">🗑 Apagar esta viagem</button>' : ''}`;
    document.body.insertAdjacentHTML('beforeend', `<div class="rodape duo-r"><button class="btn claro" id="voltar" aria-label="Voltar sem salvar">←</button><button class="btn" id="salvar">✔ Salvar viagem</button></div>`);

    // 📍 origem pela localização (cercas cadastradas)
    const usarGps = async (avisar) => {
      const b = $('#gpsOrigem'); if (!b) return;
      b.classList.add('ouvindo');
      const o0 = $('#origem'), v0 = o0.value;
      try {
        const r = await ondeEstou();
        if (!avisar && (!document.body.contains(o0) || o0.value !== v0)) return; // a tela mudou ou o motorista já escreveu
        if (r) { const o = o0; o.value = r.c.nome; o.dispatchEvent(new Event('input')); toast(`📍 Você está em ${r.c.nome}`); }
        else if (avisar) toast('Não reconheci este local. Digite a origem.');
      } catch (e) { if (avisar) toast(e.message, 4000); }
      finally { b.classList.remove('ouvindo'); }
    };
    $('#gpsOrigem')?.addEventListener('click', () => usarGps(true));
    if (!v && primeira && $('#gpsOrigem')) navigator.permissions?.query({ name: 'geolocation' }).then(st => { if (st.state === 'granted') usarGps(false); }).catch(() => { });
    // campos de cima
    ['origem', 'destino', 'hora', 'hora_fim'].forEach(id => $('#' + id).addEventListener('input', () => { F[id] = $('#' + id).value; mostrarEstimativa(); }));
    $$('[data-mic]').forEach(b => microfone(b, $('#' + b.dataset.mic), S.todosLocais));
    $$('.chips[data-para]').forEach(c => c.onclick = e => {
      if (!e.target.classList.contains('chip')) return;
      const inp = $('#' + c.dataset.para); inp.value = e.target.textContent; inp.dispatchEvent(new Event('input')); falarSeLigado(e.target.textContent);
    });
    $$('[data-agora]').forEach(b => b.onclick = () => { const i = $('#' + b.dataset.agora); i.value = agora(); i.dispatchEvent(new Event('input')); falarSeLigado('Hora ' + agora()); });
    function mostrarEstimativa() {
      const e = estimar(F.origem, F.destino);
      const min = String(e.min).replace('.', ',');
      $('#estim').innerHTML = !F.origem || !F.destino ? 'Informe origem e destino para estimar a chegada no destino.'
        : `🕒 Chegada no destino (estimada): <b>${F.hora_fim ? somaMin(F.hora_fim, e.min) : '--:--'}</b><br><small>${e.rota ? `A rota ${esc(F.origem)} → ${esc(F.destino)} leva em média ${min} min.` : `Rota sem histórico: usando a média geral de ${min} min.`}</small>`;
    }
    mostrarEstimativa();

    // passageiros: cada um com nome (opcional), gerência e Hydro/Terceiro (obrigatórios)
    const TOP = S.todasGerencias.slice(0, 12);
    const RESTO = [...S.todasGerencias.slice(12)].sort();
    const selGer = (i, val) => {
      const fora = val && !S.todasGerencias.includes(val);
      return `<select class="gerP" data-i="${i}" aria-label="Gerência do passageiro ${i + 1}">
        <option value="">Escolha a gerência…</option>
        ${fora ? `<option value="${esc(val)}" selected>${esc(val)} (não cadastrada)</option>` : ''}
        <optgroup label="Mais usadas">${TOP.map(g => `<option ${g === val ? 'selected' : ''}>${esc(g)}</option>`).join('')}</optgroup>
        <optgroup label="Todas (A–Z)">${RESTO.map(g => `<option ${g === val ? 'selected' : ''}>${esc(g)}</option>`).join('')}</optgroup>
      </select>`;
    };
    function pintarPass() {
      const N = F.pass.length;
      $('#passBox').innerHTML = `
        <label>5. Quantos passageiros?</label>
        <div class="contador"><button type="button" class="btn claro" id="menos" aria-label="Menos um passageiro">−</button><b aria-live="polite">${N}</b><button type="button" class="btn claro" id="mais" aria-label="Mais um passageiro">＋</button></div>
        ${N > 1 ? '<button type="button" class="btn claro" id="copiar">⇩ Copiar gerência e vínculo do passageiro 1 para todos</button>' : ''}
        ${F.pass.map((p, i) => `
          <div class="pass ${!p.gerencia || !p.vinculo ? 'falta' : ''}">
            <b>Passageiro ${i + 1}</b>
            <input class="nomeP" data-i="${i}" value="${esc(p.nome)}" placeholder="Nome (opcional)" autocomplete="off">
            ${selGer(i, p.gerencia)}
            <div class="duo">${['Hydro', 'Terceiro'].map(x => `<button type="button" class="chip ${p.vinculo === x ? 'on' : ''}" data-vp="${i}" data-v="${x}" aria-pressed="${p.vinculo === x}">${x.toUpperCase()}</button>`).join('')}</div>
            ${N > 1 ? (p.destino != null && p.abrirDest || p.destino
              ? `<div class="dest-p"><label for="dp${i}">📍 Destino deste passageiro</label>
                  <div class="campo"><input id="dp${i}" class="destP" data-i="${i}" value="${esc(p.destino || '')}" list="lLoc" placeholder="Ex.: Canteiro" autocomplete="off"><button type="button" class="btn claro peq" data-semdest="${i}" aria-label="Mesmo destino da viagem">✕</button></div>
                  <small class="dica" data-estp="${i}">${p.destino ? estTxt(p.destino) : 'Se ficar vazio, vale o destino da viagem.'}</small></div>`
              : `<button type="button" class="btn claro mini-b" data-abredest="${i}">📍 Este passageiro desceu em outro destino</button>`) : ''}
          </div>`).join('')}
        <datalist id="lLoc">${S.todosLocais.map(l => `<option value="${esc(l)}">`).join('')}</datalist>`;
      $('#menos').onclick = () => { if (F.pass.length > 1) { F.pass.pop(); pintarPass(); } };
      $('#mais').onclick = () => { F.pass.push({ nome: '', gerencia: '', vinculo: '' }); pintarPass(); falarSeLigado(`Passageiro ${F.pass.length}. Escolha a gerência.`); };
      $('#copiar')?.addEventListener('click', () => { F.pass.forEach(p => { p.gerencia = F.pass[0].gerencia; p.vinculo = F.pass[0].vinculo; }); pintarPass(); toast('Copiado para todos.'); });
      $$('.nomeP').forEach(i => i.oninput = () => { F.pass[+i.dataset.i].nome = i.value; });
      $$('.gerP').forEach(i => i.onchange = () => { F.pass[+i.dataset.i].gerencia = i.value; pintarPass(); falarSeLigado(i.value); });
      $$('[data-vp]').forEach(b => b.onclick = () => { F.pass[+b.dataset.vp].vinculo = b.dataset.v; pintarPass(); falarSeLigado(b.dataset.v); });
      $$('[data-abredest]').forEach(b => b.onclick = () => { const p = F.pass[+b.dataset.abredest]; p.abrirDest = true; p.destino = p.destino || ''; pintarPass(); $('#dp' + b.dataset.abredest)?.focus(); });
      $$('[data-semdest]').forEach(b => b.onclick = () => { const p = F.pass[+b.dataset.semdest]; p.destino = ''; p.abrirDest = false; pintarPass(); });
      $$('.destP').forEach(i => i.oninput = () => { F.pass[+i.dataset.i].destino = i.value; $(`[data-estp="${i.dataset.i}"]`).innerHTML = i.value ? estTxt(i.value) : 'Se ficar vazio, vale o destino da viagem.'; });
    }
    function estTxt(dest) {
      const e = estimar(F.origem, dest);
      return `${esc(F.origem || '?')} → ${esc(dest)}: chegada ≈ <b>${F.hora_fim ? somaMin(F.hora_fim, e.min) : '--:--'}</b> (${String(e.min).replace('.', ',')} min${e.rota ? '' : ', média geral'})`;
    }
    pintarPass();

    // ditar a viagem inteira
    $('#abrirDitar').onclick = () => { $('#ditarBox').hidden = !$('#ditarBox').hidden; if (!$('#ditarBox').hidden) $('#ditoTxt').focus(); };
    let rec = null;
    $('#falarDitado').onclick = () => {
      if (!Reconhecer) return toast('Este celular não tem ditado aqui. Use o microfone do teclado.', 4000);
      if (rec) { rec.stop(); return; }
      rec = new Reconhecer(); rec.lang = 'pt-BR'; rec.continuous = true; rec.interimResults = true;
      const base = $('#ditoTxt').value ? $('#ditoTxt').value.trim() + ' ' : '';
      let finais = '';
      rec.onresult = e => {
        let parcial = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          if (e.results[i].isFinal) finais += e.results[i][0].transcript + ' '; else parcial += e.results[i][0].transcript;
        }
        $('#ditoTxt').value = (base + finais + parcial).trim();
      };
      rec.onend = () => { rec = null; $('#falarDitado').textContent = '🎤 Falar'; $('#falarDitado').classList.remove('ouvindo'); };
      rec.onerror = () => toast('Não consegui ouvir. Tente de novo ou digite.');
      rec.start(); $('#falarDitado').textContent = '⏹ Parar'; $('#falarDitado').classList.add('ouvindo');
    };
    // ---- ditado: o celular entende na hora (sinônimos); se faltar algo, a IA completa sozinha em seguida ----
    const vinDe = x => /terc/i.test(x || '') ? 'Terceiro' : /hy|hid/i.test(x || '') ? 'Hydro' : '';
    const NOMES = { origem: 'origem', destino: 'destino', hora_solicitada: 'hora que solicitou', hora_chegada: 'hora que o POOL chegou', gerencia: 'gerência', vinculo: 'Hydro/Terceiro' };
    function aplicarDitado(r, texto, estado) {
      const N = { ...F, pass: F.pass.map(p => ({ ...p })) };
      if (r.origem) N.origem = r.origem;
      if (r.destino) N.destino = r.destino;
      if (r.hora_solicitada) N.hora = r.hora_solicitada.slice(0, 5);
      if (r.hora_chegada) N.hora_fim = r.hora_chegada.slice(0, 5);
      const P = (r.passageiros || []).filter(Boolean);
      if (P.length) N.pass = P.map(p => ({ nome: p.nome || '', gerencia: (p.gerencia || '').toUpperCase(), vinculo: vinDe(p.vinculo) }));
      Object.assign(F, N); // o mesmo objeto continua valendo na tela redesenhada
      telaViagem(v, F);
      $('#ditarBox').hidden = false; $('#ditoTxt').value = texto;
      mostrarResultado(r, estado);
      return N;
    }
    function faltas(N) {
      const f = [];
      if (!N.origem) f.push('origem'); if (!N.destino) f.push('destino');
      if (!N.hora) f.push('hora_solicitada'); if (!N.hora_fim) f.push('hora_chegada');
      if (N.pass.some(p => !p.gerencia || !S.todasGerencias.includes(p.gerencia))) f.push('gerencia');
      if (N.pass.some(p => !p.vinculo)) f.push('vinculo');
      return f;
    }
    function mostrarResultado(r, estado) {
      const f = faltas(F);
      const resumo = `${F.origem || '?'} → ${F.destino || '?'} · solicitou ${F.hora || '--:--'} · POOL chegou ${F.hora_fim || '--:--'} · ${F.pass.length} passageiro(s)`;
      $('#ditoRes').innerHTML = `<div class="confirma"><p>✔ ${esc(resumo)}</p>
        ${estado === 'ia' ? '<p class="dica">🤖 Conferindo com a IA para completar o que faltou…</p>' : ''}
        ${f.length && estado !== 'ia' ? `<p>⚠ Complete ou confira: <b>${esc(f.map(d => NOMES[d] || d).join(', '))}</b></p>` : ''}
        ${!f.length ? '<p>Tudo preenchido. Confira e toque em <b>Salvar viagem</b>.</p>' : ''}</div>`;
      [['origem', S.todosLocais], ['destino', S.todosLocais]].forEach(([id, lista]) => {
        const inp = $('#' + id); if (!inp || !inp.value) return;
        if (!lista.some(x => chave(x) === chave(inp.value))) conferir(inp, inp.value, [inp.value], lista);
      });
      if (estado !== 'ia') falarSeLigado(resumo + (f.length ? '. Complete: ' + f.map(d => NOMES[d] || d).join(', ') : ''));
    }
    // junta a resposta da IA só onde o celular não entendeu e o motorista ainda não mexeu
    function juntarIA(ia) {
      const N = { ...F, pass: F.pass.map(p => ({ ...p })) };
      const casa = (campo, val, norm = x => x) => { if (val && !N[campo]) N[campo] = norm(val); };
      casa('origem', ia.origem); casa('destino', ia.destino);
      casa('hora', ia.hora_solicitada, x => x.slice(0, 5)); casa('hora_fim', ia.hora_chegada, x => x.slice(0, 5));
      const PI = (ia.passageiros || []).filter(Boolean);
      const okGer = g => g && S.todasGerencias.includes(g);
      if (PI.length > N.pass.length && N.pass.every(p => !p.nome)) while (N.pass.length < PI.length) N.pass.push({ nome: '', gerencia: '', vinculo: '' });
      N.pass.forEach((p, i) => {
        const q = PI[i]; if (!q) return;
        const g = window.Ditado.casarGerencia(q.gerencia || '', S.todasGerencias) || (q.gerencia || '').toUpperCase();
        if (!okGer(p.gerencia) && g) p.gerencia = g;
        if (!p.vinculo && vinDe(q.vinculo)) p.vinculo = vinDe(q.vinculo);
        if (!p.nome && q.nome) p.nome = q.nome;
      });
      return N;
    }
    $('#entenderDitado').onclick = async () => {
      if (rec) rec.stop();
      const texto = $('#ditoTxt').value.trim();
      if (texto.length < 5) return toast('Fale ou escreva a viagem primeiro.');
      const r = window.Ditado.interpretar(texto, { locais: S.todosLocais, gerencias: S.todasGerencias, agora: agora() });
      aplicarDitado(r, texto, faltas(estadoDitado(r)).length ? 'ia' : 'ok');
      if (!faltas(F).length || !navigator.onLine) return;
      // completa com a IA automaticamente (mesmo botão), sem travar o formulário
      try {
        const { data, error } = await sb.functions.invoke('ditar-viagem', { body: { texto, agora: agora(), locais: S.todosLocais.slice(0, 150), gerencias: S.todasGerencias.slice(0, 80) } });
        if (error || data?.erro || !data?.viagem) throw new Error(data?.erro || error?.message || 'sem resposta');
        if (!document.body.contains($('#ditoRes'))) return; // motorista já saiu da tela
        const N = juntarIA(data.viagem);
        Object.assign(F, N); telaViagem(v, F); $('#ditarBox').hidden = false; $('#ditoTxt').value = texto;
        mostrarResultado(r, 'pronto');
      } catch (e) {
        if ($('#ditoRes')) mostrarResultado(r, 'pronto');
      }
    };
    const estadoDitado = r => ({ origem: r.origem, destino: r.destino, hora: r.hora_solicitada, hora_fim: r.hora_chegada,
      pass: (r.passageiros || []).map(p => ({ nome: p.nome || '', gerencia: p.gerencia || '', vinculo: vinDe(p.vinculo) })) });

    $('#limpar').onclick = () => {
      if (!confirm('Limpar todos os campos desta viagem?')) return;
      Object.assign(F, { origem: '', destino: '', hora: '', hora_fim: '', pass: [{ nome: '', gerencia: '', vinculo: '', destino: '' }] });
      telaViagem(v, F); toast('Campos limpos.'); $('#origem').focus();
    };
    $('#voltar').onclick = telaPrincipal;
    $('#apagar')?.addEventListener('click', async () => {
      if (!confirm('Apagar esta viagem? Não dá para desfazer.')) return;
      enfileirar({ op: 'apagar', k: chaveDia(), viagem_id: v.viagem_id || novoId(), ids: v.rows.filter(r => !r._pend).map(r => r.id), em: Date.now() });
      await sincronizar();
      toast(fila().length && !navigator.onLine ? 'Viagem apagada no celular. Será apagada no painel quando tiver internet.' : 'Viagem apagada.'); telaPrincipal();
    });
    $('#salvar').onclick = async () => {
      if (!F.origem.trim() || !F.destino.trim()) { toast('Preencha a origem e o destino.'); $(F.origem.trim() ? '#destino' : '#origem').focus(); return; }
      if (!F.hora_fim) { toast('Informe a hora que o POOL chegou no passageiro.'); $('#hora_fim').focus(); return; }
      const semGer = F.pass.findIndex(p => !p.gerencia), semVin = F.pass.findIndex(p => !p.vinculo);
      if (semGer >= 0) { toast(`Escolha a gerência do passageiro ${semGer + 1}.`, 3500); $$('.gerP')[semGer]?.focus(); return; }
      if (semVin >= 0) { toast(`Marque Hydro ou Terceiro do passageiro ${semVin + 1}.`, 3500); $$('.pass')[semVin]?.scrollIntoView({ block: 'center' }); return; }
      const est = estimar(F.origem, F.destino);
      const b = $('#salvar'); b.disabled = true; b.textContent = 'Salvando…';
      try {
        const linha = v ? v.linha : Math.max(0, ...S.viagens.map(x => x.linha || 0)) + 1;
        const viagem_id = v?.viagem_id || novoId();
        const comum = {
          data: S.dia, canal: 'POOL Interno', status: 'Concluído', atendimento: 'Atendido', prioridade: 'Normal',
          motorista_id: S.mot.id, veiculo_id: S.vei.id, folha_numero: S.folha || null, folha_linha: linha, origem_registro: 'app', viagem_id,
          origem: F.origem.trim(), destino: F.destino.trim(), hora: F.hora || null, hora_fim: F.hora_fim,
          hora_destino: somaMin(F.hora_fim, est.min), hora_destino_estimada: true
        };
        const linhas = F.pass.map(p => ({
          ...comum, solicitante: p.nome.trim() || null,
          area: (p.gerencia || '').trim().toUpperCase() || null,
          vinculo: p.vinculo || null,
          ...((p.destino || '').trim() && p.destino.trim() !== comum.destino ? {
            destino: p.destino.trim(), hora_destino: somaMin(F.hora_fim, estimar(F.origem, p.destino.trim()).min)
          } : {})
        }));
        // guarda primeiro no celular e depois envia; sem internet, fica na fila e vai sozinho quando o sinal voltar
        enfileirar({ op: 'salvar', k: chaveDia(), viagem_id, linhas, ids: v ? v.rows.filter(r => !r._pend && r.viagem_id !== viagem_id).map(r => r.id) : [], em: Date.now() });
        await sincronizar();
        const ficou = fila().some(o => o.viagem_id === viagem_id);
        // GPS: acompanha a chegada nos destinos que têm cerca
        const dests = [...new Set(linhas.map(l => l.destino))].filter(dn => cercaDoNome(dn));
        if (dests.length) {
          guarda.gravar('chegadas', [...monitores().filter(m => m.viagem_id !== viagem_id), { viagem_id, k: chaveDia(), inicio: Date.now(), destinos: dests.map(nome => ({ nome, hora: null })) }]);
          vigiarChegadas();
        }
        toast(ficou ? '📴 Viagem guardada no celular. Será enviada quando tiver internet.' : (v ? 'Viagem atualizada. ✔' : `Viagem salva! ✔ ${linhas.length} passageiro(s)`), ficou ? 4500 : 2600);
        telaPrincipal();
      } catch (e) {
        toast('Não salvou: ' + (e.message || e), 5000); b.disabled = false; b.textContent = '✔ Salvar viagem';
      }
    };
  }

  // ---------- início ----------
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => { });
    let recarregou = false; // versão nova instalada: recarrega uma vez para usar (fora da tela de viagem)
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (!recarregou && !$('#ditarBox')) { recarregou = true; location.reload(); } });
  }
  (async () => {
    tela.innerHTML = '<div class="vazio">Abrindo…</div>';
    statusRede();
    try { await carregarCadastros(); } catch (e) {
      tela.innerHTML = `<div class="aviso">Não consegui conectar: ${esc(e.message || e)}</div><button class="btn" onclick="location.reload()">Tentar de novo</button>`; return;
    }
    if (S.mot && !S.motoristas.some(m => m.id === S.mot.id)) S.mot = null;
    if (S.vei && !S.veiculos.some(v => v.id === S.vei.id)) S.vei = null;
    if (!S.mot) telaMotorista(); else if (!S.vei) telaVeiculo(); else telaPrincipal();
    sincronizar(); vigiarChegadas();
  })();
})();
