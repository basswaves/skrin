<#
.SYNOPSIS
  Skrin offered to Windows as a video player by default (round 18 D), end to
  end in Windows Sandbox: never on this PC.

.DESCRIPTION
  An installed copy offers itself with no question, the ZIP does not, and the
  Settings switch is remembered:

    1. Silent install (/S, as winget runs it): the offer is in the registry
       before Skrin has ever been started (hooks.nsh runs --offer-player).
    2. The switch off (its own code, through a self-test plan): every entry
       gone; Skrin started again for a video (a launch), still gone.
    3. The installer run again over it as an update (/S /UPDATE): still gone.
    4. The switch on: back. Then off, and the memory deleted by hand, as for a
       copy updated from before this change: the next launch offers again.
    5. "Make Skrin the default..." (openDefaultApps) opens Default apps; a
       picture of the sandbox's screen is kept (default-apps.png).
    6. A ZIP copy (the install folder without uninstall.exe), nothing offered,
       started for a video: still nothing offered.
    7. Silent uninstall: no registry line naming Skrin is left.

  Everything is written to the staging folder (result.txt, logs, registry
  exports). The sandbox window is moved off the primary screen.

  Needs: Windows Sandbox switched on, the installer
  (src-tauri\target\release\bundle\nsis\*-setup.exe, from
  `scripts/build-app.ps1 -Installer`), and a short test clip (-Short).

  This file is deliberately ASCII only; see build-app.ps1 for why.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$Short,
    # An installer to test instead of the local build's: one from a draft release.
    [string]$Installer = '',
    [int]$TimeoutMinutes = 20
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

$sandbox = Join-Path $env:WINDIR 'System32\WindowsSandbox.exe'
if (-not (Test-Path $sandbox)) {
    throw 'Windows Sandbox is not switched on (Windows Features -> Windows Sandbox).'
}
$setup = if ($Installer) { @(Get-Item $Installer) } else { @(Get-ChildItem (Join-Path $root 'src-tauri\target\release\bundle\nsis\*-setup.exe')) }
if ($setup.Count -ne 1) { throw 'Expected one installer in src-tauri\target\release\bundle\nsis.' }

