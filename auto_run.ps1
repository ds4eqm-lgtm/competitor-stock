# Hourly Naver check with browser fallback (Chrome -> Edge -> Whale)
# 1) Open every product in the first browser (#autotrack), then that browser's upload page (#flush)
# 2) Read data/collector.json from GitHub to see which products came back
# 3) If 3 or more are missing, open only the missing ones in the next browser, and so on
# A browser is used as a backup only after Tampermonkey + tracker 6.1 is set up in it
# (open the dashboard once in that browser and paste the connection code -> it registers itself)
# A browser that lost 30% or more is moved to the back of the line for 2 hours
# Logs: auto_run_log.txt in this folder
# Test: auto_run.ps1 -Test edge   -> opens only 3 products in that browser as a backup run and checks the result
param([string]$Test = '')
$ErrorActionPreference = 'Continue'
Set-Location -LiteralPath $PSScriptRoot
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$Dash = 'https://ds4eqm-lgtm.github.io/competitor-stock/'
# (2026-12-08: new file name so an old wrong block is dropped)
$StateFile = Join-Path $PSScriptRoot 'browser_state2.json'
$LogFile = Join-Path $PSScriptRoot 'auto_run_log.txt'
$TabGap = 6          # seconds between product tabs
$BlockHours = 2      # how long a badly failing browser goes to the back of the line
$MinMissing = 3      # fewer missing products than this: no backup run
$Start = Get-Date
$Deadline = $Start.AddMinutes(52)   # never run into the next hour

function Log($m) {
  $line = (Get-Date -Format 'MM-dd HH:mm:ss') + ' ' + $m
  try { Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8 } catch {}
  Write-Host $line
}

function Find-Exe($name, $extra) {
  foreach ($root in 'HKCU:', 'HKLM:') {
    $k = "$root\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\$name"
    try {
      $p = (Get-ItemProperty -LiteralPath $k -ErrorAction Stop).'(default)'
      if ($p) { $p = $p.Trim('"'); if (Test-Path -LiteralPath $p) { return $p } }
    } catch {}
  }
  foreach ($p in $extra) { if ($p -and (Test-Path -LiteralPath $p)) { return $p } }
  return $null
}

function Get-Collector {
  try {
    git fetch -q origin main 2>$null | Out-Null
    $txt = (git show origin/main:data/collector.json 2>$null) -join "`n"
    if (-not $txt) { return $null }
    return ($txt | ConvertFrom-Json)
  } catch { return $null }
}

function Load-State {
  try { if (Test-Path -LiteralPath $StateFile) { return (Get-Content -LiteralPath $StateFile -Raw | ConvertFrom-Json) } } catch {}
  return $null
}
function Blocked-Until($state, $key) {
  if (-not $state) { return [datetime]::MinValue }
  $v = $state.$key
  if (-not $v) { return [datetime]::MinValue }
  try { return [datetime]::Parse($v) } catch { return [datetime]::MinValue }
}
function Save-Block($key, $until) {
  $s = @{}
  $old = Load-State
  if ($old) { $old.PSObject.Properties | ForEach-Object { $s[$_.Name] = $_.Value } }
  $s[$key] = $until.ToString('o')
  try { ($s | ConvertTo-Json) | Set-Content -LiteralPath $StateFile -Encoding UTF8 } catch {}
}

# ---------- products ----------
$products = @()
foreach ($line in Get-Content -LiteralPath (Join-Path $PSScriptRoot 'products.txt') -Encoding UTF8) {
  if ($line -match '^\s*(https?://\S+)') {
    $u = $Matches[1]
    if ($u -match '/products/(\d+)') { $products += [pscustomobject]@{ url = $u; no = $Matches[1] } }
  }
}
if (-not $products.Count) { Log 'products.txt has no product links'; exit }

