# Runs Vanta's automated tests and always removes the throwaway profiles they create in %TEMP%.
# Usage (from the project folder):  powershell -ExecutionPolicy Bypass -File tests\run.ps1 [testname ...]
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Tests)
$ErrorActionPreference = 'Continue'
$root = Split-Path $PSScriptRoot -Parent
$electron = Join-Path $root 'node_modules\electron\dist\electron.exe'
if (-not $Tests) { $Tests = Get-ChildItem $PSScriptRoot -Filter '*test.js' | ForEach-Object { $_.BaseName } }
$failed = 0
foreach ($t in $Tests) {
  $out = Join-Path $env:TEMP "vanta-result-$t.json"
  Remove-Item $out -ErrorAction SilentlyContinue
  $before = @(Get-ChildItem $env:TEMP -Directory -Filter 'vanta-*' | ForEach-Object FullName)
  $p = Start-Process -FilePath $electron -ArgumentList "`"$(Join-Path $PSScriptRoot "$t.js")`"", "`"$out`"" -PassThru
  if (-not $p.WaitForExit(240000)) { $p.Kill(); Write-Output "$t  TIMEOUT"; $failed++ }
  elseif (Test-Path $out) {
    $r = Get-Content $out -Raw | ConvertFrom-Json
    $bad = @($r.checks.PSObject.Properties | Where-Object { $_.Value -ne 'PASS' })
    $errs = @($r.errs | Where-Object { $_ }).Count
    Write-Output ("{0}  {1} passed, {2} failed, {3} errors" -f $t, (@($r.checks.PSObject.Properties).Count - $bad.Count), $bad.Count, $errs)
    $bad | ForEach-Object { Write-Output "    FAIL $($_.Name): $($_.Value)" }
    if ($bad.Count -or $errs) { $failed++ }
  } else { Write-Output "$t  NO RESULT"; $failed++ }
  Remove-Item $out -ErrorAction SilentlyContinue
  # Clean up every throwaway profile this test made (give Chromium a moment to let go of its files).
  Start-Sleep -Milliseconds 500
  Get-ChildItem $env:TEMP -Directory -Filter 'vanta-*' | Where-Object { $before -notcontains $_.FullName } |
    ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
}
exit $failed
