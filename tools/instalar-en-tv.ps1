# Empaqueta la app (carpeta tv\) y la instala en el televisor en modo desarrollador.
# Uso:  powershell -ExecutionPolicy Bypass -File tools\instalar-en-tv.ps1 -TvIp 192.168.1.30
#       (sin -TvIp solo genera el .zip)
param(
    [string]$TvIp,
    [string]$User
)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem

$root = Split-Path -Parent $PSScriptRoot
$src = Join-Path $root "tv"
$out = Join-Path $root "BabylonStream.zip"
if (Test-Path $out) { Remove-Item $out -Force }

# Se arma el zip a mano para que las rutas usen "/" (el televisor no acepta las barras invertidas).
$zip = [System.IO.Compression.ZipFile]::Open($out, [System.IO.Compression.ZipArchiveMode]::Create)
try {
    Get-ChildItem -Path $src -Recurse -File | ForEach-Object {
        $rel = $_.FullName.Substring($src.Length + 1).Replace("\", "/")
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $rel, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
    }
} finally {
    $zip.Dispose()
}
Write-Host "Paquete creado: $out"

if (-not $TvIp) {
    Write-Host "Para instalarlo: abrí http://IP_DEL_TV en el navegador, entrá con tu usuario de desarrollo y subí el zip."
    exit 0
}
if (-not $User) { $User = Read-Host "Usuario de desarrollo del televisor" }

Write-Host "Instalando en el televisor $TvIp ..."
$result = & curl.exe -s -S --digest --user "$User" -F "mysubmit=Install" -F "archive=@$out" "http://$TvIp/plugin_install"
if ($LASTEXITCODE -ne 0) { throw "No se pudo conectar con el televisor ($TvIp)." }
$text = ($result -join "`n")
if ($text -match "Install Success|Application Received|Identical to previous version") {
    Write-Host "Listo: la app quedó instalada y abierta en el televisor."
} elseif ($text -match "401|Unauthorized") {
    throw "Contraseña incorrecta (es la que elegiste al activar el modo desarrollador)."
} else {
    $msg = [regex]::Matches($text, "<font color=""red"">(.*?)</font>") | ForEach-Object { $_.Groups[1].Value }
    Write-Host "Respuesta del televisor: $($msg -join ' ')"
}
