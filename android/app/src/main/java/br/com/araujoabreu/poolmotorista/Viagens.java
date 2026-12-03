package br.com.araujoabreu.poolmotorista;

import android.content.Context;
import org.json.JSONArray;
import org.json.JSONObject;
import java.net.URLEncoder;
import java.text.Normalizer;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Viagens lançadas pela multimídia (Android Auto): cadastros guardados no celular (locais, gerências,
 * motoristas, tempos de rota) e fila de envio que funciona sem internet.
 * Grava as viagens no mesmo formato do app do motorista (motorista.js): uma linha em "demandas" por passageiro.
 */
final class Viagens {
    private Viagens() { }

    static final String[] GERENCIAS = {"GAINF", "GAPMI", "GAMEA", "GAMMI", "GALOG", "GEMAN", "GAECI", "GEMIN", "GECGA", "GATIM", "GALOB", "GAOBE", "GAMAS",
        "GASDT", "TI", "GAEEM", "GAGEP", "GAPEP", "GEHSE", "GEMPI", "GAMEL", "GADEM", "NHB", "BABS", "GAMEM", "GACGA", "GEPEM", "GAINT",
        "GAIMP", "GETEC", "GERES", "GASMO", "GASIG", "GALAM", "GECON", "GASAD", "GALAP", "GAPRE", "GAEM", "GAEMI", "GAGEO", "GALAD",
        "GALAG", "GAMEI", "GAMEN", "GAMPI", "GSENG", "IHS", "DIMPA", "CYBER", "CONFIABILIDADE", "BATEDOR", "G.S. MINERODUTO"};
    private static final long CAD_VALIDADE_MS = 6 * 3600000L;
    private static final Object TRAVA = new Object();

    // ---------- cadastros ----------
    static JSONObject cad(Context c) {
        try { return new JSONObject(Estado.p(c).getString("cadCarro", "{}")); } catch (Exception e) { return new JSONObject(); }
    }

    static List<String> lista(JSONObject cad, String campo) {
        List<String> r = new ArrayList<>(); JSONArray a = cad.optJSONArray(campo);
        if (a != null) for (int i = 0; i < a.length(); i++) r.add(a.optString(i));
        return r;
    }

    static void atualizarCadastrosSeVelho(Context c) {
        if (System.currentTimeMillis() - cad(c).optLong("em", 0) < CAD_VALIDADE_MS) return;
        try { atualizarCadastros(c); } catch (Exception ignored) { }
    }

    /** Baixa locais (mais usados primeiro), gerências, motoristas e tempos de rota. Chamada bloqueante (fora da tela). */
    static void atualizarCadastros(Context c) throws Exception {
        JSONArray mot = new JSONArray(Estado.supabase(c, "GET", "/rest/v1/motoristas?select=id,nome&ativo=eq.true&order=nome", null, null));
        JSONArray hist = new JSONArray(Estado.supabase(c, "GET", "/rest/v1/demandas?select=origem,destino,area&canal=eq." + enc("POOL Interno") + "&order=data.desc&limit=1000", null, null));
        JSONArray loc = new JSONArray(Estado.supabase(c, "GET", "/rest/v1/locais?select=nome&ativo=eq.true", null, null));
        JSONArray tem;
        try { tem = new JSONArray(Estado.supabase(c, "GET", "/rest/v1/tempos_rota?select=origem,destino,minutos", null, null)); } catch (Exception e) { tem = new JSONArray(); }

        Map<String, Integer> usoLocal = new HashMap<>(), usoGer = new HashMap<>();
        Map<String, String> nomeLocal = new HashMap<>();
        for (int i = 0; i < hist.length(); i++) {
            JSONObject d = hist.getJSONObject(i);
            for (String k : new String[]{"origem", "destino"}) {
                String v = d.optString(k, "").trim();
                if (v.isEmpty() || "null".equals(v)) continue;
                String ch = chave(v); usoLocal.merge(ch, 1, Integer::sum); nomeLocal.putIfAbsent(ch, v);
            }
            String a = d.optString("area", "").trim().toUpperCase(Locale.ROOT);
            if (!a.isEmpty() && !"NULL".equals(a)) usoGer.merge(a, 1, Integer::sum);
        }
        for (int i = 0; i < loc.length(); i++) {
            String v = loc.getJSONObject(i).optString("nome", "").trim();
            if (!v.isEmpty()) { usoLocal.putIfAbsent(chave(v), 0); nomeLocal.putIfAbsent(chave(v), v); }
        }
        List<String> ordLoc = new ArrayList<>(usoLocal.keySet());
        Collections.sort(ordLoc, (x, y) -> usoLocal.get(y) - usoLocal.get(x));
        JSONArray locais = new JSONArray(); for (String k : ordLoc) locais.put(nomeLocal.get(k));

        Set<String> ger = new LinkedHashSet<>();
        List<String> ordGer = new ArrayList<>(usoGer.keySet());
        Collections.sort(ordGer, (x, y) -> usoGer.get(y) - usoGer.get(x));
        ger.addAll(ordGer); Collections.addAll(ger, GERENCIAS);

        JSONObject tempos = new JSONObject();
        for (int i = 0; i < tem.length(); i++) {
            JSONObject t = tem.getJSONObject(i);
            tempos.put(chave(t.optString("origem")) + "|" + chave(t.optString("destino")), t.optDouble("minutos", 12));
        }

        JSONObject o = new JSONObject();
        o.put("locais", locais); o.put("gerencias", new JSONArray(new ArrayList<>(ger)));
        o.put("motoristas", mot); o.put("tempos", tempos); o.put("em", System.currentTimeMillis());
        Estado.p(c).edit().putString("cadCarro", o.toString()).apply();
    }

