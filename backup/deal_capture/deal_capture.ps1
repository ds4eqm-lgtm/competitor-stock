# 오늘의집 오늘의딜 매일 캡쳐 (날짜, 시각을 그림 맨 위에 찍어서 저장)
# 화면 없이 띄운 엣지(없으면 크롬)로 페이지를 열고, 목록과 사진이 다 뜰 때까지 기다렸다가 찍음
# 화면을 찍는 게 아니라서 화면보호기, 화면 잠금 중에도 됨 (윈도우 로그인만 돼 있으면 됨)
# 저장: 바탕화면 '오늘의딜 캡쳐' 폴더, 파일 이름 예) 2026-12-16_1030_오늘의딜_공구DIY.png
# 기록: 같은 폴더 캡쳐기록.txt
#
# 설치: deal_capture_register.bat 더블클릭 (매일 10시 30분 자동 실행 등록, 지금 한 번 캡쳐)
#       이 파일은 %LOCALAPPDATA%\OhouDealCapture 로 복사되고 거기서 매일 실행됨
# 시각 바꾸기: deal_capture_register.bat 안의 TIME_AT 숫자를 바꾸고 다시 더블클릭
# 끄기: deal_capture_stop.bat 더블클릭 (이미 저장된 캡쳐는 그대로)
param(
  [switch]$Install,
  [switch]$Uninstall,
  [string]$Time = '10:30'
)
$ErrorActionPreference = 'Stop'

$TaskName = 'OhouDealCapture'
# 찍을 페이지 (줄을 더 넣으면 여러 개 찍음, Name 은 파일 이름에 들어감)
$Pages = @(
  @{ Name = '공구DIY'; Title = '오늘의집 오늘의딜 · 공구·DIY'; Url = 'https://store.ohou.se/today_deals?categoryId=19000000' }
)
$Width = 1440        # 찍는 화면 가로 (픽셀)
$Height = 2000       # 찍는 화면 세로 (목록이 길어도 다 들어가게 넉넉히)
$WaitMs = 20000      # 페이지 안 시간으로 20초 지난 뒤 찍음 (목록을 나중에 불러오는 페이지라 꼭 필요)
$MaxMs = 90000       # 아무리 늦어도 90초 안에 찍음
$HomeDir = Join-Path $env:LOCALAPPDATA 'OhouDealCapture'
$SaveDir = Join-Path ([Environment]::GetFolderPath('Desktop')) '오늘의딜 캡쳐'
$LogFile = Join-Path $SaveDir '캡쳐기록.txt'

function Write-Log([string]$msg) {
  $line = '{0} {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
  Write-Host $line
  try { Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8 } catch { }
}

# 엣지 먼저, 없으면 크롬
function Find-Browser {
  $roots = @(${env:ProgramFiles(x86)}, $env:ProgramFiles, $env:LOCALAPPDATA) | Where-Object { $_ }
  foreach ($rel in @('Microsoft\Edge\Application\msedge.exe', 'Google\Chrome\Application\chrome.exe')) {
    foreach ($root in $roots) {
      $p = Join-Path $root $rel
      if (Test-Path -LiteralPath $p) { return $p }
    }
  }
  return $null
}

# 화면 없는 브라우저 표시(Headless)를 빼고 보통 브라우저처럼 보이게
function Get-UserAgent([string]$exe) {
  $ver = (Get-Item -LiteralPath $exe).VersionInfo.ProductVersion
  $major = ($ver -split '\.')[0]
  $ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/$major.0.0.0 Safari/537.36"
  if ($exe -like '*msedge.exe') { $ua += " Edg/$ver" }
  return $ua
}

# 캡쳐용으로 띄운 브라우저만 (평소 쓰는 크롬, 엣지는 안 건드림)
function Get-CaptureProcs {
  try {
    return @(Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" -ErrorAction Stop |
      Where-Object { $_.CommandLine -and $_.CommandLine -like '*OhouDealCapture*' })
  } catch { return @() }
}
function Stop-CaptureProcs {
  Get-CaptureProcs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}

