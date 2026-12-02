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
  let fs = guarda.ler('fs', 18), contraste = guarda.ler('contraste', false), voz = guarda.ler('voz', false);
  const aplicarA11y = () => {
    document.documentElement.style.setProperty('--fs', fs + 'px');
    document.body.classList.toggle('contraste', contraste);
    $('#aCont').setAttribute('aria-pressed', contraste);
    $('#aFalar').style.background = voz ? '#43807A' : '';
  };
  $('#aMais').onclick = () => { fs = Math.min(30, fs + 2); guarda.gravar('fs', fs); aplicarA11y(); };
  $('#aMenos').onclick = () => { fs = Math.max(14, fs - 2); guarda.gravar('fs', fs); aplicarA11y(); };
  $('#aCont').onclick = () => { contraste = !contraste; guarda.gravar('contraste', contraste); aplicarA11y(); };
  $('#aFalar').onclick = () => {
    voz = !voz; guarda.gravar('voz', voz); aplicarA11y();
    if (voz) falar('Leitura em voz alta ligada. ' + tela.innerText.slice(0, 600)); else speechSynthesis?.cancel();
  };
  function falar(txt) {
    if (!window.speechSynthesis) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(txt); u.lang = 'pt-BR'; u.rate = 1;
    speechSynthesis.speak(u);
  }
  const falarSeLigado = t => { if (voz) falar(t); };
  aplicarA11y();

  // ditado por voz (Chrome / Android)
  const Reconhecer = window.SpeechRecognition || window.webkitSpeechRecognition;
  function microfone(btn, input) {
    if (!Reconhecer) { btn.remove(); return; }
    btn.onclick = () => {
      const r = new Reconhecer(); r.lang = 'pt-BR'; r.interimResults = false;
      btn.classList.add('ouvindo'); btn.setAttribute('aria-label', 'Ouvindo… fale agora');
      r.onresult = e => { input.value = e.results[0][0].transcript.replace(/\.$/, ''); input.dispatchEvent(new Event('input')); };
      r.onend = () => { btn.classList.remove('ouvindo'); btn.setAttribute('aria-label', 'Falar'); };
      r.onerror = () => toast('Não consegui ouvir. Tente de novo ou digite.');
      r.start();
    };
  }

  // ---------- dados ----------
  async function carregarCadastros() {
    const [m, v, d] = await Promise.all([
      sb.from('motoristas').select('id,nome,foto,ativo').eq('ativo', true).order('nome'),
      sb.from('veiculos').select('id,codigo,ativo').eq('ativo', true).order('codigo'),
      sb.from('demandas').select('origem,destino,area').eq('canal', 'POOL Interno').order('data', { ascending: false }).limit(1500)
    ]);
    if (m.error) throw m.error;
    S.motoristas = m.data || []; S.veiculos = v.data || [];
    const top = (vals, n) => {
      const c = new Map(); vals.filter(Boolean).forEach(x => { x = String(x).trim(); c.set(x, (c.get(x) || 0) + 1); });
      return [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(x => x[0]);
    };
    S.locais = top((d.data || []).flatMap(x => [x.origem, x.destino]), 14);
    S.gerencias = top((d.data || []).map(x => x.area && x.area.toUpperCase()), 12);
  }
  async function carregarViagens() {
    const { data, error } = await sb.from('demandas').select('*')
      .eq('data', S.dia).eq('motorista_id', S.mot.id).eq('veiculo_id', S.vei.id).eq('origem_registro', 'app')
      .order('folha_linha', { ascending: true });
    if (error) throw error;
    S.viagens = data || [];
    S.folha = S.viagens.find(x => x.folha_numero)?.folha_numero || null;
  }

  // ---------- telas ----------
  function cabecalho() {
    $('#sub').textContent = S.mot ? `${S.mot.nome.split(' ')[0]}${S.vei ? ' · ' + S.vei.codigo : ''} · ${fmtDia(S.dia)}` : 'Controle de Viagem · Serviço POOL';
    $('.rodape')?.remove();
  }
  const avatar = m => m.foto ? `<img src="${esc(m.foto)}" alt="">` : `<span class="av" aria-hidden="true">${esc(m.nome.split(' ').map(p => p[0]).slice(0, 2).join(''))}</span>`;

  function telaMotorista() {
    cabecalho();
    tela.innerHTML = `<h2>Quem é você?</h2><p>Toque no seu nome.</p>
      <input id="filtro" type="search" placeholder="Procurar nome…" aria-label="Procurar motorista">
      <div class="lista-sel" id="lst" style="margin-top:10px"></div>`;
    const pinta = () => {
      const q = $('#filtro').value.toLowerCase();
      $('#lst').innerHTML = S.motoristas.filter(m => m.nome.toLowerCase().includes(q))
        .map(m => `<button class="pessoa" data-id="${m.id}">${avatar(m)}${esc(m.nome)}</button>`).join('') || '<div class="vazio">Nenhum nome encontrado.</div>';
      $$('#lst .pessoa').forEach(b => b.onclick = () => {
        const m = S.motoristas.find(x => x.id === b.dataset.id);
        S.mot = { id: m.id, nome: m.nome }; guarda.gravar('mot', S.mot); telaVeiculo();
      });
    };
    $('#filtro').oninput = pinta; pinta();
  }

  function telaVeiculo() {
    cabecalho();
    tela.innerHTML = `<h2>Qual carro você está usando hoje?</h2>
      <div class="lista-sel">${S.veiculos.map(v => `<button class="pessoa" data-id="${v.id}"><span class="av" aria-hidden="true">🚐</span>${esc(v.codigo)}</button>`).join('')}</div>
      <button class="btn claro" id="trocar">← Não sou ${esc(S.mot.nome.split(' ')[0])}</button>`;
    $$('.pessoa').forEach(b => b.onclick = () => {
      const v = S.veiculos.find(x => x.id === b.dataset.id);
      S.vei = { id: v.id, codigo: v.codigo }; guarda.gravar('vei', S.vei); telaPrincipal();
    });
    $('#trocar').onclick = () => { S.mot = null; guarda.gravar('mot', null); telaMotorista(); };
  }

  async function telaPrincipal() {
    S.dia = hoje(); cabecalho();
    tela.innerHTML = '<div class="vazio">Carregando suas viagens…</div>';
    try { await carregarViagens(); } catch (e) { tela.innerHTML = `<div class="aviso">Sem conexão: ${esc(e.message)}</div><button class="btn" id="denovo">Tentar de novo</button>`; $('#denovo').onclick = telaPrincipal; return; }
    tela.innerHTML = `
      <div class="folha"><div>Folha de hoje<br><b>${S.folha ? 'Nº ' + S.folha : 'Nova'}</b></div>
        <div style="text-align:right">${esc(S.vei.codigo)}<br>${fmtDia(S.dia)}<br>${S.viagens.length} viagem(ns)</div></div>
      <h2>Minhas viagens de hoje</h2>
      ${S.viagens.length ? S.viagens.map((v, i) => `
        <div class="card viagem">
          <span class="n" aria-label="Linha ${v.folha_linha || i + 1}">${v.folha_linha || i + 1}</span>
          <div class="t"><b>${esc(v.origem || '?')} → ${esc(v.destino || '?')}</b>
            <small>Pediu ${v.hora ? v.hora.slice(0, 5) : '--:--'} · Chegou ${v.hora_fim ? v.hora_fim.slice(0, 5) : '--:--'}</small>
            <small>${esc(v.solicitante || 'sem nome')} · ${esc(v.area || 'sem gerência')} ${v.vinculo ? `<span class="tag ${v.vinculo === 'Terceiro' ? 't' : ''}">${esc(v.vinculo)}</span>` : ''}</small></div>
          <button class="btn claro peq" data-ed="${v.id}" aria-label="Editar viagem ${i + 1}">✎</button>
        </div>`).join('') : '<div class="card vazio">Nenhuma viagem registrada hoje.<br>Toque em <b>Nova viagem</b> abaixo.</div>'}
      <div class="duo" style="margin-top:14px">
        <button class="btn claro" id="trocarCarro">🚐 Trocar carro</button>
        <button class="btn claro" id="sair">👤 Trocar motorista</button>
      </div>`;
    document.body.insertAdjacentHTML('beforeend', '<div class="rodape"><button class="btn" id="nova">＋ Nova viagem</button></div>');
    $('#nova').onclick = () => telaViagem();
    $$('[data-ed]').forEach(b => b.onclick = () => telaViagem(S.viagens.find(v => v.id === b.dataset.ed)));
    $('#trocarCarro').onclick = () => { S.vei = null; guarda.gravar('vei', null); telaVeiculo(); };
    $('#sair').onclick = () => { S.mot = S.vei = null; guarda.gravar('mot', null); guarda.gravar('vei', null); telaMotorista(); };
    falarSeLigado(`Folha ${S.folha || 'nova'}. ${S.viagens.length} viagens hoje.`);
  }

  function telaViagem(v) {
    cabecalho();
    const ult = S.viagens[S.viagens.length - 1];
    const ini = v || { origem: ult?.destino || '', area: '', vinculo: ult?.vinculo || '' };
    const campoTxt = (id, rot, val, chips, ph) => `
      <label for="${id}">${rot}</label>
      <div class="campo"><input id="${id}" value="${esc(val || '')}" placeholder="${ph}" autocomplete="off"><button class="mic" type="button" data-mic="${id}" aria-label="Falar">🎤</button></div>
      ${chips.length ? `<div class="chips" data-para="${id}">${chips.map(c => `<button type="button" class="chip">${esc(c)}</button>`).join('')}</div>` : ''}`;
    const campoHora = (id, rot, val) => `
      <label for="${id}">${rot}</label>
      <div class="campo"><input id="${id}" type="time" value="${val ? val.slice(0, 5) : ''}"><button type="button" class="btn peq" data-agora="${id}">⏱ Agora</button></div>`;
    tela.innerHTML = `
      <h2>${v ? `Editar viagem ${v.folha_linha || ''}` : 'Nova viagem'}</h2>
      <div class="card">
        ${campoTxt('origem', '1. De onde saiu? (origem)', ini.origem, S.locais, 'Ex.: Portaria')}
        ${campoTxt('destino', '2. Para onde foi? (destino)', ini.destino, S.locais, 'Ex.: Usina')}
        ${campoHora('hora', '3. Hora que o passageiro pediu o POOL', ini.hora)}
        ${campoHora('hora_fim', '4. Hora que o POOL chegou no passageiro', ini.hora_fim)}
        ${campoTxt('area', '5. Gerência de área', ini.area, S.gerencias, 'Ex.: GEMAN')}
        <label>6. O passageiro é</label>
        <div class="duo" role="radiogroup" aria-label="Hydro ou Terceiro">
          <button type="button" class="chip ${ini.vinculo === 'Hydro' ? 'on' : ''}" data-vin="Hydro" role="radio" aria-checked="${ini.vinculo === 'Hydro'}">HYDRO</button>
          <button type="button" class="chip ${ini.vinculo === 'Terceiro' ? 'on' : ''}" data-vin="Terceiro" role="radio" aria-checked="${ini.vinculo === 'Terceiro'}">TERCEIRO</button>
        </div>
        ${campoTxt('solicitante', '7. Nome do passageiro', ini.solicitante, [], 'Nome completo')}
      </div>
      <button class="btn" id="salvar">✔ Salvar viagem</button>
      <button class="btn claro" id="voltar">← Voltar sem salvar</button>
      ${v ? '<button class="btn perigo" id="apagar">🗑 Apagar esta viagem</button>' : ''}`;
    let vinculo = ini.vinculo || '';
    $$('[data-mic]').forEach(b => microfone(b, $('#' + b.dataset.mic)));
    $$('.chips').forEach(c => c.onclick = e => {
      if (!e.target.classList.contains('chip')) return;
      $('#' + c.dataset.para).value = e.target.textContent; falarSeLigado(e.target.textContent);
    });
    $$('[data-agora]').forEach(b => b.onclick = () => { $('#' + b.dataset.agora).value = agora(); falarSeLigado('Hora ' + agora()); });
    $$('[data-vin]').forEach(b => b.onclick = () => {
      vinculo = b.dataset.vin;
      $$('[data-vin]').forEach(x => { x.classList.toggle('on', x === b); x.setAttribute('aria-checked', x === b); });
      falarSeLigado(vinculo);
    });
    $('#voltar').onclick = telaPrincipal;
    $('#apagar')?.addEventListener('click', async () => {
      if (!confirm('Apagar esta viagem? Não dá para desfazer.')) return;
      const { error } = await sb.from('demandas').delete().eq('id', v.id);
      if (error) return toast('Não foi possível apagar: ' + error.message);
      toast('Viagem apagada.'); telaPrincipal();
    });
    $('#salvar').onclick = async () => {
      const val = id => $('#' + id).value.trim();
      const reg = {
        origem: val('origem') || null, destino: val('destino') || null,
        hora: val('hora') || null, hora_fim: val('hora_fim') || null,
        area: val('area') ? val('area').toUpperCase() : null, vinculo: vinculo || null,
        solicitante: val('solicitante') || null
      };
      if (!reg.origem || !reg.destino) { toast('Preencha a origem e o destino.'); $(reg.origem ? '#destino' : '#origem').focus(); return; }
      const b = $('#salvar'); b.disabled = true; b.textContent = 'Salvando…';
      try {
        if (v) {
          const { error } = await sb.from('demandas').update(reg).eq('id', v.id);
          if (error) throw error;
        } else {
          if (!S.folha) {
            const { data, error } = await sb.rpc('proximos_numeros_folha', { qtd: 1 });
            if (error) throw error;
            S.folha = Number(data[0]);
          }
          const linha = Math.max(0, ...S.viagens.map(x => x.folha_linha || 0)) + 1;
          const { error } = await sb.from('demandas').insert({
            ...reg, data: S.dia, canal: 'POOL Interno', status: 'Concluído', atendimento: 'Atendido', prioridade: 'Normal',
            motorista_id: S.mot.id, veiculo_id: S.vei.id,
            folha_numero: S.folha, folha_linha: linha, origem_registro: 'app'
          });
          if (error) throw error;
        }
        toast(v ? 'Viagem atualizada.' : 'Viagem salva! ✔'); telaPrincipal();
      } catch (e) {
        toast('Não salvou: ' + (e.message || e), 5000); b.disabled = false; b.textContent = '✔ Salvar viagem';
      }
    };
    $('#origem').focus();
  }

  // ---------- início ----------
  (async () => {
    tela.innerHTML = '<div class="vazio">Abrindo…</div>';
    try { await carregarCadastros(); } catch (e) {
      tela.innerHTML = `<div class="aviso">Não consegui conectar: ${esc(e.message || e)}</div><button class="btn" onclick="location.reload()">Tentar de novo</button>`; return;
    }
    if (S.mot && !S.motoristas.some(m => m.id === S.mot.id)) S.mot = null;
    if (S.vei && !S.veiculos.some(v => v.id === S.vei.id)) S.vei = null;
    if (!S.mot) telaMotorista(); else if (!S.vei) telaVeiculo(); else telaPrincipal();
  })();
})();
