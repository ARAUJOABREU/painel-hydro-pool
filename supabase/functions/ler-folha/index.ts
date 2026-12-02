// Edge Function "ler-folha": lê a folha "Controle de Viagem Serviço POOL" (PDF ou foto)
// e grava as linhas em public.folhas.conteudo para conferência no painel.
//
// Leitura GRATUITA com Google Gemini (plano gratuito do Google AI Studio):
//   segredo GEMINI_API_KEY  (Supabase → Edge Functions → Secrets)
//   opcional GEMINI_MODEL   (padrão: gemini-3.8-flash; tenta outros modelos gratuitos se faltar cota)
// Alternativa paga: segredo ANTHROPIC_API_KEY (usado só se não houver GEMINI_API_KEY).
//
// Folhas com muitas páginas: a função lê página por página e, se o tempo estiver acabando,
// chama a si mesma para continuar de onde parou (o plano gratuito limita o tempo de execução).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { encodeBase64 } from "jsr:@std/encoding@1/base64";
import { PDFDocument } from "https://esm.sh/pdf-lib@1.17.1";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const MAX_PAGINAS = 30;
const TEMPO_MAX_MS = 95_000;  // depois disso, continua numa nova execução
const LIMITE_EXEC_MS = 135_000; // o plano gratuito encerra a função perto de 150 s
const URL_SB = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY") || "";
const GEMINI = Deno.env.get("GEMINI_API_KEY");
const ANTHROPIC = Deno.env.get("ANTHROPIC_API_KEY");
const sb = createClient(URL_SB, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const espera = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

// ---------- formato da resposta ----------
const CAMPOS = ["linha", "motorista", "origem", "destino", "hora_solicitada", "hora_chegada", "gerencia", "vinculo", "nome_cliente", "duvidas"];
const S = (d: string) => ({ type: "STRING", nullable: true, description: d });
const ESQUEMA_GEMINI = {
  type: "OBJECT",
  properties: {
    data: S("Data do cabeçalho DD/MM/AAAA, ou null"),
    numero_carro: S("Número do carro do cabeçalho, ou null"),
    linhas: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          linha: { type: "INTEGER", description: "Número impresso da linha (1 a 28)" },
          motorista: S("Motorista"),
          origem: S("Parte da ROTA antes do X"),
          destino: S("Parte da ROTA depois do X"),
          hora_solicitada: S("Horário que o passageiro solicitou o POOL, HH:MM"),
          hora_chegada: S("Horário que o POOL chegou até o passageiro, HH:MM"),
          gerencia: S("Gerência de área"),
          vinculo: S("Hydro ou Terceiro"),
          nome_cliente: S("Nome do cliente/passageiro"),
          duvidas: { type: "ARRAY", items: { type: "STRING" }, description: "Campos com leitura incerta" },
        },
        required: CAMPOS,
      },
    },
  },
  required: ["data", "numero_carro", "linhas"],
};
const FERRAMENTA_CLAUDE = {
  name: "registrar_pagina",
  description: "Registra os dados transcritos de UMA página da folha.",
  input_schema: {
    type: "object",
    properties: {
      data: { type: ["string", "null"] }, numero_carro: { type: ["string", "null"] },
      linhas: {
        type: "array", items: {
          type: "object",
          properties: Object.fromEntries(CAMPOS.map((c) => [c, c === "linha" ? { type: "integer" } : c === "duvidas" ? { type: "array", items: { type: "string" } } : { type: ["string", "null"] }])),
          required: CAMPOS,
        },
      },
    },
    required: ["data", "numero_carro", "linhas"],
  },
};

async function contexto() {
  const [m, v, d] = await Promise.all([
    sb.from("motoristas").select("nome").eq("ativo", true),
    sb.from("veiculos").select("codigo").eq("ativo", true),
    sb.from("demandas").select("origem,destino,area,gerencia").eq("canal", "POOL Interno").order("data", { ascending: false }).limit(3000),
  ]);
  const conta = (vals: (string | null)[]) => {
    const c = new Map<string, number>();
    vals.filter(Boolean).forEach((x) => c.set(x!, (c.get(x!) || 0) + 1));
    return [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, 120).map((x) => x[0]);
  };
  const dem = d.data || [];
  return {
    motoristas: (m.data || []).map((x) => x.nome),
    veiculos: (v.data || []).map((x) => x.codigo),
    gerencias: conta(dem.flatMap((x) => [x.area, x.gerencia])),
    locais: conta(dem.flatMap((x) => [x.origem, x.destino])),
  };
}

