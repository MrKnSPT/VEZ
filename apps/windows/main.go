// Vez para Windows — servidor da loja + kiosk/TV num só programa.
//
// O que faz:
//   - instala-se (sem precisar de administrador) em %LOCALAPPDATA%\Programs\Vez
//   - corre o servidor Vez neste PC (Node.js) e reinicia-o se falhar
//   - abre o ecrã (kiosk de senhas ou TV) em ecrã inteiro no Edge/Chrome e volta a abri-lo se for fechado
//   - arranca com o Windows, mantém o ecrã ligado, abre a porta na firewall
//   - aparece em Definições > Aplicações e desinstala-se normalmente
//
// Compilar (num Linux/Mac/Windows com Go): ver build.sh
package main

import (
	"archive/zip"
	"bytes"
	"embed"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"syscall"
	"time"
	"unsafe"
)

//go:embed recursos/setup.html recursos/vez.ico
var recursos embed.FS

//go:embed all:servidor
var servidorFS embed.FS

const versao = "1.0.1"
const nodeVersao = "v22.22.0"
const portaControlo = 47801

// Endereço do servidor central de licenças do fornecedor. Definido ao compilar:
//
//	go build -ldflags "-X main.urlLicencas=https://vez.suaempresa.pt"
//
// Vazio = sem verificação de licença (modo demonstração).
var urlLicencas = ""

type Config struct {
	NomeLoja   string `json:"nomeLoja"`
	Porta      int    `json:"porta"`
	Ecra       string `json:"ecra"` // kiosk | tv | nenhum | remoto (TV ligada ao servidor de outro PC) | remoto-kiosk (kiosk ligado ao servidor de outro PC)
	Servidor   string `json:"servidor"`
	Arranque   bool   `json:"arranque"`
	EcraLigado bool   `json:"ecraLigado"`
	Atalho     bool   `json:"atalho"`
	Instalado  bool   `json:"instalado"`
}

var (
	instDir  = filepath.Join(os.Getenv("LOCALAPPDATA"), "Programs", "Vez")
	dadosDir = filepath.Join(os.Getenv("LOCALAPPDATA"), "Vez")
	exeInst  = filepath.Join(instDir, "Vez.exe")
	cfgFile  = filepath.Join(dadosDir, "config.json")
)

// ------------------------------------------------------------------ Windows (API nativa)
var (
	user32          = syscall.NewLazyDLL("user32.dll")
	kernel32        = syscall.NewLazyDLL("kernel32.dll")
	procMessageBoxW = user32.NewProc("MessageBoxW")
	procCreateMutex = kernel32.NewProc("CreateMutexW")
)

const (
	mbOK       = 0x0
	mbYesNo    = 0x4
	mbIconErr  = 0x10
	mbIconQ    = 0x20
	mbIconInfo = 0x40
	mbTopmost  = 0x40000
	idYes      = 6
)

func caixa(texto string, flags uintptr) int {
	t, _ := syscall.UTF16PtrFromString(texto)
	c, _ := syscall.UTF16PtrFromString("Vez")
	r, _, _ := procMessageBoxW.Call(0, uintptr(unsafe.Pointer(t)), uintptr(unsafe.Pointer(c)), flags|mbTopmost)
	return int(r)
}

// Só uma cópia do programa de cada vez
func bloquearInstancia() bool {
	nome, _ := syscall.UTF16PtrFromString("Local\\VezParaWindows")
	for i := 0; i < 20; i++ {
		h, _, err := procCreateMutex.Call(0, 1, uintptr(unsafe.Pointer(nome)))
		if h != 0 && err != syscall.Errno(183) { // 183 = ERROR_ALREADY_EXISTS
			return true
		}
		if h != 0 {
			syscall.CloseHandle(syscall.Handle(h))
		}
		time.Sleep(500 * time.Millisecond)
	}
	return false
}

