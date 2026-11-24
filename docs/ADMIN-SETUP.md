# SQL Server Express setup – instructions for the PC administrator

**Purpose:** a local development database for a personal finance application (FinDesk) on this PC.
**What is needed:** Microsoft SQL Server 2022 Express (free), reachable **only from this PC** on port 1433, with one SQL login for the application.
**What is NOT needed:** Docker, WSL, firewall rules, or access from other machines.

Choose **Option A** (scripted, about 10 minutes) or **Option B** (manual, through the installer screens).

---

## Option A – run the prepared script (recommended)

Script: `D:\finance-app\scripts\setup-sqlexpress.ps1`. Please review it first; it is about 100 lines with comments.

It does the following:
1. Installs SQL Server 2022 Express (instance `SQLEXPRESS`) with `winget`, if it is not already installed.
2. Enables TCP/IP on fixed port **1433** in the registry, which is what SQL Server Configuration Manager does.
3. Sets authentication to **Mixed Mode** (Windows + SQL logins).
4. Restarts the service and sets it to start automatically.
5. Creates the SQL login **`findesk`** with server role **`dbcreator`** only, not sysadmin. The password is read from `D:\finance-app\.env`, so it is never shown on screen.
6. Tests the connection.

Run it from an **elevated** PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File D:\finance-app\scripts\setup-sqlexpress.ps1
```

`-ExecutionPolicy Bypass` applies only to this one process, so the unsigned local script can run. It does not change the machine's execution policy.

Success looks like: **`Connected as 'findesk' (SQL Server 16.x)`**. The script is safe to run again.

---

## Option B – manual setup

### 1. Install
- Download **SQL Server 2022 Express** from https://www.microsoft.com/en-us/sql-server/sql-server-downloads, or run `winget install -e --id Microsoft.SQLServer.2022.Express`.
- Choose **Custom** (or **Basic** and adjust afterwards):
  - Feature: **Database Engine Services** only.
  - Instance name: **`SQLEXPRESS`**.
  - Authentication mode: **Mixed Mode**. Set an `sa` password and keep it yourself.
  - SQL Server administrators: add your admin account.

### 2. Enable TCP/IP on port 1433
1. Open **SQL Server 2022 Configuration Manager**.
2. Go to **SQL Server Network Configuration → Protocols for SQLEXPRESS → TCP/IP**, right-click it and choose **Enable**.
3. In the **TCP/IP** properties, open the **IP Addresses** tab and scroll to **IPAll**:
   - **TCP Dynamic Ports**: leave empty.
   - **TCP Port**: `1433`.
4. Under **SQL Server Services**, restart **SQL Server (SQLEXPRESS)** and set its start mode to **Automatic**.

No inbound firewall rule is needed. The application connects from this PC only.

### 3. Create the application login
Connect as an administrator (SSMS, or `sqlcmd -S localhost\SQLEXPRESS -E`) and run the script below.

**The password must be typed by the PC's user.** Ask them to enter the value of `DB_APP_PASSWORD` from `D:\finance-app\.env` in place of `<PASSWORD>`, and do not save the script afterwards.

```sql
CREATE LOGIN [findesk] WITH PASSWORD = N'<PASSWORD>', CHECK_POLICY = ON, CHECK_EXPIRATION = OFF;
ALTER SERVER ROLE [dbcreator] ADD MEMBER [findesk];
```

Why `dbcreator`: the application's migration tool (Prisma) creates its own `findesk` database, plus a temporary "shadow" database during development. It does not need `sysadmin`.

### 4. Check
From PowerShell (no admin needed):

```powershell
Test-NetConnection localhost -Port 1433    # TcpTestSucceeded : True
```

---

## Summary of changes made to the PC

| Item | Value |
|---|---|
| Software | SQL Server 2022 Express, instance `SQLEXPRESS` |
| Windows service | `MSSQL$SQLEXPRESS`, automatic start |
| Network | TCP 1433. No firewall rule is added, so it is local only. |
| Authentication | Mixed Mode |
| SQL login | `findesk`, server role `dbcreator` |

Uninstall: **Settings → Apps → Microsoft SQL Server 2022**.
