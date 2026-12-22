@echo off
title Vez - repor demonstracao
cd /d "%~dp0"
echo.
echo  Isto repoe o Vez como acabado de instalar (os dados atuais ficam guardados em copias).
echo  Feche primeiro a janela do servidor Vez.
echo.
set /p PASS=" Palavra-passe para o admin (Enter = demo1234): "
if "%PASS%"=="" set PASS=demo1234
node repor-demo.js %PASS%
pause
