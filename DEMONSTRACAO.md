# Demonstração do Vez (instalação de raiz)

## Começar do zero (repor a demonstração)
Feche o servidor e faça duplo clique em **`repor-demo.bat`** (ou `node repor-demo.js`). Fica como acabado de instalar, com as 4 lojas de exemplo e 5 semanas de estatísticas; utilizador `admin`, palavra-passe à escolha (Enter = `demo1234`). Os dados anteriores ficam guardados em `copias/antes-do-reset-…`.
Nos browsers onde já tinha aberto kiosks/TVs use janelas anónimas (ou apague os dados do site) para aparecer um código novo.

## O que é preciso
- 1 PC/portátil Windows 10/11 (servidor da loja + kiosk), com internet na primeira instalação.
- 1 tablet Android (balcão) com Chrome.
- 1 TV: Android/Safire com Chrome, **ou** um segundo PC/mini-PC Windows ligado à TV por HDMI.
- Todos na mesma rede Wi-Fi.

## 1. PC da loja (servidor + kiosk) — app Windows
1. Extraia o `Vez-Windows.zip` e abra o `Vez.exe` (se aparecer "O Windows protegeu o seu PC": Mais informações → Executar mesmo assim).
2. Nome da loja, palavra-passe do `admin`, ecrã **Kiosk** → **Instalar e iniciar**. Aceite o pedido da firewall.
3. Apareça o kiosk em ecrã inteiro. Guarde o endereço mostrado (ex.: `http://192.168.1.50:3000`).
4. Sair do ecrã inteiro: **Alt+F4 três vezes**. Backoffice: menu Iniciar → **Vez - Backoffice**.

## 2. Preparar a loja (5 min, no backoffice)
- Aparência → **Kiosk**: escolha um estilo; **Marca**: cor e logótipo.
- Filas e atendimento: filas (ex.: Take-away, Encomendas, Prioritário) e balcões.
- Equipa e histórico: crie um utilizador **Funcionário** para o tablet.
- Conteúdos das TVs: carregue 2–3 imagens; TVs → Faixa e canto: notícias + meteorologia.

## 3. Tablet do balcão — app Android
1. Instale o **`Vez-Chamador-1.1.0.apk`** (ver `apps/android/LEIA-ME.md` para obter os APK).
2. Abra a app → **🔍 Procurar na rede Wi-Fi** (encontra o PC do Vez) → **Ligar**.
3. Entre com o utilizador Funcionário (só na primeira vez).
*Alternativa sem APK:* Chrome → `chrome://flags` → **Insecure origins treated as secure** → endereço do PC → Relaunch; abra `http://IP:3000/balcao` → ⋮ → **Instalar app**.

## 4. TV — app
- **TV Android/Safire:** instale o **`Vez-TV-1.1.0.apk`** → **Procurar na rede** → **Ligar**.
- **Kiosk num tablet Android:** instale o **`Vez-Kiosk-1.1.0.apk`** (ou abra `http://IP:3000/kiosk` no browser) → código → ative como **🎫 Kiosk**.
- **Kiosk noutro PC Windows:** `Vez.exe` → **Kiosk extra** → endereço do PC da loja.
- **PC/mini-PC Windows na TV:** abra o `Vez.exe` → **TV extra** → endereço do PC da loja.
- A TV mostra um **código**: no backoffice do PC da loja → **Painel do fornecedor** → Ativar equipamento → escolha **TV**.

## 5. O guião da demonstração
1. Tirar senha no kiosk (talão com QR) e no telemóvel (QR na TV).
2. Chamar no tablet: a TV mostra a senha em grande e diz-a em voz alta.
3. Telemóvel: o cliente acompanha a vez ao vivo.
4. Backoffice: painel ao vivo, estatísticas, mensagem urgente nos ecrãs, horário, design do kiosk ao vivo.
5. Painel do fornecedor: licenças por equipamento, faturação, captura do ecrã da TV.
6. **Restaurante (mesas):** em *Filas e atendimento* marque 🍽️ Mesas numa fila e ligue 🍽️ *Gere mesas* no balcão do tablet. No kiosk tire senhas de Mesas para 2, 4 e 6 pessoas; no tablet, em *Mesa livre*, toque nos lugares (ex.: 4) e no nº da mesa → o Vez chama o grupo que melhor cabe e a TV diz "M003 → Mesa 4".
