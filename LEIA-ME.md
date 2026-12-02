# Torneios de Park Golf: como publicar

Este guia coloca o app num endereço próprio, instalável no computador e no celular, com login Google e os dados no Google Drive da associação. São duas partes: publicar no GitHub (10 minutos) e criar o login Google (20 minutos).

Nos exemplos, troque `SEU-USUARIO` pelo seu nome de usuário do GitHub.

---

## Parte 1: publicar no GitHub Pages

1. Entre em **github.com** e clique em **New** (ou **+ > New repository**).
2. Preencha:
   - **Repository name:** `parkgolf`
   - Marque **Public** (o GitHub Pages gratuito exige repositório público; os dados dos jogadores **não** ficam no repositório, só o programa).
   - Clique em **Create repository**.
3. Na página do repositório, clique em **uploading an existing file**.
4. Arraste **todos os arquivos desta pasta** (index.html, config.js, sw.js, manifest.webmanifest, xlsx.full.min.js, os dois ícones, privacidade.html e este LEIA-ME.md) e clique em **Commit changes**.
5. Vá em **Settings > Pages**. Em **Build and deployment > Source**, escolha **Deploy from a branch**; em **Branch**, escolha **main** e **/ (root)**; clique em **Save**.
6. Espere 1 ou 2 minutos e recarregue a página de Settings > Pages. Aparece o endereço do app:
   **https://SEU-USUARIO.github.io/parkgolf/**

Já dá para abrir e usar. Até a Parte 2 ficar pronta, os dados ficam só no aparelho (use **Salvar cópia dos dados** e **Abrir dados** para levar entre aparelhos).

---

## Parte 2: criar o login Google

1. Entre em **console.cloud.google.com** com a conta Google que vai administrar o app (de preferência a da associação).
2. No topo, clique no seletor de projetos > **Novo projeto**. Nome: `Park Golf`. Clique em **Criar** e selecione o projeto.
3. **Ativar a API do Drive:** menu > **APIs e serviços > Biblioteca**, procure **Google Drive API** e clique em **Ativar**.
4. **Tela de permissão:** menu > **APIs e serviços > Tela de consentimento OAuth** (pode aparecer como **Google Auth Platform**). Clique em **Começar** e preencha:
   - Nome do app: `Torneios de Park Golf`; e-mail de suporte: o seu.
   - Público: **Externo**.
   - E-mail de contato: o seu. Aceite os termos e clique em **Criar**.
5. **Permissões (escopos):** em **Acesso a dados**, clique em **Adicionar ou remover escopos**, procure `drive.file` (*Ver, editar, criar e excluir apenas os arquivos do Google Drive que você usa com o app*), marque e salve.
6. **Usuários de teste:** em **Público**, em **Usuários de teste**, adicione o e-mail de cada pessoa que vai entrar no app (até 100). Enquanto o app estiver "em teste", só esses e-mails conseguem entrar.
7. **Criar o ID do cliente:** em **Clientes** (ou **Credenciais > Criar credenciais > ID do cliente OAuth**):
   - Tipo de aplicativo: **Aplicativo da Web**. Nome: `Park Golf`.
   - Em **Origens JavaScript autorizadas**, clique em **Adicionar URI** e coloque **https://SEU-USUARIO.github.io** (sem barra e sem `/parkgolf` no fim).
   - Clique em **Criar** e copie o **ID do cliente** (termina em `.apps.googleusercontent.com`).
8. **Colar no app:** no GitHub, abra o arquivo **config.js**, clique no lápis (**Edit**), cole o ID entre as aspas de `googleClientId` e clique em **Commit changes**:

   ```js
   googleClientId: "123456789-abc123.apps.googleusercontent.com",
   ```

9. Em 1 ou 2 minutos, abra o app, clique em **Sincronizar com o Google Drive > Entrar com Google** e autorize. O Google pode avisar que o app "não foi verificado": enquanto estiver em teste isso é normal; clique em **Continuar**.

---

## Primeiro uso

1. Abra **https://SEU-USUARIO.github.io/parkgolf/** no Chrome ou no Edge.
2. Clique em **Abrir dados** e escolha o arquivo de dados que você já tem (por exemplo `Park Golf - dados.json`).
3. Clique em **Sincronizar com o Google Drive > Entrar com Google**. O app cria a pasta **Park Golf** no seu Drive e grava tudo lá.
4. Nos outros aparelhos, só abra o endereço e entre com a mesma conta: os dados vêm do Drive.
5. Para instalar como aplicativo: no computador, clique no ícone de instalar na barra de endereço (ou em **Instalar aplicativo**, na barra lateral); no celular, use **Adicionar à tela inicial**.

## Bom saber

- **Sem internet:** o app abre e funciona normalmente (precisa ter sido aberto pelo menos uma vez com internet). As alterações ficam no aparelho e vão para o Drive quando a conexão voltar.
- **A autorização do Google vale por 1 hora** e é renovada sozinha durante o uso. Se ficar muito tempo parado, aparece **Entre de novo com a conta Google**: é um clique.
- **Atualizações:** quando um arquivo novo do app for publicado no GitHub, todos recebem a nova versão ao abrir o app com internet.
- **Uma pessoa por vez** deve alterar os dados. Se dois aparelhos mudarem ao mesmo tempo, o app percebe e pergunta quais manter. Para várias mesas lançando pontos, use **Exportar pontos / Importar pontos**.
- **Para vender a outras associações:** cada uma usa o próprio Drive. Para liberar o login a qualquer conta (sem lista de usuários de teste), publique o app na tela de consentimento (**Publicar app**) e peça a verificação do Google. Ela exige o link da política de privacidade: `https://SEU-USUARIO.github.io/parkgolf/privacidade.html` (preencha o e-mail de contato nesse arquivo antes).
