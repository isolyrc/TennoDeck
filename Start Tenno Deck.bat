@echo off
cd /d "%~dp0"
if not exist node_modules (
  echo Installing dependencies...
  call npm install || goto :fail
)
if not exist dist\index.html (
  echo Building app...
  call npm run build || goto :fail
)
start "" http://localhost:5177
node server\index.mjs
goto :eof
:fail
echo Something went wrong. See the messages above.
pause
