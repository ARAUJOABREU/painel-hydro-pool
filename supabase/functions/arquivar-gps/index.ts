// Edge Function "arquivar-gps": roda todo dia de madrugada (agendada no banco, pg_cron).
// Para cada dia anterior a hoje que tem posições GPS e ainda não foi arquivado, gera
// historico-gps/AAAA/MM/AAAA-MM-DD.csv.gz no Storage (bucket privado) e registra em arquivos_gps.
// A limpeza diária do banco só apaga posições de dias que já estão em arquivos_gps.
// Pode ser chamada de novo sem problema: refaz só o que falta.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });

async function gzip(texto: string): Promise<Uint8Array> {
  const fluxo = new Blob([texto]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(fluxo).arrayBuffer());
}

Deno.serve(async () => {
  const { data: dias, error } = await sb.rpc("dias_gps_pendentes");
  if (error) return json({ erro: error.message }, 500);
  const feitos: unknown[] = [];
  for (const dia of (dias ?? []) as string[]) {
    const { data, error: e1 } = await sb.rpc("posicoes_csv", { p_dia: dia });
    if (e1) return json({ erro: `CSV ${dia}: ${e1.message}`, feitos }, 500);
    const { linhas, csv } = (data as { linhas: number; csv: string }[])[0];
    if (!linhas) continue;
    const gz = await gzip(csv);
    const caminho = `${dia.slice(0, 4)}/${dia.slice(5, 7)}/${dia}.csv.gz`;
    const { error: e2 } = await sb.storage.from("historico-gps").upload(caminho, gz, { contentType: "application/gzip", upsert: true });
    if (e2) return json({ erro: `upload ${dia}: ${e2.message}`, feitos }, 500);
    const { error: e3 } = await sb.from("arquivos_gps").upsert({ dia, linhas, bytes: gz.length, caminho, arquivado_em: new Date().toISOString() });
    if (e3) return json({ erro: `registro ${dia}: ${e3.message}`, feitos }, 500);
    feitos.push({ dia, linhas, bytes: gz.length, caminho });
  }
  return json({ ok: true, feitos });
});
