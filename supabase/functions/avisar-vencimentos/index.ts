// Edge Function "avisar-vencimentos": roda todo dia (agendada no banco) e manda um e-mail
// com CNH, liberações para dirigir e treinamentos que vencem em 30 dias, em 7 dias ou já venceram.
// E-mail grátis pelo Resend (resend.com): segredo RESEND_API_KEY no Supabase → Edge Functions → Secrets.
// O destinatário é configurado no painel (Equipe → Aviso por e-mail).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const RESEND = Deno.env.get("RESEND_API_KEY");
const REMETENTE = Deno.env.get("AVISO_REMETENTE") || "Painel POOL <onboarding@resend.dev>";
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });

const hoje = () => new Date(new Date().toLocaleString("en-US", { timeZone: "America/Sao_Paulo" }));
const dias = (iso: string) => Math.round((new Date(iso + "T12:00:00").getTime() - new Date(hoje().toISOString().slice(0, 10) + "T12:00:00").getTime()) / 864e5);
const br = (iso?: string | null) => iso ? iso.split("-").reverse().join("/") : "—";
const esc = (t: unknown) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type" } });
  const teste = new URL(req.url).searchParams.get("teste") === "1";
  const { data: cfg } = await sb.from("configuracoes").select("valor").eq("chave", "email_avisos").maybeSingle();
  const para = cfg?.valor;
  if (!para) return json({ ok: false, motivo: "E-mail de aviso não configurado no painel." });
  const [{ data: mot }, { data: tr }] = await Promise.all([
    sb.from("motoristas").select("id,nome,cnh,primeira_habilitacao,cnh_vencimento,lib_usina_em,lib_usina_vence,lib_mina_em,lib_mina_vence").eq("ativo", true),
    sb.from("treinamentos").select("id,motorista_id,nome,realizado_em,vence_em"),
  ]);
  const itens: { chave: string; pessoa: string; item: string; realizado?: string | null; vence: string; d: number; faixa: string }[] = [];
  const add = (chave: string, pessoa: string, item: string, realizado: string | null | undefined, vence: string | null | undefined) => {
    if (!vence) return;
    const d = dias(vence);
    const faixa = d < 0 ? "vencido" : d === 0 ? "hoje" : d <= 7 ? "7" : d <= 30 ? "30" : "";
    if (faixa) itens.push({ chave: `${chave}|${vence}|${faixa}`, pessoa, item, realizado, vence, d, faixa });
  };
  for (const m of mot || []) {
    add(`cnh:${m.id}`, m.nome, `CNH ${m.cnh || ""}`.trim(), m.primeira_habilitacao, m.cnh_vencimento);
    add(`usina:${m.id}`, m.nome, "Liberação para dirigir · Usina", m.lib_usina_em, m.lib_usina_vence);
    add(`mina:${m.id}`, m.nome, "Liberação para dirigir · Mina", m.lib_mina_em, m.lib_mina_vence);
  }
  const nomes = new Map((mot || []).map((m) => [m.id, m.nome]));
  for (const t of tr || []) if (nomes.has(t.motorista_id)) add(`trein:${t.id}`, nomes.get(t.motorista_id)!, t.nome, t.realizado_em, t.vence_em);

  // só avisa o que ainda não foi avisado nesta faixa (30 dias, 7 dias, no dia, vencido)
  const { data: ja } = await sb.from("avisos_enviados").select("chave").in("chave", itens.map((i) => i.chave).concat(["-"]));
  const feitos = new Set((ja || []).map((x) => x.chave));
  const novos = teste ? itens : itens.filter((i) => !feitos.has(i.chave));
  if (!RESEND) return json({ ok: false, motivo: "Falta o segredo RESEND_API_KEY no Supabase.", pendentes: novos.length });
  if (!novos.length && !teste) return json({ ok: true, enviados: 0 });

  novos.sort((a, b) => a.d - b.d);
  const cor = (d: number) => d < 0 ? "#B95946" : d <= 7 ? "#C98A00" : "#43807A";
  const sit = (d: number) => d < 0 ? `vencido há ${-d} dia(s)` : d === 0 ? "vence HOJE" : `vence em ${d} dia(s)`;
  const html = `<div style="font-family:Arial,sans-serif;color:#2b2026">
    <h2 style="color:#4A3041;margin:0 0 6px">Vencimentos da equipe do POOL</h2>
    <p style="margin:0 0 14px">${novos.length ? "Itens que precisam ser renovados. Programe a realização antes do vencimento." : "✔ E-mail de teste: o aviso está funcionando. Hoje não há nada vencido nem vencendo nos próximos 30 dias."}</p>
    <table cellpadding="7" style="border-collapse:collapse;font-size:13px">
      <tr style="background:#4A3041;color:#fff"><th align="left">Colaborador</th><th align="left">Item</th><th>Realizado</th><th>Vence</th><th align="left">Situação</th></tr>
      ${novos.map((i) => `<tr style="border-bottom:1px solid #e4dad2"><td>${esc(i.pessoa)}</td><td>${esc(i.item)}</td><td align="center">${br(i.realizado)}</td><td align="center">${br(i.vence)}</td><td style="color:${cor(i.d)};font-weight:bold">${sit(i.d)}</td></tr>`).join("")}
    </table>
    <p style="font-size:12px;color:#6f6268;margin-top:14px">Atualize as datas no painel em <a href="https://araujoabreu.github.io/painel-hydro-pool/#equipe">Equipe</a>. Você recebe um aviso a 30 dias, outro a 7 dias e outro no vencimento.</p></div>`;
  const vencidos = novos.filter((i) => i.d < 0).length;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: REMETENTE, to: para.split(/[;,]\s*/), subject: !novos.length ? "POOL · teste do aviso de vencimentos" : `POOL · ${novos.length} vencimento(s)${vencidos ? ` (${vencidos} vencido(s))` : ""} na equipe`, html }),
  });
  if (!r.ok) return json({ ok: false, motivo: "Resend " + r.status + ": " + (await r.text()).slice(0, 300) }, 502);
  if (!teste) await sb.from("avisos_enviados").upsert(novos.map((i) => ({ chave: i.chave })));
  return json({ ok: true, enviados: novos.length, para });
});
