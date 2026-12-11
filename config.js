/* Configuração do app.
   - googleClientId: o "ID do cliente" criado no Google Cloud (veja o LEIA-ME).
   - nomePasta: nome da pasta que o app cria no Google Drive de cada organização.
   - ambiente: deixe "" na versão oficial; use "teste" na cópia de testes.
   - contato / responsavel: aparecem no app, na política de privacidade e nos termos de uso.
   - acessoPermitido: contas Google que podem usar o app. Cada item é um e-mail ("nome@exemplo.com")
     ou um domínio inteiro ("@exemplo.com.br"). Lista vazia [] = qualquer conta pode entrar.
   - marca: identidade padrão (opcional). Cada organização pode definir a sua no app,
     clicando no logo; ela fica guardada no Google Drive da organização. */
window.PG_CONFIG = {
  googleClientId: "1002476332195-945fcinkq66431af71tgluiocc5b2203.apps.googleusercontent.com",
  nomePasta: "Park Golf",
  ambiente: "",
  contato: "felippe_ichi@yahoo.com.br",           /* ex.: "suporte@parkgolf.com.br" */
  responsavel: "Felippe Shigueyuki Ichi",       /* ex.: "Felippe Ichi" (nome de quem oferece o serviço) */
  acessoPermitido: ["felippe_ichi@yahoo.com.br"],
  marca: { nome: "IPGA", logo: "logo.gif" }
};
