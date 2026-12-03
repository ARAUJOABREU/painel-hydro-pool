package br.com.araujoabreu.poolmotorista;

import androidx.car.app.CarContext;
import androidx.car.app.Screen;
import androidx.car.app.constraints.ConstraintManager;
import androidx.car.app.model.Action;
import androidx.car.app.model.ItemList;
import androidx.car.app.model.ListTemplate;
import androidx.car.app.model.Row;
import androidx.car.app.model.Template;
import androidx.car.app.versioning.CarAppApiLevels;
import java.util.List;

/**
 * Lista para escolher um item (local, gerência, vínculo, motorista). Devolve o texto escolhido como resultado.
 * Respeita o limite de linhas da multimídia; o que não couber vai para "Mais opções".
 */
public class TelaEscolha extends Screen {
    private final String titulo;
    private final List<String> opcoes;
    private final int inicio;

    TelaEscolha(CarContext c, String titulo, List<String> opcoes) { this(c, titulo, opcoes, 0); }

    private TelaEscolha(CarContext c, String titulo, List<String> opcoes, int inicio) {
        super(c); this.titulo = titulo; this.opcoes = opcoes; this.inicio = inicio;
    }

    static int limite(CarContext c) {
        try {
            if (c.getCarAppApiLevel() >= CarAppApiLevels.LEVEL_2)
                return Math.max(2, c.getCarService(ConstraintManager.class).getContentLimit(ConstraintManager.CONTENT_LIMIT_TYPE_LIST));
        } catch (Exception ignored) { }
        return 6;
    }

    @Override
    public Template onGetTemplate() {
        int lim = limite(getCarContext());
        boolean temMais = opcoes.size() - inicio > lim;
        int fim = temMais ? inicio + lim - 1 : opcoes.size();
        ItemList.Builder lista = new ItemList.Builder();
        for (int i = inicio; i < fim; i++) {
            final String op = opcoes.get(i);
            lista.addItem(new Row.Builder().setTitle(op).setOnClickListener(() -> { setResult(op); finish(); }).build());
        }
        if (temMais) {
            lista.addItem(new Row.Builder().setTitle("Mais opções").setBrowsable(true).setOnClickListener(() ->
                getScreenManager().pushForResult(new TelaEscolha(getCarContext(), titulo, opcoes, fim), r -> {
                    if (r != null) { setResult(r); finish(); }
                })).build());
        }
        if (opcoes.isEmpty()) lista.setNoItemsMessage("Nada cadastrado ainda. Abra o app no celular com internet.");
        return new ListTemplate.Builder().setTitle(titulo).setHeaderAction(Action.BACK).setSingleList(lista.build()).build();
    }
}
