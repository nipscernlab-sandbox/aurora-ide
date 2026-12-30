# Abre a AURORA IDE e confere que a janela principal cabe na area util do
# monitor em que apareceu: com o topo cortado, os botoes de minimizar,
# maximizar e fechar, que a propria IDE desenha, ficam fora da tela.
#
#   powershell -File scripts/test-window.ps1 -Exe src-tauri/target/debug/aurora-ide.exe
#
# O teste so vale num monitor menor que a janela pedida em tauri.conf.json
# (1440x900, em pixels logicos). Com -RequireSmallScreen, um monitor maior e
# falha, para o teste nao passar sem ter conferido nada.
param(
  [Parameter(Mandatory)][string]$Exe,
  [int]$TimeoutSeconds = 60,
  [switch]$RequireSmallScreen
)
$ErrorActionPreference = 'Stop'
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class IdeWindow {
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct Pt { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct MonitorInfo { public int Size; public Rect Monitor, Work; public uint Flags; }
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc e, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out Rect r);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref Pt p);
  [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern bool GetMonitorInfo(IntPtr m, ref MonitorInfo i);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  static void Aware() { SetThreadDpiAwarenessContext(new IntPtr(-4)); }
  public static string Class(IntPtr h) {
    var s = new System.Text.StringBuilder(256); GetClassName(h, s, s.Capacity); return s.ToString();
  }
  // A janela principal: visivel e redimensionavel (a de abertura nao e). O
  // console da compilacao de depuracao tambem e, e o Windows o da como do
  // mesmo processo.
  public static IntPtr Find(uint pid) {
    Aware(); IntPtr found = IntPtr.Zero;
    EnumWindows(delegate(IntPtr h, IntPtr l) {
      uint p; GetWindowThreadProcessId(h, out p);
      if (p == pid && IsWindowVisible(h) && (GetWindowLong(h, -16) & 0x40000) != 0
          && Class(h) != "ConsoleWindowClass") { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  // x, y, largura e altura da pagina; esquerda, topo, direita e base da area util; dpi.
  public static int[] Measure(IntPtr h) {
    Aware(); Rect c; GetClientRect(h, out c); Pt p = new Pt(); ClientToScreen(h, ref p);
    MonitorInfo i = new MonitorInfo(); i.Size = Marshal.SizeOf(typeof(MonitorInfo));
    GetMonitorInfo(MonitorFromWindow(h, 2), ref i);
    return new int[] { p.X, p.Y, c.Right, c.Bottom, i.Work.Left, i.Work.Top, i.Work.Right, i.Work.Bottom, (int)GetDpiForWindow(h) };
  }
  public static void Close(IntPtr h) { PostMessage(h, 0x0010, IntPtr.Zero, IntPtr.Zero); }
}
"@

$ide = Start-Process (Resolve-Path $Exe).Path -PassThru
$code = 1
try {
  # A IDE mostra a janela quando a interface carrega; dai, a posicao tem de
  # ficar parada por dois segundos.
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  $handle = [IntPtr]::Zero; $last = ''; $since = Get-Date; $stable = $false
  while (-not $stable -and (Get-Date) -lt $deadline -and -not $ide.HasExited) {
    $handle = [IdeWindow]::Find($ide.Id)
    if ($handle -ne [IntPtr]::Zero) {
      $now = [IdeWindow]::Measure($handle) -join ','
      if ($now -ne $last) { $last = $now; $since = Get-Date }
      $stable = ((Get-Date) - $since).TotalSeconds -ge 2
    }
    Start-Sleep -Milliseconds 100
  }
  if (-not $stable) { Write-Host 'FALHOU: a janela principal nao apareceu.'; exit 1 }

  $x, $y, $w, $h, $left, $top, $right, $bottom, $dpi = $last.Split(',') | ForEach-Object { [int]$_ }
  Write-Host "janela ($([IdeWindow]::Class($handle))): $x,$y ${w}x$h; area util: $left,$top a $right,$bottom; dpi $dpi"
  $small = ($right - $left) -lt 1440 * $dpi / 96 -or ($bottom - $top) -lt 900 * $dpi / 96
  $fits = $x -ge $left -1 -and $y -ge $top -and $x + $w -le $right + 1 -and $y + $h -le $bottom + 1
  if (-not $fits) { Write-Host 'FALHOU: a janela passa da area util da tela.' }
  elseif ($RequireSmallScreen -and -not $small) { Write-Host 'FALHOU: a tela e maior que a janela; o teste nao confere nada aqui.' }
  else { Write-Host 'ok: a janela cabe na tela.'; $code = 0 }
}
finally {
  # So o processo aberto aqui.
  if ($handle -ne [IntPtr]::Zero) { [IdeWindow]::Close($handle) }
  if (-not $ide.WaitForExit(10000)) { Stop-Process -Id $ide.Id -Force -ErrorAction SilentlyContinue }
}
exit $code
