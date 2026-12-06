# Gastos do Mês: como colocar no ar (grátis)

Tempo estimado: 30 a 40 minutos, uma vez só.

Tudo é gratuito, menos a leitura da nota com IA, que custa centavos por mês.

---

## 1. Firebase: banco de dados e login (grátis)

1. Acesse **console.firebase.google.com** e crie um projeto novo, por exemplo `gastos-do-mes`. Pode desligar o Google Analytics.
2. **Authentication** > Começar > **E-mail/senha** > Ativar.
3. **Firestore Database** > Criar banco > escolha a região **europe-west** > modo produção.
4. Ainda no Firestore, abra a aba **Regras**, apague tudo, cole o conteúdo de `firestore.rules`, **troque os dois e-mails** pelos seus e os da Renata e clique em **Publicar**.
5. Engrenagem > **Configurações do projeto** > "Seus apps" > ícone **</>** (Web) > registre o app. Copie os valores de `apiKey`, `authDomain`, `projectId` e `appId` para o arquivo **config.js**.

> A `apiKey` do Firebase pode ficar no app: ela não dá acesso aos dados. Quem protege os dados são as regras do passo 4.

## 2. GitHub Pages: hospedagem (grátis)

1. No GitHub, crie um repositório **público** chamado `gastos`.
2. Envie todos os arquivos desta pasta, **menos a pasta `worker`** (ela vai para o Cloudflare).
3. No repositório: **Settings** > **Pages** > Source: *Deploy from a branch* > branch `main`, pasta `/ (root)` > Save.
4. Em 1 ou 2 minutos, o app estará em `https://SEU-USUARIO.github.io/gastos/`.
5. No Firebase: **Authentication** > **Settings** > **Authorized domains** > adicione `SEU-USUARIO.github.io`.

> O repositório é público. Isso é normal para esse tipo de app, porque os dados ficam no Firebase, protegidos pelas regras. Só não coloque a chave da Anthropic aqui.

## 3. Chave da IA (Anthropic, pré-pago)

1. Acesse **console.anthropic.com**, crie a conta e compre créditos (o valor mínimo aparece na tela).
2. Crie uma **API key**.
3. Recomendado: em **Limits**, defina um limite mensal de gasto baixo (ex.: US$ 5). Assim nada sai do controle.

## 4. Cloudflare Worker: guarda a chave da IA (grátis)

1. Acesse **dash.cloudflare.com** > **Workers & Pages** > Create > **Worker** > nome `gastos-ia` > Deploy.
2. Clique em **Edit code**, apague o código de exemplo, cole o conteúdo de `worker/worker.js` e faça **Deploy**.
3. **Settings** > **Variables and Secrets**, e adicione:
   - `ANTHROPIC_API_KEY` (tipo Secret): a chave do passo 3
   - `APP_SECRET` (tipo Secret): invente uma senha longa
   - `ALLOWED_ORIGIN` (tipo Text): `https://SEU-USUARIO.github.io` (sem `/gastos` no final)
4. Copie o endereço do Worker (algo como `https://gastos-ia.SEU-USUARIO.workers.dev`).
5. No **config.js**, preencha `AI_ENDPOINT` com esse endereço e `AI_SECRET` com a mesma senha do `APP_SECRET`. Envie o config.js atualizado para o GitHub.

## 5. Criar as duas contas

1. Abra o app no celular, toque em **Criar conta** e use **exatamente** o e-mail que está nas regras.
2. A Renata faz o mesmo no celular dela, com o e-mail dela.
3. Opcional: depois que os dois tiverem conta, em **Authentication** > **Settings** > **User actions**, desative a criação de novas contas.

## 6. Instalar como app

- **iPhone (Safari):** abra o link > botão Compartilhar > **Adicionar à Tela de Início**.
- **Android (Chrome):** abra o link > menu ⋮ > **Instalar app** ou **Adicionar à tela inicial**.

O ícone será a nota dourada, e o app abre em tela cheia.

---

## Atualizar o app depois

Envie o arquivo alterado para o GitHub. Em seguida, feche e abra o app duas vezes no celular para pegar a versão nova.

## Se algo der errado

| Sintoma | Causa provável |
|---|---|
| Tela "Falta preencher o config.js" | O config.js não foi preenchido ou não foi enviado |
| "Sem acesso aos dados: permission-denied" | E-mail diferente do que está nas regras, ou as regras não foram publicadas |
| Login dá "unauthorized-domain" | Faltou o passo 2.5 |
| "IA indisponível (servidor 401)" | AI_SECRET diferente do APP_SECRET |
| "IA indisponível (servidor 403)" | ALLOWED_ORIGIN errado (sem barra no final e sem /gastos) |
| "IA indisponível (servidor 502)" | Chave da Anthropic errada ou sem créditos |
