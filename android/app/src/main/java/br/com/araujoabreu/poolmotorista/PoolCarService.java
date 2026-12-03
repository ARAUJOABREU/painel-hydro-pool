package br.com.araujoabreu.poolmotorista;

import android.content.Intent;
import androidx.car.app.CarAppService;
import androidx.car.app.Screen;
import androidx.car.app.Session;
import androidx.car.app.validation.HostValidator;

/** Entrada do app na multimídia (Android Auto). Abre na tela de situação do carro. */
public class PoolCarService extends CarAppService {
    @Override
    public HostValidator createHostValidator() {
        // só aceita o Android Auto oficial (lista de assinaturas do Google que vem na biblioteca)
        return new HostValidator.Builder(getApplicationContext())
            .addAllowedHosts(androidx.car.app.R.array.hosts_allowlist_sample)
            .build();
    }

    @Override
    public Session onCreateSession() {
        return new Session() {
            @Override
            public Screen onCreateScreen(Intent intent) { return new TelaSituacao(getCarContext()); }
        };
    }
}