func oculto(c *exec.Cmd) *exec.Cmd {
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000} // CREATE_NO_WINDOW
	return c
}
func correr(nome string, args ...string) (string, error) {
	out, err := oculto(exec.Command(nome, args...)).CombinedOutput()
	return string(out), err
}
func powershell(script string) error {
	_, err := correr("powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script)
	return err
}
func psStr(s string) string { return "'" + strings.ReplaceAll(s, "'", "''") + "'" }

// ------------------------------------------------------------------ configuração
func lerConfig() (Config, bool) {
	c := Config{Porta: 3000, Ecra: "kiosk", Arranque: true, EcraLigado: true, Atalho: true}
	b, err := os.ReadFile(cfgFile)
	if err != nil {
		return c, false
	}
	json.Unmarshal(b, &c)
	if c.Porta == 0 {
		c.Porta = 3000
	}
	return c, true
}
func gravarConfig(c Config) error {
	os.MkdirAll(dadosDir, 0755)
	b, _ := json.MarshalIndent(c, "", "  ")
	return os.WriteFile(cfgFile, b, 0644)
}

func idMaquina() string {
	out, _ := correr("reg", "query", `HKLM\SOFTWARE\Microsoft\Cryptography`, "/v", "MachineGuid")
	m := regexp.MustCompile(`([0-9a-fA-F-]{36})`).FindString(out)
	if m == "" {
		h, _ := os.Hostname()
		m = fmt.Sprintf("%x", []byte(h))
	}
	return "srv-" + strings.ToLower(strings.ReplaceAll(m, "-", ""))
}

func ipsRede() []string {
	var r []string
	ifs, _ := net.Interfaces()
	for _, i := range ifs {
		if i.Flags&net.FlagUp == 0 || i.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, _ := i.Addrs()
		for _, a := range addrs {
			if ip, ok := a.(*net.IPNet); ok && ip.IP.To4() != nil && ip.IP.IsPrivate() {
				r = append(r, ip.IP.String())
			}
		}
	}
	return r
}

// ------------------------------------------------------------------ registo
func logar() {
	os.MkdirAll(dadosDir, 0755)
	f, err := os.OpenFile(filepath.Join(dadosDir, "vez.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0644)
	if err == nil {
		log.SetOutput(f)
	}
}

// ------------------------------------------------------------------ browser (Edge ou Chrome)
func encontrarBrowser() (string, bool) {
	pf86, pf, la := os.Getenv("ProgramFiles(x86)"), os.Getenv("ProgramFiles"), os.Getenv("LOCALAPPDATA")
	for _, c := range []string{
		filepath.Join(pf86, `Microsoft\Edge\Application\msedge.exe`), filepath.Join(pf, `Microsoft\Edge\Application\msedge.exe`),
	} {
		if _, err := os.Stat(c); err == nil {
			return c, true
		}
	}
	for _, c := range []string{
		filepath.Join(pf, `Google\Chrome\Application\chrome.exe`), filepath.Join(pf86, `Google\Chrome\Application\chrome.exe`),
		filepath.Join(la, `Google\Chrome\Application\chrome.exe`),
	} {
		if _, err := os.Stat(c); err == nil {
			return c, false
		}
	}
	return "", false
}

// ------------------------------------------------------------------ Node.js e servidor
func caminhoNode() string {
	cands := []string{filepath.Join(instDir, "node", "node.exe")}
	if e, err := os.Executable(); err == nil {
		cands = append(cands, filepath.Join(filepath.Dir(e), "node.exe")) // node.exe ao lado do instalador (instalação sem internet)
	}
	for _, c := range cands {
		if _, err := os.Stat(c); err == nil {
			return c
		}
	}
	if p, err := exec.LookPath("node.exe"); err == nil {
		return p
	}
	return ""
}

func instalarNode(progresso func(string)) error {
	destino := filepath.Join(instDir, "node", "node.exe")
	if _, err := os.Stat(destino); err == nil {
		return nil
	}
	if p := caminhoNode(); p != "" { // copia um node.exe existente para a pasta da app
		os.MkdirAll(filepath.Dir(destino), 0755)
		return copiar(p, destino)
	}
	progresso("A descarregar o Node.js " + nodeVersao + " (uma única vez, ~30 MB)…")
	url := fmt.Sprintf("https://nodejs.org/dist/%s/node-%s-win-x64.zip", nodeVersao, nodeVersao)
	cli := &http.Client{Timeout: 10 * time.Minute}
	r, err := cli.Get(url)
	if err != nil {
		return fmt.Errorf("não consegui descarregar o Node.js (%v). Sem internet: coloque o node.exe ao lado do Vez.exe e volte a instalar", err)
	}
	defer r.Body.Close()
	if r.StatusCode != 200 {
		return fmt.Errorf("download do Node.js falhou (HTTP %d)", r.StatusCode)
	}
	dados, err := io.ReadAll(r.Body)
	if err != nil {
		return err
	}
	progresso("A preparar o Node.js…")
	z, err := zip.NewReader(bytes.NewReader(dados), int64(len(dados)))
	if err != nil {
		return err
	}
	for _, f := range z.File {
		if strings.HasSuffix(f.Name, "/node.exe") {
			rc, _ := f.Open()
			defer rc.Close()
			os.MkdirAll(filepath.Dir(destino), 0755)
			out, err := os.Create(destino)
			if err != nil {
				return err
			}
			defer out.Close()
			_, err = io.Copy(out, rc)
			return err
		}
	}
	return fmt.Errorf("node.exe não encontrado no ficheiro descarregado")
}

func copiar(de, para string) error {
	in, err := os.Open(de)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(para)
	if err != nil {
		return err
	}
	defer out.Close()
	_, err = io.Copy(out, in)
	return err
}

// Copia os ficheiros do servidor (embutidos no .exe) para a pasta da app. Os dados ficam noutra pasta.
func extrairServidor() error {
	dest := filepath.Join(instDir, "servidor")
	os.RemoveAll(dest)
	return fs.WalkDir(servidorFS, "servidor", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		alvo := filepath.Join(instDir, filepath.FromSlash(p))
		if d.IsDir() {
			return os.MkdirAll(alvo, 0755)
		}
		b, err := servidorFS.ReadFile(p)
		if err != nil {
			return err
		}
		return os.WriteFile(alvo, b, 0644)
	})
}

var (
	mu       sync.Mutex
	procServ *exec.Cmd
	procEcra *exec.Cmd
	aSair    bool
)

func supervisionarServidor(c Config, senhaInicial string) {
	logServ := filepath.Join(dadosDir, "servidor.log")
	for {
		mu.Lock()
		if aSair {
			mu.Unlock()
			return
		}
		node := caminhoNode()
		cmd := oculto(exec.Command(node, "--experimental-sqlite", "--disable-warning=ExperimentalWarning", filepath.Join(instDir, "servidor", "server.js")))
		cmd.Dir = filepath.Join(instDir, "servidor")
		cmd.Env = append(os.Environ(),
			fmt.Sprintf("PORT=%d", c.Porta), "VEZ_DADOS="+filepath.Join(dadosDir, "dados"), "VEZ_MODO_LOJA=1",
			"VEZ_LOJA_NOME="+c.NomeLoja, "VEZ_LICENCA_URL="+urlLicencas, "VEZ_ID_SERVIDOR="+idMaquina())
		if senhaInicial != "" {
			cmd.Env = append(cmd.Env, "VEZ_ADMIN_PASSWORD="+senhaInicial)
		}
		if f, err := os.OpenFile(logServ, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0644); err == nil {
			cmd.Stdout, cmd.Stderr = f, f
		}
		err := cmd.Start()
		procServ = cmd
		mu.Unlock()
		if err != nil {
			log.Println("servidor não arrancou:", err)
			time.Sleep(10 * time.Second)
			continue
		}
		log.Println("servidor iniciado, PID", cmd.Process.Pid)
		cmd.Wait()
		log.Println("servidor terminou; a reiniciar dentro de 3 s")
		time.Sleep(3 * time.Second)
	}
}

func esperarServidor(porta int, limite time.Duration) bool {
	fim := time.Now().Add(limite)
	cli := &http.Client{Timeout: 3 * time.Second}
	for time.Now().Before(fim) {
		if r, err := cli.Get(fmt.Sprintf("http://127.0.0.1:%d/api/equip/ping", porta)); err == nil {
			r.Body.Close()
			if r.StatusCode == 200 {
				return true
			}
		}
		time.Sleep(time.Second)
	}
	return false
}

// ehRemoto: este PC só mostra um ecrã (TV ou kiosk) de um servidor noutro PC da loja
func ehRemoto(e string) bool { return e == "remoto" || e == "remoto-kiosk" }

func urlEcra(c Config) string {
	if ehRemoto(c.Ecra) {
		h, _ := os.Hostname()
		tipo := "tv"
		if c.Ecra == "remoto-kiosk" {
			tipo = "kiosk"
		}
		return fmt.Sprintf("%s/player?tipo=%s&plataforma=windows&id=%s&modelo=%s&versao=%s", strings.TrimRight(c.Servidor, "/"), tipo,
			url.QueryEscape("win-"+strings.TrimPrefix(idMaquina(), "srv-")), url.QueryEscape("PC "+h), versao)
	}
	if c.Ecra == "tv" {
		return fmt.Sprintf("http://127.0.0.1:%d/tv?loja=loja&tv=1&som=auto&local=1", c.Porta)
	}
	return fmt.Sprintf("http://127.0.0.1:%d/kiosk?loja=loja&local=1", c.Porta)
}

var pedirEcra = make(chan bool, 1)
var ecraDestino = ""

// Página de espera do ecrã: tenta o servidor da loja até responder e só então abre o kiosk/TV.
// Assim o ecrã nunca fica parado em "recusou-se a ligar" se o servidor demorar a arrancar.
const paginaAIniciar = `<!doctype html><html lang="pt-PT"><head><meta charset="utf-8"><title>Vez</title>
<style>body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;flex-direction:column;background:#0b0f18;color:#fff;font-family:"Segoe UI",sans-serif}
i{width:64px;height:64px;border-radius:18px;background:linear-gradient(135deg,#ff5a1f,#ff2d75);display:flex;align-items:center;justify-content:center;font-style:normal;font-weight:900;font-size:34px}
p{color:#8a94a6;margin-top:22px;font-size:18px}</style></head><body><i>V</i><p id="m">A iniciar o Vez…</p>
<script>var alvo=%q,n=0;function t(){n++;if(n>20)document.getElementById('m').textContent='A aguardar o servidor da loja… ('+n+')';
fetch(alvo,{mode:'no-cors',cache:'no-store'}).then(function(){location.replace(alvo)}).catch(function(){setTimeout(t,2000)})}t();</script>
<noscript><a href="%s">Abrir</a></noscript></body></html>`

// Mantém o ecrã aberto. Para o técnico: Alt+F4 três vezes seguidas fecha o ecrã (o servidor continua a funcionar).
func supervisionarEcra(c Config) {
	browser, edge := encontrarBrowser()
	if browser == "" {
		caixa("Não encontrei o Microsoft Edge nem o Google Chrome.\nInstale um deles para mostrar o ecrã do Vez.\n\nO servidor continua a funcionar.", mbIconErr)
		return
	}
	var saidas []time.Time
	ecraDestino = urlEcra(c)
	perfil := filepath.Join(dadosDir, "perfil-ecra")
	for {
		matarPerfil("perfil-ecra")
		limparSessao(perfil)
		args := []string{"--kiosk", fmt.Sprintf("http://127.0.0.1:%d/a-iniciar", portaControlo), "--kiosk-printing", "--no-first-run", "--no-default-browser-check", "--noerrdialogs",
			"--disable-pinch", "--overscroll-history-navigation=0", "--autoplay-policy=no-user-gesture-required", "--disable-session-crashed-bubble",
			"--hide-crash-restore-bubble", "--disable-features=Translate,TranslateUI", "--user-data-dir=" + perfil}
		if edge {
			args = append(args, "--edge-kiosk-type=fullscreen")
		}
		cmd := exec.Command(browser, args...)
		mu.Lock()
		if aSair {
			mu.Unlock()
			return
		}
		err := cmd.Start()
		procEcra = cmd
		mu.Unlock()
		if err != nil {
			log.Println("ecrã não abriu:", err)
			time.Sleep(10 * time.Second)
			continue
		}
		cmd.Wait()
		// O Edge pode passar a janela a outro processo: enquanto houver uma janela com o nosso perfil, o ecrã está aberto
		for perfilVivo("perfil-ecra") {
			time.Sleep(4 * time.Second)
		}
		mu.Lock()
		sair := aSair
		mu.Unlock()
		if sair {
			return
		}
		agora := time.Now()
		saidas = append(saidas, agora)
		var recentes []time.Time
		for _, t := range saidas {
			if agora.Sub(t) < 20*time.Second {
				recentes = append(recentes, t)
			}
		}
		saidas = recentes
		if len(saidas) >= 3 {
			log.Println("ecrã fechado pelo técnico")
			caixa("O ecrã do Vez foi fechado.\n\nO servidor continua a funcionar para as TVs, o balcão e os telemóveis.\nPara voltar a abrir o ecrã, abra \"Vez\" no menu Iniciar.", mbIconInfo)
			saidas = nil
			<-pedirEcra // espera até alguém abrir o Vez outra vez
			continue
		}
		time.Sleep(2 * time.Second)
	}
}

// Processos do browser lançados com um perfil nosso (o Edge às vezes entrega a janela a outro processo e o
// processo que lançámos termina logo, por isso procuramos pela linha de comandos).
func psPerfil(perfil, acao string) string {
	out, _ := correr("powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command",
		"$p = Get-CimInstance Win32_Process -Filter \"Name='msedge.exe' OR Name='chrome.exe'\" | Where-Object { $_.CommandLine -like '*"+perfil+"*' }; "+acao)
	return strings.TrimSpace(out)
}
func perfilVivo(perfil string) bool {
	n := psPerfil(perfil, "@($p).Count")
	return n != "" && n != "0"
}
func matarPerfil(perfil string) {
	psPerfil(perfil, "$p | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }")
}

// Apaga a sessão guardada do perfil, para o browser não reabrir páginas antigas (ex.: assistente numa porta que já não existe)
func limparSessao(dir string) {
	for _, sub := range []string{"Sessions", "Current Session", "Current Tabs", "Last Session", "Last Tabs"} {
		os.RemoveAll(filepath.Join(dir, "Default", sub))
	}
}

func matarArvore(c *exec.Cmd) {
	if c != nil && c.Process != nil {
		correr("taskkill", "/PID", fmt.Sprint(c.Process.Pid), "/T", "/F")
	}
}

func pararTudo() {
	mu.Lock()
	aSair = true
	s, e := procServ, procEcra
	mu.Unlock()
	matarArvore(e)
	matarArvore(s)
	matarPerfil("perfil-ecra")
}

// Canal de controlo local: uma segunda cópia do programa pede à primeira para reabrir o ecrã ou parar
func iniciarControlo() {
	mux := http.NewServeMux()
	mux.HandleFunc("/abrir-ecra", func(w http.ResponseWriter, r *http.Request) {
		select {
		case pedirEcra <- true:
		default:
		}
		w.Write([]byte("ok"))
	})
	mux.HandleFunc("/a-iniciar", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		fmt.Fprintf(w, paginaAIniciar, ecraDestino, ecraDestino)
	})
	mux.HandleFunc("/parar", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("ok"))
		go func() { time.Sleep(200 * time.Millisecond); pararTudo(); os.Exit(0) }()
	})
	go http.ListenAndServe(fmt.Sprintf("127.0.0.1:%d", portaControlo), mux)
}
func pedirAOutra(acao string) bool {
	cli := &http.Client{Timeout: 3 * time.Second}
	r, err := cli.Get(fmt.Sprintf("http://127.0.0.1:%d/%s", portaControlo, acao))
	if err != nil {
		return false
	}
	r.Body.Close()
	return true
}