function instrucoes(ctx: Awaited<ReturnType<typeof contexto>>) {
  return `Esta é uma página digitalizada da folha manuscrita "CONTROLE DE VIAGEM SERVIÇO POOL" (Araújo Abreu, Paragominas/MPSA).
Cabeçalho: DATA e NÚMERO DO CARRO. Tabela "ROTAS INTERNAS" com linhas numeradas de 1 a 28 e as colunas:
MOTORISTA | ROTA (origem X destino) | HORÁRIO QUE O PASSAGEIRO SOLICITOU O POOL | HORÁRIO QUE O POOL CHEGOU ATÉ O PASSAGEIRO | GERÊNCIA DE ÁREA | HYDRO | TERCEIROS | NOME DO CLIENTE | ASSINATURA DO CLIENTE.

Data de hoje: ${new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}. As folhas são recentes: se o ano da DATA estiver ilegível ou parecer antigo, use o ano atual.

Transcreva fielmente cada linha preenchida. Regras:
- Ignore a coluna ASSINATURA e as linhas totalmente vazias.
- MOTORISTA: é comum o nome estar escrito só na 1ª linha, com um traço, seta ou linha vertical descendo pelas linhas seguintes. Nesse caso repita o mesmo motorista em TODAS as linhas preenchidas abaixo. Se houver outro nome mais abaixo, use esse novo nome a partir dali.
- Se houver aspas, "idem" (") ou traço vertical em qualquer coluna, copie o valor da linha de cima.
- Horários em HH:MM (24h). Se só houver a hora, use :00.
- HYDRO e TERCEIROS são duas colunas estreitas logo depois de GERÊNCIA DE ÁREA (a da esquerda é HYDRO, a da direita é TERCEIROS). Um "x", "✓", bolinha ou risco numa delas define o vínculo: vinculo = "Hydro" ou "Terceiro". Se a marca for um traço vertical atravessando várias linhas, aplique a todas essas linhas. Só use null se as duas estiverem realmente vazias.
- NÚMERO DO CARRO pode ter mais de um carro (ex.: "RESERVA 002 / POOL 004"): transcreva como está.
- Quando a escrita corresponder claramente a um nome destas listas, use a grafia da lista; se não corresponder, transcreva como está escrito e coloque o nome do campo em "duvidas".
- Coloque em "duvidas" todo campo que você não conseguiu ler com segurança (use os nomes: ${CAMPOS.slice(1, -1).join(", ")}).
- Não invente dados: campo em branco = null.

Responda somente com JSON: {"data": "DD/MM/AAAA"|null, "numero_carro": string|null, "linhas": [{"linha": n, "motorista": ..., "origem": ..., "destino": ..., "hora_solicitada": ..., "hora_chegada": ..., "gerencia": ..., "vinculo": ..., "nome_cliente": ..., "duvidas": [...]}]}

Motoristas cadastrados: ${ctx.motoristas.join("; ")}
Veículos: ${ctx.veiculos.join("; ")}
Gerências mais usadas: ${ctx.gerencias.join("; ")}
Locais mais usados: ${ctx.locais.join("; ")}`;
}

