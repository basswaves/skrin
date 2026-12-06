<#
.SYNOPSIS
  Copy a library, the receiving end on a clean Windows: in Windows Sandbox.

.DESCRIPTION
  Starts the release build in the sandbox with an empty library, opens
  Settings -> Advanced -> Receive a library (a self-test plan), and pictures
  the sandbox's screen every few seconds into the staging folder, where the
  6-digit code is read (now.png). The sender is any Skrin on this PC, to the
  address in result.txt. With -AskFirewall, Windows' own firewall question is
  left to appear (now.png shows it, over the code); without it the app is
  allowed through the sandbox's firewall beforehand, as Allow would. After
  -TakeAfterSeconds the plan presses "Take it in"; the log and the library
  are copied back. Nothing on this PC is opened to the network.

  Needs: Windows Sandbox switched on and a release build. The sandbox window
  is moved off the primary screen.

  This file is deliberately ASCII only; see build-app.ps1 for why.
#>
[CmdletBinding()]
param(
    [switch]$AskFirewall,
    [int]$TakeAfterSeconds = 330,
    [int]$TimeoutMinutes = 20
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$sandbox = Join-Path $env:WINDIR 'System32\WindowsSandbox.exe'
if (-not (Test-Path $sandbox)) { throw 'Windows Sandbox is not switched on.' }
# The newer of the release build and the test build, as the Kinema MCP picks.
$exe = 'src-tauri\target\release\skrin.exe', 'src-tauri\target\fast\release\skrin.exe' |
    ForEach-Object { Join-Path $root $_ } | Where-Object { Test-Path $_ } |
    Sort-Object { (Get-Item $_).LastWriteTime } | Select-Object -Last 1
if (-not $exe) { throw 'No release build: run npm run app:build:test first.' }

$stage = Join-Path $env:TEMP ('skrin-sandbox-copy-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
$app = Join-Path $stage 'app'
New-Item -ItemType Directory $app | Out-Null
Copy-Item $exe $app
foreach ($dll in 'libmpv-2.dll', 'libmpv-wrapper.dll') {
    Copy-Item (Join-Path $root "src-tauri\lib\$dll") $app
}
Set-Content -Path (Join-Path $stage 'take.txt') -Value $TakeAfterSeconds
if (-not $AskFirewall) { Set-Content -Path (Join-Path $stage 'allow.txt') -Value 'yes' }
. (Join-Path $PSScriptRoot 'sandbox-common.ps1')
$webview = Add-SandboxWebView2 $stage

$inside = 'C:\Users\WDAGUtilityAccount\Desktop\kinema'
@'
$ErrorActionPreference = 'Continue'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$out = Join-Path $here 'result.txt'
. (Join-Path $here 'webview2.ps1')
function Say($text) { Add-Content -Path $out -Value $text }
Say "started $(Get-Date -Format s)"
try {
    Copy-Item (Join-Path $here 'app') 'C:\Kinema' -Recurse
    New-Item -ItemType Directory 'C:\plan' | Out-Null
    $take = [int](Get-Content (Join-Path $here 'take.txt'))
    $actions = @(
        @{ at = 4; do = 'call'; fn = 'focus'; args = @('nav:settings') },
        @{ at = 5; do = 'key'; key = 'Enter' },
        @{ at = 7; do = 'call'; fn = 'focus'; args = @('settings-nav:advanced') },
        @{ at = 8; do = 'key'; key = 'Enter' },
        @{ at = 11; do = 'call'; fn = 'focus'; args = @('copy-receive') },
        @{ at = 12; do = 'key'; key = 'Enter' },
        @{ at = $take; do = 'call'; fn = 'focus'; args = @('copy-take') },
        @{ at = ($take + 2); do = 'key'; key = 'Enter' }
    )
    $plan = @{ path = 'C:\plan\none.mkv'; fileId = $null; titleId = $null; openAfter = 100000; seconds = ($take + 25); actions = $actions }
    [System.IO.File]::WriteAllText('C:\plan\plan.json', ($plan | ConvertTo-Json -Depth 5), (New-Object System.Text.UTF8Encoding $false))
    Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -ne '127.0.0.1' } | ForEach-Object { Say "address $($_.IPAddress)" }
    if (Test-Path (Join-Path $here 'allow.txt')) {
        & netsh advfirewall firewall add rule name=skrin-test dir=in action=allow program=C:\Kinema\skrin.exe enable=yes | Out-Null
        Say "allowed through the sandbox's firewall beforehand (exit $LASTEXITCODE)"
    }
    $env:KINEMA_SELFTEST = 'C:\plan\plan.json'
    $p = Start-Process 'C:\Kinema\skrin.exe' -PassThru
    Add-Type -AssemblyName System.Windows.Forms, System.Drawing
    $start = Get-Date
    while (-not $p.HasExited -and ((Get-Date) - $start).TotalSeconds -lt ($take + 60)) {
        Start-Sleep -Seconds 5
        $sec = [int]((Get-Date) - $start).TotalSeconds
        $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
        $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
        [System.Drawing.Graphics]::FromImage($bmp).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
        $bmp.Save((Join-Path $here 'now.png'), [System.Drawing.Imaging.ImageFormat]::Png)
        if ($sec -lt 45) { $bmp.Save((Join-Path $here 'early.png'), [System.Drawing.Imaging.ImageFormat]::Png) }
        if ($sec -gt $take -and $sec -lt ($take + 20)) { $bmp.Save((Join-Path $here 'taken.png'), [System.Drawing.Imaging.ImageFormat]::Png) }
    }
    if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force }
    $data = 'C:\plan\data'  # a self-test's copy of the library, beside its plan
    Copy-Item (Join-Path $data 'logs\app.log') $here
    Get-ChildItem $data -Filter 'library.db*' | Copy-Item -Destination $here
    if (Test-Path 'C:\plan\report.json') { Copy-Item 'C:\plan\report.json' $here }
} catch {
    Say "script failed: $_"
}
Say 'DONE'
'@ | Set-Content -Path (Join-Path $stage 'inner.ps1') -Encoding UTF8

