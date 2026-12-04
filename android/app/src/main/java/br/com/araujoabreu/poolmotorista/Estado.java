package br.com.araujoabreu.poolmotorista;

import android.Manifest;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.os.BatteryManager;
import android.os.Build;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Estado compartilhado entre o serviço de rastreio, a tela do Android Auto e o atualizador:
 * configuração (carro/motorista), modo "celular do carro", situação do envio e chamadas ao Supabase.
 */
final class Estado {
    private Estado() { }

    static SharedPreferences p(Context c) { return c.getSharedPreferences(RastreioService.PREF, Context.MODE_PRIVATE); }

    // ---------- configuração gravada pelo login do app (url, chave, veiculo_id, motorista_id, carro, nome) ----------
    static JSONObject cfg(Context c) {
        try { return new JSONObject(p(c).getString("cfg", "{}")); } catch (Exception e) { return new JSONObject(); }
    }
    static void salvarCfg(Context c, JSONObject o) { p(c).edit().putString("cfg", o.toString()).apply(); }
    static boolean temCfg(Context c) { JSONObject o = cfg(c); return !o.optString("url").isEmpty() && !o.optString("veiculo_id").isEmpty(); }
    static boolean ligado(Context c) { return p(c).getBoolean("ligado", false); }

    // ---------- celular que mora no carro: liga sozinho e muda o envio conforme a energia do cabo ----------
    static boolean celularDoCarro(Context c) { return p(c).getBoolean("celularDoCarro", false); }
    static void definirCelularDoCarro(Context c, boolean v) { p(c).edit().putBoolean("celularDoCarro", v).apply(); }

    // ---------- bateria e energia ----------
    static boolean naTomada(Context c) {
        Intent b = c.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        return b != null && b.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) != 0;
    }
    static int bateria(Context c) {
        try {
            BatteryManager bm = (BatteryManager) c.getSystemService(Context.BATTERY_SERVICE);
            int v = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
            if (v > 0 && v <= 100) return v;
        } catch (Exception ignored) { }
        Intent b = c.registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
        if (b == null) return 100;
        int nivel = b.getIntExtra(BatteryManager.EXTRA_LEVEL, -1), escala = b.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
        return nivel < 0 || escala <= 0 ? 100 : Math.round(nivel * 100f / escala);
    }

    // ---------- situação mostrada na multimídia ----------
    static void marcarModo(Context c, String modo) { p(c).edit().putString("modo", modo).apply(); }
    static void marcarEnvio(Context c, long quando, int pendentes) { p(c).edit().putLong("ultEnvioOk", quando).putInt("filaPos", pendentes).apply(); }
    static void marcarPendentes(Context c, int pendentes) { p(c).edit().putInt("filaPos", pendentes).apply(); }
    static void marcarPosicao(Context c, long quando) { p(c).edit().putLong("ultPos", quando).apply(); }

    // ---------- device owner (celular da empresa configurado como "dono do aparelho") ----------
    static boolean donoDoAparelho(Context c) {
        try {
            DevicePolicyManager dpm = (DevicePolicyManager) c.getSystemService(Context.DEVICE_POLICY_SERVICE);
            return dpm != null && dpm.isDeviceOwnerApp(c.getPackageName());
        } catch (Exception e) { return false; }
    }

    /** No celular "dono do aparelho", libera sozinho as permissões do rastreio (sem o motorista tocar em nada). */
    static void autoPermissoes(Context c) {
        if (!donoDoAparelho(c) || Build.VERSION.SDK_INT < 23) return;
        try {
            DevicePolicyManager dpm = (DevicePolicyManager) c.getSystemService(Context.DEVICE_POLICY_SERVICE);
            ComponentName adm = new ComponentName(c, PoolAdmin.class);
            String[] perms = Build.VERSION.SDK_INT >= 33
                ? new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_BACKGROUND_LOCATION, "android.permission.POST_NOTIFICATIONS"}
                : Build.VERSION.SDK_INT >= 29
                ? new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_BACKGROUND_LOCATION}
                : new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION};
            for (String perm : perms) dpm.setPermissionGrantState(adm, c.getPackageName(), perm, DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED);
        } catch (Exception ignored) { }
    }

    // ---------- HTTP (Supabase REST e downloads) ----------
    /** Chamada ao Supabase. caminho começa em "/rest/v1/...". Devolve o corpo da resposta; erro HTTP vira exceção. */
    static String supabase(Context c, String metodo, String caminho, String corpo, String prefer) throws Exception {
        JSONObject cf = cfg(c);
        String url = cf.optString("url"), chave = cf.optString("chave");
        if (url.isEmpty() || chave.isEmpty()) throw new IllegalStateException("app sem configuração (faça o login no celular)");
        HttpURLConnection h = (HttpURLConnection) new URL(url + caminho).openConnection();
        try {
            h.setRequestMethod(metodo); h.setConnectTimeout(10000); h.setReadTimeout(20000);
            h.setRequestProperty("apikey", chave); h.setRequestProperty("Authorization", "Bearer " + chave);
            h.setRequestProperty("Accept", "application/json");
            if (prefer != null) h.setRequestProperty("Prefer", prefer);
            if (corpo != null) {
                h.setDoOutput(true); h.setRequestProperty("Content-Type", "application/json");
                try (OutputStream os = h.getOutputStream()) { os.write(corpo.getBytes(StandardCharsets.UTF_8)); }
            }
            int st = h.getResponseCode();
            String resp = ler(st < 400 ? h.getInputStream() : h.getErrorStream());
            if (st >= 300) throw new IllegalStateException("HTTP " + st + ": " + resp);
            return resp;
        } finally { h.disconnect(); }
    }

    static String baixarTexto(String endereco) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(endereco).openConnection();
        try {
            h.setConnectTimeout(10000); h.setReadTimeout(20000); h.setUseCaches(false);
            int st = h.getResponseCode();
            if (st >= 300) throw new IllegalStateException("HTTP " + st);
            return ler(h.getInputStream());
        } finally { h.disconnect(); }
    }

    static String ler(InputStream in) throws Exception {
        if (in == null) return "";
        try (InputStream i = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192]; int n;
            while ((n = i.read(buf)) > 0) out.write(buf, 0, n);
            return out.toString("UTF-8");
        }
    }
}
