package br.com.araujoabreu.poolmotorista;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import org.json.JSONArray;
import org.json.JSONObject;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Envia a localização do carro ao servidor do POOL o tempo todo, mesmo com a tela apagada
 * (serviço em primeiro plano, com aviso fixo na barra do celular). O servidor mostra o carro
 * no mapa do painel e registra a entrada e a saída em cada cerca.
 *
 * Celular comum (do motorista): envia a cada ~10–15 s enquanto estiver ligado, como sempre foi.
 * "Celular do carro" (fica escondido no carro, no cabo USB):
 *   - cabo com energia (pós-chave ligado)  → modo RODANDO: GPS contínuo, envio a cada ~15 s;
 *   - cabo sem energia (carro desligado)   → modo ESTACIONADO: uma posição a cada 8 min,
 *     ou a cada 30 min quando a bateria do celular está em 50% ou menos.
 *   - liga sozinho quando o celular reinicia ou quando o app é atualizado.
 */
public class RastreioService extends Service implements LocationListener {
    static final String CANAL = "rastreio";
    static final String PREF = "rastreio";
    static final String ACAO_TIQUE = "br.com.araujoabreu.poolmotorista.TIQUE";
    static final String ACAO_AJUSTE = "br.com.araujoabreu.poolmotorista.AJUSTE";
    static final String ACAO_ENVIAR = "br.com.araujoabreu.poolmotorista.ENVIAR";
    static final long ENVIO_MS = 15000;
    static final long PARADO_MS = 8 * 60000L;           // 8 min: o painel continua mostrando o carro azul (cinza só depois de 10 min)
    static final long PARADO_ECONOMIA_MS = 30 * 60000L; // bateria do celular em 50% ou menos
    static final int BATERIA_ECONOMIA = 50;
    static final long VIGIA_MS = 15 * 60000L;  // alarme de segurança: religa o GPS/serviço se o Android tiver parado
    static final long PARADO_ENVIO_MS = 60000; // carro parado: manda a posição pelo menos 1 vez por minuto
    private long ultimaFixQualquer = 0;

