import { spawn } from 'node:child_process'

const script = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.FileProperties.ThumbnailMode, Windows.Storage.FileProperties, ContentType = WindowsRuntime] | Out-Null
[Windows.Storage.Streams.DataReader, Windows.Storage.Streams, ContentType = WindowsRuntime] | Out-Null
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation*' })[0]
function Await($operation, $resultType) {
  $task = $asTaskGeneric.MakeGenericMethod($resultType).Invoke($null, @($operation))
  $task.Wait(-1) | Out-Null
  $task.Result
}
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class FlowDeskShellIcon {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct SHFILEINFO {
    public IntPtr hIcon;
    public int iIcon;
    public uint dwAttributes;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)]
    public string szDisplayName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 80)]
    public string szTypeName;
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  public static extern IntPtr SHGetFileInfo(string path, uint attributes, ref SHFILEINFO info, uint size, uint flags);
  [DllImport("user32.dll")]
  public static extern bool DestroyIcon(IntPtr icon);
}
"@
$paths = ConvertFrom-Json ([Console]::In.ReadToEnd())
$results = @{}
$videoExtensions = @('.mp4', '.mkv', '.avi', '.mov', '.wmv', '.webm', '.m4v', '.flv', '.mpeg', '.mpg', '.3gp')
foreach ($path in $paths) {
  try {
    $thumbnailAdded = $false
    $extension = [System.IO.Path]::GetExtension($path).ToLowerInvariant()
    if ($videoExtensions -contains $extension) {
      try {
        $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($path)) ([Windows.Storage.StorageFile])
        $thumbnail = Await ($file.GetThumbnailAsync([Windows.Storage.FileProperties.ThumbnailMode]::VideosView, 128)) ([Windows.Storage.FileProperties.StorageItemThumbnail])
        if ($null -ne $thumbnail) {
          $reader = New-Object Windows.Storage.Streams.DataReader($thumbnail)
          $length = [uint32]$thumbnail.Size
          Await ($reader.LoadAsync($length)) ([uint32]) | Out-Null
          $bytes = New-Object byte[] $length
          $reader.ReadBytes($bytes)
          $contentType = $thumbnail.ContentType
          $reader.Dispose()
          $thumbnail.Dispose()
          if ($length -gt 0 -and $contentType -match '^image/(jpeg|png|bmp|gif)$') {
            $results[$path] = 'data:' + $contentType + ';base64,' + [Convert]::ToBase64String($bytes)
            $thumbnailAdded = $true
          }
        }
      } catch {
        $thumbnailAdded = $false
      }
    }
    if ($thumbnailAdded) { continue }
    $info = New-Object FlowDeskShellIcon+SHFILEINFO
    $size = [System.Runtime.InteropServices.Marshal]::SizeOf($info)
    [FlowDeskShellIcon]::SHGetFileInfo($path, 0, [ref]$info, $size, 0x100) | Out-Null
    if ($info.hIcon -eq [IntPtr]::Zero) { continue }
    $icon = [System.Drawing.Icon]::FromHandle($info.hIcon)
    $bitmap = $icon.ToBitmap()
    $stream = New-Object System.IO.MemoryStream
    $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)
    $results[$path] = 'data:image/png;base64,' + [Convert]::ToBase64String($stream.ToArray())
    $stream.Dispose()
    $bitmap.Dispose()
    $icon.Dispose()
    [FlowDeskShellIcon]::DestroyIcon($info.hIcon) | Out-Null
  } catch {
    continue
  }
}
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
ConvertTo-Json -Compress -InputObject $results
`

export function getWindowsShellIcons(paths: string[]): Promise<Record<string, string>> {
  if (paths.length === 0) return Promise.resolve({})
  return new Promise((resolve) => {
    const child = spawn('powershell.exe', [
      '-NoProfile',
      '-NonInteractive',
      '-EncodedCommand',
      Buffer.from(script, 'utf16le').toString('base64')
    ], { windowsHide: true })
    let stdout = ''
    let settled = false
    const finish = (value: Record<string, string>) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(value)
    }
    const timer = setTimeout(() => {
      child.kill()
      finish({})
    }, 20000)
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => { stdout += chunk })
    child.on('error', () => finish({}))
    child.on('close', (code) => {
      if (code !== 0) {
        finish({})
        return
      }
      try {
        const parsed = JSON.parse(stdout.replace(/^\uFEFF/, '')) as Record<string, unknown>
        finish(Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] =>
          typeof entry[1] === 'string' && entry[1].startsWith('data:image/')
        )))
      } catch {
        finish({})
      }
    })
    child.stdin.on('error', () => undefined)
    child.stdin.end(JSON.stringify(paths))
  })
}
