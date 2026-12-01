// Edge Function "ler-folha": lê a folha "Controle de Viagem Serviço POOL" (PDF ou foto)
// com o Claude e grava as linhas em public.folhas.conteudo para revisão no painel.
//
// Segredo necessário (Supabase → Edge Functions → Secrets): ANTHROPIC_API_KEY
// Opcional: ANTHROPIC_MODEL (padrão: claude-sonnet-5-5)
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
const PARALELO = 3;

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const FERRAMENTA = {
  name: "registrar_pagina",
  description: "Registra os dados transcritos de UMA página da folha Controle de Viagem Serviço POOL.",
  input_schema: {
    type: "object",
    properties: {
      data: { type: ["string", "null"], description: "Data do cabeçalho no formato DD/MM/AAAA; null se ilegível ou vazia" },
      numero_carro: { type: ["string", "null"], description: "Número do carro do cabeçalho, como escrito (ex.: POOL 002); null se vazio" },
      linhas: {
        type: "array",
        description: "Somente as linhas numeradas que têm algo escrito (ignore linhas totalmente vazias).",
        items: {
          type: "object",
          properties: {
            linha: { type: "integer", description: "Número impresso da linha (1 a 28)" },
            motorista: { type: ["string", "null"] },
            origem: { type: ["string", "null"], description: "Parte da ROTA antes do X" },
            destino: { type: ["string", "null"], description: "Parte da ROTA depois do X" },
            hora_solicitada: { type: ["string", "null"], description: "Horário que o passageiro solicitou o POOL, HH:MM (24h)" },
            hora_chegada: { type: ["string", "null"], description: "Horário que o POOL chegou até o passageiro, HH:MM (24h)" },
            gerencia: { type: ["string", "null"], description: "Gerência de área (sigla, ex.: GAINF)" },
            vinculo: { type: ["string", "null"], enum: ["Hydro", "Terceiro", null], description: "Hydro se marcada a coluna HYDRO; Terceiro se marcada TERCEIROS" },
            nome_cliente: { type: ["string", "null"], description: "Nome do cliente/passageiro" },
            duvidas: {
              type: "array", items: { type: "string" },
              description: "Nomes dos campos desta linha com leitura incerta (ex.: [\"nome_cliente\",\"hora_chegada\"])",
            },
          },
          required: ["linha", "motorista", "origem", "destino", "hora_solicitada", "hora_chegada", "gerencia", "vinculo", "nome_cliente", "duvidas"],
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

function prompt(ctx: Awaited<ReturnType<typeof contexto>>) {
  return `Esta é uma página digitalizada da folha manuscrita "CONTROLE DE VIAGEM SERVIÇO POOL" (Araújo Abreu, Paragominas/MPSA).
Cabeçalho: DATA e NÚMERO DO CARRO. Tabela "ROTAS INTERNAS" com linhas numeradas de 1 a 28 e as colunas:
MOTORISTA | ROTA (origem X destino) | HORÁRIO QUE O PASSAGEIRO SOLICITOU O POOL | HORÁRIO QUE O POOL CHEGOU ATÉ O PASSAGEIRO | GERÊNCIA DE ÁREA | HYDRO | TERCEIROS | NOME DO CLIENTE | ASSINATURA DO CLIENTE.

Transcreva fielmente cada linha preenchida e chame a ferramenta registrar_pagina.
Regras:
- Ignore a coluna ASSINATURA e as linhas vazias.
- Se a mesma informação estiver repetida com aspas ou "idem" ("), copie o valor da linha de cima.
- Horários em HH:MM (24h). Se só houver a hora, use :00.
- Quando a escrita corresponder claramente a um nome destas listas, use a grafia da lista; se não corresponder, transcreva como está escrito e marque o campo em "duvidas".
- Marque em "duvidas" todo campo que você não conseguiu ler com segurança.
- Não invente dados: campo em branco = null.

Motoristas cadastrados: ${ctx.motoristas.join("; ")}
Veículos: ${ctx.veiculos.join("; ")}
Gerências mais usadas: ${ctx.gerencias.join("; ")}
Locais mais usados: ${ctx.locais.join("; ")}`;
}

async function lerPagina(b64: string, mime: string, texto: string) {
  const bloco = mime === "application/pdf"
    ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: b64 } }
    : { type: "image", source: { type: "base64", media_type: mime, data: b64 } };
  let ultimoErro = "";
  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: Deno.env.get("ANTHROPIC_MODEL") || "claude-sonnet-5-5",
        max_tokens: 8000,
        tools: [FERRAMENTA],
        tool_choice: { type: "tool", name: FERRAMENTA.name },
        messages: [{ role: "user", content: [bloco, { type: "text", text: texto }] }],
      }),
    });
    if (r.ok) {
      const resp = await r.json();
      const uso = resp.content?.find((c: { type: string }) => c.type === "tool_use");
      if (uso?.input) return uso.input;
      ultimoErro = "A leitura não retornou dados.";
    } else {
      ultimoErro = `Claude API ${r.status}: ${(await r.text()).slice(0, 300)}`;
      if (r.status === 401 || r.status === 400 || r.status === 403) break;
    }
    await new Promise((ok) => setTimeout(ok, 1500 * tentativa));
  }
  throw new Error(ultimoErro);
}