$wsb = Join-Path $stage 'skrin.wsb'
@"
<Configuration>
  <Networking>Enable</Networking>
  <MappedFolders>
    <MappedFolder>
      <HostFolder>$stage</HostFolder>
      <SandboxFolder>$inside</SandboxFolder>
      <ReadOnly>false</ReadOnly>
    </MappedFolder>
    $($webview.Mapping)
  </MappedFolders>
  <LogonCommand>
    <Command>powershell.exe -NoProfile -ExecutionPolicy Bypass -File $inside\inner.ps1</Command>
  </LogonCommand>
</Configuration>
"@ | Set-Content -Path $wsb -Encoding UTF8

# The sandbox's window, off the primary screen the owner works on.
Add-Type -AssemblyName System.Windows.Forms
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class SandboxWindow {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    public static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll")]
    public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hgt, uint flags);
}
'@
$other = [System.Windows.Forms.Screen]::AllScreens | Where-Object { -not $_.Primary } | Select-Object -First 1
function Move-Sandbox {
    if (-not $other) { return }
    $handle = [SandboxWindow]::FindWindow('WindowsSandboxRemoteSession', $null)
    if ($handle -eq [IntPtr]::Zero) {
        $p = Get-Process WindowsSandboxRemoteSession, WindowsSandboxClient -ErrorAction SilentlyContinue |
            Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
        if ($p) { $handle = $p.MainWindowHandle }
    }
    if ($handle -ne [IntPtr]::Zero) {
        $a = $other.WorkingArea
        [SandboxWindow]::SetWindowPos($handle, [IntPtr]::Zero, $a.X + 20, $a.Y + 20, [Math]::Min(1600, $a.Width - 40), [Math]::Min(900, $a.Height - 40), 0x0014) | Out-Null
    }
}

Write-Host "Starting Windows Sandbox (staging: $stage)"
Start-Process $sandbox -ArgumentList "`"$wsb`""
foreach ($wait in 4, 4, 8, 8, 15) { Start-Sleep -Seconds $wait; Move-Sandbox }

$result = Join-Path $stage 'result.txt'
$deadline = (Get-Date).AddMinutes($TimeoutMinutes)
while ((Get-Date) -lt $deadline) {
    if ((Test-Path $result) -and (Select-String -Path $result -Pattern '^DONE$' -Quiet)) { break }
    Start-Sleep -Seconds 10
    Move-Sandbox
}
if (Test-Path $result) { Get-Content $result } else { Write-Host 'No result was written.' }
if (Get-Command wsb -ErrorAction SilentlyContinue) {
    $running = (wsb list --raw | ConvertFrom-Json).WindowsSandboxEnvironments
    foreach ($box in $running) { wsb stop --id $(if ($box.Id) { $box.Id } else { $box }) | Out-Null }
}
Get-Process WindowsSandbox, WindowsSandboxClient, WindowsSandboxRemoteSession -ErrorAction SilentlyContinue |
    Stop-Process -Force -ErrorAction SilentlyContinue
Write-Host "Result kept in $result"
