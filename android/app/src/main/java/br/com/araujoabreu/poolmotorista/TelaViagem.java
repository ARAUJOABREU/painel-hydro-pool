package br.com.araujoabreu.poolmotorista;

import android.content.Intent;
import androidx.car.app.CarContext;
import androidx.car.app.CarToast;
import androidx.car.app.Screen;
import androidx.car.app.model.Action;
import androidx.car.app.model.ActionStrip;
import androidx.car.app.model.ItemList;
import androidx.car.app.model.ListTemplate;
import androidx.car.app.model.Row;
import androidx.car.app.model.Template;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * Nova viagem pela multimídia: origem, destino e passageiros (gerência + Hydro/Terceiro).
 * A hora em que o POOL chegou no passageiro é a hora do "Salvar". Para lançar com o carro parado.
 */
public class TelaViagem extends Screen {
    private String origem = "", destino = "";
    private final List<String[]> passageiros = new ArrayList<>();
    private boolean salvando = false;

    TelaViagem(CarContext c) { super(c); }

    private List<String> locais() { return Viagens.lista(Viagens.cad(getCarContext()), "locais"); }

    @Override
    public Template onGetTemplate() {
        ItemList.Builder l = new ItemList.Builder();
        l.addItem(new Row.Builder().setTitle("Origem").addText(origem.isEmpty() ? "Toque para escolher" : origem).setBrowsable(true)
            .setOnClickListener(() -> getScreenManager().pushForResult(new TelaEscolha(getCarContext(), "Origem", locais()), r -> { if (r != null) origem = (String) r; })).build());
        l.addItem(new Row.Builder().setTitle("Destino").addText(destino.isEmpty() ? "Toque para escolher" : destino).setBrowsable(true)
            .setOnClickListener(() -> getScreenManager().pushForResult(new TelaEscolha(getCarContext(), "Destino", locais()), r -> { if (r != null) destino = (String) r; })).build());
        l.addItem(new Row.Builder().setTitle("Passageiros: " + passageiros.size()).addText(passageiros.isEmpty() ? "Toque para adicionar" : resumo() + " · toque para adicionar outro")
            .setBrowsable(true).setOnClickListener(this::adicionarPassageiro).build());
        if (!passageiros.isEmpty())
            l.addItem(new Row.Builder().setTitle("Tirar o último passageiro").setOnClickListener(() -> { passageiros.remove(passageiros.size() - 1); invalidate(); }).build());
        l.addItem(new Row.Builder().setTitle(salvando ? "Salvando..." : "Salvar viagem").addText("Chegou no passageiro agora").setOnClickListener(this::salvar).build());
        ActionStrip barra = new ActionStrip.Builder().addAction(new Action.Builder().setTitle("Salvar").setOnClickListener(this::salvar).build()).build();
        return new ListTemplate.Builder().setTitle("Nova viagem").setHeaderAction(Action.BACK).setActionStrip(barra).setSingleList(l.build()).build();
    }

    private String resumo() {
        StringBuilder s = new StringBuilder();
        for (String[] p : passageiros) { if (s.length() > 0) s.append(", "); s.append(p[0]).append(" ").append(p[1]); }
        return s.toString();
    }

    private void adicionarPassageiro() {
        List<String> ger = Viagens.lista(Viagens.cad(getCarContext()), "gerencias");
        if (ger.isEmpty()) ger = Arrays.asList(Viagens.GERENCIAS);
        getScreenManager().pushForResult(new TelaEscolha(getCarContext(), "Gerência do passageiro", ger), g -> {
            if (g == null) return;
            getScreenManager().pushForResult(new TelaEscolha(getCarContext(), "Vínculo · " + g, Arrays.asList("Hydro", "Terceiro")), v -> {
                if (v != null) passageiros.add(new String[]{(String) g, (String) v});
            });
        });
    }

    private void salvar() {
        if (salvando) return;
        if (origem.isEmpty() || destino.isEmpty()) { aviso("Escolha a origem e o destino."); return; }
        if (passageiros.isEmpty()) { aviso("Adicione pelo menos um passageiro."); return; }
        try {
            int n = Viagens.lancar(getCarContext(), origem, destino, new ArrayList<>(passageiros));
            salvando = true;
            // o serviço de rastreio envia (ou guarda até ter internet)
            boolean enviou = false;
            if (Estado.ligado(getCarContext())) {
                try { getCarContext().startService(new Intent(getCarContext(), RastreioService.class).setAction(RastreioService.ACAO_ENVIAR)); enviou = true; }
                catch (Exception ignored) { }
            }
            if (!enviou) { final android.content.Context app = getCarContext().getApplicationContext(); new Thread(() -> Viagens.enviarFila(app)).start(); }
            aviso("Viagem salva: " + n + " passageiro(s).");
            getScreenManager().pop();
        } catch (Exception e) { aviso("Não salvou: " + e.getMessage()); }
    }

    private void aviso(String t) { CarToast.makeText(getCarContext(), t, CarToast.LENGTH_LONG).show(); }
}
