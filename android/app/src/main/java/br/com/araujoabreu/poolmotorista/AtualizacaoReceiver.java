package br.com.araujoabreu.poolmotorista;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Build;

/** Resultado da instalação do APK novo. Se o Android exigir confirmação, mostra um aviso para tocar. */
public class AtualizacaoReceiver extends BroadcastReceiver {
    @Override
    @SuppressWarnings("deprecation")
    public void onReceive(Context c, Intent i) {
        int st = i.getIntExtra(PackageInstaller.EXTRA_STATUS, -999);
        if (st == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirmar = i.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirmar == null) return;
            confirmar.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(new NotificationChannel("atualizacao", "Atualização do app", NotificationManager.IMPORTANCE_HIGH));
            PendingIntent abrir = PendingIntent.getActivity(c, 4, confirmar, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, "atualizacao") : new Notification.Builder(c);
            nm.notify(8, b.setContentTitle("POOL · versão nova").setContentText("Toque para atualizar o app")
                .setSmallIcon(android.R.drawable.stat_sys_download_done).setAutoCancel(true).setContentIntent(abrir).build());
            return;
        }
        String msg = i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        Estado.p(c).edit().putString("atualizStatus", st == PackageInstaller.STATUS_SUCCESS ? "atualizado" : "falhou (" + st + "): " + msg).apply();
    }
}
