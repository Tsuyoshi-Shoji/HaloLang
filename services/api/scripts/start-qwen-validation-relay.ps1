# 検証ユーザー限定の Qwen 通話中継を PC 上（127.0.0.1）で起動する。
# 実機とは USB の adb reverse で接続する。秘密情報は画面・ファイルへ出さず、このプロセスの環境変数にだけ一時的に置く。
param(
    [Parameter(Mandatory = $true)][string]$Workspace,
    [string]$AwsProfile = 'halolang-validation',
    [string]$StackName = 'halolang-validation-api',
    [int]$Port = 8444,
    [string]$AdbPath = (Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'),
    [string]$DeviceSerial = ''
)
$ErrorActionPreference = 'Stop'
$region = 'ap-northeast-1'
$repositoryRoot = Resolve-Path (Join-Path $PSScriptRoot '..\..\..')
$localEnvironment = Join-Path $env:LOCALAPPDATA 'HaloLang\local-api\local-api-env.ps1'
if (-not (Test-Path $localEnvironment)) {
    throw 'ローカル HTTPS 証明書がありません。先に services/api/scripts/setup-local-https.ps1 を実行してください。'
}

$names = 'TLS_PFX_PATH', 'TLS_PFX_PASSWORD', 'QWEN_WORKSPACE', 'QWEN_API_KEY', 'OPENAI_API_KEY',
    'VALIDATION_SUBJECT', 'DEVICE_TOKEN_SECRET', 'QWEN_VALIDATION_PORT',
    'QWEN_VALIDATION_CONFIRM_REAL_AUDIO', 'QWEN_VALIDATION_LOG_PATH', 'CHAT_ENV', 'AI_PROVIDER_MODE', 'AWS_PROFILE'
try {
    . $localEnvironment
    $stack = aws cloudformation describe-stacks --stack-name $StackName --profile $AwsProfile --region $region --output json |
        ConvertFrom-Json
    if ($LASTEXITCODE -ne 0) { throw '検証スタックを取得できませんでした。' }
    $parameters = @{}
    foreach ($parameter in $stack.Stacks[0].Parameters) { $parameters[$parameter.ParameterKey] = $parameter.ParameterValue }
    if (-not $parameters['ValidationUnlimitedChatSubject']) { throw '検証ユーザーが設定されていません。' }

    $env:QWEN_WORKSPACE = $Workspace
    $env:VALIDATION_SUBJECT = $parameters['ValidationUnlimitedChatSubject']
    # 端末トークンは検証 API と同じ署名鍵で検証する。
    $env:DEVICE_TOKEN_SECRET = aws secretsmanager get-secret-value --secret-id $parameters['DeviceTokenSecretArn'] --query SecretString --output text --profile $AwsProfile --region $region
    if ($LASTEXITCODE -ne 0) { throw '端末トークンの署名鍵を取得できませんでした。' }
    $env:QWEN_API_KEY = aws secretsmanager get-secret-value --secret-id halolang-call-debugkey --query SecretString --output text --profile $AwsProfile --region $region
    if ($LASTEXITCODE -ne 0) { throw 'Qwen の検証用キーを取得できませんでした。' }
    $env:OPENAI_API_KEY = aws secretsmanager get-secret-value --secret-id $parameters['OpenAiSecretArn'] --query SecretString --output text --profile $AwsProfile --region $region
    if ($LASTEXITCODE -ne 0) { throw 'OpenAI の検証用キーを取得できませんでした。' }
    $env:QWEN_VALIDATION_PORT = "$Port"
    # このスクリプトの実行自体を、実音声を Qwen へ送る検証の明示確認とする（端末側でも同意を取得する）。
    $env:QWEN_VALIDATION_CONFIRM_REAL_AUDIO = 'yes'
    # 応答ごとの所要時間（数値のみ）を追記する。会話本文は記録しない。
    $env:QWEN_VALIDATION_LOG_PATH = Join-Path $env:LOCALAPPDATA 'HaloLang\local-api\qwen-validation-relay.log'
    $env:AWS_PROFILE = $AwsProfile

    if (Test-Path $AdbPath) {
        $adbArguments = @()
        if ($DeviceSerial) { $adbArguments += @('-s', $DeviceSerial) }
        & $AdbPath @adbArguments reverse "tcp:$Port" "tcp:$Port" | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'adb reverse を設定できませんでした。端末の接続を確認してください。' }
    }

    Push-Location $repositoryRoot
    try {
        npx tsx services/api/scripts/qwen-validation-relay.ts
    }
    finally {
        Pop-Location
    }
}
finally {
    foreach ($name in $names) { Remove-Item "Env:$name" -ErrorAction SilentlyContinue }
}
