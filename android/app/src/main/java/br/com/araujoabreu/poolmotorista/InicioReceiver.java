package br.com.araujoabreu.poolmotorista;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

/**
 * Religa o rastreio sozinho:
 *  - celular reiniciado → só no "celular do carro" (o celular pessoal do motorista não volta a rastrear sozinho);
 *  - app atualizado → em qualquer celular que estava com a localização ligada.
 */
public class InicioReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        String a = i.getAction();
        boolean boot = Intent.ACTION_BOOT_COMPLETED.equals(a) || "android.intent.action.LOCKED_BOOT_COMPLETED".equals(a);
        boolean atualizado = Intent.ACTION_MY_PACKAGE_REPLACED.equals(a);
        if (!boot && !atualizado) return;
        if (!Estado.temCfg(c) || !Estado.ligado(c)) return;
        if (boot && !Estado.celularDoCarro(c)) return;
        Estado.autoPermissoes(c);
        Intent s = new Intent(c, RastreioService.class);
        try {
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(s); else c.startService(s);
        } catch (Exception ignored) { /* Android recusou iniciar agora: abre na próxima vez que o app for aberto */ }
    }
}