$stage = Join-Path $env:TEMP ('kinema-sandbox-offer-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory $stage | Out-Null
. (Join-Path $PSScriptRoot 'sandbox-common.ps1')
$webview = Add-SandboxWebView2 $stage
Copy-Item $setup[0].FullName (Join-Path $stage 'setup.exe')
Copy-Item $Short (Join-Path $stage 'short.mkv')

$inside = 'C:\Users\WDAGUtilityAccount\Desktop\kinema'
@'
$ErrorActionPreference = 'Continue'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$out = Join-Path $here 'result.txt'
. (Join-Path $here 'webview2.ps1')
function Say($text) { Add-Content -Path $out -Value $text }
$installDir = Join-Path $env:LOCALAPPDATA 'Skrin'
$data = Join-Path $env:APPDATA 'com.kinema.app'
$webData = Join-Path $env:LOCALAPPDATA 'com.kinema.app'
$startMenu = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'
$uninstallKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\Kinema'
function Keep($name) {
    foreach ($log in 'app.log', 'mpv.log') {
        $from = Join-Path $data "logs\$log"
        if (Test-Path $from) { Copy-Item $from (Join-Path $here "$name-$log") -Force }
    }
}
function RegLines($file) {
    if (-not (Test-Path $file)) { return @() }
    $key = ''
    Get-Content $file | ForEach-Object {
        if ($_ -like '[[]*') { $key = $_ }
        if ($_ -match '(?i)kinema|basswaves') { "$key  $_" }
    } | Select-Object -Unique
}
function Places($label) {
    Say "$label"
    Say "  install folder: $(if (Test-Path $installDir) { (Get-ChildItem $installDir -Recurse -Name) -join ', ' } else { 'gone' })"
    Say "  library ($data): $(Test-Path $data); web data: $(Test-Path $webData)"
    $links = @(Get-ChildItem $startMenu -Recurse -Filter '*Kinema*' -ErrorAction SilentlyContinue) +
        @(Get-ChildItem ([Environment]::GetFolderPath('Desktop')) -Filter 'Kinema*.lnk' -ErrorAction SilentlyContinue)
    Say "  shortcuts: $(if ($links) { ($links.FullName) -join ', ' } else { 'none' })"
    Say "  Apps entry: $(Test-Path $uninstallKey)"
}
function WaitUninstalled {
    $deadline = (Get-Date).AddSeconds(120)
    while ((Get-Date) -lt $deadline) {
        $busy = Get-Process | Where-Object { $_.ProcessName -match '^(Un|Un_\w*|Au_\w*|uninstall)$' }
        if (-not (Test-Path (Join-Path $installDir 'uninstall.exe')) -and -not $busy) { return $true }
        Start-Sleep -Seconds 2
    }
    return $false
}
Add-Type @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class Win {
    public delegate bool EnumProc(IntPtr h, IntPtr l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc f, IntPtr l);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc f, IntPtr l);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    static string Text(IntPtr h) { var s = new StringBuilder(256); GetWindowText(h, s, 256); return s.ToString().Replace("&", ""); }
    // A control whose text contains `text`, or is exactly it when `exact`
    // (a button: "Uninstall" is also inside "will be uninstalled from").
    public static IntPtr Child(IntPtr parent, string text, bool exact = false) {
        IntPtr found = IntPtr.Zero;
        EnumChildWindows(parent, (h, l) => {
            var t = Text(h);
            var hit = exact ? string.Equals(t, text, StringComparison.OrdinalIgnoreCase)
                            : t.IndexOf(text, StringComparison.OrdinalIgnoreCase) >= 0;
            if (hit) { found = h; return false; }
            return true;
        }, IntPtr.Zero);
        return found;
    }
    // The visible top-level windows of these processes, by title: the
    // uninstaller runs from a copy of itself in the temporary folder, under
    // another name, and its title is NSIS's, not one to guess.
    public static List<KeyValuePair<IntPtr, string>> WindowsOf(HashSet<uint> pids) {
        var list = new List<KeyValuePair<IntPtr, string>>();
        EnumWindows((h, l) => {
            uint pid; GetWindowThreadProcessId(h, out pid);
            if (pids.Contains(pid) && IsWindowVisible(h)) list.Add(new KeyValuePair<IntPtr, string>(h, Text(h)));
            return true;
        }, IntPtr.Zero);
        return list;
    }
}
"@
Say "started $(Get-Date -Format s)"
function Offered { [bool](Get-ItemProperty HKCU:\Software\RegisteredApplications -Name Kinema -ErrorAction SilentlyContinue) }
function OfferLines($file) { @(RegLines $file).Count }
$marker = Join-Path $data 'offer-off'
function RunPlan($exePath, $name, $actions) {
    $dir = Join-Path $env:TEMP "plan-$name"
    New-Item -ItemType Directory $dir -Force | Out-Null
    $plan = @{ path = 'C:\Videos\Short clip.mkv'; fileId = $null; titleId = $null; seconds = 10; actions = $actions }
    [System.IO.File]::WriteAllText((Join-Path $dir 'plan.json'), ($plan | ConvertTo-Json -Depth 5), (New-Object System.Text.UTF8Encoding $false))
    $env:KINEMA_SELFTEST = Join-Path $dir 'plan.json'
    $p = Start-Process $exePath -PassThru
    Remove-Item Env:\KINEMA_SELFTEST
    if (-not $p.WaitForExit(40000)) { Stop-Process -Id $p.Id -Force }
}
function Launch($exePath) {
    $p = Start-Process $exePath -ArgumentList '"C:\Videos\Short clip.mkv"' -PassThru
    if (-not $p.WaitForExit(120000)) { Stop-Process -Id $p.Id -Force; Say '  (the launch did not close by itself)' }
}
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
try {
    $ProgressPreference = 'SilentlyContinue'
    New-Item -ItemType Directory 'C:\Videos' | Out-Null
    Copy-Item (Join-Path $here 'short.mkv') 'C:\Videos\Short clip.mkv'
    Copy-Item (Join-Path $here 'setup.exe') (Join-Path $env:TEMP 'kinema-setup.exe')
    $setupExe = Join-Path $env:TEMP 'kinema-setup.exe'
    & reg export HKCU\Software (Join-Path $here 'before.reg') /y | Out-Null
    Say "before install: offered $(Offered)"

    # 1. Silent install; Skrin never started.
    $p = Start-Process $setupExe -ArgumentList '/S' -PassThru -Wait
    Say "1 silent install: exit $($p.ExitCode)"
    $exe = Get-ChildItem $installDir -Filter '*.exe' | Where-Object { $_.Name -ne 'uninstall.exe' } | Select-Object -First 1
    $cmd = (Get-ItemProperty 'HKCU:\Software\Classes\Kinema.Video\shell\open\command' -ErrorAction SilentlyContinue).'(default)'
    Say "  offered with Skrin never started: $(Offered); command: $cmd"
    Say "  names this program: $($cmd -like "*$($exe.Name)*"); memory file: $(Test-Path $marker)"
    & reg export HKCU\Software (Join-Path $here 'installed.reg') /y | Out-Null
    Say "  ($(OfferLines (Join-Path $here 'installed.reg')) registry lines name Kinema)"

    # 2. The switch off, then a launch.
    RunPlan $exe.FullName 'off' @(@{ at = 2; do = 'call'; fn = 'removeAsPlayer' }, @{ at = 5; do = 'call'; fn = 'playerOffer' })
    Say "2 switch off: offered $(Offered); memory file: $(Test-Path $marker); RegisteredApplications and Kinema.Video: $(Test-Path HKCU:\Software\Classes\Kinema.Video)"
    & reg export HKCU\Software (Join-Path $here 'off.reg') /y | Out-Null
    Say "  ($(OfferLines (Join-Path $here 'off.reg')) registry lines name Kinema)"
    Launch $exe.FullName
    Say "  after a launch: offered $(Offered)"

    # 3. An update over it.
    $p = Start-Process $setupExe -ArgumentList '/S /UPDATE' -PassThru -Wait
    Say "3 setup /S /UPDATE: exit $($p.ExitCode); offered $(Offered); memory file: $(Test-Path $marker)"

    # 4. On again; then a copy "updated from before": off, memory gone.
    RunPlan $exe.FullName 'on' @(@{ at = 2; do = 'call'; fn = 'offerAsPlayer' }, @{ at = 5; do = 'call'; fn = 'playerOffer' })
    Say "4 switch on: offered $(Offered); memory file: $(Test-Path $marker)"
    RunPlan $exe.FullName 'off2' @(@{ at = 2; do = 'call'; fn = 'removeAsPlayer' })
    Remove-Item $marker -Force -ErrorAction SilentlyContinue
    Say "  off and memory deleted: offered $(Offered)"
    Launch $exe.FullName
    Say "  after one launch: offered $(Offered)"
    Keep 'launch'
    Select-String -Path (Join-Path $here 'launch-app.log') -Pattern 'default player' -ErrorAction SilentlyContinue | ForEach-Object { Say "  log: $($_.Line)" }

    # 5. "Make Skrin the default..." opens Default apps.
    Get-Process SystemSettings -ErrorAction SilentlyContinue | Stop-Process -Force
    RunPlan $exe.FullName 'default' @(@{ at = 2; do = 'call'; fn = 'openDefaultApps' })
    Start-Sleep -Seconds 4
    $bmp = New-Object System.Drawing.Bitmap ([System.Windows.Forms.SystemInformation]::VirtualScreen.Width), ([System.Windows.Forms.SystemInformation]::VirtualScreen.Height)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen(0, 0, 0, 0, $bmp.Size)
    $bmp.Save((Join-Path $here 'default-apps.png'))
    Say "5 Make Skrin the default: Settings window running: $([bool](Get-Process SystemSettings -ErrorAction SilentlyContinue)); picture kept"
    Get-Process SystemSettings -ErrorAction SilentlyContinue | Stop-Process -Force

    # 6. The ZIP: the install folder without its uninstaller, nothing offered.
    RunPlan $exe.FullName 'off3' @(@{ at = 2; do = 'call'; fn = 'removeAsPlayer' })
    Remove-Item $marker -Force -ErrorAction SilentlyContinue
    $zip = 'C:\ZipCopy'
    Copy-Item $installDir $zip -Recurse
    Remove-Item (Join-Path $zip 'uninstall.exe') -Force
    $zipExe = Join-Path $zip $exe.Name
    Launch $zipExe
    Say "6 a ZIP copy started for a video: offered $(Offered)"

    # 7. Silent uninstall, with the offer on, so there is something to take.
    RunPlan $exe.FullName 'on2' @(@{ at = 2; do = 'call'; fn = 'offerAsPlayer' })
    Say "7 before uninstall: offered $(Offered)"
    $p = Start-Process (Join-Path $installDir 'uninstall.exe') -ArgumentList '/S' -PassThru -Wait
    Say "  silent uninstall: exit $($p.ExitCode), finished $(WaitUninstalled)"
    Places '  after silent uninstall:'
    & reg export HKCU\Software (Join-Path $here 'after.reg') /y | Out-Null
    $before = @(RegLines (Join-Path $here 'before.reg'))
    $after = @(RegLines (Join-Path $here 'after.reg'))
    Say "  registry lines naming Kinema: before install $($before.Count), after uninstall $($after.Count); offered $(Offered)"
    $after | Where-Object { $before -notcontains $_ } | ForEach-Object { Say "  left: $_" }
} catch {
    Say "script failed: $_"
}
Say 'DONE'
'@ | Set-Content -Path (Join-Path $stage 'inner.ps1') -Encoding UTF8

$wsb = Join-Path $stage 'kinema.wsb'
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
    # The sandbox may be writing the file at that moment: a read it refuses
    # is not the end, only a try for the next round.
    $done = try { (Test-Path $result) -and (Select-String -Path $result -Pattern '^DONE$' -Quiet -ErrorAction Stop) } catch { $false }
    if ($done) { break }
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
