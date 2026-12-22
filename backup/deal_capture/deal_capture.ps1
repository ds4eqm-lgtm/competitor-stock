# 오늘의집 오늘의딜 매일 캡쳐 (날짜, 시각을 그림 맨 위에 찍어서 저장 + 오늘의집 대시보드 달력에 올림)
# 화면 없이 띄운 엣지(없으면 크롬)로 페이지를 열고, 목록과 사진이 다 뜰 때까지 기다렸다가 찍음
# 화면을 찍는 게 아니라서 화면보호기, 화면 잠금 중에도 됨 (윈도우 로그인만 돼 있으면 됨)
# 저장: 바탕화면 '오늘의딜 캡쳐' 폴더, 파일 이름 예) 2026-12-16_1030_오늘의딜_공구DIY.png
# 기록: 같은 폴더 캡쳐기록.txt
# 대시보드: 깃허브 ohouse/data/deals 에 날짜.jpg 와 index.json 을 올리면 오늘의집 대시보드 달력 그 날짜에 빨간 딜 버튼이 생김
#           대시보드용 그림은 가로 1000픽셀로 줄여서 올리고(하루 100KB 안팎), 1년 지난 건 깃허브에서 자동으로 지움 (바탕화면 원본은 그대로)
#           깃허브 토큰은 설치할 때 한 번 넣고, 이 컴퓨터 이 윈도우 계정만 풀 수 있게 암호화해서 저장 (깃허브에는 안 올라감)
#
# 설치: deal_capture_register.bat 더블클릭 (매일 10시 30분 자동 실행 등록, 토큰 확인, 지금 한 번 캡쳐)
#       이 파일은 %LOCALAPPDATA%\OhouDealCapture 로 복사되고 거기서 매일 실행됨
# 시각 바꾸기: deal_capture_register.bat 안의 TIME_AT 숫자를 바꾸고 다시 더블클릭
# 토큰 바꾸기: deal_capture_register.bat 다시 더블클릭, 토큰 물어볼 때 새 토큰 넣기 (그냥 Enter 는 그대로)
# 끄기: deal_capture_stop.bat 더블클릭 (이미 저장된 캡쳐는 그대로)
param(
  [switch]$Install,
  [switch]$Uninstall,
  [string]$Time = '10:30'
)
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$TaskName = 'OhouDealCapture'
# 찍을 페이지 (줄을 더 넣으면 여러 개 찍음, Name 은 파일 이름에 들어감, Upload 는 대시보드 달력에 올릴지)
$Pages = @(
  @{ Name = '공구DIY'; Title = '오늘의집 오늘의딜 · 공구·DIY'; Url = 'https://store.ohou.se/today_deals?categoryId=19000000'; Upload = $true }
)
$Width = 1440        # 찍는 화면 가로 (픽셀)
$Height = 2000       # 찍는 화면 세로 (목록이 길어도 다 들어가게 넉넉히)
$WaitMs = 20000      # 페이지 안 시간으로 20초 지난 뒤 찍음 (목록을 나중에 불러오는 페이지라 꼭 필요)
$MaxMs = 90000       # 아무리 늦어도 90초 안에 찍음
$Repo = 'ds4eqm-lgtm/competitor-stock'
$RepoDir = 'ohouse/data/deals'
$UploadWidth = 1000  # 대시보드용 그림 가로 (픽셀)
$UploadQuality = 75  # 대시보드용 그림 화질 (JPG, 100 이 최고)
$KeepDays = 365      # 깃허브(대시보드)에는 최근 1년 캡쳐만 남김
$HomeDir = Join-Path $env:LOCALAPPDATA 'OhouDealCapture'
$TokenFile = Join-Path $HomeDir 'github_token.dat'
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

# 맨 위에 날짜, 시각, 주소 띠를 붙여서 PNG 로 저장 (jpg 경로를 주면 대시보드용 JPG 도)
function Save-Stamped([string]$raw, [string]$out, [string]$jpg, $page, [datetime]$when) {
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
      if ($jpg) {
        # 대시보드용: 가로를 줄이고 JPG 로 (깃허브에 쌓이는 양 줄이기)
        $uw = [Math]::Min($UploadWidth, $bmp.Width)
        $uh = [int][Math]::Round($bmp.Height * $uw / $bmp.Width)
        $small = New-Object System.Drawing.Bitmap -ArgumentList $uw, $uh
        try {
          $sg = [System.Drawing.Graphics]::FromImage($small)
          try {
            $sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
            $sg.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
            $sg.DrawImage($bmp, 0, 0, $uw, $uh)
          } finally { $sg.Dispose() }
          $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
          $ep = New-Object System.Drawing.Imaging.EncoderParameters -ArgumentList 1
          $ep.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter -ArgumentList ([System.Drawing.Imaging.Encoder]::Quality), ([long]$UploadQuality)
          $small.Save($jpg, $codec, $ep)
          $ep.Dispose()
        } finally { $small.Dispose() }
      }
      $f1.Dispose(); $f2.Dispose(); $bg.Dispose(); $sub.Dispose()
    } finally { $g.Dispose(); $bmp.Dispose() }
  } finally { $src.Dispose() }
}