// ------------------------------------------------------------------ instalação
func atalho(lnk, alvo, args, ico string) error {
	return powershell(fmt.Sprintf("$s=(New-Object -ComObject WScript.Shell).CreateShortcut(%s);$s.TargetPath=%s;$s.Arguments=%s;$s.IconLocation=%s;$s.WorkingDirectory=%s;$s.Save()",
		psStr(lnk), psStr(alvo), psStr(args), psStr(ico), psStr(instDir)))
}
func pastaMenu() string {
	return filepath.Join(os.Getenv("APPDATA"), `Microsoft\Windows\Start Menu\Programs\Vez`)
}
func pastaDesktop() string {
	out, _ := correr("powershell", "-NoProfile", "-Command", "[Environment]::GetFolderPath('Desktop')")
	if d := strings.TrimSpace(out); d != "" {
		return d
	}
	return filepath.Join(os.Getenv("USERPROFILE"), "Desktop")
}

const chaveRun = `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`
const chaveDesinst = `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Vez`

func instalar(c Config, progresso func(string)) error {
	progresso("A copiar o programa…")
	os.MkdirAll(instDir, 0755)
	os.MkdirAll(dadosDir, 0755)
	if eu, err := os.Executable(); err == nil && !strings.EqualFold(filepath.Clean(eu), filepath.Clean(exeInst)) {
		if err := copiar(eu, exeInst); err != nil {
			return fmt.Errorf("não consegui copiar o programa: %v (feche o Vez e tente de novo)", err)
		}
	}
	ico := filepath.Join(instDir, "vez.ico")
	if b, err := recursos.ReadFile("recursos/vez.ico"); err == nil {
		os.WriteFile(ico, b, 0644)
	}
	remoto := ehRemoto(c.Ecra)
	if !remoto {
		progresso("A instalar o servidor Vez…")
		if err := extrairServidor(); err != nil {
			return err
		}
		if err := instalarNode(progresso); err != nil {
			return err
		}
	} else {
		progresso("A verificar a ligação ao servidor da loja…")
		cli := &http.Client{Timeout: 8 * time.Second}
		r, err := cli.Get(strings.TrimRight(c.Servidor, "/") + "/api/equip/ping")
		if err != nil {
			return fmt.Errorf("não consegui ligar a %s (confirme o endereço e se o PC servidor está ligado): %v", c.Servidor, err)
		}
		r.Body.Close()
	}
	progresso("A criar os atalhos…")
	os.MkdirAll(pastaMenu(), 0755)
	atalho(filepath.Join(pastaMenu(), "Vez.lnk"), exeInst, "", ico)
	atalho(filepath.Join(pastaMenu(), "Vez - Configurar.lnk"), exeInst, "--configurar", ico)
	backoffice := fmt.Sprintf("http://localhost:%d/login", c.Porta)
	if remoto {
		backoffice = strings.TrimRight(c.Servidor, "/") + "/login"
	}
	os.WriteFile(filepath.Join(pastaMenu(), "Vez - Backoffice.url"), []byte(fmt.Sprintf("[InternetShortcut]\r\nURL=%s\r\nIconFile=%s\r\nIconIndex=0\r\n", backoffice, ico)), 0644)
	if c.Atalho {
		atalho(filepath.Join(pastaDesktop(), "Vez.lnk"), exeInst, "", ico)
	}
	if c.Arranque {
		correr("reg", "add", chaveRun, "/v", "Vez", "/t", "REG_SZ", "/d", fmt.Sprintf(`"%s" --arranque`, exeInst), "/f")
	} else {
		correr("reg", "delete", chaveRun, "/v", "Vez", "/f")
	}
	// Entrada em Definições > Aplicações (com desinstalação)
	for _, kv := range [][2]string{{"DisplayName", "Vez"}, {"DisplayVersion", versao}, {"Publisher", "Vez"}, {"DisplayIcon", ico},
		{"InstallLocation", instDir}, {"UninstallString", fmt.Sprintf(`"%s" --desinstalar`, exeInst)}} {
		correr("reg", "add", chaveDesinst, "/v", kv[0], "/t", "REG_SZ", "/d", kv[1], "/f")
	}
	correr("reg", "add", chaveDesinst, "/v", "NoModify", "/t", "REG_DWORD", "/d", "1", "/f")
	correr("reg", "add", chaveDesinst, "/v", "NoRepair", "/t", "REG_DWORD", "/d", "1", "/f")
	if c.EcraLigado {
		progresso("A desligar a suspensão do computador e do ecrã…")
		for _, a := range [][]string{{"standby-timeout-ac", "0"}, {"monitor-timeout-ac", "0"}, {"hibernate-timeout-ac", "0"}} {
			correr("powercfg", "/change", a[0], a[1])
		}
	}
	if remoto {
		c.Instalado = true
		return gravarConfig(c)
	}
	progresso("A abrir a porta na firewall do Windows (pode aparecer um pedido de autorização)…")
	regra := fmt.Sprintf("advfirewall firewall add rule name=\"Vez (porta %d)\" dir=in action=allow protocol=TCP localport=%d profile=private,domain", c.Porta, c.Porta)
	powershell(fmt.Sprintf("Start-Process netsh -ArgumentList %s -Verb RunAs -WindowStyle Hidden -Wait", psStr(regra)))
	c.Instalado = true
	return gravarConfig(c)
}

