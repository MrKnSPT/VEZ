# Vez: gestão inteligente de filas

> Ninguém gosta de esperar. Agora ninguém precisa de ficar à espera.

Sistema de senhas para **restauração, farmácias, stands, clínicas e serviços**, com kiosk, tablet de balcão, TV, telemóvel do cliente e backoffice com estatísticas e previsões. Tudo atualiza em tempo real e suporta várias lojas.

## Arrancar em 30 segundos

Requisito: **Node.js 18 ou superior** (https://nodejs.org). Não há dependências: não é preciso `npm install`.

```bash
npm start               # ou duplo clique em iniciar.bat (Windows) · precisa do Node 22
```

Abra **http://localhost:3000**. O terminal mostra também o endereço na rede (ex.: `http://192.168.1.50:3000`): é esse que os tablets, as TVs e os telemóveis usam.

Dados de demonstração (5 semanas de histórico, avaliações e imagens para a TV): pare o servidor, corra `node demo-dados.js` e volte a arrancar.

## Primeiro acesso e licenças

**Repor a demonstração:** com o servidor parado, `node repor-demo.js [palavra-passe]` (Windows: `repor-demo.bat`) — volta ao estado inicial com as lojas de exemplo e estatísticas, guardando os dados anteriores em `copias/`.

Na primeira vez que o servidor arranca, é criado o utilizador **admin** com uma palavra-passe aleatória. Aparece na janela do servidor e fica guardada em `PRIMEIRO-ACESSO.txt`. Para definir a sua: `VEZ_ADMIN_PASSWORD=... node server.js`, só na primeira vez.

- **`/login`:** entrada para o backoffice e para o painel do fornecedor.
- **`/fornecedor`** (só para si):
  - ativar TVs por código;
  - suspender ou reativar equipamentos e clientes;
  - preço por licença e receita mensal;
  - utilizadores dos clientes;
  - exportar a faturação em CSV;
  - alerta de licenças copiadas.
- **`/admin`:** backoffice. O fornecedor vê todas as lojas; cada cliente só vê as suas.
- **`/player`:** leitor das TVs. Mostra um código até a TV ser ativada. O endereço antigo `/tv?...` só funciona com licença ou com sessão iniciada (para pré-visualizar).
- **`/balcao`** pede login. O **telemóvel** é público.
- **Kiosks e TVs são licenças, instaladas em separado:** as TVs abrem `/player` e os kiosks abrem `/kiosk`; cada aparelho mostra um código e só funciona depois de ativado no painel do fornecedor (um kiosk só pode ser ativado como Kiosk, uma TV só como TV). Com sessão iniciada abrem só em pré-visualização (TV sem som, kiosk sem tirar senhas); o fornecedor pode testar tudo.
- **Testar várias TVs no mesmo PC:** cada browser guarda um ID. Abra `/player?id=teste-tv-numero-01`, `/player?id=teste-tv-numero-02`… (16+ caracteres) em janelas diferentes: cada uma é um equipamento com o seu código. Remova-os no painel depois de testar, porque contam na faturação.
- **Servidor da loja (Vez.exe):** as TVs e kiosks ativados no servidor da loja são comunicados ao seu servidor central a cada verificação de licença e entram na faturação desse cliente.

As apps para TVs (Android/Safire, Samsung Tizen, LG webOS) estão em **`apps/`**. Veja `apps/LEIA-ME.md`.

**PC do kiosk como servidor da loja:** `apps/windows/dist/Vez.exe` instala o servidor Vez e o kiosk num PC Windows. A loja funciona sem internet, e a licença é verificada no seu servidor central (opção "🖥️ Servidor da loja" no Painel do fornecedor). Veja `apps/windows/LEIA-ME.md`.

Variáveis do servidor: `PORT`, `PUBLIC_URL`, `VEZ_ADMIN_PASSWORD`, `VEZ_DADOS` (pasta dos dados), `VEZ_MODO_LOJA=1` (uma só loja), `VEZ_LOJA_NOME`, `VEZ_LICENCA_URL` (servidor central de licenças).

## Os ecrãs

| Ecrã | Endereço | Para quê |
|---|---|---|
| Kiosk | `/kiosk` → código → ativar como **🎫 Kiosk** | Cliente tira a senha. Mostra QR para levar a senha no telemóvel e imprime o talão (opcional). Sem licença só abre em pré-visualização (`/kiosk?loja=demo&preview=1`, com sessão) |
| Balcão | `/balcao?loja=demo` | Tablet do funcionário. Atalhos: **Espaço** chamar · **R** repetir · **T** terminar · **A** ausente · **P** pausa |
| TV | `/player` (app ou browser da TV; ativar o código no painel do fornecedor) | Chamada em ecrã inteiro com sinal sonoro e voz, conteúdos do cliente e QR para tirar senha |
| Telemóvel | `/entrar?loja=demo` | Tirar senha sem kiosk (QR na TV ou na montra) |
| Senha ao vivo | `/s?id=…` | Posição em tempo real, aviso "está quase", alerta na chamada, avaliação final |
| Backoffice | `/admin?loja=demo` | Painel ao vivo, previsões, sugestões, estatísticas, satisfação, configuração |

Lojas de exemplo: `demo` (churrasqueira), `farmacia`, `stand` e `boutique` (só conteúdos).

## O que torna o Vez diferente

- **Senha no telemóvel:** o cliente lê um QR (no talão, na TV ou na montra) e acompanha a vez ao vivo. Quando faltam 2 pessoas, o telemóvel vibra e toca. Quando é chamado, o ecrã fica com a cor da fila e "Dirija-se ao Balcão 2". Pode esperar no carro ou no café.
- **Menos papel:** o talão pode ser impresso sempre, só a pedido ou nunca. O backoffice conta os talões poupados.
- **Sugestões inteligentes:** a previsão de afluência por hora é calculada a partir do mesmo dia da semana nas últimas 8 semanas. O sistema recomenda quantos balcões abrir no pico, alerta quando a espera ou o movimento estão acima do normal, identifica a fila mais lenta e a taxa de ausências.
- **Satisfação:** 1 a 5 estrelas e um comentário no fim do atendimento, com médias por balcão.
- **Imagem da marca:** a cor e o logótipo de cada cliente aplicam-se ao kiosk, à TV, ao tablet e ao telemóvel.
- **Regras de chamada configuráveis (Filas e atendimento → Regras de chamada):**
  - *Ordem de chegada*, *Prioridades primeiro* ou *Personalizada*: escolhe-se que filas passam sempre à frente (ex.: Prioritário) e depois uma sequência que se repete (ex.: 2 Encomendas → 1 Take-away);
  - *Escolher no tablet quem chamar*: botões "chamar próxima" por fila e botão "Chamar" em cada senha da lista de próximos;
  - *Tempo máximo de espera*: quem ultrapassa o limite é chamado a seguir;
  - filas atendidas por cada balcão, sincronizadas entre o backoffice e o tablet;
  - simulação da ordem no backoffice; a lista de "Próximos" no balcão e os tempos estimados seguem a regra escolhida.
- **TVs totalmente configuráveis (Ecrãs TV):**
  - várias TVs por loja (`/tv?loja=demo&tv=2`), cada uma com a sua configuração;
  - disposição: conteúdos + senhas, só senhas, ou conteúdos em ecrã inteiro;
  - lado e largura do painel, tema escuro ou claro;
  - o que aparece: chamadas anteriores (quantas), filas, tempo estimado, QR, relógio, mensagem, logótipo;
  - que filas e que conteúdos passam em cada TV;
  - chamada: destaque em ecrã inteiro (e duração), sinal sonoro, voz com texto editável (`{senha}`, `{balcao}`, `{fila}`) e número de repetições;
  - títulos editáveis;
  - pré-visualização ao vivo com botão "Testar chamada".
- **Conteúdos dinâmicos (widgets):** em Conteúdos TV crias, sem fazer imagens:
  - 🌤 meteorologia de qualquer localidade (Open-Meteo, sem chave);
  - 📰 notícias por RSS (RTP, Observador, Público, JN…);
  - 🍽 menu do dia / preços;
  - 📣 anúncio;
  - ⏳ contagem decrescente;
  - 📱 redes sociais com QR;
  - 🕐 horário com o dia de hoje destacado.

  Os widgets atualizam-se sozinhos, ajustam-se a qualquer ecrã e têm horários e dias como as imagens.
- **Avisos por SMS/WhatsApp (extra pago, ativado pelo fornecedor por cliente):**
  - o cliente deixa o número no kiosk (teclado no ecrã) ou no telemóvel e recebe a confirmação, "está quase" e "é a sua vez";
  - também pode tirar senha pelo WhatsApp, enviando "SENHA <loja>" e respondendo com o número do serviço;
  - fornecedores suportados: Twilio (SMS + WhatsApp), WhatsApp Business da Meta, ou **simulação**, com um simulador de conversa no painel do fornecedor;
  - as mensagens contam por cliente e por mês e entram na exportação de faturação;
  - o número de telefone é apagado quando o atendimento termina.
- **Senhas ou só conteúdos, TV a TV:** em Ecrãs TV escolhe-se para cada TV *🎫 Senhas e conteúdos* ou *📺 Só conteúdos* (sinalização digital em ecrã inteiro, com relógio, mensagem e logótipo opcionais). Um cliente que só quer gestão de conteúdos online tem todas as TVs em *Só conteúdos* e não instala kiosk nem balcão. Exemplo incluído: `boutique`.
- **Design do kiosk (editor arrastar e largar):** no menu *Design do kiosk* move-se e redimensiona-se cada elemento diretamente no ecrã (logótipo, nome, relógio, título, textos, imagens, botões dos serviços, rodapé). Há disposições separadas para kiosk vertical e horizontal, lista de elementos (mostrar/esconder, frente/trás), tamanho e cor da letra, alinhamento, transparência, imagens extra, e fundo com imagem, cor lisa ou cor da marca.
- **Kiosk sem números:** em Filas e atendimento → Experiência do cliente pode esconder-se no kiosk (botões, ecrã da senha e talão) o número de pessoas em espera e/ou o tempo estimado.
- **Mostrar ou esconder o balcão:** em cada TV (junto à senha, na lista e na frase dita pela voz) e no telemóvel do cliente.
- **Estado das TVs:** em Ecrãs TV vê-se que TVs estão ligadas agora e quando se ligaram pela última vez.
- **Conteúdos TV a sério:**
  - as imagens são redimensionadas e comprimidas automaticamente ao carregar (máx. 1920 px, WebP);
  - não ficam deformadas: *Ajustar* mostra a imagem inteira com fundo desfocado e *Preencher* ocupa a zona toda; o sistema escolhe o mais adequado conforme a proporção;
  - cada conteúdo pode ter horário e dias (ex.: menu de almoço só das 11h às 15h30, de segunda a sexta);
  - a ordem muda-se arrastando, e há pré-visualização numa TV simulada;
  - as alterações gravam-se sozinhas e as TVs atualizam na hora.
- **Pausa de balcão:** um balcão em pausa deixa de contar nas estimativas de espera.
- **Instalação rápida:** no separador *Instalação* do backoffice há um QR para cada ecrã. Basta apontar o tablet ou a TV.
- **Robusto:** reconexão automática, gravação atómica dos dados e numeração que recomeça sozinha todos os dias.

## Gestão do dia a dia (backoffice)

- **Horário da loja** (Horário e alertas): fora de horas o kiosk mostra "Estamos fechados" com a hora de abertura, o telemóvel não tira senhas e as TVs passam só conteúdos, ficam em ecrã preto ou continuam iguais. Cada fila pode ter horário próprio (ex.: Encomendas até às 21h) e um **limite de senhas por dia**.
- **Mensagem urgente** (Painel): aparece de imediato em todas as TVs, no kiosk e no telemóvel, durante 15 min, 1 h, 4 h ou até ser removida. No mesmo sítio põe-se uma fila **fora de serviço** no kiosk.
- **Alertas** (Horário e alertas, sino no menu): espera acima de X min, fila com mais de X pessoas, TV ou kiosk desligado. Aparecem no backoffice (com notificação do computador) e, opcionalmente, por SMS/WhatsApp ou email ao gerente.
- **Equipa e histórico:** o gerente cria utilizadores para a loja: *Gerente* (backoffice da loja) ou *Funcionário* (entra diretamente no tablet do balcão). Registo de quem alterou o quê, e **versões anteriores** da configuração para desfazer com um clique.
- **Relatórios** (Estatísticas): exportar para Excel, relatório para imprimir ou guardar em PDF, e **resumo semanal por email** (segundas às 8h, com comparação com a semana anterior).
- **Comparar lojas:** clientes com várias lojas veem-nas lado a lado (atendimentos, esperas, satisfação, ecrãs ligados).

## Painel do fornecedor

- **Testes grátis:** ao criar um cliente, indique os dias de teste. Não conta para a faturação, o backoffice do cliente mostra os dias que faltam, recebe um aviso 3 dias antes e o cliente é suspenso sozinho no fim. Botões *+15 dias* e *Converter em cliente*.
- **Contratos e preços:** preço por tipo de equipamento (TV, kiosk, servidor da loja), preços próprios por cliente, descontos de volume (ex.: 5+ equipamentos = 5%), datas de início e de renovação (aviso 30 dias antes).
- **Monitorização:** contador de ecrãs desligados, filtro "Ativos e desligados" e alerta quando um ecrã de um cliente se desliga no horário da loja (no painel, SMS/WhatsApp ou email).
- **Controlo remoto** (botão *Ver* em cada equipamento): estado enviado pelo ecrã a cada minuto, **captura do que está no ecrã**, recarregar à distância e *Identificar* (mostra o nome no ecrã durante 15 s, para saber qual é a TV).
- **Alertas e registo:** todos os avisos e o registo de alterações de todas as lojas.
- **Email:** configure o SMTP em Definições (Gmail, Outlook, o servidor da sua empresa) para os resumos semanais e alertas.

## TVs: vários conteúdos ao mesmo tempo

Em Aparência → TVs, separador **Faixa e canto**:

- **Faixa em baixo**, sempre visível ao mesmo tempo que as senhas e os conteúdos: mensagem da loja, notícias por RSS (RTP, Observador, Público, JN…) ou as duas.
- **Canto do ecrã**, por cima dos conteúdos: meteorologia da localidade, relógio, QR para tirar senha ou logótipo, em qualquer um dos 4 cantos.

Separador **Conteúdos**:

- **Imagens esticadas** (predefinição): ocupam a zona toda, sem barras pretas. O backoffice mostra o **tamanho exato em píxeis** da zona de cada TV (ex.: 1229 × 848 px), para o cliente fazer as imagens à medida. Também há *Preencher* (corta), *Inteira* (com fundo) ou *Por imagem*.
- **Emissão em direto** (Conteúdos das TVs → *+ Emissão em direto*): um endereço `.m3u8` (HLS) ou de vídeo, com ou sem som, sozinho ou a rodar com os outros conteúdos. Funciona nas TVs Android, Samsung e LG e no Edge/Chrome. Para browsers sem HLS nativo, `node obter-hls.js` descarrega o leitor hls.js para `public/lib` (o `build.sh` do Vez.exe já o faz). Use só emissões que tem direito a mostrar: a exibição de canais de TV num espaço comercial pode exigir licenças de direitos de autor.

## Voz das chamadas

- **Voz natural online (recomendado):** as TVs dizem as senhas com uma voz neuronal humana em português de Portugal (ex.: "Raquel" ou "Duarte" da Microsoft). Configure uma vez em Painel do fornecedor → Definições → *Voz das chamadas*: Microsoft Azure (o plano gratuito F0 dá 500 000 caracteres por mês), Google Cloud ou ElevenLabs. Cada frase é gerada uma vez e fica em cache; as lojas com Vez.exe usam a sua chave através do servidor central. Se faltar internet, a TV usa a voz do aparelho.
- Em cada TV: voz feminina ou masculina, velocidade, texto ("Senha {senha}. {balcao}.") e botão **▶ Ouvir exemplo**.

## Organização do backoffice

- **Painel, Senhas de hoje, Estatísticas**
- **Loja:** *Filas e atendimento* (filas, balcões, regras de chamada, experiência do cliente, avisos SMS) · *Horário e alertas*
- **Aparência:** *Marca* · *Kiosk* (estilos prontos + editor de arrastar, com pré-visualização ao lado) · *TVs* (pré-visualização ao lado das opções) · *Conteúdos das TVs*
- **Administração:** *Equipa e histórico* · *Equipamentos* · *Lojas* (comparar, **duplicar uma loja** e **copiar configurações** de uma loja para as outras: marca, kiosk, TVs, conteúdos, filas, horário, alertas)
- No Painel do fornecedor, ao criar um cliente novo pode copiar a configuração de outra loja.

## Restaurantes: fila de Mesas

Em **Loja › Filas e atendimento**, marque 🍽️ *Mesas* numa fila (e o máximo de pessoas por grupo).
- **Kiosk / telemóvel:** depois de tocar na fila, o cliente escolhe *Quantas pessoas são?* — o talão diz "Mesa para 4 pessoas".
- **Tablet da sala** (só nos chamadores com 🍽️ *Gere mesas* ligado em *Balcões*): quando uma mesa fica livre, toque nos lugares dessa mesa (2, 4, 6…) e, se quiser, no nº da mesa. O Vez chama o grupo que **melhor ocupa a mesa** (menos lugares vazios; em empate, o mais antigo). Quem já espera mais do que o *tempo máximo de espera* das regras de chamada passa à frente, desde que caiba.
- A TV e a voz dizem "M012 → Mesa 7"; o painel *Sala* mostra os grupos à espera por tamanho (1-2, 3-4, 5-6, 7+) e há quanto tempo.
- O tempo estimado passa a usar o histórico real por tamanho de grupo (últimas 4 semanas).

## Portal e loja sempre iguais (servidor no cliente)
Quando o servidor está no PC da loja (Vez.exe compilado com `./build.sh https://vez.suaempresa.pt` e ativado como **🖥️ Servidor da loja**), a configuração pode ser alterada **nos dois sítios** e fica sempre igual:
- **No seu portal:** Painel do fornecedor → Equipamentos → **⚙️ Configurar loja** (ou *Clientes → Backoffice*): filas, balcões, regras de chamada, TVs, conteúdos, kiosk, marca, horário, alertas, avisos e utilizadores.
- **Na loja:** o gerente altera no backoffice local como sempre. A alteração (e as imagens/vídeos novos) sobe sozinha para o portal.
- Chega ao outro lado em 1–2 segundos, por ligação de saída da loja (sem abrir portas). Sem internet, fica guardada e segue quando a ligação voltar.
- Se mudarem **coisas diferentes** ao mesmo tempo (ex.: o fornecedor muda o horário e a loja muda o logótipo), ficam as duas. Se mudarem **a mesma coisa**, fica a mais recente; a anterior fica no histórico (*Equipa e histórico → Versões*) para repor.
- O histórico mostra quem mudou: "Na loja · Ana" ou o utilizador do portal.
- Pausas, filas escolhidas no tablet e filas fora de serviço são do dia a dia da loja e nunca são apagadas pela sincronização.
- **🔒 só no portal** (Clientes, por loja): se quiser, a loja fica só de leitura e só o portal altera.
- Estado no portal: *Ligado · ✓ configuração em dia* ou *⏳ a sincronizar*. Lojas que já estavam configuradas no PC: **⤓ Importar da loja** antes da primeira ligação (na primeira sincronização manda o portal; a loja guarda uma cópia do que tinha).

## TVs na vertical
Backoffice → **TVs** → separador **Ecrã** → **Posição do ecrã**:
- **Horizontal** (normal).
- **Vertical (TV já rodada)**: a TV/box já mostra a imagem em pé (definições do Android/Windows). O Vez põe os conteúdos em cima e as senhas em baixo.
- **Vertical · rodar ↻ / ↺**: para TVs e boxes que não conseguem rodar a imagem (muitas Safire/Android TV). O Vez roda tudo 90° para um lado ou para o outro — escolha o que fica direito.
A pré-visualização no backoffice passa a mostrar a TV em pé. Imagens para TVs verticais: 1080×1920.

## Eliminar um cliente / loja
Painel do fornecedor → **Clientes** → botão **✕** na linha da loja → escreva o nome da loja para confirmar.
Apaga a loja, as senhas e os alertas; os equipamentos dela voltam a mostrar um código (ficam livres para outro cliente); os utilizadores que só tinham esta loja são apagados. Antes é sempre guardada uma cópia de segurança completa em `copias/` (`vez-…-antesapagar….json.gz`).

## Clientes só com TVs (sinalização digital)
No painel do fornecedor: **Novo cliente → Tipo de cliente: 📺 Só TVs com conteúdos** (ou, num cliente existente, a caixa **📺 só TVs** em *Clientes*).
- O backoffice desse cliente mostra só o que interessa: TVs, Conteúdos, Marca, Horário, Equipa, Equipamentos. Sem filas, kiosk, balcões nem estatísticas de senhas.
- Fatura só as licenças de TV. Não é possível ativar kiosks para este cliente.
- Para estes clientes o modelo **tudo na nuvem** chega (não precisa de PC na loja): cada TV liga-se ao seu servidor central.
- **Sem internet, a TV continua a passar os conteúdos:** guarda a última configuração e as imagens (com o servidor em HTTPS). Volta a sincronizar sozinha.

## Teste de carga (simulador)
`node simulador.js --url https://vez.suaempresa.pt --loja teste --pass ...` simula kiosks a tirar senhas, balcões a chamar, TVs ligadas em tempo real e telemóveis a acompanhar, e no fim diz **APROVADO / REPROVADO** (menos de 0,5% de erros, 95% dos pedidos abaixo de 500 ms, todas as TVs ligadas).
Opções: `--minutos 30 --senhas-hora 400 --balcoes 4 --tvs 12 --telemoveis 40 --atendimento 40`. Cria senhas a sério: use uma loja de testes.
Referência (PC modesto, servidor local): 50 TVs + 6000 senhas/hora durante 3 min → 0 erros, 95% dos pedidos abaixo de 32 ms, chamadas no ecrã em ~6 ms, ~136 MB de memória.

## Kiosk sem ligação
Se o kiosk deixar de chegar ao servidor (Wi-Fi em baixo, servidor a reiniciar), continua a dar senhas:
- usa uma **série de emergência** (ex.: A801, A802…; cada kiosk tem a sua centena entre 501 e 999, por isso não colidem com as senhas normais);
- o talão diz "Senha registada" (sem QR, porque o telemóvel não tem onde ligar) e pode ser impresso;
- as senhas ficam guardadas no próprio aparelho (canto inferior: "⏳ 2 senhas por sincronizar") e, quando a ligação volta, entram na fila **pela hora real em que foram tiradas** — ninguém perde o lugar. Em *Senhas de hoje* aparecem com 📶;
- se o kiosk for reiniciado sem servidor, abre com a última configuração conhecida (em PCs com a app Windows; em tablets Android, só se o Chrome tiver o endereço como "seguro").

## Base de dados e testes
- Os dados ficam em `vez.db` (SQLite, incluído no Node 22): escrita transacional e incremental, não corrompe se o PC desligar a meio. Um `data.json` antigo é importado automaticamente no primeiro arranque (fica `data.json.migrado`). Com `VEZ_ARMAZEM=json` (ou Node sem SQLite) continua a usar `data.json`.
- `npm test` arranca servidores reais em pastas temporárias e testa: páginas, login, senhas e chamadas, prioridades, filas por balcão, mesas, kiosk sem ligação, configuração sincronizada portal ↔ loja, persistência, migração e desempenho.

## Cópias de segurança

- **Diárias e automáticas:** cada servidor guarda uma cópia por dia durante 30 dias (pasta `copias` dos dados). Pode descarregar, fazer uma cópia manual ou restaurar a partir de um ficheiro em Painel do fornecedor → *Cópias de segurança*.
- **Lojas com Vez.exe:** o PC da loja envia todas as noites a cópia e as imagens novas para o seu servidor central (14 dias por loja), com alerta se falhar 2 dias seguidos.
- **PC avariado:** *Substituir PC* → código do PC novo → a loja é restaurada sozinha em minutos, com tudo (incluindo as licenças das TVs dessa loja). O PC antigo fica suspenso.

## Hardware

**Kiosk com impressão silenciosa** (impressora térmica 80mm como predefinida):
```
chrome --kiosk --kiosk-printing "http://SERVIDOR:3000/player"
```

**TV com som automático:**
```
chrome --kiosk --autoplay-policy=no-user-gesture-required "http://SERVIDOR:3000/tv?loja=demo&som=auto"
```
A voz usa a síntese de voz do sistema em pt-PT. No Windows: Definições → Hora e idioma → Voz → adicionar Português (Portugal).

**Tablet do balcão:** abrir no Chrome e usar "Adicionar ao ecrã principal". O balcão e as filas escolhidas ficam memorizados.

**Telemóveis:** precisam de chegar ao servidor. Na rede da loja funciona com o IP local. Para clientes com dados móveis, publique o servidor com HTTPS e arranque com `PUBLIC_URL=https://vez.suaempresa.pt node server.js`. Com HTTPS ficam também ativas as notificações do sistema.

## Estrutura

```
server.js         servidor HTTP + API + tempo real (SSE) + QR codes + previsões
demo-dados.js     gera dados de demonstração
vez.db            base de dados SQLite (criada automaticamente; data.json antigo é importado)
lib/qrcode/       gerador de QR code (Apache 2.0, ver LICENSE)
public/           ecrãs: kiosk, balcao, tv, entrar, s (senha), admin
public/media/     imagens e vídeos das TVs e logótipos
```

## API

```
GET  /api/lojas                         POST /api/lojas {id, nome, setor, corMarca}
GET  /api/loja/:id                      estado ao vivo
GET  /api/loja/:id/eventos              tempo real (SSE)
POST /api/loja/:id/senha                {fila, canal: kiosk|remoto}
POST /api/loja/:id/chamar               {balcao, filas[]}
POST /api/loja/:id/repetir|terminar|ausente   {balcao}
POST /api/loja/:id/transferir           {balcao, fila}
POST /api/loja/:id/chamar-codigo        {balcao, codigo}
POST /api/loja/:id/pausa                {balcao, pausa}
POST /api/loja/:id/balcao-filas         {balcao, filas[]}
GET  /api/loja/:id/ordem?balcao=1       próximas senhas pela regra ativa
GET  /api/loja/:id/estatisticas?dias=7
GET  /api/loja/:id/previsao             previsão por hora + sugestões
POST /api/loja/:id/config | media | logo | reset
GET  /api/senha/:id  ·  /api/senha/:id/eventos
POST /api/senha/:id/avaliar {nota, comentario}  ·  /desistir
GET  /qr.svg?d=texto
```

## Do protótipo ao produto

1. Login e perfis (administrador / gerente / funcionário) e auditoria
2. PostgreSQL + alojamento na cloud, com servidor local de contingência na loja (modo offline)
3. Aviso por SMS/WhatsApp (para quem fecha o browser)
4. Marcações com hora (stands, clínicas, oficinas)
5. Painel de revenda: licenças por loja, faturação mensal, monitorização dos equipamentos
6. Integração com POS/faturação (ex.: senha associada ao pedido)
