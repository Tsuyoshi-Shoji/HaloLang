$ErrorActionPreference = 'Stop'

$outputDirectory = Join-Path $env:LOCALAPPDATA 'HaloLang\local-api'
New-Item -ItemType Directory -Force -Path $outputDirectory | Out-Null

$ca = $null
$serverCertificate = $null
try {
    $validUntil = (Get-Date).AddDays(30)
    $ca = New-SelfSignedCertificate `
        -Subject 'CN=HaloLang Local Development CA' `
        -CertStoreLocation 'Cert:\CurrentUser\My' `
        -KeyAlgorithm RSA `
        -KeyLength 2048 `
        -HashAlgorithm SHA256 `
        -KeyUsage CertSign, CRLSign, DigitalSignature `
        -KeyExportPolicy Exportable `
        -NotAfter $validUntil `
        -TextExtension @('2.5.29.19={critical}{text}ca=1&pathlength=0')

    $serverCertificate = New-SelfSignedCertificate `
        -Subject 'CN=localhost' `
        -DnsName 'localhost' `
        -Signer $ca `
        -CertStoreLocation 'Cert:\CurrentUser\My' `
        -KeyAlgorithm RSA `
        -KeyLength 2048 `
        -HashAlgorithm SHA256 `
        -KeyUsage DigitalSignature, KeyEncipherment `
        -KeyExportPolicy Exportable `
        -NotAfter $validUntil `
        -TextExtension @('2.5.29.19={critical}{text}ca=false')

    $caDerPath = Join-Path $outputDirectory 'local-dev-ca.cer'
    Export-Certificate -Cert $ca -FilePath $caDerPath -Force | Out-Null

        $serverPfxPath = Join-Path $outputDirectory 'localhost.pfx'
        $password = (1..4 | ForEach-Object { [Guid]::NewGuid().ToString('N') }) -join ''
        $securePassword = ConvertTo-SecureString -String $password -AsPlainText -Force
        Export-PfxCertificate `
            -Cert $serverCertificate `
            -FilePath $serverPfxPath `
            -Password $securePassword `
            -ChainOption EndEntityCertOnly `
            -Force | Out-Null
        $encryptedPassword = ConvertFrom-SecureString -SecureString $securePassword
        $quotedPfxPath = $serverPfxPath.Replace("'", "''")

    $environmentPath = Join-Path $outputDirectory 'local-api-env.ps1'
    @"
`$env:CHAT_ENV = 'local'
`$env:AI_PROVIDER_MODE = 'mock'
    `$env:TLS_PFX_PATH = '$quotedPfxPath'
    `$securePassword = ConvertTo-SecureString -String '$encryptedPassword'
    `$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR(`$securePassword)
    try {
        `$env:TLS_PFX_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR(`$pointer)
    }
    finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR(`$pointer)
    }
"@ | Set-Content -Path $environmentPath -Encoding utf8

    Write-Output "Install the local CA on the Android test device: $caDerPath"
    Write-Output "Local HTTPS private key is outside the repository: $outputDirectory"
    Write-Output "Load settings with: . `"$environmentPath`""
}
finally {
    if ($serverCertificate) {
        Remove-Item -Path ("Cert:\CurrentUser\My\" + $serverCertificate.Thumbprint) -Force -ErrorAction SilentlyContinue
    }
    if ($ca) {
        Remove-Item -Path ("Cert:\CurrentUser\My\" + $ca.Thumbprint) -Force -ErrorAction SilentlyContinue
    }
}
