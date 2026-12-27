# Copia la carpeta server\ a la notebook Debian por SSH (sin node_modules).
# Uso:  powershell -ExecutionPolicy Bypass -File tools\copiar-a-notebook.ps1 -Destino usuario@192.168.1.20
param(
    [Parameter(Mandatory = $true)][string]$Destino
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$server = Join-Path $root "server"

& ssh $Destino "mkdir -p ~/babylonstream/lib ~/babylonstream/web/assets"
if ($LASTEXITCODE -ne 0) { throw "No se pudo conectar por SSH a $Destino" }

$files = @("package.json", "package-lock.json", "config.example.json", "server.js", "install.sh", "babylonstream.service") |
    ForEach-Object { Join-Path $server $_ } | Where-Object { Test-Path $_ }
& scp @files "${Destino}:~/babylonstream/"
& scp (Join-Path $server "lib\*.js") "${Destino}:~/babylonstream/lib/"
if ($LASTEXITCODE -ne 0) { throw "Falló la copia" }

if (Test-Path (Join-Path $server "web\index.html")) {
    & scp (Join-Path $server "web\assets\*.png") "${Destino}:~/babylonstream/web/assets/"
    if ($LASTEXITCODE -ne 0) { throw "Falló la copia de los íconos" }
    & scp (Join-Path $server "web\index.html") "${Destino}:~/babylonstream/web/"
    if ($LASTEXITCODE -ne 0) { throw "Falló la copia web" }
}

Write-Host ""
Write-Host "Copiado. Ahora en la notebook ejecutá:"
Write-Host "  cd ~/babylonstream && sh install.sh"
