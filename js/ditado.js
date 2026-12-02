// Entendimento RÁPIDO do ditado do motorista, feito no próprio celular (sem internet e sem IA).
// Regra combinada com os motoristas: cada pessoa começa com a palavra "passageiro".
//   "Viagem da usina para a oficina, solicitou dez e quinze, cheguei dez e vinte,
//    passageiro João Augusto GEMIN Hydro, passageiro Mário GAINF terceiro"
// Também entende "3 passageiros, todos da GEMIN, todos Hydro" (sem nomes).
(() => {
  'use strict';
  const tira = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const chave = t => tira(t).toUpperCase().replace(/\s+/g, ' ').trim();

  // ---------- sinônimos pré-programados ----------
  const VINCULO = {
    Hydro: ['hydro', 'hidro', 'idro', 'hidrou', 'ridro', 'hydra', 'hidra', 'idra', 'proprio', 'propria', 'efetivo', 'efetiva', 'funcionario hydro'],
    Terceiro: ['terceiro', 'terceira', 'terceiros', 'terceiras', 'terceirizado', 'terceirizada', 'tercerizado', 'terceirisado', 'contratada', 'contratado', 'empreiteira', 'prestador', 'prestadora']
  };
  // como o reconhecimento de voz costuma escrever as siglas e lugares mais comuns
  const SINONIMOS = {
    GAINF: ['gainche', 'gain', 'gaim', 'gainfe', 'gainfi', 'gaimf', 'ganf', 'gaiinf', 'hinf', 'ainf', 'gainfo', 'gay nf'],
    GEMIN: ['gemim', 'gemin', 'gemi', 'jemin', 'gemini', 'gê mim', 'ge mim', 'gemem', 'geme'],
    GEMAN: ['geman', 'gêman', 'jeman', 'gemã', 'gemam', 'ge man'],
    GAPMI: ['gapmi', 'gap mi', 'gapimi', 'gapemi', 'gapmy', 'gap me', 'gaap mi'],
    GAECI: ['gaeci', 'gaesse', 'gaessi', 'ga eci', 'gaece', 'gaexi'],
    GECGA: ['gecga', 'gecega', 'gec ga', 'geca', 'gesga'],
    GALOB: ['galob', 'galobe', 'ga lob'],
    GAOBE: ['gaobe', 'gaob', 'ga obe'],
    GEHSE: ['gehse', 'gerse', 'geh se', 'gehsi'],
    GEMPI: ['gempi', 'gempe', 'gem pi'],
    GAEEM: ['gaeem', 'gaem', 'ga e em'],
    GAGEP: ['gagep', 'gagepe', 'ga gep'],
    GAPEP: ['gapep', 'gapepe'],
    TI: ['ti', 'tê i', 'te i', 'informatica'],
    GAMEA: ['gamea', 'gaméa', 'gamea'],
    GALOG: ['galog', 'galogue', 'ga log'],
    GAMMI: ['gammi', 'gami', 'gamy'],
    GEMMI: ['gemmi', 'gemy'],
    GATIM: ['gatim', 'gatin', 'ga tim'],
    GAMAS: ['gamas', 'gamas'],
    GASDT: ['gasdt', 'gas dt'],
    GAEPI: ['gaepi', 'gaépi'],
    PS1: ['ps1', 'ps 1', 'pe esse um', 'p s 1', 'pss1'],
    PS3: ['ps3', 'ps 3', 'p s 3'],
    CMD: ['cmd', 'ce eme de', 'c m d'],
    USINA: ['usina', 'uzina'],
    OFICINA: ['oficina', 'ofissina'],
    'CANTEIRO CONTRATADAS': ['canteiro das contratadas', 'canteiro contratada', 'canteiro de contratadas'],
    AMBULATORIO: ['ambulatorio', 'enfermaria'],
    REFEITORIO: ['refeitorio', 'restaurante'],
    'GALPAO DE LONA': ['galpao de lona', 'galpao lona'],
    'PORTARIA SECUNDARIA': ['portaria secundaria', 'portaria segundaria', 'portaria 2']
  };

  // gerências pré-definidas (formulário do POOL + planilha 2026), da mais usada para a menos usada
  const GERENCIAS = ['GAINF', 'GAPMI', 'GAMEA', 'GAMMI', 'GALOG', 'GEMAN', 'GAECI', 'GEMIN', 'GECGA', 'GATIM', 'GALOB', 'GAOBE', 'GAMAS',
    'GASDT', 'TI', 'GAEEM', 'GAGEP', 'GAPEP', 'GEHSE', 'GEMPI', 'GAMEL', 'GADEM', 'NHB', 'BABS', 'GAMEM', 'GACGA', 'GEPEM', 'GAINT',
    'GAIMP', 'GETEC', 'GERES', 'GASMO', 'GASIG', 'GALAM', 'GECON', 'GASAD', 'GALAP', 'GAPRE', 'GAEM', 'GAEMI', 'GAGEO', 'GALAD',
    'GALAG', 'GAMEI', 'GAMEN', 'GAMPI', 'GSENG', 'IHS', 'DIMPA', 'CYBER', 'CONFIABILIDADE', 'BATEDOR', 'G.S. MINERODUTO'];
  // como cada letra é falada (para siglas soletradas: "gê a i ene efe")
  const LETRA = { a: 'a', b: 'be', c: 'ce', d: 'de', e: 'e', f: 'efe', g: 'ge', h: 'aga', i: 'i', j: 'jota', k: 'ca', l: 'ele', m: 'eme', n: 'ene', o: 'o', p: 'pe', q: 'que', r: 'erre', s: 'esse', t: 'te', u: 'u', v: 've', w: 'dabliu', x: 'xis', y: 'ipsilon', z: 'ze' };
  // chave sonora própria para siglas (gemim = gemin, jemin = gemin, gainfe = gainf, gaesse = gaes…)
  const somSigla = t => tira(t).replace(/[^a-z0-9]/g, '').replace(/^j/, 'g').replace(/gu([ei])/g, 'g$1').replace(/c([ei])/g, 's$1')
    .replace(/ss/g, 's').replace(/ç/g, 's').replace(/[kq]u?/g, 'c').replace(/y/g, 'i').replace(/ph/g, 'f').replace(/h/g, '')
    .replace(/m\b|m$/g, 'n').replace(/(.)\1+/g, '$1').replace(/^(.{3,}[bcdfgjlmnprstvxz])[ei]$/, '$1');
  const esqueleto = t => somSigla(t).replace(/(?!^)[aeiou]/g, '');
  const VARIANTES = new Map();
  function variantes(sigla) {
    if (VARIANTES.has(sigla)) return VARIANTES.get(sigla);
    const w = tira(sigla).replace(/[^a-z0-9]/g, '');
    const vs = new Set([w, w + 'e', w + 'i', w.split('').map(l => LETRA[l] || l).join(''), (LETRA[w[0]] || w[0]) + w.slice(1), w.slice(0, 2) + w.slice(2).split('').map(l => LETRA[l] || l).join('')]);
    (SINONIMOS[sigla] || []).forEach(x => vs.add(x));
    const out = [...vs].map(somSigla); VARIANTES.set(sigla, out); return out;
  }
  // tenta reconhecer uma gerência em 1 a 4 palavras faladas
  function casarGerencia(falado, extras = [], exato = false) {
    const f = somSigla(falado); if (f.length < 2) return null;
    const lista = [...new Set([...GERENCIAS, ...extras.map(x => String(x).toUpperCase())])];
    let melhor = null, nota = 0;
    lista.forEach((g, ordem) => {
      for (const v of variantes(g)) {
        let n = v === f ? 1 : 1 - dist(f, v) / Math.max(f.length, v.length);
        if (n < 1 && esqueleto(g).length >= 3 && esqueleto(falado) === esqueleto(g) && f[0] === v[0]) n = Math.max(n, 0.8);
        n -= ordem * 0.0005; // empate: a mais usada
        if (n > nota) { nota = n; melhor = g; }
      }
    });
    return nota >= (exato || f.length <= 3 ? 0.97 : 0.78) ? melhor : null;
  }

  // ---------- números falados ----------
  const NUM = {
    zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9,
    dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezasseis: 16,
    dezessete: 17, dezoito: 18, dezenove: 19, vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, meia: 30
  };
  function numerosEmDigitos(t) {
    t = t.replace(/\bmeio[ -]dia\b/g, '12').replace(/\bmeia[ -]noite\b/g, '0');
    const tk = t.split(/\s+/), out = [];
    for (let i = 0; i < tk.length; i++) {
      const w = tk[i];
      if (w in NUM && !(w === 'meia' && out[out.length - 1] !== 'e')) {
        let v = NUM[w];
        // "vinte e cinco" -> 25
        if (v >= 20 && v % 10 === 0 && tk[i + 1] === 'e' && tk[i + 2] in NUM && NUM[tk[i + 2]] < 10) { v += NUM[tk[i + 2]]; i += 2; }
        out.push(String(v));
      } else out.push(w);
    }
    return out.join(' ');
  }
  const hhmm = (h, m) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  function lerHora(trecho, agora) {
    if (/\bagora\b/.test(trecho)) return agora;
    const ha = trecho.match(/\bha (\d{1,3}) minutos?/);
    if (ha && agora) { const [h, m] = agora.split(':').map(Number); const t = (h * 60 + m - +ha[1] + 1440) % 1440; return hhmm(Math.floor(t / 60), t % 60); }
    const m = trecho.match(/\b(\d{1,2})(?:\s*(?::|h|horas?)\s*|\s+e\s+|\s+)?(\d{1,2})?\b/);
    if (!m) return null;
    let h = +m[1], mi = m[2] != null ? +m[2] : 0;
    if (/\b(da tarde|da noite)\b/.test(trecho) && h < 12) h += 12;
    if (h > 23 || mi > 59) return null;
    return hhmm(h, mi);
  }

  // ---------- comparação parecida ----------
  const som = t => tira(t).replace(/[^a-z0-9 ]/g, ' ').replace(/ch/g, 'x').replace(/sh/g, 'x').replace(/qu/g, 'k').replace(/[cq]/g, 'k')
    .replace(/[zç]/g, 's').replace(/ph/g, 'f').replace(/w/g, 'v').replace(/y/g, 'i').replace(/h/g, '').replace(/(.)\1+/g, '$1').replace(/\s+/g, '').trim();
  function dist(a, b) {
    const m = a.length, n = b.length; if (!m || !n) return Math.max(m, n);
    let p = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) { const c = [i]; for (let j = 1; j <= n; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; }
    return p[n];
  }
  // procura o item da lista (ou um sinônimo) mais parecido com o que foi falado
  function casar(falado, lista, minimo = 0.72) {
    const f = som(falado); if (!f) return null;
    const porChave = new Map(); lista.forEach(x => { if (!porChave.has(chave(x))) porChave.set(chave(x), x); }); // o mais usado primeiro
    for (const [oficial, sins] of Object.entries(SINONIMOS)) {
      if (sins.some(s => som(s) === f) || som(oficial) === f) return porChave.get(oficial) || oficial;
    }
    let melhor = null, nota = 0;
    lista.forEach(x => {
      const k = som(x); if (!k) return;
      const n = 1 - dist(f, k) / Math.max(f.length, k.length);
      if (n > nota) { nota = n; melhor = x; }
    });
    return nota >= minimo ? melhor : null;
  }

  const PALAVRA_VIN = new Map(Object.entries(VINCULO).flatMap(([v, ws]) => ws.map(w => [tira(w), v])));
  const VAZIAS = new Set(['e', 'da', 'do', 'de', 'das', 'dos', 'a', 'o', 'ao', 'na', 'no', 'eh', 'é', 'ele', 'ela', 'empresa', 'gerencia', 'area', 'nome', 'chamado', 'chamada', 'que', 'tambem', 'todos', 'todas', 'sao', 'sendo', 'vinculo', 'funcionario', 'funcionaria', 'senhor', 'senhora', 'seu', 'dona', 'com']);
  const capitaliza = w => w ? w[0].toUpperCase() + w.slice(1) : w;

  function interpretar(texto, { locais = [], gerencias = [], agora = '' } = {}) {
    const duvidas = [];
    const acento = new Map(String(texto || '').toLowerCase().split(/[\s.,;!?]+/).filter(Boolean).map(w => [tira(w), w]));
    let t = ' ' + numerosEmDigitos(tira(texto).replace(/[.,;!?]/g, ' ').replace(/\s+/g, ' ').trim()) + ' ';

    // horários: "solicitou/pediu/chamou ... HH MM" e "cheguei/chegou/peguei ... HH MM"
    const PARA = '(?=\\s(?:\\d+ passageir[oa]s|solicit\\w*|pediu|pedido|chamou|chamad\\w*|cheg\\w*|peguei|busquei|passageir\\w*|todos|todas|da|de|do|para|pra)\\b|\\s*$)';
    let hora = null, hora_fim = null;
    t = t.replace(new RegExp('\\b(?:solicit\\w*|pediu|pedido|chamou|chamad\\w*)\\b(?:\\s+(?:o pool|as|a|às|por volta das))*\\s+(.*?(?:\\s+da (?:tarde|noite|manha))?)' + PARA), (all, x) => { hora = lerHora(x, agora); return hora ? ' ' : all; });
    t = t.replace(new RegExp('\\b(?:cheguei|chegou|chegamos|cheguei no passageiro|peguei|busquei)\\b(?:\\s+(?:no passageiro|nele|nela|neles|as|a|às|la|por volta das))*\\s+(.*?(?:\\s+da (?:tarde|noite|manha))?)' + PARA), (all, x) => { hora_fim = lerHora(x, agora); return hora_fim ? ' ' : all; });

    // "duas e quarenta" sem dizer "da tarde": ajusta pelo horário atual e pela outra hora
    const ajusta = (h, ref) => {
      if (!h) return h; let [H, M] = h.split(':').map(Number);
      const [R] = (ref || '').split(':').map(Number);
      if (H >= 1 && H <= 6 && R >= 12) H += 12;
      return hhmm(H, M);
    };
    hora = ajusta(hora, agora); hora_fim = ajusta(hora_fim, hora || agora);
    if (hora && hora_fim && hora_fim < hora && +hora_fim.slice(0, 2) + 12 < 24 && hora_fim.slice(0, 2) < 12) hora_fim = hhmm(+hora_fim.slice(0, 2) + 12, +hora_fim.slice(3));

    // rota: "da X para Y" / "saindo de X indo para Y" / "origem X destino Y"
    let origem = null, destino = null;
    const rota = t.match(/\b(?:origem|saindo d[aeo]|sai d[aeo]|saiu d[aeo]|viagem d[aeo]|d[aeo])\s+(.+?)\s+(?:para|pra|pro|ate|destino|indo para|indo pra|com destino a)\s+(?:a |o |ao |à )?(.+?)(?=\s(?:\d+ passageir\w*|passageir\w*|todos|todas|solicit\w*|cheg\w*)\b|\s*$)/);
    if (rota) {
      const lim = s => s.replace(/^(?:a|o|ao)\s+/, '').trim();
      const o = lim(rota[1]), d = lim(rota[2]);
      origem = casar(o, locais) || o.toUpperCase(); destino = casar(d, locais) || d.toUpperCase();
      if (!casar(o, locais)) duvidas.push('origem');
      if (!casar(d, locais)) duvidas.push('destino');
      t = t.replace(rota[0], ' ');
    }

    // passageiros
    const tk = t.split(/\s+/).filter(Boolean);
    const blocos = []; let qtd = null, fora = [];
    let atual = null;
    for (let i = 0; i < tk.length; i++) {
      const w = tk[i];
      if (/^passageir/.test(w)) {
        if (/s$/.test(w) && /^\d+$/.test(tk[i - 1] || '')) { qtd = +tk[i - 1]; fora.pop(); atual = null; continue; }
        atual = []; blocos.push(atual); continue;
      }
      (atual || fora).push(w);
    }
    // informação dita para todos: "todos da GEMIN", "todos hydro"
    const lerInfo = (palavras, ehPassageiro) => {
      let vinculo = null, gerencia = null; const nome = [];
      const ws = palavras.slice();
      // letras soletradas "g a i n f" -> "gainf"
      for (let i = 0; i < ws.length; i++) {
        if (ws[i].length === 1 && /[a-z]/.test(ws[i]) && ws[i + 1]?.length === 1) {
          let j = i, s = ''; while (ws[j]?.length === 1 && /[a-z]/.test(ws[j])) s += ws[j++];
          if (s.length >= 3) ws.splice(i, j - i, s);
        }
      }
      for (let i = 0; i < ws.length; i++) {
        const w = ws[i], dois = w + ' ' + (ws[i + 1] || '');
        if (PALAVRA_VIN.has(w)) { vinculo = PALAVRA_VIN.get(w); continue; }
        if (w === 'empresa' && PALAVRA_VIN.has(ws[i + 1])) continue;
        if (!gerencia) {
          // janelas de 3, 2 e 1 palavras: "gê a infe", "ga inf", "gainf"
          let achou = null, n = 0;
          for (const k of [3, 2, 1]) {
            const jan = ws.slice(i, i + k); if (jan.length < k || jan.some(x => PALAVRA_VIN.has(x) || (VAZIAS.has(x) && x.length > 1))) continue;
            const ger = casarGerencia(jan.join(' '), gerencias, ehPassageiro && i === 0); // 1ª palavra depois de "passageiro" costuma ser nome
            if (ger && (k > 1 || /^[gjt]/.test(w) || ws[i - 1] === 'gerencia' || w.length >= 4 && ger.length <= 5 && SINONIMOS[ger]?.some(x => somSigla(x) === somSigla(w)))) { achou = ger; n = k; break; }
          }
          if (achou) { gerencia = achou; i += n - 1; continue; }
          if (ws[i - 1] === 'gerencia') { gerencia = w.toUpperCase(); duvidas.push('gerencia'); continue; }
        }
        if (['da', 'das', 'de', 'do', 'dos'].includes(w) && nome.length) { nome.push(w); continue; } // "Maria das Dores"
        if (VAZIAS.has(w) || /^\d+$/.test(w)) continue;
        nome.push(capitaliza(acento.get(w) || w));
      }
      while (nome.length && /^d[aeo]s?$/.test(nome[nome.length - 1])) nome.pop();
      return { vinculo, gerencia, nome: nome.join(' ') };
    };
    const geral = lerInfo(fora);
    let passageiros = blocos.map(b => { const x = lerInfo(b, true); return { nome: x.nome || null, gerencia: x.gerencia || geral.gerencia || null, vinculo: x.vinculo || geral.vinculo || null }; });
    if (!passageiros.length) passageiros = Array.from({ length: qtd || 1 }, () => ({ nome: null, gerencia: geral.gerencia, vinculo: geral.vinculo }));
    else if (qtd && qtd > passageiros.length) for (let i = passageiros.length; i < qtd; i++) passageiros.push({ nome: null, gerencia: geral.gerencia, vinculo: geral.vinculo });

    if (!origem) duvidas.push('origem');
    if (!destino) duvidas.push('destino');
    if (!hora) duvidas.push('hora_solicitada');
    if (!hora_fim) duvidas.push('hora_chegada');
    if (passageiros.some(p => !p.gerencia)) duvidas.push('gerencia');
    if (passageiros.some(p => !p.vinculo)) duvidas.push('vinculo');
    const resumo = `${origem || '?'} → ${destino || '?'} · solicitou ${hora || '--:--'} · POOL chegou ${hora_fim || '--:--'} · ${passageiros.length} passageiro(s)`;
    return { origem, destino, hora_solicitada: hora, hora_chegada: hora_fim, passageiros, duvidas: [...new Set(duvidas)], resumo };
  }

  // locais cadastrados com cerca: nome oficial + sinônimos entram no entendimento do ditado
  function registrarLocais(lista) { (lista || []).forEach(c => { if (!c?.nome) return; SINONIMOS[c.nome] = [...new Set([...(SINONIMOS[c.nome] || []), ...(c.sinonimos || [])])]; }); }
  window.Ditado = { registrarLocais, interpretar, casar, casarGerencia, SINONIMOS, VINCULO, GERENCIAS };
})();
