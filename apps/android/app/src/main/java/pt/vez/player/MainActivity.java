package pt.vez.player;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * App Android do Vez. A mesma base dá duas apps (ver app/build.gradle):
 *  - "Vez TV"       (MODO = "ecra")     : TVs. Abre /player; o licenciamento é feito no servidor (código de ativação).
 *  - "Vez Kiosk"    (MODO = "kiosk")    : kiosks táteis. Abre o mesmo leitor como kiosk (ativa-se como Kiosk).
 *  - "Vez Chamador" (MODO = "chamador") : tablet do balcão. Abre /balcao (pede o login do funcionário uma vez).
 * Na primeira vez pede o endereço do servidor da loja (com botão para o procurar na rede Wi-Fi).
 * Técnico: 5 toques seguidos em VOLTAR (ou a tecla MENU do comando) abre a configuração.
 */
public class MainActivity extends Activity {

    private WebView web;
    private ProxyLocal memoria; // TVs e kiosks: guarda conteúdos no armazenamento interno e funciona sem servidor
    private final Handler handler = new Handler(Looper.getMainLooper());
    private int toquesVoltar = 0;
    private long primeiroToque = 0;
    private boolean emConfiguracao = false;

    private boolean chamador() { return "chamador".equals(BuildConfig.MODO); }
    private boolean kiosk() { return "kiosk".equals(BuildConfig.MODO); }
    private String nomeApp() { return chamador() ? "Vez Chamador" : kiosk() ? "Vez Kiosk" : "Vez TV"; }
    private SharedPreferences prefs() { return getSharedPreferences("vez", MODE_PRIVATE); }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (!chamador()) getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        if (servidor().isEmpty()) mostrarConfiguracao(null);
        else { criarWebView(); carregar(); }
    }

    // ------------------------------------------------------------------ servidor
    private String servidor() {
        String def = BuildConfig.SERVIDOR.contains("suaempresa") ? "" : BuildConfig.SERVIDOR;
        return prefs().getString("servidor", def).trim().replaceAll("/+$", "");
    }

    private static String normalizar(String s) {
        s = s.trim().replaceAll("/+$", "");
        if (s.isEmpty()) return s;
        if (!s.startsWith("http://") && !s.startsWith("https://")) s = "http://" + s;
        // Sem porta num IP local: o servidor Vez da loja usa a 3000
        if (s.matches("^http://(\\d+\\.){3}\\d+$")) s = s + ":3000";
        return s;
    }

    /** true se o endereço responde como um servidor Vez. */
    private static boolean eVez(String base, int timeoutMs) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(base + "/app.webmanifest").openConnection();
            c.setConnectTimeout(timeoutMs); c.setReadTimeout(timeoutMs);
            if (c.getResponseCode() != 200) return false;
            InputStream in = c.getInputStream(); byte[] b = new byte[2048]; int n = in.read(b); in.close();
            return n > 0 && new String(b, 0, n, "UTF-8").contains("Vez");
        } catch (Exception e) {
            return false;
        } finally { if (c != null) c.disconnect(); }
    }

    // ------------------------------------------------------------------ WebView
    @SuppressLint("SetJavaScriptEnabled")
    private void criarWebView() {
        web = new WebView(this);
        web.setBackgroundColor(chamador() ? Color.rgb(10, 13, 20) : Color.BLACK);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);           // guarda preferências e senhas do kiosk sem ligação
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false); // vídeos e voz das chamadas sem tocar no ecrã
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        if (Build.VERSION.SDK_INT >= 21) s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        CookieManager.getInstance().setAcceptCookie(true); // mantém a sessão do funcionário
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (Build.VERSION.SDK_INT >= 21 && req.isForMainFrame()) semLigacao();
            }
            @SuppressWarnings("deprecation")
            @Override
            public void onReceivedError(WebView view, int code, String desc, String url) { semLigacao(); }
            @Override
            public void onPageFinished(WebView view, String url) {
                // Chamador: lembra a última página (ex.: /balcao?loja=...) para abrir logo no sítio certo
                if (chamador() && url != null && url.startsWith(servidor() + "/balcao?")) prefs().edit().putString("ultima", url).apply();
                CookieManager.getInstance().flush();
            }
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                recreate(); // o motor do browser falhou (falta de memória…): recria em vez de fechar
                return true;
            }
        });
        setContentView(web);
        ecraInteiro();
    }

    private void carregar() {
        if (web == null) criarWebView();
        handler.removeCallbacksAndMessages(null);
        String base = servidor();
        if (chamador()) {
            String ultima = prefs().getString("ultima", "");
            web.loadUrl(ultima.startsWith(base + "/balcao?") ? ultima : base + "/balcao");
            return;
        }
        String androidId = Settings.Secure.getString(getContentResolver(), Settings.Secure.ANDROID_ID);
        if (androidId == null || androidId.length() < 8) androidId = "desconhecido" + Build.SERIAL;
        // A TV/kiosk fala com a "memória" local (127.0.0.1), que vai ao servidor e guarda tudo para quando não houver ligação
        try {
            if (memoria == null) memoria = new ProxyLocal(new java.io.File(getFilesDir(), "vez-memoria"));
            base = "http://127.0.0.1:" + memoria.iniciar(base);
            memoria.setServidor(servidor());
        } catch (Exception e) { /* sem memória local: liga diretamente ao servidor */ }
        web.loadUrl(base + "/player"
                + "?tipo=" + (kiosk() ? "kiosk" : "tv")
                + "&plataforma=android"
                + "&id=" + Uri.encode("and-" + androidId)
                + "&modelo=" + Uri.encode(Build.MANUFACTURER + " " + Build.MODEL)
                + "&versao=" + Uri.encode(BuildConfig.VERSION_NAME)
                + "&hw=" + Uri.encode("Android " + Build.VERSION.RELEASE));
    }

    private void semLigacao() {
        String html = "<html><body style='margin:0;background:#07090f;color:#fff;font-family:sans-serif;display:flex;"
                + "align-items:center;justify-content:center;height:100vh;text-align:center'><div>"
                + "<div style='font-size:7vh;font-weight:800'>Sem ligação ao servidor</div>"
                + "<p style='font-size:3vh;color:#b4bccb'>A tentar novamente dentro de 15 segundos…</p>"
                + "<p style='font-size:2vh;color:#6f7a8f'>" + servidor() + "</p>"
                + "<p style='font-size:2vh;color:#6f7a8f'>Para mudar o endereço: 5 toques em VOLTAR</p></div></body></html>";
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
        handler.removeCallbacksAndMessages(null);
        handler.postDelayed(this::carregar, 15000);
    }

    private void ecraInteiro() {
        if (web == null) return;
        int f = View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
        if (!chamador()) f |= View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN;
        web.setSystemUiVisibility(f);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && !emConfiguracao) ecraInteiro();
    }

    @Override
    protected void onPause() { super.onPause(); CookieManager.getInstance().flush(); }

    // ------------------------------------------------------------------ configuração (primeira vez / técnico)
    private int dp(float v) { return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()); }

    private Button botao(String txt, boolean principal) {
        Button b = new Button(this);
        b.setText(txt); b.setAllCaps(false); b.setTextSize(17); b.setTypeface(Typeface.DEFAULT_BOLD);
        b.setTextColor(principal ? Color.WHITE : Color.rgb(226, 232, 240));
        GradientDrawable g = new GradientDrawable(); g.setCornerRadius(dp(12));
        g.setColor(principal ? Color.rgb(255, 90, 31) : Color.rgb(30, 38, 54));
        b.setBackground(g); b.setPadding(dp(16), dp(14), dp(16), dp(14));
        b.setFocusable(true);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(10); b.setLayoutParams(lp);
        return b;
    }

    private void mostrarConfiguracao(String aviso) {
        emConfiguracao = true;
        handler.removeCallbacksAndMessages(null);
        if (web != null) { web.destroy(); web = null; }
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);

        ScrollView sv = new ScrollView(this);
        sv.setBackgroundColor(Color.rgb(10, 13, 20)); sv.setFillViewport(true);
        LinearLayout raiz = new LinearLayout(this);
        raiz.setOrientation(LinearLayout.VERTICAL); raiz.setGravity(Gravity.CENTER);
        raiz.setPadding(dp(24), dp(24), dp(24), dp(24));
        sv.addView(raiz);
        LinearLayout caixa = new LinearLayout(this);
        caixa.setOrientation(LinearLayout.VERTICAL);
        raiz.addView(caixa, new LinearLayout.LayoutParams(Math.min(dp(520), getResources().getDisplayMetrics().widthPixels - dp(48)), LinearLayout.LayoutParams.WRAP_CONTENT));

        TextView logo = new TextView(this);
        logo.setText(nomeApp());
        logo.setTextColor(Color.WHITE); logo.setTextSize(30); logo.setTypeface(Typeface.DEFAULT_BOLD);
        caixa.addView(logo);
        TextView sub = new TextView(this);
        sub.setText(chamador() ? "App do tablet do balcão. Indique o endereço do servidor Vez da loja."
                : kiosk() ? "App do kiosk (tirar senhas). Indique o endereço do servidor Vez da loja."
                : "App para TVs. Indique o endereço do servidor Vez da loja.");
        sub.setTextColor(Color.rgb(148, 163, 184)); sub.setTextSize(15); sub.setPadding(0, dp(6), 0, dp(18));
        caixa.addView(sub);

        final EditText campo = new EditText(this);
        campo.setText(servidor()); campo.setHint("ex.: 192.168.1.50:3000");
        campo.setTextColor(Color.WHITE); campo.setHintTextColor(Color.rgb(100, 116, 139)); campo.setTextSize(19);
        campo.setSingleLine(true); campo.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        campo.setImeOptions(EditorInfo.IME_ACTION_DONE);
        GradientDrawable gc = new GradientDrawable(); gc.setCornerRadius(dp(12)); gc.setColor(Color.rgb(20, 26, 38)); gc.setStroke(dp(1), Color.rgb(51, 65, 85));
        campo.setBackground(gc); campo.setPadding(dp(16), dp(14), dp(16), dp(14));
        caixa.addView(campo);

        final TextView estado = new TextView(this);
        estado.setTextSize(14); estado.setPadding(0, dp(10), 0, 0);
        estado.setTextColor(aviso != null ? Color.rgb(252, 165, 165) : Color.rgb(148, 163, 184));
        estado.setText(aviso != null ? aviso : "Dica: o endereço aparece no PC do servidor (janela do Vez) ou em Backoffice → Equipamentos.");
        caixa.addView(estado);

        final Button ligar = botao("Ligar", true);
        final Button procurar = botao("🔍 Procurar na rede Wi-Fi", false);
        caixa.addView(ligar); caixa.addView(procurar);
        if (web == null && !servidor().isEmpty()) {
            Button cancelar = botao("Voltar sem alterar", false);
            cancelar.setOnClickListener(v -> { emConfiguracao = false; criarWebView(); carregar(); });
            caixa.addView(cancelar);
        }
        TextView ver = new TextView(this);
        ver.setText("Versão " + BuildConfig.VERSION_NAME); ver.setTextColor(Color.rgb(71, 85, 105)); ver.setTextSize(12); ver.setPadding(0, dp(18), 0, 0);
        caixa.addView(ver);
        setContentView(sv);

        ligar.setOnClickListener(v -> {
            final String end = normalizar(campo.getText().toString());
            if (end.isEmpty()) { estado.setText("Escreva o endereço do servidor."); return; }
            ligar.setEnabled(false); estado.setTextColor(Color.rgb(148, 163, 184)); estado.setText("A testar " + end + "…");
            new Thread(() -> {
                final boolean ok = eVez(end, 5000);
                handler.post(() -> {
                    ligar.setEnabled(true);
                    if (ok) { guardar(end); return; }
                    estado.setTextColor(Color.rgb(252, 165, 165));
                    estado.setText("Não encontrei um servidor Vez em " + end + ". Confirme o endereço e se o tablet está na mesma rede.");
                    new AlertDialog.Builder(this).setTitle("Servidor não respondeu")
                            .setMessage("Guardar " + end + " mesmo assim? (útil se o servidor ainda estiver desligado)")
                            .setPositiveButton("Guardar", (d, w) -> guardar(end)).setNegativeButton("Corrigir", null).show();
                });
            }).start();
        });
        campo.setOnEditorActionListener((v, a, e) -> { ligar.performClick(); return true; });

        procurar.setOnClickListener(v -> {
            procurar.setEnabled(false); estado.setTextColor(Color.rgb(148, 163, 184)); estado.setText("A procurar servidores Vez na rede… (até 30 s)");
            new Thread(() -> {
                final List<String> achados = procurarNaRede();
                handler.post(() -> {
                    procurar.setEnabled(true);
                    if (achados.isEmpty()) {
                        estado.setTextColor(Color.rgb(252, 165, 165));
                        estado.setText("Não encontrei nenhum servidor. Confirme que o PC do Vez está ligado e na mesma rede Wi-Fi, ou escreva o endereço.");
                    } else if (achados.size() == 1) {
                        campo.setText(achados.get(0)); estado.setTextColor(Color.rgb(134, 239, 172));
                        estado.setText("✓ Encontrado: " + achados.get(0) + " — carregue em Ligar.");
                    } else {
                        final String[] op = achados.toArray(new String[0]);
                        new AlertDialog.Builder(this).setTitle("Servidores encontrados")
                                .setItems(op, (d, i) -> { campo.setText(op[i]); estado.setText("Escolhido: " + op[i] + " — carregue em Ligar."); }).show();
                    }
                });
            }).start();
        });
    }

    private void guardar(String end) {
        prefs().edit().putString("servidor", end).remove("ultima").apply();
        emConfiguracao = false;
        criarWebView(); carregar();
    }

    /** Procura servidores Vez na rede local (IPv4 /24 da Wi-Fi/Ethernet), nas portas 3000 e 80. */
    private List<String> procurarNaRede() {
        final List<String> achados = Collections.synchronizedList(new ArrayList<>());
        List<String> redes = new ArrayList<>();
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (a instanceof Inet4Address && a.isSiteLocalAddress()) {
                        String ip = a.getHostAddress(); String pre = ip.substring(0, ip.lastIndexOf('.') + 1);
                        if (!redes.contains(pre)) redes.add(pre);
                    }
                }
            }
        } catch (Exception ignored) { }
        ExecutorService ex = Executors.newFixedThreadPool(48);
        for (String pre : redes) for (int i = 1; i < 255; i++) for (int porta : new int[]{3000, 80}) {
            final String base = "http://" + pre + i + (porta == 80 ? "" : ":" + porta);
            ex.execute(() -> { if (eVez(base, 700)) achados.add(base); });
        }
        ex.shutdown();
        try { ex.awaitTermination(30, TimeUnit.SECONDS); } catch (InterruptedException ignored) { }
        ex.shutdownNow();
        Collections.sort(achados);
        return new ArrayList<>(achados);
    }

    // ------------------------------------------------------------------ teclas
    /**
     * Modo quiosque: o botão VOLTAR não fecha a app.
     * Técnico: 5 toques seguidos em VOLTAR (ou a tecla MENU do comando) abrem a configuração do servidor.
     * No chamador, um toque em VOLTAR recua na página (ex.: sair do login).
     */
    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (emConfiguracao) return super.onKeyDown(keyCode, event);
        if (keyCode == KeyEvent.KEYCODE_MENU) { configurar(); return true; }
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            long agora = System.currentTimeMillis();
            if (agora - primeiroToque > 3000) { primeiroToque = agora; toquesVoltar = 0; }
            if (++toquesVoltar >= 5) { toquesVoltar = 0; configurar(); return true; }
            if (chamador() && toquesVoltar == 1 && web != null && web.canGoBack()) web.goBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    private void configurar() {
        new AlertDialog.Builder(this)
                .setTitle(nomeApp())
                .setMessage("Servidor: " + servidor())
                .setPositiveButton("Mudar servidor", (d, w) -> mostrarConfiguracao(null))
                .setNeutralButton("Recarregar", (d, w) -> carregar())
                .setNegativeButton("Fechar", null)
                .show();
    }

    @Override
    public void onBackPressed() { /* ignorado: modo quiosque */ }

    @Override
    protected void onDestroy() {
        if (memoria != null) memoria.parar();
        handler.removeCallbacksAndMessages(null);
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
