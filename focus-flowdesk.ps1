param([Parameter(Mandatory = $true)][string]$RootPath)

$deadline = (Get-Date).AddSeconds(25)
$process = $null

do {
  Start-Sleep -Milliseconds 300
  $process = Get-Process electron -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -like ($RootPath + '*') -and $_.MainWindowHandle -ne 0 } |
    Select-Object -First 1
} while (-not $process -and (Get-Date) -lt $deadline)

if (-not $process) {
  exit 1
}

Start-Sleep -Milliseconds 900

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class FlowDeskNative {
  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@

[FlowDeskNative]::ShowWindow($process.MainWindowHandle, 9) | Out-Null
[FlowDeskNative]::SetForegroundWindow($process.MainWindowHandle) | Out-Null
Start-Sleep -Milliseconds 250
(New-Object -ComObject WScript.Shell).AppActivate($process.Id) | Out-Null
