# Runs Vanta's automated tests, four at a time, and always removes the throwaway profiles they create.
# Usage (from the project folder):  powershell -ExecutionPolicy Bypass -File tests\run.ps1 [testname ...]
# Exit code: the number of tests that failed.
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Tests)
$ErrorActionPreference = 'Continue'
$root = Split-Path $PSScriptRoot -Parent
$electron = Join-Path $root 'node_modules\electron\dist\electron.exe'
$atOnce = 4
$limit = 240 # seconds per test
# Tests that check more than one situation run once for each.
$scenarios = @{ pcvpntest = @('found', 'none'); vpntest = @('inuse', 'own'); handstest = @('drag', 'sound', 'passwords', 'buttons'); seasontest = @('during', 'after'); tabstest = @('groups', 'restore', 'peek', 'overview', 'light') }
# Situations of these don't get in each other's way, so they may run together.
$together = @('handstest', 'tabstest', 'seasontest')
if (-not $Tests) { $Tests = Get-ChildItem $PSScriptRoot -Filter '*test.js' | ForEach-Object { $_.BaseName } }
# The longest ones first, so the last to finish isn't one that started late.
$long = @('regresstest', 'startuptest', 'datatest', 'walltest', 'shieldstest')
$Tests = @($long | Where-Object { $Tests -contains $_ }) + @($Tests | Where-Object { $long -notcontains $_ })
$queue = New-Object System.Collections.ArrayList
foreach ($t in $Tests) {
  if ($scenarios[$t]) { foreach ($s in $scenarios[$t]) { [void]$queue.Add(@{ test = $t; scenario = $s; name = "$t ($s)" }) } }
  else { [void]$queue.Add(@{ test = $t; scenario = ''; name = $t }) }
}
# Every test gets a temp folder of its own, so cleaning up after one never touches another.
$realTemp = $env:TEMP
$work = Join-Path $realTemp "vanta-tests-$PID"
$running = @(); $failed = 0; $n = 0
try {
  while ($queue.Count -or $running.Count) {
    while ($running.Count -lt $atOnce) {
      # Never two situations of the same test at once: one's pretend VPN would show up in the other.
      $busy = @($running | ForEach-Object { $_.test })
      $j = $queue | Where-Object { $busy -notcontains $_.test -or $together -contains $_.test } | Select-Object -First 1
      if (-not $j) { break }
      $queue.Remove($j); $n++
      $j.dir = Join-Path $work "$n"; $j.out = Join-Path $j.dir 'result.json'
      New-Item -ItemType Directory -Force $j.dir | Out-Null
      $env:TEMP = $j.dir; $env:TMP = $j.dir
      if ($j.scenario) { $env:SCENARIO = $j.scenario } else { Remove-Item Env:SCENARIO -ErrorAction SilentlyContinue }
      $j.p = Start-Process -FilePath $electron -ArgumentList '--mute-audio', "`"$(Join-Path $PSScriptRoot "$($j.test).js")`"", "`"$($j.out)`"" -PassThru
      $j.end = (Get-Date).AddSeconds($limit)
      $running += $j
      $env:TEMP = $realTemp; $env:TMP = $realTemp
    }
    Start-Sleep -Milliseconds 300
    foreach ($j in @($running | Where-Object { $_.p.HasExited -or (Get-Date) -gt $_.end })) {
      $running = @($running | Where-Object { $_ -ne $j })
      if (-not $j.p.HasExited) { $j.p.Kill(); Write-Output "$($j.name)  TIMEOUT"; $failed++; continue }
      if (-not (Test-Path $j.out)) { Write-Output "$($j.name)  NO RESULT"; $failed++; continue }
      $r = Get-Content $j.out -Raw -Encoding UTF8 | ConvertFrom-Json
      $bad = @($r.checks.PSObject.Properties | Where-Object { $_.Value -ne 'PASS' })
      $errs = @($r.errs | Where-Object { $_ })
      Write-Output ("{0}  {1} passed, {2} failed, {3} errors" -f $j.name, (@($r.checks.PSObject.Properties).Count - $bad.Count), $bad.Count, $errs.Count)
      $bad | ForEach-Object { Write-Output "    FAIL $($_.Name): $($_.Value)" }
      $errs | ForEach-Object { Write-Output "    ERROR $_" }
      if ($bad.Count -or $errs.Count) { $failed++ }
    }
  }
} finally {
  Remove-Item Env:SCENARIO -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 800 # Chromium lets go of its files
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
exit $failed