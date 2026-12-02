// Edge Function "avisar-vencimentos": roda todo dia às 08:07 (agendada no banco) e também logo
// depois de salvar um colaborador no painel. Manda e-mail com CNH, liberações para dirigir e
// treinamentos perto do vencimento, para cada destinatário com a sua própria antecedência
// (ex.: técnico de segurança 30 dias antes, preposto 7 dias antes).
//
// Envio (grátis), use UM dos dois:
//  • Gmail: segredos GMAIL_USUARIO (e-mail) e GMAIL_SENHA_APP (senha de app de 16 letras) → envia para qualquer e-mail
//  • Brevo: segredos BREVO_API_KEY e BREVO_REMETENTE (e-mail remetente confirmado no Brevo) → envia para qualquer e-mail
//  • Resend: segredo RESEND_API_KEY → no plano grátis só envia para o e-mail da própria conta
// Destinatários: painel → Equipe → ✉ Avisos por e-mail (tabela configuracoes, chave avisos_destinatarios).
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6.9.16";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const RESEND = Deno.env.get("RESEND_API_KEY");
const GMAIL = Deno.env.get("GMAIL_USUARIO"), GMAIL_SENHA = Deno.env.get("GMAIL_SENHA_APP");
const BREVO = Deno.env.get("BREVO_API_KEY"), BREVO_DE = Deno.env.get("BREVO_REMETENTE");
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...CORS, "Content-Type": "application/json" } });

const hojeISO = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
const dias = (iso: string) => Math.round((new Date(iso + "T12:00:00").getTime() - new Date(hojeISO() + "T12:00:00").getTime()) / 864e5);
const br = (iso?: string | null) => iso ? iso.split("-").reverse().join("/") : "—";
const esc = (t: unknown) => String(t ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

type Dest = { email: string; funcao?: string; dias: number; no_vencimento: boolean };
type Item = { chave: string; pessoa: string; item: string; realizado?: string | null; vence: string; d: number };

async function enviar(para: string, assunto: string, html: string) {
  if (GMAIL && GMAIL_SENHA) {
    const t = nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: GMAIL, pass: GMAIL_SENHA.replace(/\s/g, "") } });
    await t.sendMail({ from: `Painel POOL <${GMAIL}>`, to: para, subject: assunto, html });
    return;
  }
  if (BREVO && BREVO_DE) {
    const r = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST", headers: { "api-key": BREVO, "Content-Type": "application/json", accept: "application/json" },
      body: JSON.stringify({ sender: { name: "Painel POOL", email: BREVO_DE }, to: [{ email: para }], subject: assunto, htmlContent: html }),
    });
    if (!r.ok) throw new Error(`Brevo ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return;
  }
  if (!RESEND) throw new Error("Falta configurar o envio: segredos do Gmail, do Brevo ou do Resend no Supabase.");
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST", headers: { Authorization: `Bearer ${RESEND}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: Deno.env.get("AVISO_REMETENTE") || "Painel POOL <onboarding@resend.dev>", to: [para], subject: assunto, html }),
  });
  if (!r.ok) {
    const t = await r.text();
    throw new Error(r.status === 403 ? `O Resend grátis só envia para o e-mail da própria conta (${para} recusado). Use o Gmail ou o Brevo para mandar para outras pessoas.` : `Resend ${r.status}: ${t.slice(0, 200)}`);
  }
}