# 한 페이지 찍기 -> 임시 그림 경로
function Invoke-Capture([string]$exe, $page, [int]$waitMs) {
  $raw = Join-Path $HomeDir 'raw.png'
  $prof = Join-Path $HomeDir 'profile'
  Stop-CaptureProcs
  Remove-Item -LiteralPath $raw -Force -ErrorAction SilentlyContinue
  $argList = @(
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync',
    '--force-device-scale-factor=1', '--lang=ko-KR',
    ('--user-data-dir="{0}"' -f $prof),
    ('--user-agent="{0}"' -f (Get-UserAgent $exe)),
    ('--window-size={0},{1}' -f $Width, $Height),
    ('--virtual-time-budget={0}' -f $waitMs),
    ('--timeout={0}' -f $MaxMs),
    ('--screenshot="{0}"' -f $raw),
    $page.Url
  )
  Start-Process -FilePath $exe -ArgumentList $argList -WindowStyle Hidden | Out-Null
  $deadline = (Get-Date).AddMilliseconds($MaxMs + 30000)
  do {
    Start-Sleep -Seconds 1
    # 본 브라우저만 봄 (--type= 붙은 보조 프로세스는 늦게 꺼질 수 있어서 제외)
    $busy = @(Get-CaptureProcs | Where-Object { $_.CommandLine -notlike '*--type=*' }).Count -gt 0
  } while ($busy -and (Get-Date) -lt $deadline)
  Stop-CaptureProcs
  if (-not (Test-Path -LiteralPath $raw)) { throw '캡쳐 그림이 안 만들어졌어요' }
  if ((Get-Item -LiteralPath $raw).Length -lt 20000) { throw '캡쳐 그림이 너무 작아요 (빈 화면 추정)' }
  return $raw
}

# 맨 위에 날짜, 시각, 주소 띠를 붙여서 저장
function Save-Stamped([string]$raw, [string]$out, $page, [datetime]$when) {
  Add-Type -AssemblyName System.Drawing
  $ko = [System.Globalization.CultureInfo]::GetCultureInfo('ko-KR')
  $src = [System.Drawing.Image]::FromFile($raw)
  try {
    $band = 72
    $bmp = New-Object System.Drawing.Bitmap -ArgumentList $src.Width, ($src.Height + $band)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    try {
      $g.Clear([System.Drawing.Color]::White)
      $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
      $bg = New-Object System.Drawing.SolidBrush -ArgumentList ([System.Drawing.Color]::FromArgb(255, 33, 37, 41))
      $sub = New-Object System.Drawing.SolidBrush -ArgumentList ([System.Drawing.Color]::FromArgb(255, 196, 202, 210))
      $f1 = New-Object System.Drawing.Font -ArgumentList 'Malgun Gothic', ([single]26), ([System.Drawing.FontStyle]::Bold), ([System.Drawing.GraphicsUnit]::Pixel)
      $f2 = New-Object System.Drawing.Font -ArgumentList 'Malgun Gothic', ([single]15), ([System.Drawing.FontStyle]::Regular), ([System.Drawing.GraphicsUnit]::Pixel)
      $g.FillRectangle($bg, 0, 0, $src.Width, $band)
      $g.DrawString(('캡쳐 ' + $when.ToString('yyyy년 M월 d일 (ddd) tt h:mm:ss', $ko)), $f1, [System.Drawing.Brushes]::White, [single]18, [single]8)
      $g.DrawString(('{0}    {1}' -f $page.Title, $page.Url), $f2, $sub, [single]20, [single]45)
      $g.DrawImage($src, 0, $band, $src.Width, $src.Height)
      $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
      $f1.Dispose(); $f2.Dispose(); $bg.Dispose(); $sub.Dispose()
    } finally { $g.Dispose(); $bmp.Dispose() }
  } finally { $src.Dispose() }
}

