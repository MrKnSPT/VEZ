package pt.vez.player;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * "Memória" da TV/kiosk: um pequeno servidor dentro da app (127.0.0.1) entre o ecrã e o servidor Vez.
 *  - Imagens e vídeos (/media/...) ficam guardados no armazenamento interno: são descarregados logo que aparecem
 *    na configuração (mesmo os que ainda não passaram) e depois são sempre lidos do disco, com ou sem internet.
 *  - Páginas, estilos, tipos de letra e o último estado da loja: vão sempre buscar a versão nova ao servidor e,
 *    se ele não responder, usam a última cópia guardada.
 *  - Tudo o resto (tempo real, ativação, senhas) passa direto para o servidor.
 * Só usa java.* (funciona em qualquer Android 5+ e pode ser testado fora do Android).
 */
public class ProxyLocal {
    public static final int PORTA_PREFERIDA = 18733; // fixa: mantém os dados guardados pela página entre arranques

    private final File dirMedia, dirPag;
    private volatile String upstream;
    private ServerSocket ss;
    private int porta;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final ExecutorService descargas = Executors.newFixedThreadPool(2);
    private final Set<String> emCurso = Collections.synchronizedSet(new HashSet<String>());
    private static final Pattern REF_MEDIA = Pattern.compile("/media/([A-Za-z0-9._-]{1,120})");
    private static final long LIMITE_CACHE = 4L * 1024 * 1024 * 1024; // 4 GB de imagens e vídeos

    public ProxyLocal(File dir) {
        dirMedia = new File(dir, "media"); dirPag = new File(dir, "paginas");
        dirMedia.mkdirs(); dirPag.mkdirs();
    }

