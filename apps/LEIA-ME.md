# Apps Vez Player: Android (Safire), Samsung e LG

As três apps são "embrulhos" leves à volta do mesmo leitor (`/player` no servidor Vez). Isto significa que:

- todas as melhorias feitas no servidor chegam às TVs sem reinstalar nada;
- **o controlo das licenças está no seu servidor**: a app sozinha não mostra nada. Na primeira vez, a TV mostra um **código** (ex.: `K7P-4QX`). Só passa conteúdo depois de o ativar em **Painel do fornecedor → Ativar equipamento**;
- pode suspender um equipamento ou um cliente inteiro a qualquer momento, e a TV mostra "Licença suspensa";
- se a mesma licença for usada em duas TVs ao mesmo tempo, o painel mostra "⚠ possível cópia" e a segunda TV fica bloqueada.

| Pasta | Marca / equipamento | Formato | Ferramenta para compilar |
|---|---|---|---|
| `android/` | Safire (Android 9), Philips, Sony, TCL, boxes Android, **tablet do chamador** | `.apk` (Vez TV + Vez Kiosk + Vez Chamador) | GitHub Actions (sem instalar nada) ou Android Studio — ver `android/LEIA-ME.md` |
| `samsung-tizen/` | Samsung Smart Signage (Tizen 4.0 ou superior) | `.wgt` | Tizen Studio |
| `lg-webos/` | LG webOS Signage | `.ipk` | webOS CLI (`ares-package`) |
| `windows/` | **PC Windows (kiosk + servidor da loja)** | `Vez.exe` | Go (`build.sh`), ver `windows/LEIA-ME.md` |

---

## 0. Antes de começar: o servidor tem de estar na internet

As TVs dos clientes ligam-se ao **seu** servidor. Precisa de:

1. Um servidor (VPS) com Node.js 18 ou superior. Um plano de 5–10 €/mês chega para muitos clientes.
2. Um domínio, por exemplo `vez.suaempresa.pt`, com **HTTPS**. A forma mais simples é o [Caddy](https://caddyserver.com), que trata do certificado sozinho:
   ```
   vez.suaempresa.pt {
       reverse_proxy localhost:3000
   }
   ```
3. Arrancar o Vez com o endereço público:
   ```
   PUBLIC_URL=https://vez.suaempresa.pt node server.js
   ```

Em **todas** as apps, antes de compilar, altere o endereço do servidor:

- Android: não é preciso — a app pergunta o endereço na primeira vez (e procura-o na rede)
- Samsung: `samsung-tizen/config.js` → `VEZ_SERVIDOR`
- LG: `lg-webos/config.js` → `VEZ_SERVIDOR`

---

## 1. Android (TVs Safire e outras Android)

**Obter os APK:** ver `android/LEIA-ME.md` (GitHub Actions, sem instalar nada, ou Android Studio). Saem três: `Vez-TV` (TVs), `Vez-Kiosk` (tablets/monitores de kiosk) e `Vez-Chamador` (tablet do balcão).

**Instalar na Safire:**

1. Copie o `Vez-TV-1.1.0.apk` para uma pen USB.
2. No monitor: abra o gestor de ficheiros, entre na pen e abra o APK. Se aparecer "fontes desconhecidas", autorize nas definições.
3. Abra o **Vez TV**, toque em **Procurar na rede** (ou escreva o endereço) → **Ligar**. Aparece o código de associação.
4. Para a TV arrancar sempre no Vez:
   - a app abre sozinha quando o monitor liga;
   - se o monitor perguntar qual é a "aplicação inicial / launcher", escolha **Vez TV → Sempre**.

**Para o técnico:** carregar **5 vezes seguidas em VOLTAR** (ou na tecla MENU do comando) abre uma janela para mudar o endereço do servidor ou recarregar. Fora isso, o botão voltar não sai da app.

---

## 2. Samsung (Smart Signage / Tizen)

**Compilar:**

1. Instale o [Tizen Studio](https://developer.tizen.org/development/tizen-studio/download) com as extensões **TV** e **Samsung Certificate Extension** (no *Package Manager*).
2. Crie um certificado Samsung (*Tools → Certificate Manager → Samsung*). Escolha **TV**, nível de distribuidor **Partner**, e adicione o **DUID** de cada monitor de teste. O DUID aparece no menu do monitor, em Suporte / Informação do produto.
   > Para instalar em muitos monitores de clientes sem registar cada DUID, a Samsung disponibiliza a distribuição para Smart Signage através do programa de parceiros. Vale a pena contactar a Samsung Portugal (área B2B / Smart Signage).
3. Altere o `VEZ_SERVIDOR` em `config.js`.
4. Crie o pacote:
   ```
   tizen package -t wgt -s <nome-do-certificado> -- apps/samsung-tizen
   ```
   Mude o nome do ficheiro gerado para `VezPlayer.wgt`.

**Instalar pelo URL Launcher (recomendado):**

1. Ponha num servidor web, na mesma pasta (ex.: `https://vez.suaempresa.pt/apps/samsung/`):
   - `VezPlayer.wgt`
   - `sssp_config.xml`, com o `<size>` igual ao tamanho do `.wgt` em bytes (no Windows: botão direito → Propriedades → Tamanho).
2. No monitor: **Home → URL Launcher → Definições → Instalar aplicação Web**. Introduza o endereço da pasta.
3. Configure o monitor para arrancar no URL Launcher. A app abre e mostra o código.
4. Para atualizar: publique o `.wgt` novo, suba o `<ver>` e o `<size>` no `sssp_config.xml`, e o monitor atualiza no próximo arranque.

> Se preferir não compilar a app, nos monitores Samsung também funciona abrir diretamente `https://vez.suaempresa.pt/player` no URL Launcher. O controlo de licenças é o mesmo.

---

## 3. LG (webOS Signage)

**Compilar:**

1. Instale o [webOS CLI](https://webostv.developer.lge.com/develop/tools/cli-installation) (`npm install -g @webos-tools/cli`).
2. Altere o `VEZ_SERVIDOR` em `config.js`.
3. Crie o pacote:
   ```
   ares-package apps/lg-webos
   ```
   Gera `com.lg.app.signage_1.0.0_all.ipk`.
   > O identificador `com.lg.app.signage` é o que os monitores LG Signage usam para a "aplicação local". Não o altere.

**Instalar:**

1. No monitor, abra o menu de instalação. Normalmente é *Definições → EZ Settings → SI Server Setting*; nalguns modelos é mantendo *Settings* premido e introduzindo `8080`.
2. Configure:
   - Application Launch Mode: **Local**
   - Application Type: **IPK**
   - Local Application Upgrade: **USB** (ficheiro `.ipk` numa pen) ou **Remote** (endereço onde publicou o `.ipk`)
3. Reinicie o monitor. A app abre e mostra o código.

> Os menus variam entre gerações de webOS Signage. Em caso de dúvida, siga o manual do modelo na secção "SI Server" / "Local Application".

> Tal como na Samsung, também pode abrir diretamente `https://vez.suaempresa.pt/player` no browser do monitor.

---

## Ativar uma TV (todas as marcas)

1. A TV mostra o código, por exemplo **K7P-4QX**.
2. Entre em `https://vez.suaempresa.pt/fornecedor`.
3. Em **Ativar equipamento**, introduza o código (ou clique nele, em "TVs à espera"), escolha o **cliente**, a **configuração de TV** e um nome, e carregue em **Ativar licença**.
4. Em poucos segundos a TV começa a mostrar o conteúdo desse cliente.

## Problemas comuns

| Sintoma | Solução |
|---|---|
| "Sem ligação ao servidor" | Confirme o endereço em `config.js` / `build.gradle` e se o servidor está ligado com HTTPS válido. Nos monitores Samsung, a hora errada faz falhar o HTTPS: acerte a hora ou ative o NTP. |
| A TV mostra sempre um código novo | A app foi reinstalada ou os dados foram apagados. Ative o novo código e remova o antigo no painel. |
| "Licença em uso noutro equipamento" | A mesma licença está ligada em duas TVs. Cada TV precisa da sua licença. Se foi um falso alarme (por exemplo, uma reinstalação), use **Limpar alerta**. |
| Sem som / sem voz | Muitos monitores não têm voz em português. O sinal sonoro funciona na mesma. |