// ---------- Google Gemini (gratuito) ----------
// Cada modelo gratuito tem sua própria cota por minuto. Quando um está ocupado (503) ou sem cota (429),
// a leitura passa para o próximo modelo na hora, em vez de insistir no mesmo.
const MODELOS = [...new Set([Deno.env.get("GEMINI_MODEL"), "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.5-flash"].filter(Boolean))] as string[];
const semCotaHoje = new Set<string>();
async function lerGemini(b64: string, mime: string, texto: string, t0: number, nota: (m: string) => Promise<void>) {
  let ultimo = "", rodada = 0;
  const fila = [...MODELOS, ...MODELOS, ...MODELOS];
  for (const modelo of fila) {
    rodada++;
    if (semCotaHoje.has(modelo)) continue;
    const resta = LIMITE_EXEC_MS - (Date.now() - t0);
    if (resta < 15_000) throw new Error("TEMPO: " + (ultimo || "a leitura demorou demais"));
    for (const comEsquema of [true, false]) {
      let r: Response;
      try {
        r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
          signal: AbortSignal.timeout(Math.min(90_000, resta - 10_000)),
          method: "POST",
          headers: { "x-goog-api-key": GEMINI!, "content-type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ inline_data: { mime_type: mime, data: b64 } }, { text: texto }] }],
            generationConfig: { temperature: 0, responseMimeType: "application/json", ...(comEsquema ? { responseSchema: ESQUEMA_GEMINI } : {}) },
          }),
        });
      } catch (e) {
        ultimo = `Gemini (${modelo}) não respondeu a tempo`;
        console.log(ultimo, String(e)); await nota(ultimo); break;
      }
      const corpo = await r.text();
      if (r.ok) {
        try {
          const j = JSON.parse(corpo);
          const txt = (j.candidates?.[0]?.content?.parts || []).map((p: { text?: string }) => p.text || "").join("");
          return JSON.parse(txt.replace(/^```(?:json)?\s*|\s*```$/g, ""));
        } catch (_) { ultimo = `Resposta do ${modelo} em formato inesperado.`; break; }
      }
      console.log(`Gemini ${modelo} ${r.status}: ${corpo.slice(0, 300)}`);
      ultimo = `Gemini ${r.status} (${modelo})`;
      if (r.status === 400 && /API key|API_KEY_INVALID|api key not valid/i.test(corpo)) throw new Error("A chave GEMINI_API_KEY não é válida. Confira se copiou a chave certa do Google AI Studio.");
      if (r.status === 401 || r.status === 403) throw new Error("Chave GEMINI_API_KEY inválida ou sem permissão.");
      if (r.status === 400 && comEsquema) continue;                       // tenta o mesmo modelo sem esquema
      if (r.status === 404) semCotaHoje.add(modelo);                       // modelo não existe/indisponível
      if (r.status === 429 && /per day|PerDay|RPD/i.test(corpo)) semCotaHoje.add(modelo);
      await nota(`${modelo} ${r.status === 503 ? "ocupado" : r.status === 429 ? "sem cota no momento" : "erro " + r.status}, tentando outro modelo…`);
      break;
    }
    // depois de passar por todos os modelos sem sucesso, espera um pouco antes da próxima rodada
    if (rodada % MODELOS.length === 0) {
      const ms = 20_000;
      if (Date.now() - t0 + ms > LIMITE_EXEC_MS - 20_000) throw new Error("TEMPO: modelos do Gemini ocupados");
      await espera(ms);
    } else await espera(1500);
  }
  if (MODELOS.every((m) => semCotaHoje.has(m))) throw new Error("O limite gratuito diário do Gemini acabou. Tente de novo amanhã.");
  throw new Error("TEMPO: " + ultimo);
}

// ---------- Claude (pago, opcional) ----------
async function lerClaude(b64: string, mime: string, texto: string) {
  const bloco = mime === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: mime, data: b64 } }
    : { type: "image", source: { type: "base64", media_type: mime, data: b64 } };
  let ultimo = "";
  for (let t = 1; t <= 3; t++) {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "x-api-key": ANTHROPIC!, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: Deno.env.get("ANTHROPIC_MODEL") || "claude-sonnet-5-5", max_tokens: 8000,
        tools: [FERRAMENTA_CLAUDE], tool_choice: { type: "tool", name: FERRAMENTA_CLAUDE.name },
        messages: [{ role: "user", content: [bloco, { type: "text", text: texto }] }],
      }),
    });
    if (r.ok) {
      const uso = (await r.json()).content?.find((c: { type: string }) => c.type === "tool_use");
      if (uso?.input) return uso.input;
      ultimo = "A leitura não retornou dados.";
    } else {
      ultimo = `Claude API ${r.status}: ${(await r.text()).slice(0, 250)}`;
      if ([400, 401, 403].includes(r.status)) break;
    }
    await espera(1500 * t);
  }
  throw new Error(ultimo);
}

const lerPagina = (b64: string, mime: string, texto: string, t0: number, nota: (m: string) => Promise<void>) =>
  GEMINI ? lerGemini(b64, mime, texto, t0, nota) : lerClaude(b64, mime, texto);

async function continuar(folhaId: string, i: number) {
  await fetch(`${URL_SB}/functions/v1/ler-folha`, {
    method: "POST",
    headers: { "content-type": "application/json", apikey: ANON, authorization: `Bearer ${ANON}` },
    body: JSON.stringify({ folha_id: folhaId, inicio: i, continua: true }),
  });
}