func desinstalar() {
	if caixa("Desinstalar o Vez deste computador?", mbYesNo|mbIconQ) != idYes {
		return
	}
	apagarDados := caixa("Apagar também os dados da loja (senhas, configurações, imagens)?\n\nEscolha \"Não\" se vai voltar a instalar.", mbYesNo|mbIconQ) == idYes
	pedirAOutra("parar")
	time.Sleep(1500 * time.Millisecond)
	correr("reg", "delete", chaveRun, "/v", "Vez", "/f")
	correr("reg", "delete", chaveDesinst, "/f")
	os.RemoveAll(pastaMenu())
	os.Remove(filepath.Join(pastaDesktop(), "Vez.lnk"))
	c, _ := lerConfig()
	powershell(fmt.Sprintf("Start-Process netsh -ArgumentList %s -Verb RunAs -WindowStyle Hidden -Wait",
		psStr(fmt.Sprintf("advfirewall firewall delete rule name=\"Vez (porta %d)\"", c.Porta))))
	alvos := fmt.Sprintf(`rmdir /s /q "%s"`, instDir)
	if apagarDados {
		alvos += fmt.Sprintf(` & rmdir /s /q "%s"`, dadosDir)
	}
	// O próprio .exe só pode ser apagado depois de fechar
	oculto(exec.Command("cmd", "/c", "timeout /t 3 /nobreak >nul & "+alvos)).Start()
	caixa("O Vez foi desinstalado.", mbIconInfo)
}

