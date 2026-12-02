# Guia: do teste ao uso comercial

Este guia complementa o LEIA-ME. Nos exemplos, o usuário do GitHub é `felippe-ichi` e o domínio é `parkgolf.com.br`; troque pelo domínio que você registrar.

---

## 1. Preencher seus dados no config.js

No GitHub, abra **config.js**, clique no lápis e preencha:

```js
contato: "seu-email@exemplo.com",
responsavel: "Seu nome (ou nome da sua empresa)",
```

Esses dados aparecem no app (menu **Versão**, no rodapé da barra lateral), na **política de privacidade** e nos **termos de uso**. Enquanto estiverem vazios, as páginas mostram um aviso amarelo no lugar.

### Um app para várias organizações

O `config.js` tem um campo `marca` com o nome e o logo padrão (hoje, IPGA). Cada organização pode definir a própria identidade no app, clicando no logo; ela fica guardada no Google Drive da organização.

Para usar **um único endereço para várias organizações**:
1. Abra o app uma vez, conectado ao Drive da IPGA. A identidade da IPGA é gravada automaticamente nos dados dela.
2. Depois disso, troque o `config.js` pelo **config-generico.js** (renomeie para `config.js` antes de enviar). Novas organizações começam sem logo e definem o próprio.

---

## 2. Ambiente de teste (para não quebrar o app dos clientes)

Tudo o que você envia ao repositório `parkgolf` chega na hora para todos os usuários. Por isso, teste antes numa cópia.

**Criar a cópia (uma vez):**
1. No GitHub, crie o repositório **parkgolf-teste** (público).
2. Envie os mesmos arquivos do app, mas use o **config-teste.js**, renomeado para `config.js`. Ele tem `ambiente: "teste"`.
3. Em **Settings > Pages**, ative como no LEIA-ME. Endereço: `https://felippe-ichi.github.io/parkgolf-teste/`.
4. Não é preciso mexer no Google Cloud: o endereço de origem (`https://felippe-ichi.github.io`) é o mesmo.

Com `ambiente: "teste"`, a cópia de teste:
- guarda os dados no navegador **separados** dos dados oficiais;
- cria no Drive uma pasta própria, **Park Golf (teste)**, sem tocar na pasta oficial;
- mostra a etiqueta **teste** ao lado do número da versão.

**A cada atualização:**
1. Envie os arquivos novos para **parkgolf-teste**.
2. Teste o que mudou (de preferência um torneio de ensaio completo).
3. Se estiver tudo certo, envie os mesmos arquivos para **parkgolf**, **sem** trocar o `config.js` de lá.
4. Evite atualizar a produção na véspera ou no dia de um torneio.

A versão aparece no rodapé da barra lateral. Clicando nela, abre a lista de novidades.

---

## 3. Domínio próprio

1. **Registrar o domínio:** em **registro.br** (para .com.br), cerca de R$ 40 por ano.
2. **Apontar para o GitHub:** no painel do registro.br, em **DNS > Editar zona**, crie:
   - 4 registros **A** para `parkgolf.com.br`: `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
   - 1 registro **CNAME** para `www` apontando para `felippe-ichi.github.io`
3. **No GitHub:** no repositório `parkgolf`, em **Settings > Pages > Custom domain**, digite `parkgolf.com.br` e clique em **Save**. Quando a verificação terminar (pode levar algumas horas), marque **Enforce HTTPS**.
4. **No Google Cloud:** em **Clientes**, abra o ID do cliente e adicione em **Origens JavaScript autorizadas** o endereço `https://parkgolf.com.br`. Mantenha o `https://felippe-ichi.github.io`, porque a cópia de teste continua nele.

**Importante sobre os dados no navegador:** cada endereço guarda seus próprios dados. Ao trocar para o domínio novo, os usuários entram com a mesma conta Google e os dados vêm do Drive normalmente. Quem não usava o Drive deve, no endereço antigo, clicar em **Salvar cópia dos dados** e, no novo, em **Abrir dados**.

Com o domínio próprio, a produção (`parkgolf.com.br`) e o teste (`github.io/parkgolf-teste`) passam a ficar em endereços diferentes, o que separa ainda mais os dois.

---

## 4. Publicar o login Google (sair do modo de teste)

O app usa apenas permissões que o Google classifica como **não sensíveis** (`drive.file`, `openid`, `email`). Isso exige só a verificação básica de marca.

1. **Comprovar o domínio:** em **search.google.com/search-console**, adicione a propriedade do tipo **Domínio** com `parkgolf.com.br` e crie no registro.br o registro **TXT** que o Google mostrar.
2. **Identidade do app:** no Google Cloud, em **Google Auth Platform > Branding** (ou **Tela de consentimento OAuth**), preencha:
   - Nome do app: `Torneios de Park Golf`
   - Logo: o **icone-512.png**
   - Página inicial: `https://parkgolf.com.br/sobre.html`
   - Política de privacidade: `https://parkgolf.com.br/privacidade.html`
   - Termos de serviço: `https://parkgolf.com.br/termos.html`
   - Domínios autorizados: `parkgolf.com.br`
   - E-mail de contato do desenvolvedor: o seu
3. **Publicar:** em **Público**, clique em **Publicar app** e confirme. O status muda para **Em produção**, e qualquer conta Google pode entrar, sem lista de usuários de teste.
4. **Verificação da marca:** se o Google pedir, clique em **Preparar para verificação** e envie. Para escopos não sensíveis, costuma levar poucos dias. Enquanto isso, o app continua funcionando.

---

## 5. Antes de cada nova organização

- Contrato assinado (escopo, valor, suporte, LGPD: a organização é a controladora dos dados).
- Conta Google da organização, com verificação em duas etapas.
- No primeiro acesso: entrar com a conta, abrir ou importar o cadastro e definir a identidade (clicar no logo).
- Ensaio de um torneio e teste de impressão na impressora da organização.
