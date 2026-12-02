// Edge Function "ditar-viagem": recebe o texto que o motorista ditou no app
// e devolve a viagem organizada (origem, destino, horários, passageiros).
// Usa o mesmo segredo GEMINI_API_KEY da leitura das folhas (plano gratuito do Google).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const GEMINI = Deno.env.get("GEMINI_API_KEY");
const MODELOS = [...new Set([Deno.env.get("GEMINI_MODEL"), "gemini-3.5-flash-lite", "gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash"].filter(Boolean))] as string[];

const S = (d: string) => ({ type: "STRING", nullable: true, description: d });
const ESQUEMA = {
  type: "OBJECT",
  properties: {
    origem: S("Local de saída, com a grafia da lista de locais quando corresponder"),
    destino: S("Local de destino, com a grafia da lista de locais quando corresponder"),
    hora_solicitada: S("Hora em que o passageiro solicitou o POOL, HH:MM 24h"),
    hora_chegada: S("Hora em que o POOL chegou até o passageiro, HH:MM 24h"),
    passageiros: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: { nome: S("Nome do passageiro, se foi dito"), gerencia: S("Gerência de área em MAIÚSCULAS"), vinculo: S("Hydro ou Terceiro") },
        required: ["nome", "gerencia", "vinculo"],
      },
    },
    duvidas: { type: "ARRAY", items: { type: "STRING" }, description: "Campos que ficaram incertos ou não foram ditos" },
    resumo: S("Frase curta confirmando o que foi entendido"),
  },
  required: ["origem", "destino", "hora_solicitada", "hora_chegada", "passageiros", "duvidas", "resumo"],
};

function prompt(texto: string, agora: string, locais: string[], gerencias: string[]) {
  return `Você organiza viagens do serviço POOL (transporte interno da Hydro em Paragominas/MPSA).
Um motorista DITOU por voz uma viagem. O texto veio do reconhecimento de voz do celular e pode ter palavras erradas
(ex.: "gainche" = GAINF, "geme" = GEMIN, "hidro" = Hydro, "terceirizado" = Terceiro). Entenda o que aconteceu, não só o que foi escrito.

Hora atual: ${agora}. "agora" = hora atual; "há 10 minutos" = hora atual menos 10 minutos; "dez e meia" = 10:30; "duas da tarde" = 14:00.
Se só um horário for dito sem dizer qual é, considere que é a hora que o POOL chegou no passageiro.

Passageiros:
- O motorista diz a palavra "passageiro" antes de cada pessoa: tudo entre um "passageiro" e o próximo é dessa pessoa (nome, que pode ser composto, gerência e Hydro/Terceiro).
- Gere UM item em "passageiros" para cada pessoa transportada. "3 passageiros" = 3 itens.
- Se disser que todos são da mesma gerência / Hydro / Terceiro, repita em todos os itens.
- Se disser gerências ou vínculos diferentes por pessoa (ex.: "dois da GEMIN Hydro e um terceiro da GAINF"), distribua corretamente.
- Nomes são opcionais: use null quando não for dito. Se o nome for dito, escreva com iniciais maiúsculas.
- Se não disser quantidade nem nomes, considere 1 passageiro.
- vinculo só pode ser "Hydro", "Terceiro" ou null.

Use a grafia exata das listas quando a palavra falada corresponder a um item; se não corresponder a nada, escreva como entendeu e coloque o campo em "duvidas".
Não invente: o que não foi dito fica null e entra em "duvidas" (use os nomes: origem, destino, hora_solicitada, hora_chegada, gerencia, vinculo).

Locais conhecidos: ${locais.join("; ")}
Gerências conhecidas: ${gerencias.join("; ")}

Texto ditado pelo motorista:
"""${texto}"""`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ erro: "Use POST" }, 405);
  if (!GEMINI) return json({ erro: "Falta a chave GEMINI_API_KEY no Supabase." }, 500);
  let b: { texto?: string; agora?: string; locais?: string[]; gerencias?: string[] } = {};
  try { b = await req.json(); } catch { /* vazio */ }
  const texto = String(b.texto || "").trim().slice(0, 2000);
  if (texto.length < 3) return json({ erro: "Texto vazio." }, 400);
  const lista = (x: unknown, n: number) => (Array.isArray(x) ? x : []).map(String).map((s) => s.slice(0, 60)).slice(0, n);
  const corpo = JSON.stringify({
    contents: [{ role: "user", parts: [{ text: prompt(texto, String(b.agora || "").slice(0, 5), lista(b.locais, 400), lista(b.gerencias, 200)) }] }],
    generationConfig: { temperature: 0, responseMimeType: "application/json", responseSchema: ESQUEMA },
  });
  let ultimo = "";
  for (const modelo of MODELOS) {
    try {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
        method: "POST", signal: AbortSignal.timeout(15_000),
        headers: { "x-goog-api-key": GEMINI, "content-type": "application/json" }, body: corpo,
      });
      const t = await r.text();
      if (r.ok) {
        const j = JSON.parse(t);
        const txt = (j.candidates?.[0]?.content?.parts || []).map((p: { text?: string }) => p.text || "").join("");
        return json({ ok: true, viagem: JSON.parse(txt.replace(/^```(?:json)?\s*|\s*```$/g, "")) });
      }
      ultimo = `Gemini ${r.status} (${modelo})`;
      console.log(ultimo, t.slice(0, 200));
      if (r.status === 400 && /API key/i.test(t)) return json({ erro: "Chave GEMINI_API_KEY inválida." }, 500);
    } catch (e) { ultimo = `${modelo}: ${String(e).slice(0, 120)}`; }
    await new Promise((ok) => setTimeout(ok, 800));
  }
  return json({ erro: "O serviço de leitura está ocupado. Tente de novo em instantes. (" + ultimo + ")" }, 503);
});
