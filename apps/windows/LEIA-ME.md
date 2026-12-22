# Vez para Windows (Vez.exe)

Um só programa que transforma o PC do kiosk no **servidor da loja**:

- corre o servidor Vez no próprio PC, por isso a loja **funciona mesmo sem internet**;
- mostra o ecrã em ecrã inteiro: **Kiosk** (tirar senhas), **TV** ou **só servidor**;
- **arranca com o Windows** e **volta a abrir sozinho** se for fechado ou se falhar;
- imprime o talão **sem janelas**, na impressora predefinida;
- as TVs, o tablet do balcão e os telemóveis da loja ligam-se ao IP deste PC (ex.: `http://192.168.1.50:3000`);
- aparece em *Definições → Aplicações* e desinstala-se normalmente.

## Instalar numa loja

1. Copie o `Vez.exe` para o PC (pen USB ou download) e faça duplo clique.
   - Se o Windows mostrar **"O Windows protegeu o seu PC"**: clique em **Mais informações → Executar mesmo assim**. Isto acontece com programas sem assinatura digital (ver abaixo).
2. No assistente, preencha:
   - o nome da loja;
   - a palavra-passe do administrador (utilizador `admin`);
   - o que este ecrã mostra: Kiosk, TV ou só servidor.
3. Carregue em **Instalar e iniciar**.
   - Se o PC não tiver Node.js, o assistente descarrega-o uma vez (~30 MB, precisa de internet). **Sem internet:** coloque o `node.exe` (de [nodejs.org](https://nodejs.org), versão Windows x64) na mesma pasta do `Vez.exe` antes de instalar.
   - Aparece um pedido de autorização do Windows para **abrir a porta na firewall**. Aceite, senão as TVs e os tablets não conseguem ligar-se.
4. O assistente mostra os endereços da loja (backoffice, TVs, balcão). **Guarde-os.**
5. **Licença:** se o Vez.exe foi compilado com o seu servidor de licenças (ver abaixo), o ecrã mostra um **código**. Ative-o no **seu** Painel do fornecedor → *Ativar equipamento* → escolha o cliente e **🖥️ Servidor da loja**. Em segundos a loja fica a funcionar.

**No dia a dia:**

- Para sair do ecrã inteiro (técnico): **Alt + F4 três vezes seguidas**. O servidor continua a funcionar. Para voltar: menu Iniciar → **Vez**.
- Mudar opções: menu Iniciar → **Vez - Configurar**.
- Backoffice da loja: menu Iniciar → **Vez - Backoffice**, ou `http://IP-do-PC:3000/login` noutro computador ou tablet.
- **TVs da loja:** abra `http://IP-do-PC:3000/player` na TV (app Vez ou browser). A TV mostra um código, que se ativa no backoffice da loja → *Painel do fornecedor*.

**Onde ficam os ficheiros:**

| O quê | Onde |
|---|---|
| Programa e servidor | `%LOCALAPPDATA%\Programs\Vez` |
| Dados da loja (senhas, configuração, imagens) | `%LOCALAPPDATA%\Vez\dados` |
| Registos (para suporte) | `%LOCALAPPDATA%\Vez\vez.log` e `servidor.log` |

As atualizações (instalar um `Vez.exe` novo por cima) **não apagam os dados**.

## Cópias de segurança e PC avariado

- Todos os dias o servidor da loja faz uma **cópia local** (30 dias, em `%LOCALAPPDATA%\Vez\dados\copias`).
- Todas as noites envia a cópia e as imagens novas para o **seu servidor central** (14 dias por loja). Se um PC não enviar cópia durante 2 dias, recebe um alerta.
- **PC avariado ou trocado:** instale o `Vez.exe` no PC novo. O PC novo mostra um código. No seu Painel do fornecedor → *Cópias de segurança* → **Substituir PC**, escreva esse código. Em poucos minutos o PC novo descarrega a última cópia com as imagens: filas, configurações, design, TVs ativadas, utilizadores e histórico. O PC antigo fica suspenso.
- Se o PC novo tiver outro IP, aponte as TVs e o tablet para o IP novo (ou fixe o IP do PC no router da loja, que é o recomendado).

## Licenças: como funciona

- Cada PC servidor de loja regista-se no **seu servidor central** (o que tem o Painel do fornecedor) e só funciona depois de ativado.
- Verifica a licença a cada 10 minutos. Se **suspender** o cliente ou o equipamento, a loja bloqueia e mostra "Licença suspensa".
- **Sem internet**, a loja continua a funcionar até **14 dias** desde a última confirmação.
- O seu servidor central tem de estar na internet (ver `apps/LEIA-ME.md`, ponto 0).
- **Configuração:** depois de ativado, a configuração pode ser alterada no **seu** portal (Equipamentos → ⚙️ Configurar loja) **ou** no backoffice da loja — fica sempre igual nos dois lados, em segundos, sem abrir portas no router.

## Compilar o Vez.exe

Precisa do [Go](https://go.dev/dl/) 1.21 ou superior (Windows, Mac ou Linux):

```
cd apps/windows
./build.sh https://vez.suaempresa.pt      # com licenças: lojas ativadas no seu servidor central
./build.sh                                # sem licenças (demonstração)
```

O resultado é `apps/windows/dist/Vez.exe`. O servidor Vez vai **dentro** do executável, por isso compile de novo sempre que atualizar o Vez. No Windows, corra o `build.sh` no *Git Bash*.

> O endereço de licenças fica gravado dentro do programa. O cliente não o consegue mudar para fugir à ativação.

## Assinatura digital (recomendado antes de vender)

Sem assinatura, o Windows SmartScreen mostra um aviso na primeira execução e alguns antivírus podem desconfiar. Com um certificado de **assinatura de código** (*code signing*, ~100–300 €/ano, por exemplo da Sectigo ou da DigiCert, ou do Azure Trusted Signing), assina o `Vez.exe` com:

```
signtool sign /fd SHA256 /tr http://timestamp.digicert.com /td SHA256 /f certificado.pfx /p <senha> dist\Vez.exe
```

## Limitações conhecidas

- O ecrã usa o **Microsoft Edge** (vem com o Windows 10/11) ou o Google Chrome.
- O programa foi compilado e verificado, mas **ainda não foi testado num PC Windows real**. Teste num PC antes da primeira loja e envie-me o `vez.log` se algo falhar.
