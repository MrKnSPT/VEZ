#!/bin/sh
# Compila o Vez.exe (Windows 64 bits). Precisa do Go 1.21+ (funciona em Linux, Mac ou Windows com Git Bash).
#   ./build.sh                                   -> sem verificação de licenças (demonstração)
#   ./build.sh https://vez.suaempresa.pt         -> lojas precisam de ativação no seu servidor central
set -e
cd "$(dirname "$0")"
LIC="${1:-}"
rm -rf servidor && mkdir -p servidor
# Copia o servidor Vez (sem dados) para dentro do executável
cp ../../server.js ../../package.json servidor/
cp -r ../../lib servidor/
mkdir -p servidor/public/media
for f in ../../public/*; do [ -f "$f" ] && cp "$f" servidor/public/; done
# Leitor de emissões em direto (hls.js) para o Edge/Chrome do PC
[ -f ../../public/lib/hls.min.js ] || node ../../obter-hls.js || echo "Aviso: sem hls.js (as emissões em direto .m3u8 não passam no PC; nas TVs funcionam)"
for d in ../../public/*/; do [ "$(basename "$d")" = media ] || cp -r "$d" servidor/public/; done
mkdir -p dist
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 go build -trimpath -ldflags "-H windowsgui -s -w -X main.urlLicencas=$LIC" -o dist/Vez.exe .
echo "OK: dist/Vez.exe ($(du -h dist/Vez.exe | cut -f1))  licenças: ${LIC:-desligadas (demonstração)}"