// ------------------------------------------------------------------ assistente de configuração (página HTML local)
type estadoInstalacao struct {
	Passo  string   `json:"passo"`
	Feito  bool     `json:"feito"`
	Erro   string   `json:"erro"`
	IPs    []string `json:"ips"`
	Porta  int      `json:"porta"`
	Senha  string   `json:"senha"`
	Licenc bool     `json:"licencas"`
}

func assistente() (Config, string, bool) {
	cfg, _ := lerConfig()
	var est estadoInstalacao
	var muE sync.Mutex
	senhaInicial := ""
	var ultimoSinal time.Time
	fim := make(chan bool, 1)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		caixa("Não consegui abrir o assistente: "+err.Error(), mbIconErr)
		return cfg, "", false
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		b, _ := recursos.ReadFile("recursos/setup.html")
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Write(b)
	})
	mux.HandleFunc("/vez.ico", func(w http.ResponseWriter, r *http.Request) {
		b, _ := recursos.ReadFile("recursos/vez.ico")
		w.Write(b)
	})
	mux.HandleFunc("/api/config", func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(map[string]any{"config": cfg, "versao": versao, "licencas": urlLicencas != "", "ips": ipsRede(),
			"temNode": caminhoNode() != "", "dadosExistentes": existe(filepath.Join(dadosDir, "dados", "data.json")) || existe(filepath.Join(dadosDir, "dados", "vez.db"))})
	})
	mux.HandleFunc("/api/instalar", func(w http.ResponseWriter, r *http.Request) {
		var pedido struct {
			Config
			Senha string `json:"senha"`
		}
		json.NewDecoder(r.Body).Decode(&pedido)
		novo := pedido.Config
		novo.Servidor = strings.TrimSpace(novo.Servidor)
		if ehRemoto(novo.Ecra) {
			if !strings.HasPrefix(novo.Servidor, "http") {
				novo.Servidor = "http://" + novo.Servidor
			}
			if u, err := url.Parse(novo.Servidor); err == nil && u.Port() == "" && u.Scheme == "http" {
				novo.Servidor = strings.TrimRight(novo.Servidor, "/") + ":3000"
			}
		}
		if novo.Porta < 1024 || novo.Porta > 65000 {
			novo.Porta = 3000
		}
		if strings.TrimSpace(novo.NomeLoja) == "" {
			novo.NomeLoja = "A minha loja"
		}
		senhaInicial = pedido.Senha
		cfg = novo
		w.Write([]byte(`{"ok":true}`))
		go func() {
			pararAntiga()
			err := instalar(cfg, func(p string) { muE.Lock(); est.Passo = p; muE.Unlock(); log.Println(p) })
			muE.Lock()
			if err != nil {
				est.Erro = err.Error()
			} else {
				est.Feito, est.IPs, est.Porta, est.Licenc = true, ipsRede(), cfg.Porta, urlLicencas != ""
				est.Senha = senhaInicial
				est.Passo = "Instalação concluída"
			}
			muE.Unlock()
		}()
	})
	mux.HandleFunc("/api/vivo", func(w http.ResponseWriter, r *http.Request) {
		muE.Lock()
		ultimoSinal = time.Now()
		muE.Unlock()
		w.Write([]byte("ok"))
	})
	mux.HandleFunc("/api/progresso", func(w http.ResponseWriter, r *http.Request) {
		muE.Lock()
		defer muE.Unlock()
		json.NewEncoder(w).Encode(est)
	})
	mux.HandleFunc("/api/terminar", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"ok":true}`))
		select {
		case fim <- true:
		default:
		}
	})
	mux.HandleFunc("/api/desinstalar", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"ok":true}`))
		go func() { desinstalar(); os.Exit(0) }()
	})
	go http.Serve(ln, mux)
	url := "http://" + ln.Addr().String() + "/"

	// Janela do assistente (Edge em modo "app"), sempre com perfil limpo
	perfil := filepath.Join(dadosDir, "perfil-assistente")
	matarPerfil("perfil-assistente")
	os.RemoveAll(perfil)
	defer matarPerfil("perfil-assistente")
	inicio := time.Now()
	if browser, _ := encontrarBrowser(); browser != "" {
		cmd := exec.Command(browser, "--app="+url, "--window-size=820,860", "--no-first-run", "--no-default-browser-check",
			"--disable-session-crashed-bubble", "--hide-crash-restore-bubble", "--user-data-dir="+perfil)
		if err := cmd.Start(); err != nil {
			log.Println("assistente: browser não abriu:", err)
			exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
		}
	} else {
		exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	}
	// A janela envia um sinal a cada 2 s. Sem sinal durante 15 s (ou nunca, ao fim de 3 min) = janela fechada.
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for {
		select {
		case <-fim:
			return cfg, senhaInicial, true
		case <-tick.C:
			muE.Lock()
			ult, feito, aInstalar := ultimoSinal, est.Feito, est.Passo != "" && !est.Feito && est.Erro == ""
			muE.Unlock()
			semJanela := (ult.IsZero() && time.Since(inicio) > 3*time.Minute) || (!ult.IsZero() && time.Since(ult) > 15*time.Second)
			if semJanela && !aInstalar {
				log.Println("assistente: janela fechada")
				return cfg, senhaInicial, feito
			}
		}
	}
}

