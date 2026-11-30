// Configuração pública do Supabase.
// A chave "publishable" é feita para ficar no navegador: quem protege os dados é o
// login + as regras de segurança (RLS) do banco. NUNCA coloque aqui a chave "secret"/"service_role".
window.PAINEL_CONFIG = {
  SUPABASE_URL: "https://rjecimutcmnegnmvdzpj.supabase.co",
  SUPABASE_KEY: "sb_publishable_hHik0Pfnb6ixoTe4L1FjMg_NKLvr5yW",
  // false = painel aberto sem login (qualquer pessoa com o link vê e edita).
  // Para voltar a exigir login: mude para true e remova as regras "publico_total" no Supabase
  // (drop policy publico_total on public.<tabela>).
  EXIGIR_LOGIN: false
};
