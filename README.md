# Garagem Hugo

Painel privado para acompanhar manutenção preventiva e diagnósticos do Volkswagen Fox.

## Deploy

O build gera o HTML e o CSS para o Worker e os módulos JavaScript versionados para Workers Static Assets. O Worker serve a interface e os módulos no mesmo hostname, encaminha `/api/*` ao Durable Object e persiste o estado e as fotos em SQLite. A migração `v1` cria a classe SQLite-backed `GarageState`.

O Worker está conectado ao repositório pelo Cloudflare Workers Builds. Em cada push para `main`, a Cloudflare executa `npm run build` e publica com `npx wrangler deploy`; o código de build e o deploy ficam na Cloudflare. Builds de preview estão desativados.

## Acesso e dados

- O hostname de produção fica atrás do Cloudflare Access com uma política reutilizável de login; URLs de preview do Worker ficam desativadas.
- O estado da garagem e fotos JPEG/PNG/WebP (até 5 MB após compressão) ficam no SQLite do Durable Object.
- Fotos são linhas BLOB separadas; os registros guardam somente a referência da foto.
- Não há dados pessoais do veículo versionados neste repositório. O estado inicial é genérico e deixa os itens pendentes de confirmação.
- Para migrar dados do site anterior, exporte o backup pela interface antiga e use **Importar backup** na nova. O importador envia o conteúdo para a garagem Cloudflare após autenticação.

## Desenvolvimento local

```bash
npm ci
npm run dev
```

`npm run dev` empacota a interface e inicia o Worker com o Durable Object local. Para validar o pacote de deploy:

```bash
npm run check
```

O deploy local é opcional. Em produção, os pushes em `main` são publicados pelo Workers Builds.


## App Android (Capacitor)

