# FinDesk - local SQL Server Express setup (development).
# Run ONCE from an ADMINISTRATOR PowerShell:
#   powershell -ExecutionPolicy Bypass -File D:\finance-app\scripts\setup-sqlexpress.ps1
#
# What it does (safe to re-run):
#   1. Installs SQL Server 2022 Express (instance SQLEXPRESS) if missing
#   2. Enables TCP/IP on fixed port 1433 (Express ships with TCP disabled)
#   3. Enables SQL Server authentication (mixed mode)
#   4. Creates/updates the 'findesk' login using DB_APP_PASSWORD from .env
#      and grants 'dbcreator' (Prisma creates the findesk DB and a temporary shadow DB)

$ErrorActionPreference = 'Stop'
$InstanceName = 'SQLEXPRESS'
$ServiceName = 'MSSQL$' + $InstanceName
$EnvFile = Join-Path (Split-Path $PSScriptRoot -Parent) '.env'

function Write-Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }

# --- 0. Pre-checks --------------------------------------------------------------
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Please run this script from an Administrator PowerShell window.'
}
if (-not (Test-Path $EnvFile)) {
    throw ".env not found at $EnvFile. Run 'npm run setup:env' in D:\finance-app first."
}
$envLine = Select-String -Path $EnvFile -Pattern '^\s*DB_APP_PASSWORD\s*=\s*(.+?)\s*$' | Select-Object -First 1
if (-not $envLine) { throw 'DB_APP_PASSWORD is missing from .env.' }
$AppPassword = $envLine.Matches[0].Groups[1].Value.Trim('"')

# --- 1. Install ----------------------------------------------------------------
Write-Step 'Checking for SQL Server Express'
$svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if (-not $svc) {
    Write-Host 'Not installed - installing SQL Server 2022 Express (this can take 5-15 minutes)...'
    Write-Host 'If an installer window appears, choose "Basic".' -ForegroundColor Yellow
    winget install -e --id Microsoft.SQLServer.2022.Express --accept-package-agreements --accept-source-agreements
    $svc = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
    if (-not $svc) { throw "Installation finished but service $ServiceName was not found. Check the installer output above." }
} else {
    Write-Host 'Already installed.'
}

# --- 2 & 3. Configure TCP/IP and authentication mode -----------------------------
Write-Step 'Configuring TCP port 1433 and SQL authentication'
$instanceId = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server\Instance Names\SQL').$InstanceName
if (-not $instanceId) { throw "Could not find registry entry for instance $InstanceName." }
$root = "HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server\$instanceId\MSSQLServer"

Set-ItemProperty -Path "$root\SuperSocketNetLib\Tcp" -Name Enabled -Value 1
Set-ItemProperty -Path "$root\SuperSocketNetLib\Tcp\IPAll" -Name TcpDynamicPorts -Value ''
Set-ItemProperty -Path "$root\SuperSocketNetLib\Tcp\IPAll" -Name TcpPort -Value '1433'
Set-ItemProperty -Path $root -Name LoginMode -Value 2 -Type DWord   # 2 = Windows + SQL logins

Write-Step 'Restarting SQL Server'
Restart-Service -Name $ServiceName -Force
Set-Service -Name $ServiceName -StartupType Automatic
Start-Sleep -Seconds 5

# --- 4. Create the application login ---------------------------------------------
Write-Step "Creating the 'findesk' login"
$escaped = $AppPassword.Replace("'", "''")
$sql = @"
IF NOT EXISTS (SELECT 1 FROM sys.server_principals WHERE name = N'findesk')
    CREATE LOGIN [findesk] WITH PASSWORD = N'$escaped', CHECK_POLICY = ON, CHECK_EXPIRATION = OFF, DEFAULT_DATABASE = [master];
ELSE
    ALTER LOGIN [findesk] WITH PASSWORD = N'$escaped';
ALTER LOGIN [findesk] ENABLE;
IF IS_SRVROLEMEMBER(N'dbcreator', N'findesk') = 0
    ALTER SERVER ROLE [dbcreator] ADD MEMBER [findesk];
"@

$conn = New-Object System.Data.SqlClient.SqlConnection("Server=localhost\$InstanceName;Integrated Security=True;TrustServerCertificate=True;Connect Timeout=30")
try {
    $conn.Open()
    $cmd = $conn.CreateCommand()
    $cmd.CommandText = $sql
    [void]$cmd.ExecuteNonQuery()
} finally {
    $conn.Close()
}

# --- Verify -----------------------------------------------------------------------
Write-Step 'Verifying login over TCP port 1433'
$test = New-Object System.Data.SqlClient.SqlConnection("Server=localhost,1433;User ID=findesk;Password=$AppPassword;TrustServerCertificate=True;Connect Timeout=15")
try {
    $test.Open()
    $ver = $test.ServerVersion
    Write-Host "Connected as 'findesk' (SQL Server $ver)." -ForegroundColor Green
} finally {
    $test.Close()
}

Write-Host "`nDone. Next, in a normal PowerShell:" -ForegroundColor Green
Write-Host '  cd D:\finance-app'
Write-Host '  npm run db:migrate      (name the migration: init)'
Write-Host '  npm run dev'