    private LocationManager lm;
    private HandlerThread fio;
    private Handler h;
    private PowerManager.WakeLock trava;
    private BroadcastReceiver energia;
    private final List<JSONObject> fila = new ArrayList<>();
    private String veiculo, motorista, carro;
    private long ultimoTs = 0; private double ultLat, ultLng;
    private boolean gpsLigado = false, rodando = true;
    private Boolean naTomada = null; // estado do cabo vindo do aviso de energia (mais rápido que ler a bateria)

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        SharedPreferences p = getSharedPreferences(PREF, MODE_PRIVATE);
        if (carro == null) carro = "carro";
        try { iniciarPrimeiroPlano(false); } catch (Exception ignored) { } // obrigatório logo no início (alarme de segurança)
        if (intent != null && intent.hasExtra("cfg")) p.edit().putString("cfg", intent.getStringExtra("cfg")).putBoolean("ligado", true).apply();
        try {
            JSONObject c = new JSONObject(p.getString("cfg", "{}"));
            veiculo = c.optString("veiculo_id");
            motorista = c.optString("motorista_id", null); carro = c.optString("carro", "carro");
            if (c.optString("url").isEmpty() || veiculo.isEmpty()) throw new IllegalStateException();
        } catch (Exception e) { pararTudo(); return START_NOT_STICKY; }
        if (!p.getBoolean("ligado", false)) { pararTudo(); return START_NOT_STICKY; }
        iniciarPrimeiroPlano(false);
        if (fio == null) {
            fio = new HandlerThread("rastreio"); fio.start(); h = new Handler(fio.getLooper());
            lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            trava = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "pool:rastreio");
            trava.setReferenceCounted(false);
            energia = new BroadcastReceiver() {
                @Override public void onReceive(Context ctx, Intent i) {
                    naTomada = Intent.ACTION_POWER_CONNECTED.equals(i.getAction());
                    if (h != null) h.post(RastreioService.this::aplicarModo);
                }
            };
            IntentFilter f = new IntentFilter(); f.addAction(Intent.ACTION_POWER_CONNECTED); f.addAction(Intent.ACTION_POWER_DISCONNECTED);
            if (Build.VERSION.SDK_INT >= 33) registerReceiver(energia, f, null, h, Context.RECEIVER_NOT_EXPORTED);
            else registerReceiver(energia, f, null, h);
            Estado.autoPermissoes(this);
            carregarFila();
            h.postDelayed(this::enviarPeriodico, ENVIO_MS);
            h.postDelayed(this::vigiarGps, 60000);
        }
        String acao = intent != null ? intent.getAction() : null;
        if (ACAO_TIQUE.equals(acao)) h.post(this::tiqueParado);
        else if (ACAO_ENVIAR.equals(acao)) h.post(this::enviarTudo);
        else h.post(this::aplicarModo); // início, ajuste do "celular do carro" ou troca de motorista
        return START_STICKY;
    }

    // ---------- modos ----------
    private void aplicarModo() {
        boolean modoCarro = Estado.celularDoCarro(this);
        boolean tomada = naTomada != null ? naTomada : Estado.naTomada(this);
        rodando = !modoCarro || tomada;
        if (rodando) {
            cancelarAlarme();
            agendarVigia();
            trava.acquire();
            ligarGps();
            Estado.marcarModo(this, modoCarro ? "rodando" : "normal");
        } else {
            desligarGps();
            if (trava.isHeld()) trava.release();
            Estado.marcarModo(this, "estacionado");
            tiqueParado(); // pega uma posição agora e agenda a próxima
        }
        iniciarPrimeiroPlano(true); // atualiza o texto do aviso
    }

    private void ligarGps() {
        if (gpsLigado || lm == null) return;
        try {
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 5000, 0, this, fio.getLooper());
            if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 20000, 0, this, fio.getLooper());
            gpsLigado = true;
        } catch (SecurityException e) { pararTudo(); }
    }

    private void desligarGps() {
        if (lm != null) lm.removeUpdates(this);
        gpsLigado = false;
    }

    /** Carro desligado: acorda, pega uma posição, envia o que estiver na fila e agenda a próxima vez. */
    private void tiqueParado() {
        if (rodando) { ligarGps(); enviarTudo(); agendarVigia(); return; } // alarme de segurança
        
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        final PowerManager.WakeLock curta = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "pool:parado");
        curta.setReferenceCounted(false);
        curta.acquire(120000);
        agendarProximo();
        umaPosicao(l -> {
            if (l != null) onLocationChanged(l);
            enviarTudo();
            if (curta.isHeld()) curta.release();
        });
    }

    interface Recebe { void ok(Location l); }

    /** Uma posição só (GPS por até 60 s; sem GPS, usa a da rede se for recente). */
    private void umaPosicao(Recebe cb) {
        final AtomicBoolean feito = new AtomicBoolean(false);
        final CancellationSignal cs = new CancellationSignal();
        final LocationListener unico = new LocationListener() {
            @Override public void onLocationChanged(Location l) { if (feito.compareAndSet(false, true)) { lm.removeUpdates(this); cb.ok(l); } }
            @Override public void onProviderEnabled(String p) { }
            @Override public void onProviderDisabled(String p) { }
            @Override public void onStatusChanged(String p, int s, Bundle b) { }
        };
        try {
            if (Build.VERSION.SDK_INT >= 30) {
                lm.getCurrentLocation(LocationManager.GPS_PROVIDER, cs, h::post, l -> { if (l != null && feito.compareAndSet(false, true)) cb.ok(l); });
            } else {
                lm.requestSingleUpdate(LocationManager.GPS_PROVIDER, unico, fio.getLooper());
            }
        } catch (Exception e) { /* sem permissão ou GPS desligado: cai no tempo limite */ }
        h.postDelayed(() -> {
            if (!feito.compareAndSet(false, true)) return;
            cs.cancel();
            try { lm.removeUpdates(unico); } catch (Exception ignored) { }
            Location rede = null;
            try { rede = lm.getLastKnownLocation(LocationManager.NETWORK_PROVIDER); } catch (Exception ignored) { }
            cb.ok(rede != null && System.currentTimeMillis() - rede.getTime() < 3 * 60000L ? rede : null);
        }, 60000);
    }

    private PendingIntent intentTique() {
        Intent i = new Intent(this, RastreioService.class).setAction(ACAO_TIQUE);
        int fl = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        return Build.VERSION.SDK_INT >= 26 ? PendingIntent.getForegroundService(this, 1, i, fl) : PendingIntent.getService(this, 1, i, fl);
    }

    private void agendarProximo() {
        long ms = Estado.bateria(this) <= BATERIA_ECONOMIA ? PARADO_ECONOMIA_MS : PARADO_MS;
        AlarmManager am = (AlarmManager) getSystemService(ALARM_SERVICE);
        am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + ms, intentTique());
    }

    /** Rodando: alarme a cada 15 min que acorda/religa o serviço se o Android o tiver parado. */
    private void agendarVigia() {
        AlarmManager am = (AlarmManager) getSystemService(ALARM_SERVICE);
        am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + VIGIA_MS, intentTique());
    }

    /** A cada minuto: se o GPS ficou mais de 2 min sem dar posição, desliga e liga de novo. */
    private void vigiarGps() {
        if (rodando && gpsLigado && System.currentTimeMillis() - ultimaFixQualquer > 120000) { desligarGps(); ligarGps(); }
        if (rodando && trava != null && !trava.isHeld()) trava.acquire();
        if (h != null) h.postDelayed(this::vigiarGps, 60000);
    }

    // fila guardada no celular: se o Android fechar o app sem sinal, as posições não se perdem
    private void salvarFila() {
        try { JSONArray a; synchronized (fila) { a = new JSONArray(); for (JSONObject o : fila) a.put(o); }
            getSharedPreferences(PREF, MODE_PRIVATE).edit().putString("filaSalva", a.toString()).apply(); } catch (Exception ignored) { }
    }
    private void carregarFila() {
        try { JSONArray a = new JSONArray(getSharedPreferences(PREF, MODE_PRIVATE).getString("filaSalva", "[]"));
            synchronized (fila) { for (int i = 0; i < a.length(); i++) fila.add(a.getJSONObject(i)); }
            getSharedPreferences(PREF, MODE_PRIVATE).edit().remove("filaSalva").apply(); } catch (Exception ignored) { }
    }

    private void cancelarAlarme() {
        AlarmManager am = (AlarmManager) getSystemService(ALARM_SERVICE);
        am.cancel(intentTique());
    }

    /** soAtualizar = true: o serviço já está em primeiro plano, só troca o texto do aviso. */
    private void iniciarPrimeiroPlano(boolean soAtualizar) {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(new NotificationChannel(CANAL, "Localização do carro", NotificationManager.IMPORTANCE_LOW));
        PendingIntent abrir = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        String texto = rodando ? "Enviando a posição do " + carro + " para a central"
            : "Carro desligado · posição a cada " + (Estado.bateria(this) <= BATERIA_ECONOMIA ? "30" : "8") + " min";
        Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(this, CANAL) : new Notification.Builder(this);
        Notification n = b.setContentTitle("POOL · localização ligada").setContentText(texto)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation).setOngoing(true).setContentIntent(abrir).build();
        if (soAtualizar) { nm.notify(7, n); return; }
        if (Build.VERSION.SDK_INT >= 29) startForeground(7, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION); else startForeground(7, n);
    }

    // ---------- posições ----------
    @Override
    public void onLocationChanged(Location l) {
        long agora = System.currentTimeMillis();
        boolean gps = LocationManager.GPS_PROVIDER.equals(l.getProvider());
        if (gps) ultimaFixQualquer = agora;
        long ts = l.getTime() > 0 ? l.getTime() : agora;
        if (ts <= ultimoTs) return; // posição repetida ou mais velha que a última enviada
        // precisão: GPS até 80 m; sem GPS há mais de 90 s (coberto, dentro de prédio), aceita a da rede até 300 m
        float prec = l.hasAccuracy() ? l.getAccuracy() : 0;
        if (prec > 80 && (gps || agora - ultimoTs < 90000 || prec > 300)) return;
        if (!gps && agora - ultimaFixQualquer < 30000) return; // tem GPS bom: ignora a rede
        float[] d = new float[1];
        if (ultimoTs > 0) {
            Location.distanceBetween(ultLat, ultLng, l.getLatitude(), l.getLongitude(), d);
            // andando: a cada ~10 s; parado: 1 vez por minuto (o carro continua azul no mapa e a cerca não fecha)
            if (ts - ultimoTs < 10000) return;
            if (d[0] < 10 && ts - ultimoTs < PARADO_ENVIO_MS) return;
        }
        ultimoTs = ts; ultLat = l.getLatitude(); ultLng = l.getLongitude();
        try {
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US); f.setTimeZone(TimeZone.getTimeZone("UTC"));
            JSONObject o = new JSONObject();
            // todas as posições com as MESMAS chaves (o servidor recusa o lote inteiro se uma tiver campo a menos)
            o.put("veiculo_id", veiculo); o.put("motorista_id", motorista != null && !motorista.isEmpty() ? motorista : JSONObject.NULL);
            o.put("lat", Math.round(l.getLatitude() * 1e6) / 1e6); o.put("lng", Math.round(l.getLongitude() * 1e6) / 1e6);
            o.put("precisao", l.hasAccuracy() ? (Object) Math.round(l.getAccuracy()) : JSONObject.NULL);
            o.put("velocidade", l.hasSpeed() ? (Object) (Math.round(l.getSpeed() * 10) / 10.0) : JSONObject.NULL);
            o.put("em", f.format(new Date(ts))); o.put("fonte", "apk");
            synchronized (fila) { fila.add(o); while (fila.size() > 5000) fila.remove(0); }
            Estado.marcarPosicao(this, ts);
        } catch (Exception ignored) { }
    }

    private void enviarPeriodico() {
        if (rodando) enviarTudo();
        if (h != null) h.postDelayed(this::enviarPeriodico, ENVIO_MS);
    }

    /** Posições + viagens lançadas pela multimídia + (celular do carro, no cabo) cadastros e atualização do app. */
    private void enviarTudo() {
        enviar();
        Viagens.enviarFila(this);
        if (Estado.celularDoCarro(this)) Viagens.atualizarCadastrosSeVelho(this);
        if (rodando) Atualizador.verificarSeHora(this); // procura versão nova do app a cada 6 h (todos os celulares)
    }

    static final String[] COLUNAS = { "veiculo_id", "motorista_id", "lat", "lng", "precisao", "velocidade", "em", "fonte" };

    private void enviar() {
        List<JSONObject> lote;
        synchronized (fila) { if (fila.isEmpty()) return; lote = new ArrayList<>(fila.subList(0, Math.min(200, fila.size()))); }
        try {
            JSONArray a = new JSONArray();
            for (JSONObject o : lote) { // posições antigas da fila (APK 1.4) podem estar sem algum campo
                for (String k : COLUNAS) if (!o.has(k)) o.put(k, JSONObject.NULL);
                a.put(o);
            }
            try {
                Estado.supabase(this, "POST", "/rest/v1/posicoes?columns=veiculo_id,motorista_id,lat,lng,precisao,velocidade,em,fonte", a.toString(), "return=minimal");
            } catch (IllegalStateException e) {
                // recusa definitiva do servidor (dado inválido): descarta o lote para não travar a fila para sempre
                String m = String.valueOf(e.getMessage());
                if (!(m.startsWith("HTTP 400") || m.startsWith("HTTP 409") || m.startsWith("HTTP 422"))) throw e;
                Estado.p(this).edit().putString("ultErroEnvio", m.length() > 200 ? m.substring(0, 200) : m).apply();
            }
            int resta;
            synchronized (fila) { fila.subList(0, Math.min(lote.size(), fila.size())).clear(); resta = fila.size(); }
            Estado.marcarEnvio(this, System.currentTimeMillis(), resta);
        } catch (Exception e) { /* sem sinal: tenta de novo no próximo envio */
            synchronized (fila) { Estado.marcarPendentes(this, fila.size()); }
            salvarFila();
        }
    }

    @Override public void onProviderEnabled(String p) { }
    @Override public void onProviderDisabled(String p) { }
    @Override public void onStatusChanged(String p, int s, Bundle b) { }

    private void pararTudo() {
        cancelarAlarme();
        try { stopForeground(true); } catch (Exception ignored) { }
        stopSelf();
    }

    @Override
    public void onDestroy() {
        cancelarAlarme();
        if (energia != null) { try { unregisterReceiver(energia); } catch (Exception ignored) { } energia = null; }
        desligarGps();
        salvarFila();
        if (h != null) { h.removeCallbacksAndMessages(null); h.post(this::enviar); }
        if (fio != null) fio.quitSafely();
        if (trava != null && trava.isHeld()) trava.release();
        Estado.marcarModo(this, "desligado");
        super.onDestroy();
    }
}
