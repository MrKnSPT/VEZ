# Apps Android do Vez

Três apps a partir do mesmo código:

| App | Para quê | Abre |
|---|---|---|
| **Vez TV** (`Vez-TV-1.1.0.apk`) | TVs Android/Safire, boxes | `/player` → mostra um código → ative-o no Painel do fornecedor como **📺 TV** |
| **Vez Kiosk** (`Vez-Kiosk-1.1.0.apk`) | Tablets / monitores táteis Android de kiosk | `/kiosk` → mostra um código → ative-o como **🎫 Kiosk** |
| **Vez Chamador** (`Vez-Chamador-1.1.0.apk`) | Tablet do balcão | `/balcao` → login do funcionário (só na primeira vez) |

Na primeira vez, todas pedem o **endereço do servidor** da loja e têm o botão **🔍 Procurar na rede Wi-Fi**, que encontra o PC do Vez sozinho.
Para mudar mais tarde: **5 toques seguidos em VOLTAR** (ou a tecla MENU do comando da TV).

O Vez TV e o Vez Kiosk arrancam sozinhos quando o aparelho liga e pode ser escolhido como "ecrã principal" (a TV fica sempre no Vez).
O Vez Chamador mantém a sessão do funcionário e abre sempre no balcão certo.

## Como obter os APK

### Opção A — GitHub (recomendado, sem instalar nada)
1. Crie uma conta gratuita em github.com e um repositório **privado** (ex.: `vez`).
2. Carregue o conteúdo da pasta `vez` (botão *Add file → Upload files*, arraste tudo, incluindo a pasta `.github`).
3. Separador **Actions** → **Apps Android (APK)** → **Run workflow**. Demora ~4 minutos.
4. Abra a execução concluída → em **Artifacts** descarregue **Vez-APKs** (zip com os três APK).

### Opção B — Android Studio no seu PC
1. Instale o Android Studio (developer.android.com/studio).
2. *Open* → pasta `apps/android`. Aguarde a sincronização.
3. Menu *Build → Select Build Variant* → `ecraRelease` ou `chamadorRelease` → *Build → Build APK(s)*.
   Os ficheiros ficam em `apps/android/app/build/outputs/apk/`.

## Instalar no tablet / TV
- Copie o APK por pen USB, Google Drive ou WhatsApp e abra-o. O Android pede para autorizar "instalar apps desta origem".
- Em TVs sem browser de ficheiros: instale o "Downloader" ou "File Commander" pela Play Store da TV.

## Chave de assinatura
Os APK são assinados com `vez-chave.jks` (palavra-passe `vez-android`). **Use sempre a mesma chave** — com outra, o Android
recusa atualizar a app já instalada. Para mudar a palavra-passe: `keytool -storepasswd -keystore vez-chave.jks` e
`keytool -keypasswd -alias vez -keystore vez-chave.jks`, e no GitHub crie o *secret* `VEZ_CHAVE_PASS` com a nova.
Mantenha o repositório privado.