// ---------- processamento ----------
async function processar(folhaId: string, inicio: number, t0: number) {
  try {
    const { data: folha, error } = await sb.from("folhas").select("*").eq("id", folhaId).single();
    if (error || !folha) throw new Error("Folha não encontrada.");
    const arq = await sb.storage.from("folhas").download(folha.arquivo_path);
    if (arq.error) throw new Error("Não foi possível abrir o arquivo: " + arq.error.message);
    const bytes = new Uint8Array(await arq.data.arrayBuffer());
    const mime = folha.tipo_arquivo || (folha.arquivo_path.endsWith(".pdf") ? "application/pdf" : "image/jpeg");

    let total = 1;
    let doc: PDFDocument | null = null;
    if (mime === "application/pdf") {
      doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      total = doc.getPageCount();
      if (total > MAX_PAGINAS) throw new Error(`O PDF tem ${total} páginas; envie no máximo ${MAX_PAGINAS} por vez.`);
    }
    const paginas: unknown[] = inicio > 0 ? (folha.conteudo?.paginas || []).slice(0, inicio) : [];
    await sb.from("folhas").update({ paginas: total, conteudo: { paginas } }).eq("id", folhaId);
    const texto = instrucoes(await contexto());

    for (let i = inicio; i < total; i++) {
      if (i > inicio && Date.now() - t0 > TEMPO_MAX_MS) { await continuar(folhaId, i); return; } // continua numa nova execução
      let b64: string;
      if (doc) {
        const um = await PDFDocument.create();
        const [p] = await um.copyPages(doc, [i]);
        um.addPage(p);
        b64 = encodeBase64(await um.save());
      } else b64 = encodeBase64(bytes);
      const nota = async (m: string) => { await sb.from("folhas").update({ erro: `Página ${i + 1}: ${m}` }).eq("id", folhaId); };
      let r;
      try { r = await lerPagina(b64, mime, texto, t0, nota); }
      catch (e) {
        const msg = String((e as Error)?.message || e);
        // estourou o tempo esperando o Gemini: tenta a mesma página numa nova execução (até 5 vezes)
        const tentativas = (folha.conteudo?.tentativas?.[i] || 0) + 1;
        if (msg.startsWith("TEMPO") && tentativas <= 5) {
          await sb.from("folhas").update({ erro: `Página ${i + 1}: aguardando o Gemini (tentativa ${tentativas}/5)…`, conteudo: { paginas, tentativas: { [i]: tentativas } } }).eq("id", folhaId);
          await espera(3_000);
          await continuar(folhaId, i);
          return;
        }
        throw new Error(`Página ${i + 1}: ${msg.replace(/^TEMPO: /, "")}`);
      }
      paginas.push({ pagina: i + 1, data: r.data ?? null, numero_carro: r.numero_carro ?? null, linhas: Array.isArray(r.linhas) ? r.linhas : [] });
      await sb.from("folhas").update({ conteudo: { paginas }, erro: null }).eq("id", folhaId); // progresso
    }
    await sb.from("folhas").update({ status: "Em revisão", erro: null, conteudo: { paginas } }).eq("id", folhaId);
  } catch (e) {
    await sb.from("folhas").update({ status: "Erro", erro: String((e as Error)?.message || e).slice(0, 500) }).eq("id", folhaId);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Use POST" }, 405);
  if (!GEMINI && !ANTHROPIC) {
    return json({ erro: "Falta configurar a chave GEMINI_API_KEY no Supabase (Edge Functions → Secrets)." }, 500);
  }
  let corpo: { folha_id?: string; inicio?: number; continua?: boolean } = {};
  try { corpo = await req.json(); } catch { /* corpo inválido */ }
  const folhaId = corpo.folha_id || "";
  const inicio = Math.max(0, Number(corpo.inicio) || 0);
  if (!folhaId) return json({ erro: "Informe folha_id." }, 400);
  const { data: folha, error: eF } = await sb.from("folhas").select("id,status,updated_at").eq("id", folhaId).single();
  if (eF) console.log("erro ao buscar folha:", eF.message);
  if (!folha) return json({ erro: "Folha não encontrada." }, 404);
  if (!corpo.continua) {
    const parada = Date.now() - new Date(folha.updated_at).getTime() > 3 * 60_000;
    if (folha.status === "Lendo" && !parada) return json({ ok: true, status: "Lendo" }, 202);
    await sb.from("folhas").update({ status: "Lendo", erro: null, conteudo: null }).eq("id", folhaId);
  } else if (folha.status !== "Lendo") {
    return json({ ok: false, status: folha.status }, 409);
  }
  EdgeRuntime.waitUntil(processar(folhaId, inicio, Date.now()));
  return json({ ok: true, status: "Lendo" }, 202);
});
