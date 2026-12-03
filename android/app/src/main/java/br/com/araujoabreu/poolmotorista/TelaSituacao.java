package br.com.araujoabreu.poolmotorista;

import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import androidx.car.app.CarContext;
import androidx.car.app.CarToast;
import androidx.car.app.Screen;
import androidx.car.app.model.Action;
import androidx.car.app.model.ActionStrip;
import androidx.car.app.model.ItemList;
import androidx.car.app.model.ListTemplate;
import androidx.car.app.model.MessageTemplate;
import androidx.car.app.model.Row;
import androidx.car.app.model.Template;
import androidx.car.app.model.Toggle;
import androidx.lifecycle.Lifecycle;
import androidx.lifecycle.LifecycleEventObserver;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.List;

/** Tela inicial na multimídia: carro e motorista, situação do envio para a central, nova viagem e ajuste do celular do carro. */
public class TelaSituacao extends Screen {
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final Runnable tique = new Runnable() { @Override public void run() { invalidate(); ui.postDelayed(this, 15000); } };

    TelaSituacao(CarContext c) {
        super(c);
        getLifecycle().addObserver((LifecycleEventObserver) (dono, ev) -> {
            if (ev == Lifecycle.Event.ON_START) { ui.postDelayed(tique, 15000); carregarCadastros(false); }
            else if (ev == Lifecycle.Event.ON_STOP) ui.removeCallbacks(tique);
        });
    }

    private Context ctx() { return getCarContext(); }

    private void carregarCadastros(boolean forcar) {
        final Context app = ctx().getApplicationContext();
        new Thread(() -> {
            boolean ok = true;
            try { if (forcar) Viagens.atualizarCadastros(app); else Viagens.atualizarCadastrosSeVelho(app); } catch (Exception e) { ok = false; }
            final boolean fim = ok;
            ui.post(() -> { if (forcar) CarToast.makeText(getCarContext(), fim ? "Listas atualizadas." : "Sem internet: usando as listas guardadas.", CarToast.LENGTH_SHORT).show(); invalidate(); });
        }).start();
    }

    @Override
    public Template onGetTemplate() {
        Context c = ctx();
        if (!Estado.temCfg(c)) {
            return new MessageTemplate.Builder("Abra o app POOL Motorista no celular uma vez, entre com a matrícula e escolha o carro. Depois disso, tudo funciona por aqui.")
                .setTitle("POOL").setHeaderAction(Action.APP_ICON).build();
        }
        JSONObject cf = Estado.cfg(c);
        ItemList.Builder l = new ItemList.Builder();

        String nome = cf.optString("nome", "");
        l.addItem(new Row.Builder().setTitle(cf.optString("carro", "Carro"))
            .addText("Motorista: " + (nome.isEmpty() ? "não escolhido" : nome) + " · toque para trocar")
            .setBrowsable(true).setOnClickListener(this::trocarMotorista).build());

        if (Estado.ligado(c)) {
            l.addItem(new Row.Builder().setTitle("Localização para a central").addText(textoEnvio(c)).addText(textoModo(c)).build());
        } else {
            l.addItem(new Row.Builder().setTitle("Localização desligada").addText("Toque para ligar o envio para a central").setOnClickListener(this::ligarRastreio).build());
        }

        int pend = Viagens.pendentes(c);
        l.addItem(new Row.Builder().setTitle("Nova viagem")
            .addText(pend > 0 ? pend + " viagem(ns) esperando internet para enviar" : "Origem, destino e passageiros")
            .setBrowsable(true).setOnClickListener(() -> getScreenManager().push(new TelaViagem(getCarContext()))).build());

        l.addItem(new Row.Builder().setTitle("Celular fica no carro")
            .addText("Liga sozinho e envia a cada 8 min com o carro desligado (30 min com bateria em 50% ou menos)")
            .setToggle(new Toggle.Builder(marcado -> {
                Estado.definirCelularDoCarro(getCarContext(), marcado);
                avisarServico();
                invalidate();
            }).setChecked(Estado.celularDoCarro(c)).build()).build());

        ActionStrip barra = new ActionStrip.Builder()
            .addAction(new Action.Builder().setTitle("Atualizar listas").setOnClickListener(() -> carregarCadastros(true)).build()).build();
        return new ListTemplate.Builder().setTitle("POOL · " + cf.optString("carro", "")).setHeaderAction(Action.APP_ICON)
            .setActionStrip(barra).setSingleList(l.build()).build();
    }

    private static String textoEnvio(Context c) {
        long ult = Estado.p(c).getLong("ultEnvioOk", 0);
        int pend = Estado.p(c).getInt("filaPos", 0);
        String s;
        if (ult == 0) s = "Ainda não enviou nenhuma posição";
        else {
            long min = (System.currentTimeMillis() - ult) / 60000;
            s = "Central recebeu " + (min < 1 ? "agora há pouco" : "há " + min + " min");
        }
        return pend > 0 ? s + " · " + pend + " posição(ões) na fila" : s;
    }

    private static String textoModo(Context c) {
        String m = Estado.p(c).getString("modo", "");
        String modo = "rodando".equals(m) ? "Carro ligado: envio a cada 15 s"
            : "estacionado".equals(m) ? "Carro desligado: envio econômico"
            : "normal".equals(m) ? "Envio a cada 15 s" : "Iniciando...";
        return modo + " · bateria " + Estado.bateria(c) + "%";
    }

    private void trocarMotorista() {
        JSONArray mot = Viagens.cad(ctx()).optJSONArray("motoristas");
        final List<String> nomes = new ArrayList<>(); final List<String> ids = new ArrayList<>();
        if (mot != null) for (int i = 0; i < mot.length(); i++) {
            JSONObject m = mot.optJSONObject(i);
            if (m != null) { nomes.add(m.optString("nome")); ids.add(m.optString("id")); }
        }
        getScreenManager().pushForResult(new TelaEscolha(getCarContext(), "Quem está dirigindo?", nomes), r -> {
            if (r == null) return;
            int i = nomes.indexOf((String) r);
            if (i < 0) return;
            try {
                JSONObject cf = Estado.cfg(getCarContext());
                cf.put("motorista_id", ids.get(i)); cf.put("nome", nomes.get(i));
                Estado.salvarCfg(getCarContext(), cf);
            } catch (Exception ignored) { }
            avisarServico();
            CarToast.makeText(getCarContext(), "Motorista: " + r, CarToast.LENGTH_SHORT).show();
        });
    }

    /** O serviço relê a configuração (motorista, celular do carro) sem parar o envio. */
    private void avisarServico() {
        if (!Estado.ligado(ctx())) return;
        try { ctx().startService(new Intent(ctx(), RastreioService.class).setAction(RastreioService.ACAO_AJUSTE)); } catch (Exception ignored) { }
    }

    private void ligarRastreio() {
        Estado.p(ctx()).edit().putBoolean("ligado", true).apply();
        Intent s = new Intent(ctx(), RastreioService.class);
        try {
            if (Build.VERSION.SDK_INT >= 26) ctx().startForegroundService(s); else ctx().startService(s);
            CarToast.makeText(getCarContext(), "Localização ligada.", CarToast.LENGTH_SHORT).show();
        } catch (Exception e) {
            Estado.p(ctx()).edit().putBoolean("ligado", false).apply();
            CarToast.makeText(getCarContext(), "O Android não deixou ligar daqui. Abra o app no celular.", CarToast.LENGTH_LONG).show();
        }
        invalidate();
    }
}