function corpo(lista: Item[], d: Dest, teste: boolean) {
  const cor = (n: number) => n < 0 ? "#B95946" : n <= 7 ? "#C98A00" : "#43807A";
  const sit = (n: number) => n < 0 ? `vencido há ${-n} dia(s)` : n === 0 ? "vence HOJE" : `vence em ${n} dia(s)`;
  return `<div style="font-family:Arial,sans-serif;color:#2b2026">
    <h2 style="color:#4A3041;margin:0 0 6px">Vencimentos da equipe do POOL</h2>
    <p style="margin:0 0 4px">${lista.length ? "Itens que precisam ser renovados. Programe a realização antes do vencimento." : "✔ E-mail de teste: o aviso está funcionando. Hoje não há itens na sua antecedência."}</p>
    <p style="margin:0 0 14px;font-size:12px;color:#6f6268">Você recebe ${d.funcao ? `como <b>${esc(d.funcao)}</b>, ` : ""}com <b>${d.dias} dia(s)</b> de antecedência${d.no_vencimento ? " e no dia do vencimento" : ""}.${teste ? " (teste)" : ""}</p>
    ${lista.length ? `<table cellpadding="7" style="border-collapse:collapse;font-size:13px">
      <tr style="background:#4A3041;color:#fff"><th align="left">Colaborador</th><th align="left">Item</th><th>Realizado</th><th>Vence</th><th align="left">Situação</th></tr>
      ${lista.map((i) => `<tr style="border-bottom:1px solid #e4dad2"><td>${esc(i.pessoa)}</td><td>${esc(i.item)}</td><td align="center">${br(i.realizado)}</td><td align="center">${br(i.vence)}</td><td style="color:${cor(i.d)};font-weight:bold">${sit(i.d)}</td></tr>`).join("")}
    </table>` : ""}
    <p style="font-size:12px;color:#6f6268;margin-top:14px">Atualize as datas no painel em <a href="https://araujoabreu.github.io/painel-hydro-pool/#equipe">Equipe</a>.</p></div>`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const teste = new URL(req.url).searchParams.get("teste") === "1";
  const { data: cfgs } = await sb.from("configuracoes").select("chave,valor").in("chave", ["avisos_destinatarios", "email_avisos"]);
  const cfg = Object.fromEntries((cfgs || []).map((c) => [c.chave, c.valor]));
  let dest: Dest[] = [];
  try { dest = JSON.parse(cfg.avisos_destinatarios || "[]"); } catch { /* vazio */ }
  if (!dest.length && cfg.email_avisos) dest = String(cfg.email_avisos).split(/[;,\s]+/).filter(Boolean).map((email) => ({ email, dias: 30, no_vencimento: true }));
  dest = dest.filter((d) => d.email && /@/.test(d.email)).map((d) => ({ ...d, email: d.email.trim().toLowerCase(), dias: Math.max(0, Number(d.dias) || 30) }));
  if (!dest.length) return json({ ok: false, motivo: "Nenhum e-mail cadastrado para receber os avisos." });

  const [{ data: mot }, { data: tr }] = await Promise.all([
    sb.from("motoristas").select("id,nome,cnh,primeira_habilitacao,cnh_vencimento,lib_usina_em,lib_usina_vence,lib_mina_em,lib_mina_vence").eq("ativo", true),
    sb.from("treinamentos").select("id,motorista_id,nome,realizado_em,vence_em"),
  ]);
  const itens: Item[] = [];
  const add = (chave: string, pessoa: string, item: string, realizado: string | null | undefined, vence: string | null | undefined) => {
    if (vence) itens.push({ chave, pessoa, item, realizado, vence, d: dias(vence) });
  };
  for (const m of mot || []) {
    add(`cnh:${m.id}`, m.nome, `CNH ${m.cnh || ""}`.trim(), m.primeira_habilitacao, m.cnh_vencimento);
    add(`usina:${m.id}`, m.nome, "Liberação para dirigir · Usina", m.lib_usina_em, m.lib_usina_vence);
    add(`mina:${m.id}`, m.nome, "Liberação para dirigir · Mina", m.lib_mina_em, m.lib_mina_vence);
  }
  const nomes = new Map((mot || []).map((m) => [m.id, m.nome]));
  for (const t of tr || []) if (nomes.has(t.motorista_id)) add(`trein:${t.id}`, nomes.get(t.motorista_id)!, t.nome, t.realizado_em, t.vence_em);

  const { data: ja } = await sb.from("avisos_enviados").select("chave");
  const feitos = new Set((ja || []).map((x) => x.chave));
  const resultado: Record<string, string> = {};
  const novasChaves: string[] = [];
  for (const d of dest) {
    // antecedência: avisa uma vez quando entra na janela; e (se marcado) mais uma vez no dia/depois do vencimento
    const lista: Item[] = [], chaves: string[] = [];
    for (const i of itens) {
      const kAnt = `${d.email}|${i.chave}|${i.vence}|${d.dias}`, kVenc = `${d.email}|${i.chave}|${i.vence}|venc`;
      if (i.d <= 0 && d.no_vencimento) { if (teste || !feitos.has(kVenc)) { lista.push(i); chaves.push(kVenc, kAnt); } }
      else if (i.d <= d.dias && (i.d > 0 || !d.no_vencimento)) { if (teste || !feitos.has(kAnt)) { lista.push(i); chaves.push(kAnt); } }
    }
    if (!lista.length && !teste) { resultado[d.email] = "nada novo"; continue; }
    lista.sort((a, b) => a.d - b.d);
    const venc = lista.filter((i) => i.d < 0).length;
    const assunto = !lista.length ? "POOL · teste do aviso de vencimentos" : `POOL · ${lista.length} vencimento(s)${venc ? ` (${venc} vencido(s))` : ""} na equipe`;
    try { await enviar(d.email, assunto, corpo(lista, d, teste)); resultado[d.email] = `enviado (${lista.length} item(ns))`; if (!teste) novasChaves.push(...chaves); }
    catch (e) { resultado[d.email] = "erro: " + String((e as Error).message || e).slice(0, 250); }
  }
  if (novasChaves.length) await sb.from("avisos_enviados").upsert([...new Set(novasChaves)].map((chave) => ({ chave })));
  const erros = Object.entries(resultado).filter(([, v]) => v.startsWith("erro"));
  return json({ ok: !erros.length, resultado, motivo: erros.map(([k, v]) => `${k}: ${v.slice(6)}`).join(" | ") || undefined });
});