# ---------------- 깃허브 (오늘의집 대시보드 달력) ----------------
function Get-GhHeaders([string]$tok) {
  return @{ Authorization = ('Bearer ' + $tok); Accept = 'application/vnd.github+json'; 'X-GitHub-Api-Version' = '2022-11-28' }
}
function Get-HttpCode($err) {
  try { return [int]$err.Exception.Response.StatusCode } catch { return 0 }
}
function ConvertFrom-Secure($sec) {
  if (-not $sec -or $sec.Length -eq 0) { return '' }
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try { return ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($b)).Trim() } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
# 토큰은 이 윈도우 계정만 풀 수 있게 암호화해서 저장
function Get-Token {
  if (-not (Test-Path -LiteralPath $TokenFile)) { return '' }
  try { return ConvertFrom-Secure ((Get-Content -LiteralPath $TokenFile -Raw).Trim() | ConvertTo-SecureString) } catch { return '' }
}
function Save-Token([string]$plain) {
  ConvertTo-SecureString -String $plain -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $TokenFile -Encoding ASCII
}
function Test-Token([string]$tok) {
  if (-not $tok) { return $false }
  try {
    $r = Invoke-RestMethod -Uri ('https://api.github.com/repos/{0}' -f $Repo) -Headers (Get-GhHeaders $tok) -Method Get -TimeoutSec 30
    return [bool]($r.permissions -and $r.permissions.push)
  } catch { return $false }
}
# 폴더 안 파일 이름별 sha (덮어쓸 때 필요)
function Get-DirShas([string]$tok) {
  $map = @{}
  try {
    $r = Invoke-RestMethod -Uri ('https://api.github.com/repos/{0}/contents/{1}?ref=main' -f $Repo, $RepoDir) -Headers (Get-GhHeaders $tok) -Method Get -TimeoutSec 60
    foreach ($e in @($r)) { if ($e.name) { $map[[string]$e.name] = [string]$e.sha } }
  } catch {
    if ((Get-HttpCode $_) -ne 404) { throw }
  }
  return $map
}
function Remove-RepoFile([string]$tok, [string]$path, [string]$sha, [string]$msg) {
  $body = '{"message":"' + $msg + '","branch":"main","sha":"' + $sha + '"}'
  Invoke-RestMethod -Uri ('https://api.github.com/repos/{0}/contents/{1}' -f $Repo, $path) -Headers (Get-GhHeaders $tok) -Method Delete -Body ([Text.Encoding]::UTF8.GetBytes($body)) -ContentType 'application/json' -TimeoutSec 60 | Out-Null
}
function Send-RepoFile([string]$tok, [string]$path, [byte[]]$bytes, [string]$sha, [string]$msg) {
  $body = '{"message":"' + $msg + '","branch":"main","content":"' + [Convert]::ToBase64String($bytes) + '"'
  if ($sha) { $body += ',"sha":"' + $sha + '"' }
  $body += '}'
  Invoke-RestMethod -Uri ('https://api.github.com/repos/{0}/contents/{1}' -f $Repo, $path) -Headers (Get-GhHeaders $tok) -Method Put -Body ([Text.Encoding]::UTF8.GetBytes($body)) -ContentType 'application/json' -TimeoutSec 120 | Out-Null
}
# index.json = { "날짜": { "t": 찍은 시각, "f": 그림 파일 } }, 대시보드가 이걸 보고 달력에 딜 버튼을 붙임
# 1년 지난 날짜는 목록에서 뺌 (그림은 Publish-Capture 에서 지움)
function Update-DealIndex([string]$tok, [string]$day, [string]$file, [datetime]$when) {
  $inv = [System.Globalization.CultureInfo]::InvariantCulture
  $cut = $when.AddDays(-$KeepDays).ToString('yyyy-MM-dd', $inv)
  for ($i = 1; $i -le 3; $i++) {
    $sha = ''
    $all = @{}
    try {
      $r = Invoke-RestMethod -Uri ('https://api.github.com/repos/{0}/contents/{1}/index.json?ref=main' -f $Repo, $RepoDir) -Headers (Get-GhHeaders $tok) -Method Get -TimeoutSec 60
      $sha = [string]$r.sha
      $txt = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String(([string]$r.content -replace '\s', '')))
      $cur = $txt | ConvertFrom-Json
      if ($cur) { foreach ($p in $cur.PSObject.Properties) { $all[$p.Name] = @{ t = [string]$p.Value.t; f = [string]$p.Value.f } } }
    } catch {
      if ((Get-HttpCode $_) -ne 404) { throw }
    }
    $all[$day] = @{ t = $when.ToString('yyyy-MM-dd''T''HH:mm:ss', $inv); f = $file }
    foreach ($k in @($all.Keys | Where-Object { $_ -lt $cut })) { $all.Remove($k) }
    $parts = foreach ($k in ($all.Keys | Sort-Object)) { '"{0}":{{"t":"{1}","f":"{2}"}}' -f $k, $all[$k].t, $all[$k].f }
    $json = '{' + ($parts -join ',') + '}'
    try {
      Send-RepoFile $tok ('{0}/index.json' -f $RepoDir) ([Text.Encoding]::UTF8.GetBytes($json)) $sha ('deal capture index ' + $day)
      return
    } catch {
      if ($i -eq 3) { throw }
      Start-Sleep -Seconds 3
    }
  }
}
# 그림 먼저 올리고 목록(index.json) 갱신 -> 올린 파일 이름
function Publish-Capture([string]$tok, [string]$jpg, [datetime]$when) {
  $inv = [System.Globalization.CultureInfo]::InvariantCulture
  $day = $when.ToString('yyyy-MM-dd', $inv)
  $file = $day + '.jpg'
  $shas = Get-DirShas $tok
  Send-RepoFile $tok ('{0}/{1}' -f $RepoDir, $file) ([IO.File]::ReadAllBytes($jpg)) ([string]$shas[$file]) ('deal capture ' + $when.ToString('yyyy-MM-dd HH:mm', $inv))
  Update-DealIndex $tok $day $file $when
  # 1년 지난 캡쳐 그림은 깃허브에서 지움 (목록에서 먼저 빠져서 대시보드에는 영향 없음, 바탕화면 원본은 그대로)
  $cut = $when.AddDays(-$KeepDays).ToString('yyyy-MM-dd', $inv)
  $del = 0
  foreach ($name in @($shas.Keys)) {
    if ($name -match '^(\d{4}-\d{2}-\d{2})\.jpg$' -and $Matches[1] -lt $cut) {
      try { Remove-RepoFile $tok ('{0}/{1}' -f $RepoDir, $name) ([string]$shas[$name]) ('deal capture cleanup ' + $name); $del++ } catch { }
    }
  }
  if ($del) { Write-Log ('1년 지난 캡쳐 {0}장을 깃허브에서 지움 (바탕화면 원본은 그대로)' -f $del) }
  return $file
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
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Description '오늘의집 오늘의딜 매일 캡쳐 (바탕화면 오늘의딜 캡쳐 폴더, 오늘의집 대시보드 달력)' -Force | Out-Null
  Write-Host ('[1/3] 매일 {0} 자동 캡쳐 등록 완료' -f $at.ToString('HH:mm'))

  # 대시보드 달력에 올릴 깃허브 토큰
  Write-Host ''
  $okTok = Test-Token (Get-Token)
  if ($okTok) {
    Write-Host '[2/3] 깃허브 토큰: 전에 넣은 것 확인 완료. 그대로 쓰려면 그냥 Enter, 바꾸려면 새 토큰 붙여넣고 Enter'
  } else {
    Write-Host '[2/3] 오늘의집 대시보드 달력에도 올리려면 깃허브 토큰이 필요해요 (판매량 추적기에 넣은 것과 같은 토큰).'
    Write-Host '      이 컴퓨터에만 암호화해서 저장하고 깃허브에는 안 올라가요. 그냥 Enter 누르면 바탕화면에만 저장해요.'
  }
  $plain = ConvertFrom-Secure (Read-Host -AsSecureString '토큰 (붙여넣어도 화면에는 * 로 보여요)')
  if ($plain) {
    if (Test-Token $plain) { Save-Token $plain; Write-Host '      토큰 확인 완료. 매일 대시보드 달력에도 올라가요.' }
    elseif ($okTok) { Write-Host '      새 토큰으로는 저장소에 쓸 수 없어서 전에 넣은 토큰을 그대로 써요.' }
    else { Write-Host '      이 토큰으로는 competitor-stock 저장소에 쓸 수 없어요. 지금은 바탕화면에만 저장하고, 나중에 이 파일을 다시 실행해서 넣으면 돼요.' }
  } elseif (-not $okTok) { Write-Host '      토큰 없이 진행해요. 바탕화면에만 저장돼요.' }
  $plain = $null
  Write-Host ''
  Write-Host '[3/3] 지금 한 번 찍어 볼게요. 30초에서 1분쯤 걸려요...'
}

$exe = Find-Browser
if (-not $exe) { Write-Log '캡쳐 실패: 엣지나 크롬을 못 찾았어요'; exit 1 }
$tok = ''
if (@($Pages | Where-Object { $_.Upload }).Count -gt 0) { $tok = Get-Token }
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
      $jpg = ''
      if ($page.Upload -and $tok) { $jpg = Join-Path $HomeDir 'upload.jpg' }
      Save-Stamped $raw $out $jpg $page $when
      Remove-Item -LiteralPath $raw -Force -ErrorAction SilentlyContinue
      Write-Log ('저장 {0}' -f (Split-Path -Leaf $out))
      $last = $out
      $ok = $true
      if ($jpg) {
        try { Write-Log ('대시보드 달력에 올림 {0}' -f (Publish-Capture $tok $jpg $when)) }
        catch { Write-Log ('대시보드 올리기 실패 (바탕화면 저장은 됨): {0}' -f $_.Exception.Message) }
        Remove-Item -LiteralPath $jpg -Force -ErrorAction SilentlyContinue
      } elseif ($page.Upload) { Write-Log '대시보드에는 안 올림 (깃허브 토큰 없음)' }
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
