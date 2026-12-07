$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

& "$PSScriptRoot\start-db.ps1"

Write-Host '启动开发服务器：http://localhost:3000'
npm run dev