func existe(p string) bool { _, err := os.Stat(p); return err == nil }

// Se o Vez já estiver a correr (ex.: reconfiguração), pede-lhe para parar antes de instalar por cima
func pararAntiga() {
	if pedirAOutra("parar") {
		time.Sleep(2 * time.Second)
	}
}

// ------------------------------------------------------------------ arranque
func main() {
	logar()
	args := strings.Join(os.Args[1:], " ")
	log.Println("Vez", versao, "args:", args)

	if strings.Contains(args, "--desinstalar") {
		desinstalar()
		return
	}
	cfg, temCfg := lerConfig()
	precisaAssistente := strings.Contains(args, "--configurar") || !temCfg || !cfg.Instalado || !existe(exeInst)
	senhaInicial := ""

	if !precisaAssistente && !strings.Contains(args, "--arranque") {
		// Aberto pelo utilizador enquanto já está a correr: só volta a mostrar o ecrã
		if pedirAOutra("abrir-ecra") {
			return
		}
	}
	if precisaAssistente {
		var ok bool
		cfg, senhaInicial, ok = assistente()
		if !ok {
			return
		}
		// Depois de instalar, passa a correr a cópia instalada
		if eu, err := os.Executable(); err == nil && !strings.EqualFold(filepath.Clean(eu), filepath.Clean(exeInst)) {
			cmd := exec.Command(exeInst, "--arranque")
			if senhaInicial != "" {
				cmd.Env = append(os.Environ(), "VEZ_SENHA_INICIAL="+senhaInicial)
			}
			cmd.Start()
			return
		}
	}
	if senhaInicial == "" {
		senhaInicial = os.Getenv("VEZ_SENHA_INICIAL")
	}
	if !bloquearInstancia() {
		pedirAOutra("abrir-ecra")
		return
	}
	iniciarControlo()
	if ehRemoto(cfg.Ecra) { // só ecrã: o servidor está noutro PC da loja
		go supervisionarEcra(cfg)
		select {}
	}
	if caminhoNode() == "" {
		caixa("Falta o Node.js. Abra \"Vez - Configurar\" para concluir a instalação.", mbIconErr)
		return
	}
	go supervisionarServidor(cfg, senhaInicial)
	if !esperarServidor(cfg.Porta, 90*time.Second) {
		caixa(fmt.Sprintf("O servidor Vez não arrancou.\n\nVeja o registo em:\n%s", filepath.Join(dadosDir, "servidor.log")), mbIconErr)
	}
	if cfg.Ecra != "nenhum" {
		go supervisionarEcra(cfg)
	}
	select {} // fica a supervisionar para sempre
}
