$ErrorActionPreference = 'Stop'
$path = Join-Path $PSScriptRoot '.dev.vars'
if (Test-Path -LiteralPath $path) { throw '已有 .dev.vars，停止以免覆盖。' }
$id = Read-Host 'GitHub OAuth App Client ID'
$userId = Read-Host 'GitHub 数字用户 ID（当前 gh 账号按回车自动获取）'
if (!$userId) { $userId = gh api user --jq .id }
if ($id -cnotmatch '^[a-zA-Z0-9_.-]+$' -or $userId -notmatch '^[1-9][0-9]*$') { throw 'ID 格式错误' }
$values = @("GITHUB_CLIENT_ID=$id", "ALLOWED_GITHUB_USER_ID=$userId")
foreach ($key in 'GITHUB_CLIENT_SECRET','CODEUP_PAT') {
    $value = Read-Host $key -MaskInput
    if (!$value -or $value -match "['`r`n]") { throw '凭证格式错误' }
    $values += "$key='$value'"
}
$stream = [IO.File]::Open($path, 'CreateNew', 'Write', 'None')
try { $stream.Write([Text.Encoding]::UTF8.GetBytes(($values -join "`n") + "`n")) }
finally { $stream.Dispose() }
Write-Host '本地配置已保存。'