    static String chave(String t) {
        String s = Normalizer.normalize(t == null ? "" : t, Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        return s.toUpperCase(Locale.ROOT).replaceAll("\\s+", " ").trim();
    }

    static String enc(String s) { try { return URLEncoder.encode(s, "UTF-8").replace("+", "%20"); } catch (Exception e) { return s; } }

    /** Minutos estimados da rota (tabela tempos_rota); sem a rota, usa a média geral ou 12 min. */
    static double estimar(Context c, String origem, String destino) {
        JSONObject t = cad(c).optJSONObject("tempos");
        if (t == null) return 12;
        String k = chave(origem) + "|" + chave(destino);
        if (t.has(k)) return t.optDouble(k, 12);
        return t.optDouble("*|*", 12);
    }

    static String somaMin(String hhmm, double min) {
        String[] p = hhmm.split(":");
        int tot = (Integer.parseInt(p[0]) * 60 + Integer.parseInt(p[1]) + (int) Math.round(min)) % 1440;
        return String.format(Locale.US, "%02d:%02d", tot / 60, tot % 60);
    }

    // ---------- lançar uma viagem ----------
    /** passageiros: cada item {gerencia, vinculo}. Chegou no passageiro = agora. Devolve a quantidade de linhas. */
    static int lancar(Context c, String origem, String destino, List<String[]> passageiros) throws Exception {
        JSONObject cf = Estado.cfg(c);
        String mot = cf.optString("motorista_id"), vei = cf.optString("veiculo_id");
        if (vei.isEmpty()) throw new IllegalStateException("Carro não configurado. Entre no app do celular uma vez.");
        if (mot.isEmpty()) throw new IllegalStateException("Escolha o motorista primeiro.");
        Date agora = new Date();
        String dia = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(agora);
        String horaFim = new SimpleDateFormat("HH:mm", Locale.US).format(agora);
        String horaDestino = somaMin(horaFim, estimar(c, origem, destino));
        String viagemId = UUID.randomUUID().toString();
        JSONArray linhas = new JSONArray();
        for (String[] ps : passageiros) {
            JSONObject l = new JSONObject();
            l.put("data", dia); l.put("canal", "POOL Interno"); l.put("status", "Concluído"); l.put("atendimento", "Atendido"); l.put("prioridade", "Normal");
            l.put("motorista_id", mot); l.put("veiculo_id", vei); l.put("origem_registro", "app"); l.put("viagem_id", viagemId);
            l.put("origem", origem); l.put("destino", destino); l.put("hora", JSONObject.NULL); l.put("hora_fim", horaFim);
            l.put("hora_destino", horaDestino); l.put("hora_destino_estimada", true);
            l.put("solicitante", JSONObject.NULL); l.put("area", ps[0].toUpperCase(Locale.ROOT)); l.put("vinculo", ps[1]);
            l.put("observacao", "Lançada pela multimídia do carro");
            linhas.put(l);
        }
        JSONObject op = new JSONObject();
        op.put("k", dia + "|" + mot + "|" + vei); op.put("viagem_id", viagemId); op.put("linhas", linhas); op.put("em", agora.getTime());
        synchronized (TRAVA) {
            JSONArray f = fila(c); f.put(op);
            Estado.p(c).edit().putString("filaViagens", f.toString()).apply();
        }
        return linhas.length();
    }

    static JSONArray fila(Context c) {
        try { return new JSONArray(Estado.p(c).getString("filaViagens", "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    static int pendentes(Context c) { return fila(c).length(); }

    /** Envia as viagens guardadas. Repetir o envio não duplica: apaga a viagem_id antes de gravar. */
    static void enviarFila(Context c) {
        synchronized (TRAVA) {
            JSONArray f = fila(c);
            if (f.length() == 0) return;
            JSONArray resta = new JSONArray();
            boolean falhou = false;
            for (int i = 0; i < f.length(); i++) {
                JSONObject op = f.optJSONObject(i);
                if (op == null) continue;
                if (falhou) { resta.put(op); continue; }
                try {
                    String[] k = op.getString("k").split("\\|");
                    int num = numeroFolha(c, op.getString("k"), k[0], k[1], k[2]);
                    int linha = op.optInt("linha", 0);
                    if (linha <= 0) { linha = proximaLinha(c, k[0], k[1], k[2]); op.put("linha", linha); }
                    JSONArray linhas = op.getJSONArray("linhas");
                    for (int j = 0; j < linhas.length(); j++) linhas.getJSONObject(j).put("folha_numero", num).put("folha_linha", linha);
                    Estado.supabase(c, "DELETE", "/rest/v1/demandas?viagem_id=eq." + op.getString("viagem_id"), null, "return=minimal");
                    Estado.supabase(c, "POST", "/rest/v1/demandas", linhas.toString(), "return=minimal");
                } catch (Exception e) { falhou = true; resta.put(op); }
            }
            Estado.p(c).edit().putString("filaViagens", resta.toString()).apply();
        }
    }

    /** Próxima linha da folha do dia (motorista + carro), como o app faz com as viagens já lançadas. */
    private static int proximaLinha(Context c, String dia, String mot, String vei) throws Exception {
        JSONArray a = new JSONArray(Estado.supabase(c, "GET", "/rest/v1/demandas?select=folha_linha&data=eq." + dia + "&motorista_id=eq." + mot
            + "&veiculo_id=eq." + vei + "&origem_registro=eq.app&folha_linha=not.is.null&order=folha_linha.desc&limit=1", null, null));
        return (a.length() > 0 ? a.getJSONObject(0).optInt("folha_linha", 0) : 0) + 1;
    }

    /** Mesmo número de folha do dia para o motorista + carro (igual ao app); sem nenhuma, pede o próximo ao servidor. */
    private static int numeroFolha(Context c, String k, String dia, String mot, String vei) throws Exception {
        JSONObject mapa;
        try { mapa = new JSONObject(Estado.p(c).getString("folhasCarro", "{}")); } catch (Exception e) { mapa = new JSONObject(); }
        if (mapa.has(k)) return mapa.getInt(k);
        JSONArray ja = new JSONArray(Estado.supabase(c, "GET", "/rest/v1/demandas?select=folha_numero&data=eq." + dia + "&motorista_id=eq." + mot
            + "&veiculo_id=eq." + vei + "&origem_registro=eq.app&folha_numero=not.is.null&limit=1", null, null));
        int n = 0;
        if (ja.length() > 0) n = ja.getJSONObject(0).optInt("folha_numero", 0);
        if (n <= 0) {
            String r = Estado.supabase(c, "POST", "/rest/v1/rpc/proximos_numeros_folha", "{\"qtd\":1}", null).trim();
            JSONArray a = new JSONArray(r.startsWith("[") ? r : "[" + r + "]");
            Object v = a.get(0);
            if (v instanceof JSONObject) { JSONObject jo = (JSONObject) v; v = jo.get(jo.keys().next()); }
            n = Integer.parseInt(String.valueOf(v));
        }
        mapa.put(k, n);
        Estado.p(c).edit().putString("folhasCarro", mapa.toString()).apply();
        return n;
    }
}
