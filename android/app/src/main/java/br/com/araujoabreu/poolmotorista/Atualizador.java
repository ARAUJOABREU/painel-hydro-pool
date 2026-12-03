package br.com.araujoabreu.poolmotorista;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.os.Build;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Atualização automática do APK no "celular do carro".
 * A cada 6 h (com o carro ligado), compara o versionCode do GitHub com o instalado; se houver versão nova,
 * baixa o POOL-Motorista.apk do Release e instala.
 *  - Celular configurado como "dono do aparelho" (device owner): instala sozinho, sem nenhum toque.
 *  - Android 12 ou mais novo, depois da 1ª atualização feita pelo próprio app: também instala sozinho.
 *  - Nos outros casos: aparece um aviso "Toque para atualizar o POOL".
 * Só funciona se TODOS os APKs forem assinados com a mesma chave (segredo APK_KEYSTORE_B64 no GitHub).
 */
final class Atualizador {
    private Atualizador() { }

    static final String VERSAO_URL = "https://raw.githubusercontent.com/ARAUJOABREU/painel-hydro-pool/main/android/app/build.gradle";
    static final String APK_URL = "https://github.com/ARAUJOABREU/painel-hydro-pool/releases/download/app-motorista/POOL-Motorista.apk";
    private static final long INTERVALO_MS = 6 * 3600000L;

    static void verificarSeHora(Context c) {
        long ult = Estado.p(c).getLong("ultVerifAtualiz", 0);
        if (System.currentTimeMillis() - ult < INTERVALO_MS) return;
        Estado.p(c).edit().putLong("ultVerifAtualiz", System.currentTimeMillis()).apply();
        try { verificar(c); } catch (Exception e) { Estado.p(c).edit().putString("atualizStatus", "erro: " + e.getMessage()).apply(); }
    }

    @SuppressWarnings("deprecation")
    static long versaoInstalada(Context c) throws Exception {
        PackageInfo pi = c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
        return Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
    }

    @SuppressWarnings("deprecation")
    static void verificar(Context c) throws Exception {
        Matcher m = Pattern.compile("versionCode\\s+(\\d+)").matcher(Estado.baixarTexto(VERSAO_URL));
        if (!m.find()) return;
        long nova = Long.parseLong(m.group(1)), atual = versaoInstalada(c);
        if (nova <= atual) { Estado.p(c).edit().putString("atualizStatus", "em dia (" + atual + ")").apply(); return; }
        File apk = new File(c.getCacheDir(), "pool-novo.apk");
        baixar(APK_URL, apk);
        // o build.gradle muda antes do GitHub terminar de gerar o APK: confere a versão do arquivo baixado
        PackageInfo info = c.getPackageManager().getPackageArchiveInfo(apk.getAbsolutePath(), 0);
        long baixada = info == null ? 0 : (Build.VERSION.SDK_INT >= 28 ? info.getLongVersionCode() : info.versionCode);
        if (info == null || !c.getPackageName().equals(info.packageName) || baixada <= atual) {
            apk.delete();
            Estado.p(c).edit().putString("atualizStatus", "APK do Release ainda é antigo (" + baixada + ")").apply();
            Estado.p(c).edit().putLong("ultVerifAtualiz", System.currentTimeMillis() - INTERVALO_MS + 30 * 60000L).apply(); // tenta de novo em 30 min
            return;
        }
        instalar(c, apk);
        Estado.p(c).edit().putString("atualizStatus", "instalando " + baixada).apply();
    }

    private static void baixar(String endereco, File destino) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(endereco).openConnection();
        h.setInstanceFollowRedirects(true); h.setConnectTimeout(15000); h.setReadTimeout(60000);
        try {
            int st = h.getResponseCode();
            if (st >= 300) throw new IllegalStateException("download HTTP " + st);
            try (InputStream in = h.getInputStream(); OutputStream out = new FileOutputStream(destino)) {
                byte[] buf = new byte[65536]; int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            }
        } finally { h.disconnect(); }
    }

    private static void instalar(Context c, File apk) throws Exception {
        PackageInstaller pi = c.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams sp = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        sp.setAppPackageName(c.getPackageName());
        if (Build.VERSION.SDK_INT >= 31) sp.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED);
        int id = pi.createSession(sp);
        PackageInstaller.Session s = pi.openSession(id);
        try {
            try (InputStream in = new FileInputStream(apk); OutputStream out = s.openWrite("pool.apk", 0, apk.length())) {
                byte[] buf = new byte[65536]; int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                s.fsync(out);
            }
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            PendingIntent retorno = PendingIntent.getBroadcast(c, 3, new Intent(c, AtualizacaoReceiver.class), flags);
            s.commit(retorno.getIntentSender());
        } finally { s.close(); }
    }
}