async function processar(folhaId: string) {
  try {
    const { data: folha, error } = await sb.from("folhas").select("*").eq("id", folhaId).single();
    if (error || !folha) throw new Error("Folha não encontrada.");
    const arq = await sb.storage.from("folhas").download(folha.arquivo_path);
    if (arq.error) throw new Error("Não foi possível abrir o arquivo: " + arq.error.message);
    const bytes = new Uint8Array(await arq.data.arrayBuffer());
    const mime = folha.tipo_arquivo || (folha.arquivo_path.endsWith(".pdf") ? "application/pdf" : "image/jpeg");

    // separa o PDF em páginas (cada página é lida separadamente: mais rápido e preciso)
    const partes: string[] = [];
    if (mime === "application/pdf") {
      const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
      const total = doc.getPageCount();
      if (total > MAX_PAGINAS) throw new Error(`O PDF tem ${total} páginas; envie no máximo ${MAX_PAGINAS} por vez.`);
      for (let i = 0; i < total; i++) {
        const um = await PDFDocument.create();
        const [p] = await um.copyPages(doc, [i]);
        um.addPage(p);
        partes.push(encodeBase64(await um.save()));
      }
    } else partes.push(encodeBase64(bytes));
    await sb.from("folhas").update({ paginas: partes.length }).eq("id", folhaId);

    const texto = prompt(await contexto());
    const paginas: unknown[] = new Array(partes.length);
    let prox = 0;
    await Promise.all(Array.from({ length: Math.min(PARALELO, partes.length) }, async () => {
      while (prox < partes.length) {
        const i = prox++;
        const r = await lerPagina(partes[i], mime, texto);
        paginas[i] = { pagina: i + 1, ...r };
      }
    }));
    await sb.from("folhas").update({ status: "Em revisão", erro: null, conteudo: { paginas } }).eq("id", folhaId);
  } catch (e) {
    await sb.from("folhas").update({ status: "Erro", erro: String((e as Error)?.message || e).slice(0, 500) }).eq("id", folhaId);
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Use POST" }, 405);
  if (!Deno.env.get("ANTHROPIC_API_KEY")) {
    return json({ erro: "A chave ANTHROPIC_API_KEY ainda não foi configurada no Supabase (Edge Functions → Secrets)." }, 500);
  }
  let folhaId = "";
  try { folhaId = (await req.json()).folha_id; } catch { /* corpo inválido */ }
  if (!folhaId) return json({ erro: "Informe folha_id." }, 400);
  const { data: folha } = await sb.from("folhas").select("id,status").eq("id", folhaId).single();
  if (!folha) return json({ erro: "Folha não encontrada." }, 404);
  if (folha.status === "Lendo") return json({ ok: true, status: "Lendo" }, 202);
  await sb.from("folhas").update({ status: "Lendo", erro: null }).eq("id", folhaId);
  // continua em segundo plano; o painel acompanha pelo tempo real
  EdgeRuntime.waitUntil(processar(folhaId));
  return json({ ok: true, status: "Lendo" }, 202);
});