    public synchronized int iniciar(String servidor) throws IOException {
        upstream = servidor.replaceAll("/+$", "");
        if (ss != null) return porta;
        ss = new ServerSocket(); ss.setReuseAddress(true);
        try { ss.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), PORTA_PREFERIDA)); }
        catch (IOException e) { ss.bind(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0)); }
        porta = ss.getLocalPort();
        Thread t = new Thread(new Runnable() { public void run() {
            while (!ss.isClosed()) {
                try { final Socket s = ss.accept(); pool.execute(new Runnable() { public void run() { tratar(s); } }); }
                catch (IOException ignored) { }
            }
        } }, "vez-proxy");
        t.setDaemon(true); t.start();
        return porta;
    }

    public void setServidor(String servidor) { upstream = servidor.replaceAll("/+$", ""); }
    public synchronized void parar() { try { if (ss != null) ss.close(); } catch (IOException ignored) { } ss = null; }

    // ------------------------------------------------------------------ pedidos
    private void tratar(Socket s) {
        try {
            InputStream in = new BufferedInputStream(s.getInputStream());
            OutputStream out = new BufferedOutputStream(s.getOutputStream());
            String linha = lerLinha(in); if (linha == null || linha.isEmpty()) return;
            String[] p = linha.split(" "); if (p.length < 2) return;
            String metodo = p[0], caminho = p[1];
            Map<String, String> h = new LinkedHashMap<String, String>();
            String l;
            while ((l = lerLinha(in)) != null && !l.isEmpty()) {
                int i = l.indexOf(':'); if (i > 0) h.put(l.substring(0, i).trim().toLowerCase(), l.substring(i + 1).trim());
            }
            byte[] corpo = null;
            if (h.containsKey("content-length")) {
                int n = Integer.parseInt(h.get("content-length")); corpo = new byte[n]; int lido = 0;
                while (lido < n) { int r = in.read(corpo, lido, n - lido); if (r < 0) break; lido += r; }
            }
            String path = caminho.split("\\?")[0];
            if ("GET".equals(metodo) && path.startsWith("/media/")) media(path.substring(7), h, out);
            else if ("GET".equals(metodo) && guardavel(path)) guardada(caminho, path, h, out);
            else passar(metodo, caminho, h, corpo, out);
            out.flush();
        } catch (Exception ignored) {
        } finally { try { s.close(); } catch (IOException ignored) { } }
    }

    private static boolean guardavel(String p) {
        return p.equals("/player") || p.equals("/tv") || p.equals("/kiosk") || p.equals("/vez.js") || p.equals("/vez.css")
                || p.equals("/qr.svg") || p.equals("/app.webmanifest") || p.equals("/sw.js") || p.startsWith("/fontes/") || p.startsWith("/icones/")
                || p.startsWith("/lib/") || p.matches("^/api/loja/[^/]+(/extras)?$");
    }

    /** Rede primeiro; sem resposta, a última cópia guardada. */
    private void guardada(String caminho, String path, Map<String, String> h, OutputStream out) throws IOException {
        boolean pagina = path.equals("/player") || path.equals("/tv") || path.equals("/kiosk");
        String chave = sha1(pagina ? path : caminho);
        File f = new File(dirPag, chave), ft = new File(dirPag, chave + ".tipo");
        try {
            HttpURLConnection c = abrir("GET", caminho, h, null, 4000, 15000);
            int code = c.getResponseCode();
            if (code == 200) {
                byte[] b = lerTudo(c.getInputStream());
                String tipo = c.getContentType() != null ? c.getContentType() : "application/octet-stream";
                gravar(f, b); gravar(ft, tipo.getBytes("UTF-8"));
                procurarMedia(new String(b, "UTF-8"));
                responder(out, 200, tipo, b, "no-cache");
                return;
            }
            if (code < 500) { passarResposta(c, out, false); return; }
        } catch (IOException ignored) { }
        if (f.exists()) { // sem servidor: última versão guardada
            responder(out, 200, ft.exists() ? new String(lerTudo(new FileInputStream(ft)), "UTF-8") : "text/html; charset=utf-8", lerTudo(new FileInputStream(f)), "no-cache");
        } else semLigacao(out, pagina);
    }

    /** Imagens e vídeos: sempre do disco; se ainda não estiver, descarrega primeiro. */
    private void media(String nome, Map<String, String> h, OutputStream out) throws IOException {
        if (!nome.matches("[A-Za-z0-9._-]{1,120}")) { responder(out, 404, "text/plain", "nao encontrado".getBytes("UTF-8"), null); return; }
        File f = new File(dirMedia, nome);
        if (!f.exists()) {
            // Ainda não está na memória: passa já do servidor (a TV começa logo, mesmo vídeos grandes) e guarda em segundo plano
            final String n = nome;
            if (!emCurso.contains(nome)) descargas.execute(new Runnable() { public void run() { descarregar(n); } });
            try {
                HttpURLConnection c = abrir("GET", "/media/" + nome, h, null, 5000, 60000);
                c.getResponseCode(); passarResposta(c, out, false); return;
            } catch (IOException e) { responder(out, 504, "text/plain", "sem ligacao".getBytes("UTF-8"), null); return; }
        }
        f.setLastModified(System.currentTimeMillis());
        long tam = f.length(), ini = 0, fim = tam - 1; boolean parcial = false;
        String r = h.get("range");
        if (r != null && r.startsWith("bytes=")) {
            String[] a = r.substring(6).split(",")[0].split("-", -1);
            try {
                if (a[0].isEmpty()) { ini = Math.max(0, tam - Long.parseLong(a[1])); }
                else { ini = Long.parseLong(a[0]); if (a.length > 1 && !a[1].isEmpty()) fim = Math.min(fim, Long.parseLong(a[1])); }
                parcial = ini <= fim && ini < tam;
            } catch (NumberFormatException ignored) { }
            if (!parcial) { escreverCab(out, 416, "Range Not Satisfiable", tipoDe(nome), 0, "Content-Range: bytes */" + tam + "\r\n"); return; }
        }
        long n = fim - ini + 1;
        escreverCab(out, parcial ? 206 : 200, parcial ? "Partial Content" : "OK", tipoDe(nome), n,
                "Accept-Ranges: bytes\r\nCache-Control: max-age=31536000\r\n" + (parcial ? "Content-Range: bytes " + ini + "-" + fim + "/" + tam + "\r\n" : ""));
        RandomAccessFile raf = new RandomAccessFile(f, "r");
        try {
            raf.seek(ini); byte[] b = new byte[65536]; long falta = n;
            while (falta > 0) { int k = raf.read(b, 0, (int) Math.min(b.length, falta)); if (k < 0) break; out.write(b, 0, k); falta -= k; }
        } finally { raf.close(); }
    }

    private void descarregar(String nome) {
        File f = new File(dirMedia, nome); if (f.exists()) return;
        synchronized (this) { while (emCurso.contains(nome)) { try { wait(2000); } catch (InterruptedException e) { return; } if (f.exists()) return; } emCurso.add(nome); }
        File tmp = new File(dirMedia, nome + ".part");
        try {
            HttpURLConnection c = abrir("GET", "/media/" + nome, new LinkedHashMap<String, String>(), null, 6000, 30000);
            if (c.getResponseCode() != 200) return;
            InputStream is = c.getInputStream(); FileOutputStream fo = new FileOutputStream(tmp);
            try { byte[] b = new byte[65536]; int k; while ((k = is.read(b)) > 0) fo.write(b, 0, k); } finally { fo.close(); is.close(); }
            if (tmp.renameTo(f)) limitarCache();
        } catch (IOException ignored) {
        } finally { tmp.delete(); synchronized (this) { emCurso.remove(nome); notifyAll(); } }
    }

    /** Descarrega em segundo plano os conteúdos referidos na configuração (para passarem sem internet). */
    private void procurarMedia(String texto) {
        Matcher m = REF_MEDIA.matcher(texto);
        while (m.find()) {
            final String nome = m.group(1);
            if (!new File(dirMedia, nome).exists() && !emCurso.contains(nome))
                descargas.execute(new Runnable() { public void run() { descarregar(nome); } });
        }
    }

    private void limitarCache() {
        File[] fs = dirMedia.listFiles(); if (fs == null) return;
        long total = 0; for (File x : fs) total += x.length();
        if (total < LIMITE_CACHE) return;
        List<File> l = new ArrayList<File>(); Collections.addAll(l, fs);
        Collections.sort(l, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
        for (File x : l) { if (total < LIMITE_CACHE * 3 / 4) break; total -= x.length(); x.delete(); }
    }

    /** Passa o pedido ao servidor e devolve a resposta tal como vem (tempo real incluído). */
    private void passar(String metodo, String caminho, Map<String, String> h, byte[] corpo, OutputStream out) throws IOException {
        boolean tempoReal = caminho.split("\\?")[0].endsWith("/eventos") || String.valueOf(h.get("accept")).contains("event-stream");
        HttpURLConnection c;
        try { c = abrir(metodo, caminho, h, corpo, 5000, tempoReal ? 0 : 60000); c.getResponseCode(); }
        catch (IOException e) { responder(out, 502, "application/json; charset=utf-8", "{\"erro\":\"Sem ligação ao servidor\"}".getBytes("UTF-8"), null); return; }
        passarResposta(c, out, tempoReal);
    }

    private void passarResposta(HttpURLConnection c, OutputStream out, boolean tempoReal) throws IOException {
        int code = c.getResponseCode();
        StringBuilder cab = new StringBuilder();
        cab.append("HTTP/1.1 ").append(code).append(code == 206 ? " Partial Content\r\n" : " OK\r\n");
        for (String k : new String[]{"Content-Type", "Cache-Control", "Location", "Content-Disposition", "Content-Length", "Content-Range", "Accept-Ranges"}) {
            String v = c.getHeaderField(k);
            if (v != null) cab.append(k).append(": ").append(k.equals("Location") && v.startsWith(upstream) ? v.substring(upstream.length()) : v).append("\r\n");
        }
        Map<String, List<String>> hs = c.getHeaderFields();
        for (Map.Entry<String, List<String>> e : hs.entrySet())
            if (e.getKey() != null && e.getKey().equalsIgnoreCase("Set-Cookie"))
                for (String v : e.getValue()) cab.append("Set-Cookie: ").append(v.replaceAll("(?i);\\s*Domain=[^;]*", "")).append("\r\n");
        cab.append("Connection: close\r\n\r\n");
        out.write(cab.toString().getBytes("ISO-8859-1")); out.flush();
        InputStream is = code >= 400 ? c.getErrorStream() : c.getInputStream();
        if (is == null) return;
        boolean texto = String.valueOf(c.getContentType()).matches(".*(json|event-stream).*");
        byte[] b = new byte[16384]; int k; String resto = "";
        try {
            while ((k = is.read(b)) > 0) {
                out.write(b, 0, k); if (tempoReal) out.flush();
                if (texto) { String t = resto + new String(b, 0, k, "UTF-8"); procurarMedia(t); resto = t.length() > 200 ? t.substring(t.length() - 200) : t; }
            }
        } finally { is.close(); }
    }

    // ------------------------------------------------------------------ utilitários
    private HttpURLConnection abrir(String metodo, String caminho, Map<String, String> h, byte[] corpo, int ligar, int ler) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(upstream + caminho).openConnection();
        c.setInstanceFollowRedirects(false); c.setConnectTimeout(ligar); c.setReadTimeout(ler); c.setUseCaches(false);
        c.setRequestMethod(metodo);
        for (String k : new String[]{"content-type", "accept", "cookie", "user-agent", "accept-language", "range"}) if (h.containsKey(k)) c.setRequestProperty(k, h.get(k));
        c.setRequestProperty("Accept-Encoding", "identity");
        if (corpo != null && corpo.length > 0) { c.setDoOutput(true); OutputStream o = c.getOutputStream(); o.write(corpo); o.close(); }
        return c;
    }

    private void semLigacao(OutputStream out, boolean pagina) throws IOException {
        String html = "<!doctype html><html><head><meta charset=utf-8><meta http-equiv=refresh content=15><meta name=viewport content='width=device-width'></head>"
                + "<body style='margin:0;background:#07090f;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;text-align:center'>"
                + "<div><div style='font-size:7vh;font-weight:800'>Sem ligação ao servidor</div><p style='font-size:3vh;color:#b4bccb'>A tentar novamente dentro de 15 segundos…</p>"
                + "<p style='font-size:2vh;color:#6f7a8f'>" + upstream + "</p></div></body></html>";
        if (pagina) responder(out, 502, "text/html; charset=utf-8", html.getBytes("UTF-8"), "no-store");
        else responder(out, 502, "application/json; charset=utf-8", "{\"erro\":\"Sem ligação ao servidor\"}".getBytes("UTF-8"), "no-store");
    }

    private static void responder(OutputStream out, int code, String tipo, byte[] b, String cache) throws IOException {
        escreverCab(out, code, code == 200 ? "OK" : "Erro", tipo, b.length, cache != null ? "Cache-Control: " + cache + "\r\n" : "");
        out.write(b);
    }

    private static void escreverCab(OutputStream out, int code, String msg, String tipo, long tam, String extra) throws IOException {
        out.write(("HTTP/1.1 " + code + " " + msg + "\r\nContent-Type: " + tipo + "\r\nContent-Length: " + tam + "\r\n" + extra + "Connection: close\r\n\r\n").getBytes("ISO-8859-1"));
    }

    private static String tipoDe(String n) {
        String x = n.toLowerCase();
        if (x.endsWith(".mp4") || x.endsWith(".m4v")) return "video/mp4";
        if (x.endsWith(".webm")) return "video/webm";
        if (x.endsWith(".jpg") || x.endsWith(".jpeg")) return "image/jpeg";
        if (x.endsWith(".png")) return "image/png";
        if (x.endsWith(".webp")) return "image/webp";
        if (x.endsWith(".gif")) return "image/gif";
        if (x.endsWith(".svg")) return "image/svg+xml";
        if (x.endsWith(".mp3")) return "audio/mpeg";
        return "application/octet-stream";
    }

    private static String lerLinha(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream(); int c;
        while ((c = in.read()) >= 0) { if (c == '\n') break; if (c != '\r') b.write(c); if (b.size() > 16384) break; }
        if (c < 0 && b.size() == 0) return null;
        return b.toString("ISO-8859-1");
    }

    private static byte[] lerTudo(InputStream is) throws IOException {
        try { ByteArrayOutputStream b = new ByteArrayOutputStream(); byte[] x = new byte[16384]; int k; while ((k = is.read(x)) > 0) b.write(x, 0, k); return b.toByteArray(); }
        finally { is.close(); }
    }

    private static void gravar(File f, byte[] b) throws IOException {
        File t = new File(f.getPath() + ".tmp"); FileOutputStream o = new FileOutputStream(t);
        try { o.write(b); } finally { o.close(); }
        if (!t.renameTo(f)) { f.delete(); t.renameTo(f); }
    }

    private static String sha1(String s) {
        try { byte[] d = MessageDigest.getInstance("SHA-1").digest(s.getBytes("UTF-8")); StringBuilder b = new StringBuilder(); for (byte x : d) b.append(String.format("%02x", x)); return b.toString(); }
        catch (Exception e) { return String.valueOf(s.hashCode()); }
    }

    /** Para testes fora do Android:  java pt.vez.player.ProxyLocal http://localhost:3000 pasta-cache */
    public static void main(String[] a) throws Exception {
        ProxyLocal p = new ProxyLocal(new File(a.length > 1 ? a[1] : "vez-cache"));
        System.out.println("Proxy Vez em http://127.0.0.1:" + p.iniciar(a[0]));
        Thread.sleep(Long.MAX_VALUE);
    }
}