# ---------- browsers ----------
$all = @(
  [pscustomobject]@{ key = 'chrome'; exe = (Find-Exe 'chrome.exe' @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe")) },
  [pscustomobject]@{ key = 'edge'; exe = (Find-Exe 'msedge.exe' @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe")) },
  [pscustomobject]@{ key = 'whale'; exe = (Find-Exe 'whale.exe' @("$env:ProgramFiles\Naver\Naver Whale\Application\whale.exe", "${env:ProgramFiles(x86)}\Naver\Naver Whale\Application\whale.exe", "$env:LOCALAPPDATA\Naver\Naver Whale\Application\whale.exe")) }
)
$col = Get-Collector
$ready = @()
foreach ($b in $all) {
  if (-not $b.exe) { continue }
  # Chrome is always used. Edge / Whale only after the tracker registered itself there
  if ($b.key -eq 'chrome' -or ($col -and $col.($b.key))) { $ready += $b }
}
if (-not $ready.Count) { Log 'no browser found'; exit }
$state = Load-State
$now = Get-Date
$order = @($ready | Where-Object { (Blocked-Until $state $_.key) -le $now }) + @($ready | Where-Object { (Blocked-Until $state $_.key) -gt $now })
Log ('start. browsers: ' + (($order | ForEach-Object { $_.key }) -join ' > ') + ', products: ' + $products.Count)

$runId = [string][int64](([datetime]::UtcNow - [datetime]'1970-01-01').TotalSeconds)
$todo = $products
$first = $true
if ($Test) {
  $tb = $all | Where-Object { $_.key -eq $Test } | Select-Object -First 1
  if (-not $tb -or -not $tb.exe) { Log ('TEST: browser not found: ' + $Test); exit }
  if (-not ($col -and $col.($Test))) { Log ('TEST: tracker not registered in ' + $Test + ' yet (open the dashboard there and save the connection code)') }
  $order = @($tb)
  $todo = @($products | Select-Object -First 3)
  $first = $false
  Log ('TEST: ' + $Test + ' backup run with 3 products')
}
foreach ($b in $order) {
  if ($todo.Count -lt 1) { break }
  $need = $todo.Count * $TabGap + 30 + 300
  if ((Get-Date).AddSeconds($need) -gt $Deadline) { Log ("no time left for " + $b.key + " (" + $todo.Count + " products)"); break }
  Log ($b.key + ': opening ' + $todo.Count + ' products' + $(if ($first) { '' } else { ' (backup run)' }))
  $bStart = (Get-Date).AddMinutes(-1)
  foreach ($p in $todo) {
    Start-Process -FilePath $b.exe -ArgumentList ($p.url + '#autotrack')
    Start-Sleep -Seconds $TabGap
  }
  Start-Sleep -Seconds 30
  $flush = $Dash + '#flush:run=' + $runId + $(if ($first) { '' } else { ':fill' })
  Start-Process -FilePath $b.exe -ArgumentList $flush

  # wait for this browser's result in data/collector.json (upload page waits up to about 5 minutes itself)
  $got = $null
  $waitEnd = (Get-Date).AddMinutes(12)
  while ((Get-Date) -lt $waitEnd) {
    Start-Sleep -Seconds 20
    $c = Get-Collector
    if ($c -and $c.($b.key) -and ([string]$c.($b.key).run) -eq $runId) { $got = $c.($b.key); break }
  }
  $before = $todo.Count
  $stuck = $false
  if ($got) {
    $ok = @{}
    foreach ($n in @($got.okIds)) { $ok[[string]$n] = $true }
    $todo = @($todo | Where-Object { -not $ok.ContainsKey($_.no) })
    Log ($b.key + ': got ' + ($before - $todo.Count) + ', missing ' + $todo.Count)
  } else {
    # No status file. That alone does not mean Naver blocked this browser:
    # the upload page may have been closed, refreshed or slow. Look at the Naver upload commits instead
    # (subject like "... 179<unit> ... 2026-12-08T11:00", only commits that changed the Naver data/history.json)
    $up = 0
    try {
      git fetch -q origin main 2>$null | Out-Null
      $since = $bStart.ToString('yyyy-MM-dd HH:mm:ss')
      foreach ($line in @(git log origin/main --since="$since" --format=%s -- data/history.json 2>$null)) {
        if ($line -match '\s(\d+)\S*\s\S+\s\d{4}-\d\d-\d\dT\d\d:00\s*$') { $n = [int]$Matches[1]; if ($n -gt $up) { $up = $n } }
      }
    } catch {}
    if ($up -ge [math]::Floor($before * 0.9)) {
      Log ($b.key + ': no status file, but ' + $up + ' products were uploaded. No backup run')
      $todo = @()
    } else {
      $stuck = $true
      Log ($b.key + ': no result and no upload (' + $up + ' uploaded). Browser looks stuck')
    }
  }
  if (-not $Test -and $first -and $before -gt 0 -and ($stuck -or ($got -and ($todo.Count / $before) -ge 0.3))) {
    Save-Block $b.key ((Get-Date).AddHours($BlockHours))
    Log ($b.key + ': lost 30% or more, moved to the back for ' + $BlockHours + ' hours')
  }
  if ($todo.Count -lt $MinMissing) { break }
  $first = $false
}
Log ('done. still missing: ' + $todo.Count)
