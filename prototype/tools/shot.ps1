param([string]$Url, [string]$Out, [int]$W = 1920, [int]$H = 1080)
$e = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
if (!(Test-Path $e)) { $e = "C:\Program Files\Microsoft\Edge\Application\msedge.exe" }
# a fresh profile for every shot, so no cached scripts or saved demo data are used
$prof = Join-Path $env:TEMP ("edge_shot_" + [guid]::NewGuid().ToString("N"))
& $e --headless=new --disable-gpu --hide-scrollbars --user-data-dir="$prof" --virtual-time-budget=4000 --window-size=$W,$H --screenshot="$Out" $Url 2>$null | Out-Null
Remove-Item $prof -Recurse -Force -ErrorAction SilentlyContinue
