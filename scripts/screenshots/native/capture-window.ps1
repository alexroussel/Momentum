# Captures Momentum's main window on Windows with PrintWindow (works even when the window is
# larger than the runner's screen). Used by .github/workflows/screenshots.yml (ADR-059).
#
#   pwsh capture-window.ps1 -Out os-windows.png
param(
  [Parameter(Mandatory = $true)][string]$Out,
  [string]$ProcessName = "momentum"
)
$ErrorActionPreference = "Stop"

Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class Win {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hWnd, int attr, out RECT rect, int size);
}
"@
[Win]::SetProcessDPIAware() | Out-Null

$proc = Get-Process -Name $ProcessName | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (-not $proc) { throw "No visible $ProcessName window" }
$hwnd = $proc.MainWindowHandle

$rect = New-Object Win+RECT
[Win]::GetWindowRect($hwnd, [ref]$rect) | Out-Null
$w = $rect.Right - $rect.Left
$h = $rect.Bottom - $rect.Top
Write-Host "window ${w}x${h} at $($rect.Left),$($rect.Top)"

$bmp = New-Object System.Drawing.Bitmap $w, $h, ([System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$hdc = $g.GetHdc()
# PW_RENDERFULLCONTENT (2) includes the WebView2 content.
$ok = [Win]::PrintWindow($hwnd, $hdc, 2)
$g.ReleaseHdc($hdc)
$g.Dispose()
if (-not $ok) { throw "PrintWindow failed" }

# Keep only the visible frame (DWMWA_EXTENDED_FRAME_BOUNDS = 9): GetWindowRect includes the
# invisible resize borders.
$visible = New-Object Win+RECT
$size = [System.Runtime.InteropServices.Marshal]::SizeOf([type][Win+RECT])
if ([Win]::DwmGetWindowAttribute($hwnd, 9, [ref]$visible, $size) -eq 0) {
  $crop = New-Object System.Drawing.Rectangle ($visible.Left - $rect.Left), ($visible.Top - $rect.Top), ($visible.Right - $visible.Left), ($visible.Bottom - $visible.Top)
  Write-Host "visible frame $($crop.Width)x$($crop.Height) at +$($crop.X),+$($crop.Y)"
  $cropped = $bmp.Clone($crop, $bmp.PixelFormat)
  $bmp.Dispose()
  $bmp = $cropped
}
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Host "saved $Out"