New-Item -ItemType Directory -Force -Path $HomeDir | Out-Null
New-Item -ItemType Directory -Force -Path $SaveDir | Out-Null

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host '매일 캡쳐를 껐어요. 이미 저장된 캡쳐는 바탕화면 오늘의딜 캡쳐 폴더에 그대로 있어요.'
  return
}

if ($Install) {
  # 이 파일을 고정된 곳으로 복사해서 거기서 매일 실행 (받은 파일은 지워도 됨)
  $target = Join-Path $HomeDir 'deal_capture.ps1'
  if ($PSCommandPath -and ($PSCommandPath -ne $target)) { Copy-Item -LiteralPath $PSCommandPath -Destination $target -Force }
  Unblock-File -LiteralPath $target -ErrorAction SilentlyContinue
  $at = [datetime]::ParseExact($Time.Trim(), [string[]]@('H:mm', 'HH:mm'), [System.Globalization.CultureInfo]::InvariantCulture, [System.Globalization.DateTimeStyles]::None)
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ('-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}"' -f $target)
  $trigger = New-ScheduledTaskTrigger -Daily -At $at
  # 그 시각에 컴퓨터가 꺼져 있었으면 켜진 뒤 바로 실행
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 15)
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Description '오늘의집 오늘의딜 매일 캡쳐 (바탕화면 오늘의딜 캡쳐 폴더)' -Force | Out-Null
  Write-Host ('[1/2] 매일 {0} 자동 캡쳐 등록 완료' -f $at.ToString('HH:mm'))
  Write-Host '[2/2] 지금 한 번 찍어 볼게요. 30초에서 1분쯤 걸려요...'
}

$exe = Find-Browser
if (-not $exe) { Write-Log '캡쳐 실패: 엣지나 크롬을 못 찾았어요'; exit 1 }
$last = $null
$fail = 0
foreach ($page in $Pages) {
  $ok = $false
  foreach ($try in 1, 2) {
    $when = Get-Date
    try {
      # 두 번째는 더 오래 기다림
      $raw = Invoke-Capture $exe $page ($WaitMs * $try)
      $out = Join-Path $SaveDir ('{0}_오늘의딜_{1}.png' -f $when.ToString('yyyy-MM-dd_HHmm'), $page.Name)
      if (Test-Path -LiteralPath $out) { $out = Join-Path $SaveDir ('{0}_오늘의딜_{1}.png' -f $when.ToString('yyyy-MM-dd_HHmmss'), $page.Name) }
      Save-Stamped $raw $out $page $when
      Remove-Item -LiteralPath $raw -Force -ErrorAction SilentlyContinue
      Write-Log ('저장 {0}' -f (Split-Path -Leaf $out))
      $last = $out
      $ok = $true
      break
    } catch {
      Write-Log ('캡쳐 실패 {0} ({1}번째): {2}' -f $page.Name, $try, $_.Exception.Message)
    }
  }
  if (-not $ok) { $fail++ }
}

if ($Install) {
  if ($last) { Start-Process -FilePath 'explorer.exe' -ArgumentList ('/select,"{0}"' -f $last) }
  else { Start-Process -FilePath 'explorer.exe' -ArgumentList ('"{0}"' -f $SaveDir) }
  try {
    $info = Get-ScheduledTask -TaskName $TaskName | Get-ScheduledTaskInfo
    Write-Host ('다음 자동 캡쳐: {0}' -f $info.NextRunTime)
  } catch { }
  if ($fail) { Write-Host '캡쳐가 안 됐어요. 바탕화면 오늘의딜 캡쳐 폴더의 캡쳐기록.txt 를 Claude 한테 보여주세요.' }
  else { Write-Host '완료. 열린 폴더에서 방금 찍은 그림을 확인해 보세요.' }
}
if ($fail) { exit 1 }
