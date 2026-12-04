/* Configuração do app.
   - googleClientId: o "ID do cliente" criado no Google Cloud (veja o LEIA-ME).
   - nomePasta: nome da pasta que o app cria no Google Drive de cada organização.
   - ambiente: deixe "" na versão oficial; use "teste" na cópia de testes.
   - contato / responsavel: aparecem no app, na política de privacidade e nos termos de uso.
   - marca: identidade padrão (opcional). Cada organização pode definir a sua no app,
     clicando no logo; ela fica guardada no Google Drive da organização. */
window.PG_CONFIG = {
  googleClientId: "1002476332195-945fcinkq66431af71tgluiocc5b2203.apps.googleusercontent.com",
  nomePasta: "Park Golf (teste)",
  ambiente: "teste",
  contato: "",           /* ex.: "suporte@parkgolf.com.br" */
  responsavel: "",       /* ex.: "Felippe Ichi" (nome de quem oferece o serviço) */
  acessoPermitido: ["felippe_ichi@yahoo.com.br"],  /* e-mails ou "@dominio"; [] = qualquer conta */
  marca: { nome: "Ambiente de teste" }
};
