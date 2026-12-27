# j&c · O nosso cantinho

Site em português, com HTML, CSS e JavaScript nativos. Sem framework, npm, `node_modules`, compilação, CDN ou analytics. As fontes (Yeseva One, Figtree e Caveat, licença OFL) são servidas localmente. O tom é carinhoso e leve, sem rótulos ou datas de relacionamento.

## Abrir no computador

Na pasta do projecto:

```powershell
node scripts/serve.mjs
```

Abre **http://localhost:4173**. O Node é usado apenas para servir os ficheiros locais e já está disponível neste computador; não é instalado nenhum pacote. O site publicado funciona sem um servidor Node.

O servidor serve **exclusivamente `public/`**. Não usar um servidor HTTP na raiz do projecto: a pasta `photos/` contém os originais privados.

## O que está feito

- Página responsiva com um céu que segue a hora local (e que se pode arrastar), pétalas de dia e pirilampos à noite.
- Recantos privados: cantadas, bucket list, metas, surpresas com data, músicas, gravações, vídeos, quiz, diário e abraço virtual.
- Bilhetes editáveis durante 15 minutos (prazo confirmado no servidor) e memórias que se podem apagar.
- Bilhete que se abre, mensagens surpresa, pausa de animações e `prefers-reduced-motion`.
- Integração REST com Supabase Auth: Google, PKCE e renovação da sessão.
- Álbum privado com paginação; miniaturas carregadas quando se aproximam do ecrã.
- Envio de fotografias pelo álbum: JPEG até 1600 px e miniatura até 480 px, gerados no navegador. A recodificação remove EXIF, incluindo localização.
- Fotos abertas com pedidos autenticados e URLs `blob:` locais, sem URLs públicas ou URLs assinadas partilháveis. Os blobs são descartados ao sair.
- SQL de permissões no servidor e configurações para Vercel e Render.

Enquanto o Google estiver desactivado, a apresentação, o bilhete e as surpresas funcionam. O álbum permanece fechado. As ilustrações públicas não são fotografias pessoais.

## Ligar o Supabase

A pasta `supabase/` existe só no computador e não é versionada. Guardar uma cópia de segurança. Ordem de execução: `schema.sql`, `configure-members.sql`, `mensagens.sql`, `recantos.sql`.

Os bilhetes ficam em `private.bilhetes`, os recantos em `private.recantos` e os áudios e vídeos no bucket privado `our-media`. Não há acesso directo às tabelas: tudo passa pelas funções `correio` e `recanto`.

Usar um projecto dedicado. Não é preciso fornecer credenciais administrativas a este site.

1. No **SQL Editor**, executar `supabase/schema.sql`.
2. Editar os dois endereços em `supabase/configure-members.sql` e executar esse ficheiro no SQL Editor. Ainda não foram fornecidos endereços; a lista fica vazia e não autoriza ninguém. A chave `slot` aceita apenas 1 e 2.
3. Em **Authentication → Sign In / Providers → Google**, activar Google e configurar o Client ID e Client Secret obtidos no Google Cloud. Manter outros fornecedores, login por email e login anónimo desactivados.
4. No cliente OAuth do Google Cloud, configurar a URI de redireccionamento do Supabase: `https://TEU-PROJECTO.supabase.co/auth/v1/callback`. Pedir apenas os âmbitos básicos `openid`, `email` e `profile`. Se a aplicação Google estiver em modo de teste, adicionar as duas contas como utilizadores de teste.
5. Em **Authentication → Hooks → Before User Created**, seleccionar a função Postgres `public.before_user_created`. A função existe depois do passo 1, mas **tem de ser activada no Dashboard** para impedir novos registos de terceiros. RLS bloqueia dados de terceiros mesmo antes desta activação.
6. Em **Authentication → URL Configuration**, definir o Site URL de produção e adicionar os redirects exactos `http://localhost:4173/` e `https://TEU-SITE/`. Evitar wildcards na produção.
7. Em `public/config.js`, j? est?o preenchidos `supabaseUrl` e `supabasePublishableKey` com o URL e a chave **publishable** (`sb_publishable_...`) do projecto. A chave `anon` legada também é aceite. Estas duas informações são públicas. **Nunca colocar `service_role`, `sb_secret_...`, Client Secret Google ou palavras-passe neste ficheiro.** O cliente recusa chaves administrativas.
8. Entrar com cada conta autorizada e enviar as fotografias pelo botão **Guardar um momento**. A pasta local `photos/` nunca é copiada automaticamente.

