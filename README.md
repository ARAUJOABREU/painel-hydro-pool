# Painel HYDRO · POOL de Transportes

Painel web da Central de Transportes MPSA. Os dados ficam no **Supabase**, e o site é publicado no **GitHub Pages**. Todas as alterações aparecem **em tempo real** para quem estiver com o painel aberto.

## O que o painel faz

| Aba | Para que serve |
|---|---|
| **Visão Geral** | Indicadores e gráficos de todas as demandas, com um único filtro de mês, canal, tipo, status, motorista e gerência. Clicar numa barra abre a lista já filtrada. |
| **Demandas** | Tabela única com POOL interno, extras e táxi. Permite criar, editar e excluir demandas, além de classificar, mudar status e atribuir motorista ou veículo **em lote**. Importa planilhas Excel/CSV sem duplicar o que já existe e exporta para Excel. |
| **Folhas do POOL** | Anexe o PDF (ou foto) da folha manuscrita "Controle de Viagem Serviço POOL". O painel lê com o **Google Gemini (plano gratuito)** pela função `ler-folha` no Supabase, mostra as linhas ao lado da folha para conferir/corrigir e salva no POOL Interno. Precisa do segredo `GEMINI_API_KEY` em Supabase → Edge Functions → Secrets (chave grátis em aistudio.google.com). |
| **Distribuição** | Quadro por motorista para **dividir as demandas do dia**. Os cartões são arrastados entre colunas, ou o botão "Distribuir automaticamente" equilibra a carga. |
| **Horas Extras** | Lançamento e acompanhamento de horas extras por colaborador e por mês. |
| **Equipe** | Fichas dos colaboradores, com foto, CNH, treinamentos e número de atendimentos. |
| **Cadastros** | Tipos de demanda (com cor), veículos e nível de acesso dos usuários. |
| **Contrato e Segurança** | Estrutura do contrato e compromissos operacionais. |

## Acesso

> **Hoje o painel está em modo aberto (sem login):** qualquer pessoa com o link vê e edita os dados.
> Para voltar a exigir login, mude `EXIGIR_LOGIN` para `true` em `js/config.js` e apague as regras `publico_total` no Supabase (veja o fim de `supabase/schema.sql`).

Com login ativado:

- Quem não está logado não vê nada: o login usa e-mail e senha (Supabase Auth).
- **Administrador** pode tudo. **Editor** cria e edita demandas e horas extras. **Somente leitura** só visualiza.
- Para dar acesso a uma pessoa: no Supabase, abra **Authentication → Users → Add user** e informe e-mail e senha (marque *Auto Confirm User*). O primeiro usuário criado vira administrador. Os seguintes entram como editores, e o nível pode ser mudado em **Cadastros → Usuários**.

## Importar a planilha do POOL

Em **Demandas → Importar planilha**, escolha o Excel (ex.: aba "Pool Unificado"). O importador:

- encontra o cabeçalho sozinho (Data, Carro, Motorista, Rota origem/destino, Horário saída/chegada, Gerência/Área, Hydro/Terceiro, Nome do cliente, Observações…);
- padroniza veículos (`Pool 02` → `POOL 002`), áreas (maiúsculas) e nomes de motoristas;
- avisa sobre motoristas não identificados, veículos não cadastrados e datas com ano suspeito;
- **ignora linhas que já existem**, então pode reimportar a mesma planilha sem duplicar.

## Estrutura

```
index.html          página
css/style.css       visual
js/config.js        URL e chave pública do Supabase
js/app.js           aplicação
supabase/schema.sql esquema do banco (tabelas, segurança, tempo real)
```
