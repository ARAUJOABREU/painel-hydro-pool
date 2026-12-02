package br.com.araujoabreu.poolmotorista;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.speech.RecognizerIntent;
import android.speech.tts.TextToSpeech;
import android.Manifest;
import android.content.pm.PackageManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.Locale;

/**
 * Atalho do app do motorista: abre a página do POOL em tela cheia.
 * O conteúdo vem do site (atualiza sozinho) e funciona sem internet pelo service worker da página.
 * Ditado e leitura em voz alta usam o reconhecimento e a voz do próprio Android (podem funcionar offline).
 */
public class MainActivity extends Activity {
    private static final String URL = "https://araujoabreu.github.io/painel-hydro-pool/motorista.html";
    private static final String HOST = "araujoabreu.github.io";
    private static final int PEDIDO_VOZ = 7;
    private static final int PEDIDO_GPS = 8;
    private String geoOrigem = null;
    private GeolocationPermissions.Callback geoCb = null;
    private WebView web;
    private TextToSpeech tts;
    private String vozId = null;

    @Override
    protected void onCreate(Bundle salvo) {
        super.onCreate(salvo);
        web = new WebView(this);
        setContentView(web);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUserAgentString(s.getUserAgentString() + " POOLMotoristaApp/1.1");
        s.setGeolocationEnabled(true);
        web.setWebChromeClient(new WebChromeClient() {
            // GPS do app: libera a localização para a página do POOL (a permissão do Android é pedida uma vez)
            @Override
            public void onGeolocationPermissionsShowPrompt(String origem, GeolocationPermissions.Callback cb) {
                boolean ok = origem != null && origem.contains(HOST);
                if (ok && checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
                    geoOrigem = origem; geoCb = cb;
                    requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, PEDIDO_GPS);
                    return;
                }
                cb.invoke(origem, ok, false);
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (HOST.equals(u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) { }
                return true;
            }
        });
        web.addJavascriptInterface(new Ponte(), "AndroidVoz");
        tts = new TextToSpeech(this, st -> { if (st == TextToSpeech.SUCCESS) tts.setLanguage(new Locale("pt", "BR")); });
        if (salvo != null) web.restoreState(salvo); else web.loadUrl(URL);
    }

    class Ponte {
        @JavascriptInterface
        public boolean disponivel() { return true; }

        @JavascriptInterface
        public void ouvir(String id) {
            runOnUiThread(() -> {
                vozId = id;
                Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR");
                i.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3);
                i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
                i.putExtra(RecognizerIntent.EXTRA_PROMPT, "Pode falar");
                try { startActivityForResult(i, PEDIDO_VOZ); }
                catch (ActivityNotFoundException e) { devolver("window.__vozErro && window.__vozErro(" + JSONObject.quote(id) + ")"); }
            });
        }

        @JavascriptInterface
        public void falar(String texto) {
            if (tts != null) tts.speak(texto, TextToSpeech.QUEUE_FLUSH, null, "pool");
        }

        @JavascriptInterface
        public void calar() { if (tts != null) tts.stop(); }
    }

    private void devolver(String js) { runOnUiThread(() -> web.evaluateJavascript(js, null)); }

    @Override
    protected void onActivityResult(int pedido, int resultado, Intent dados) {
        super.onActivityResult(pedido, resultado, dados);
        if (pedido != PEDIDO_VOZ || vozId == null) return;
        String id = JSONObject.quote(vozId);
        vozId = null;
        ArrayList<String> r = (resultado == RESULT_OK && dados != null) ? dados.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS) : null;
        if (r == null || r.isEmpty()) devolver("window.__vozErro && window.__vozErro(" + id + ")");
        else devolver("window.__vozResultado && window.__vozResultado(" + id + "," + new JSONArray(r).toString() + ")");
    }

    @Override
    public void onRequestPermissionsResult(int pedido, String[] perms, int[] res) {
        super.onRequestPermissionsResult(pedido, perms, res);
        if (pedido == PEDIDO_GPS && geoCb != null) {
            boolean ok = res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED;
            geoCb.invoke(geoOrigem, ok, false);
            geoCb = null;
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle b) { super.onSaveInstanceState(b); web.saveState(b); }

    @Override
    public void onBackPressed() { if (web.canGoBack()) web.goBack(); else super.onBackPressed(); }

    @Override
    protected void onDestroy() { if (tts != null) tts.shutdown(); super.onDestroy(); }
}