`android/` é um app [Capacitor](https://capacitorjs.com/) que abre `https://garagem-hugo.hugoalves-java.workers.dev` num WebView, com o mesmo login do Cloudflare Access, no mesmo molde do FinWell. O APK é assinado e gerado para arm64-v8a. Como o app carrega o Worker publicado, mudanças na interface ou na API não exigem APK novo.

- **Login:** o Google não aceita login dentro de WebView. Qualquer navegação para o Access (`*.cloudflareaccess.com`) ou para o Google sai do WebView e abre `/api/auth/android?state=…` numa Custom Tab. Depois do login, o Worker devolve o token do Access por `dev.hugojava.garagem://auth`, e o app o grava como cookie `CF_Authorization`, com validade igual ao `exp` do token. O `state` aleatório garante que o app só aceite o login que ele mesmo iniciou. Se a sincronização falhar com internet disponível, a página pede um novo login pelo plugin `AccessLogin`.
- **Barra de status e navegação:** a barra fica na cor da barra lateral, com ícones claros. O botão voltar navega no histórico e só sai do app na primeira página. O zoom por pinça está desligado.
- **CI:** `.github/workflows/android.yml` gera o APK assinado e publica a Release `android-v1.0.<run>` quando o shell Android muda na `main` (ou manualmente, por *Run workflow*). Em pull requests, compila um APK de debug como verificação. A chave vem dos secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` e `ANDROID_KEY_PASSWORD`.
- **Google Play (opcional):** com o secret `PLAY_SERVICE_ACCOUNT_JSON`, o mesmo workflow envia o AAB para a faixa de teste interno do pacote `dev.hugojava.garagem`. Sem o secret, o passo é pulado.
- **Changelog:** edite `android/CHANGELOG.xml` (bloco `<pt-BR>`, só itens `- `, até 500 caracteres) junto com cada mudança do app. Ele vira o "O que há de novo" do Play e as notas da Release.
- **Local:** com JDK 21 e Android SDK, rode `npm ci`, depois `npx cap sync android` e então `cd android && ./gradlew assembleDebug`. Para release, exporte `GARAGEM_KEYSTORE_FILE`, `GARAGEM_KEYSTORE_PASSWORD`, `GARAGEM_KEY_ALIAS` e `GARAGEM_KEY_PASSWORD` com uma keystore fora do repositório.

Para gerar a keystore (uma vez) e o secret:

```bash
keytool -genkeypair -v -keystore garagem-release.jks -alias garagem -keyalg RSA -keysize 4096 -validity 10000
```

```bash
base64 -w0 garagem-release.jks
```

## MCP (Streamable HTTP)

O endpoint `/mcp` segue o transporte Streamable HTTP do Model Context Protocol, com o SDK oficial (`WebStandardStreamableHTTPServerTransport`) rodando dentro do Worker. Ele é sem estado: cada `POST` cria o servidor, responde em JSON e encerra. `GET` responde 405, porque não há notificações do servidor. Requisições com `Origin` diferente do próprio host são recusadas, como a especificação exige.

- **Leitura:** `get_garage_overview`, `list_records`, `get_record`, `list_components`, `get_component`, `list_refuels`, `list_reminders`, `list_scanner_sessions` e `get_scanner_session` (com as séries reduzidas, se pedidas).
- **Escrita:** `create_record`, `add_refuel`, `add_reminder` e `update_odometer`. Gravam na hora, e a descrição de cada uma e as instruções do servidor mandam o agente confirmar com você antes. As regras são as mesmas da interface: a peça precisa pertencer ao sistema escolhido, o lembrete precisa de data ou odômetro e o odômetro não volta sem `allowDecrease`. Excluir registros, fotos e backups continua só na interface.
- **Consistência:** cada escrita é lida, aplicada e gravada no mesmo turno do Durable Object (`worker/garage.js`). A interface envia a revisão em que se baseou. Se o estado mudou em outro lugar, como numa escrita pelo MCP, ela recebe 409, recarrega os dados e avisa para refazer a última alteração. Ao voltar para a aba ou para o app, os dados são atualizados.
- **Acesso:** `/mcp` fica atrás do mesmo Cloudflare Access do resto do hostname. Clientes MCP remotos (Claude, ChatGPT) precisam autenticar pelo OAuth do Access para aplicações MCP; configure isso na aplicação Access no painel Zero Trust. A compatibilidade de cada cliente com o OAuth do Access não foi testada aqui. Localmente (`npm run dev`), use `http://localhost:8787/mcp`, por exemplo com `npx @modelcontextprotocol/inspector`.


Abra **Veículo 3D** na navegação. Arraste para orbitar, use a roda do mouse ou a pinça para aproximar e arraste com o botão secundário ou com dois dedos para deslocar a câmera. O catálogo também permite buscar e selecionar pelo teclado. O painel da peça usa os mesmos formulários de inspeções, serviços, fotos e lembretes usados no restante da garagem.

- `src/vehicle/catalog.js` define os IDs persistentes, o sistema da garagem, os modos, a hierarquia e o mapeamento de malhas.
- `src/vehicle/model.js` gera a geometria do Fox no navegador. `scene.js` cuida da câmera, seleção, dobradiças, materiais e desenho sob demanda.
- `src/vehicle/view.js` e `panel.js` implementam o catálogo e o painel em pt-BR. O catálogo funciona sem WebGL. Equipamentos marcados com **?** exigem confirmação no carro.
- Registros e lembretes usam o campo opcional `componentId`. SQLite, sincronização, armazenamento local e backups v1 transportam o campo junto com os dados existentes. Registros antigos ficam com o vínculo vazio até uma edição explícita.
- Em `status.js`, a ordem é problema ativo, prazo ou quilometragem atingidos, agendamento, pendência, melhoria, inspeção aprovada e condição desconhecida. Uma inspeção ou um serviço com resultado aprovado resolve somente o problema escolhido no campo **Problema resolvido**. Abra um registro reprovado e use **Registrar resolução** para preencher esse vínculo. O dashboard e o 3D usam a mesma regra. As falhas resolvidas continuam no histórico, e o vínculo pode ser corrigido editando a resolução. As datas da garagem seguem o fuso de São Paulo.

## Car Scanner

Abra **Car Scanner** na navegação e importe gravações `.brc` ou o backup `.cbz` do app Car Scanner ELM OBD2 (o `.cbz` é um ZIP com as gravações). A leitura acontece no navegador, em `src/scanner/carscanner.js`; nada é enviado além do resumo.

- Cada gravação vira uma sessão com distância, combustível, consumo, máximas de velocidade, RPM e temperatura, faixa de tensão, medições de aceleração do app e séries reduzidas (até 120 pontos) de velocidade, RPM, temperatura e tensão. As amostras brutas não são guardadas, para caber no limite de 2 MB do estado.
- Sessões são identificadas pelo horário de início; reimportar o mesmo trajeto atualiza em vez de duplicar. O limite é de 400 sessões.
- Alertas são conservadores (motor ≥ 105 °C, tensão com motor ligado abaixo de 12,8 V ou acima de 15,2 V) e servem para chamar atenção, não para diagnosticar. **Registrar inspeção** abre um registro de OBD2 já preenchido com o resumo.
- O formato `.brc` não é documentado pelo fabricante; foi lido por engenharia reversa (strings com prefixo de 7 bits, PIDs, amostras `tempo/ID/valor` e resultados de teste em JSON). Se uma versão futura do app mudar o formato, a gravação é lida até o ponto conhecido e marcada como incompleta. O banco de ciclos de condução do `.cbz` (`drivecyclesv2.db`) é ignorado.

### Modelo e licenças

Modelo procedural original, sem malhas, texturas ou imagens de terceiros distribuídas no app. A referência visual é uma fotografia da carroceria brasileira de primeira geração. A carroceria segue a primeira geração brasileira (2003–2009, antes da reestilização de 2010), conferida com fotos de um Fox Plus 2006/2007 prata e de um 2005/2006: faróis amendoados nos cantos, grade com três frisos na cor do carro e logo VW central, entrada inferior com frisos e grelhas laterais, lanternas compactas com círculo branco logo abaixo do vidro traseiro largo, placa traseira no para-choque, retrovisores e maçanetas pretos, rodas de ferro pretas e portinhola de combustível no lado direito. As proporções vêm das medidas de catálogo (3,83 × 1,64 × 1,54 m, entre-eixos 2,465 m, pneu 175/70 R14) na escala de cerca de 1,07 unidade por metro; a pintura é prata/cinza metálico. Rodas, bancos, interior, dobradiças, suportes, cofre, escapamento, suspensão, freios e posições de sensores são simplificados. O seletor **Carroceria** permite configurar duas ou quatro portas laterais e salva a escolha no estado sincronizado e no backup. Até a confirmação, o modelo usa uma prévia de quatro portas. Na variante de duas portas, as portas dianteiras são mais longas e os vidros laterais traseiros são fixos. A presença de alarme, rádio, alto-falantes, tomada e compressor deve ser confirmada no carro. O modelo é ilustrativo e não é uma referência técnica da Volkswagen.

- Foto de referência da dianteira, Maxi-Napo-99, CC BY-SA 4.0. [Volkswagen Fox 1.6 Sportline 2007](https://commons.wikimedia.org/wiki/File:2007_Volkswagen_Fox_1.6_Sportline.jpg)
- Three.js e OrbitControls, licença MIT. [Licença do Three.js](https://github.com/mrdoob/three.js/blob/r183/LICENSE)

### Substituir ou melhorar o modelo

1. Preserve os IDs de `catalog.js`. Atualize o mapeamento de malhas quando nomes ou agrupamentos mudarem.
2. Modele usando metros, Y para cima e a dianteira em +Z. Separe as peças selecionáveis e mantenha vidros, espelhos e limpadores nos pivôs correspondentes. Use fotografias e identificação da versão do carro para conferir dimensões, disposição e opcionais.
3. Para migrar para GLB, exporte a partir da ferramenta de modelagem, versione o arquivo otimizado e copie-o para `dist/static/assets` durante o build. Carregue com `GLTFLoader` a partir de `scene.js` e mapeie os nós pelo registro. Preserve os IDs das peças e mantenha a geração de malhas ou a exportação do GLB fora do Worker.
4. Rode os testes do catálogo, a validação de malhas e o teste de navegação, além do dry-run do Wrangler.

### Verificação local

```bash
npm ci
npm run check
npx playwright-core install chromium
npm run test:browser
```

O teste de navegador abre uma instância temporária e isolada do Wrangler com SQLite local. Use `CHROMIUM_PATH` para apontar para um Chromium já instalado e `GARAGE_SCREENSHOT_DIR` para salvar capturas. O teste cobre seleção no modelo, modos, ações do catálogo, criação de registros e lembretes, sincronização, fotos, exportação, restauração e fallback sem WebGL.

Os bundles são servidos por Workers Static Assets. O Worker roda primeiro em todas as rotas, inclusive os assets, para preservar a configuração de entrada. Essas chamadas contam para a cota de requisições do Workers Free. A configuração mantém o hostname atual, as URLs de preview desativadas e o Cloudflare Access existente. O dry-run local valida o pacote, e a política de acesso do hostname é administrada na Cloudflare. [Limites do Workers](https://developers.cloudflare.com/workers/platform/limits/) · [Cobrança e limites de Static Assets](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/)