A política usa a identidade Google, email confirmado e a lista privada. Trocar os dois emails exige alterar a lista no SQL Editor. O frontend não permite gerir permissões. As memórias podem ser apagadas pelas duas contas; a edição não faz parte desta versão. Objectos de um envio incompleto podem ser limpos sem apagar memórias já guardadas.

Se o projecto Supabase já tiver políticas Storage permissivas, revê-as antes de usar este esquema: políticas permissivas podem somar acessos. É por isso que se recomenda um projecto dedicado.

### Confirmar antes de enviar fotos reais

Os testes locais simulam a API. Não substituem uma validação do Supabase configurado:

1. As duas contas Google autorizadas conseguem entrar e ver a mesma fotografia de teste.
2. Uma terceira conta é recusada; com o hook activo, nem sequer cria um novo utilizador.
3. Sem sessão, a API de metadados não fornece memórias e o URL público do bucket não fornece a imagem.
4. Retirar um email da lista bloqueia novos pedidos dessa conta, mesmo com um token ainda válido.
5. Sair fecha o álbum, remove os blobs e não restaura fotografias ao voltar pelo histórico.

O bucket `our-moments` deve permanecer **privado**. A apresentação, os nomes e o bilhete desta versão são públicos; as fotografias e as legendas do álbum são privadas. Uma pessoa autorizada continua a poder guardar ou capturar uma foto que vê.

As sessões ficam em `sessionStorage`, acessível ao JavaScript da mesma origem. HTTPS, CSP sem scripts externos e renderização de legendas com `textContent` reduzem exposição a XSS. Para sessões em cookies HttpOnly, seria necessário acrescentar um backend; isso pode ser discutido na próxima etapa de segurança.

## Publicar

**Escolha sugerida: Vercel para o frontend e Supabase para Auth, PostgreSQL e Storage.** Este frontend é estático; não exige um serviço backend adicional no Render.

### Vercel

Ligar o repositório ao Vercel e manter a raiz do projecto. O `vercel.json` escolhe `public/` como output, sem instalação nem build. Usar o preset **Other** se for perguntado. Os cabeçalhos CSP, anti-framing e outros já estão definidos.

Editar `public/config.js` antes de publicar. Neste projecto sem build, variáveis de ambiente do painel Vercel **não são injectadas automaticamente** no JavaScript.

### Render, como alternativa

O `render.yaml` configura um **Static Site** com `staticPublishPath: ./public`, sem instalação de dependências. Pode ser usado como Blueprint. Na configuração manual: escolher Static Site, publicar `public` e usar `echo Site pronto` como build command. Para manter os cabeçalhos de segurança, preferir o Blueprint ou copiar os cabeçalhos do YAML.

Em ambos os serviços, publicar **só `public/`**, actualizar o Site URL e os redirects no Supabase e testar o login no domínio final. Não foi feito deploy nesta etapa: ainda faltam o projecto Supabase, os dois emails e a conta/repositório de alojamento.

## Dados e desempenho

As animações não fazem pedidos de rede. HTML, CSS, JS e SVG são locais. O primeiro acesso descarrega esses ficheiros; login, envio e visualização de fotografias também consomem dados. A galeria usa miniaturas e só pede a fotografia maior ao abri-la. Vídeos e áudios só são descarregados ao tocar neles. Não há service worker a guardar conteúdo privado.

Os originais de `photos/` estão ignorados por Git e pelo Vercel, e fora da pasta publicada. Não foram alterados. Não adicionar essas fotografias a um repositório público.

## Verificação local

Com Node 22 ou superior, sem pacotes adicionais:

```powershell
node --check public/app.js
node --check public/supabase.js
node --experimental-vm-modules --test tests/auth.test.mjs
```

Os testes cobrem o cliente de autenticação, recusa de acesso, renovação, pedidos privados e recuperação de uploads. Não aplicam SQL nem fazem login Google real. A interface também foi verificada no Chrome, em larguras de 320 a 1440 px.

## Referências consultadas

- [Animista](https://animista.net/) e [Animate.css](https://animate.style/): referência de efeitos; não são dependências do projecto.
- [Supabase: Google](https://supabase.com/docs/guides/auth/social-sign-in/auth-google), [PKCE](https://supabase.com/docs/guides/auth/sessions/pkce-flow), [Auth REST](https://github.com/supabase/auth/blob/master/openapi.yaml).
- [Supabase: RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Storage privado](https://supabase.com/docs/guides/storage/security/access-control) e [Before User Created](https://supabase.com/docs/guides/auth/auth-hooks/before-user-created-hook).
- [Configuração Vercel](https://vercel.com/docs/project-configuration/vercel-json) e [Static Sites no Render](https://render.com/docs/static-sites).
