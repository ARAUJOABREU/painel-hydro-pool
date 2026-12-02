package br.com.araujoabreu.poolmotorista;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

/**
 * Envia a localização do carro ao servidor do POOL o tempo todo, mesmo com a tela apagada
 * (serviço em primeiro plano, com aviso fixo na barra do celular). O servidor mostra o carro
 * no mapa do painel e registra a entrada e a saída em cada cerca.
 */
public class RastreioService extends Service implements LocationListener {
    static final String CANAL = "rastreio";
    static final String PREF = "rastreio";
    private LocationManager lm;
    private HandlerThread fio;
    private Handler h;
    private PowerManager.WakeLock trava;
    private final List<JSONObject> fila = new ArrayList<>();
    private String url, chave, veiculo, motorista, carro;
    private long ultimoTs = 0; private double ultLat, ultLng;

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        SharedPreferences p = getSharedPreferences(PREF, MODE_PRIVATE);
        if (intent != null && intent.hasExtra("cfg")) p.edit().putString("cfg", intent.getStringExtra("cfg")).putBoolean("ligado", true).apply();
        try {
            JSONObject c = new JSONObject(p.getString("cfg", "{}"));
            url = c.optString("url"); chave = c.optString("chave"); veiculo = c.optString("veiculo_id");
            motorista = c.optString("motorista_id", null); carro = c.optString("carro", "carro");
        } catch (Exception e) { stopSelf(); return START_NOT_STICKY; }
        if (url.isEmpty() || veiculo.isEmpty()) { stopSelf(); return START_NOT_STICKY; }
        iniciarPrimeiroPlano();
        if (lm == null) {
            fio = new HandlerThread("rastreio"); fio.start(); h = new Handler(fio.getLooper());
            lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
            try {
                lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 10000, 10, this, fio.getLooper());
                if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 30000, 25, this, fio.getLooper());
            } catch (SecurityException e) { stopSelf(); return START_NOT_STICKY; }
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            trava = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "pool:rastreio"); trava.acquire();
            h.postDelayed(this::enviarPeriodico, 15000);
        }
        return START_STICKY;
    }

    private void iniciarPrimeiroPlano() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(new NotificationChannel(CANAL, "Localização do carro", NotificationManager.IMPORTANCE_LOW));
        PendingIntent abrir = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CANAL) : new Notification.Builder(this);
        Notification n = b.setContentTitle("POOL · localização ligada").setContentText("Enviando a posição do " + carro + " para a central")
            .setSmallIcon(android.R.drawable.ic_menu_mylocation).setOngoing(true).setContentIntent(abrir).build();
        if (Build.VERSION.SDK_INT >= 29) startForeground(7, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION); else startForeground(7, n);
    }

    @Override
    public void onLocationChanged(Location l) {
        if (l.hasAccuracy() && l.getAccuracy() > 80) return;
        long ts = l.getTime() > 0 ? l.getTime() : System.currentTimeMillis();
        float[] d = new float[1];
        if (ultimoTs > 0) { Location.distanceBetween(ultLat, ultLng, l.getLatitude(), l.getLongitude(), d); if (ts - ultimoTs < 10000 && d[0] < 10) return; }
        ultimoTs = ts; ultLat = l.getLatitude(); ultLng = l.getLongitude();
        try {
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US); f.setTimeZone(TimeZone.getTimeZone("UTC"));
            JSONObject o = new JSONObject();
            o.put("veiculo_id", veiculo); if (motorista != null && !motorista.isEmpty()) o.put("motorista_id", motorista);
            o.put("lat", Math.round(l.getLatitude() * 1e6) / 1e6); o.put("lng", Math.round(l.getLongitude() * 1e6) / 1e6);
            if (l.hasAccuracy()) o.put("precisao", Math.round(l.getAccuracy()));
            if (l.hasSpeed()) o.put("velocidade", Math.round(l.getSpeed() * 10) / 10.0);
            o.put("em", f.format(new Date(ts))); o.put("fonte", "apk");
            synchronized (fila) { fila.add(o); while (fila.size() > 5000) fila.remove(0); }
        } catch (Exception ignored) { }
    }

    private void enviarPeriodico() { enviar(); if (h != null) h.postDelayed(this::enviarPeriodico, 15000); }

    private void enviar() {
        List<JSONObject> lote;
        synchronized (fila) { if (fila.isEmpty()) return; lote = new ArrayList<>(fila.subList(0, Math.min(200, fila.size()))); }
        try {
            HttpURLConnection c = (HttpURLConnection) new URL(url + "/rest/v1/posicoes").openConnection();
            c.setRequestMethod("POST"); c.setDoOutput(true); c.setConnectTimeout(10000); c.setReadTimeout(15000);
            c.setRequestProperty("apikey", chave); c.setRequestProperty("Authorization", "Bearer " + chave);
            c.setRequestProperty("Content-Type", "application/json"); c.setRequestProperty("Prefer", "return=minimal");
            JSONArray a = new JSONArray(); for (JSONObject o : lote) a.put(o);
            try (OutputStream os = c.getOutputStream()) { os.write(a.toString().getBytes(StandardCharsets.UTF_8)); }
            int st = c.getResponseCode(); c.disconnect();
            if (st < 300) synchronized (fila) { fila.subList(0, Math.min(lote.size(), fila.size())).clear(); }
        } catch (Exception ignored) { /* sem sinal: tenta de novo em 15 s */ }
    }

    @Override public void onProviderEnabled(String p) { }
    @Override public void onProviderDisabled(String p) { }
    @Override public void onStatusChanged(String p, int s, Bundle b) { }

    @Override
    public void onDestroy() {
        if (lm != null) lm.removeUpdates(this);
        if (h != null) { h.removeCallbacksAndMessages(null); final Handler hh = h; hh.post(this::enviar); }
        if (fio != null) fio.quitSafely();
        if (trava != null && trava.isHeld()) trava.release();
        super.onDestroy();
    }
}
