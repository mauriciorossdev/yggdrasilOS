# Installs the latest Yggdrasil release on Windows (x64):
#
#   irm https://yggdrasil.mross.dev/install.ps1 | iex
#
# Run it again to update. The installer isn't code signed, so running this means
# trusting this repository's releases. The sha512 check catches a broken or
# incomplete download, not a tampered release.
#
# Overrides:
#   $env:YGG_FEED    release files (default the latest GitHub release)
#   $env:YGG_SILENT  1 = install without showing the setup wizard

# A script block, so nothing leaks into the caller's session and a download cut
# short doesn't parse. Errors are thrown: `exit` would close the user's window.
& {
    $ErrorActionPreference = 'Stop'
    # Windows PowerShell 5.1: the progress bar makes large downloads crawl, and TLS 1.2 may be off.
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    if ($env:OS -ne 'Windows_NT') { throw 'This installer is for Windows. On macOS and Linux use install.sh.' }
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'Only 64-bit Windows is supported.' }
    if (Get-Process -Name 'yggdrasil-desktop' -ErrorAction SilentlyContinue) {
        throw 'Yggdrasil is open. Quit it and run this again.'
    }

    $feed = if ($env:YGG_FEED) { $env:YGG_FEED } else { 'https://github.com/mauriciorossdev/yggdrasilOS/releases/latest/download' }
    $temp = Join-Path ([IO.Path]::GetTempPath()) ('yggdrasil-install-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $temp | Out-Null
    try {
        $manifest = Join-Path $temp 'latest.yml'
        Invoke-WebRequest -UseBasicParsing -Uri "$feed/latest.yml" -OutFile $manifest
        $yml = Get-Content -Raw -Path $manifest

        if ($yml -notmatch '(?m)^version:\s*(\d+\.\d+\.\d+)\s*$') { throw 'Unreadable version in latest.yml.' }
        $version = $Matches[1]
        if ($yml -notmatch '(?m)^\s*-\s*url:\s*([A-Za-z0-9._-]+\.exe)\s*\r?\n\s*sha512:\s*(\S+)') {
            throw 'latest.yml has no installer and hash.'
        }
        $file = $Matches[1]
        $sha = $Matches[2]

        $installer = Join-Path $temp $file
        Write-Host "Downloading Yggdrasil $version..."
        Invoke-WebRequest -UseBasicParsing -Uri "$feed/$file" -OutFile $installer

        $stream = [IO.File]::OpenRead($installer)
        try { $got = [Convert]::ToBase64String([Security.Cryptography.SHA512]::Create().ComputeHash($stream)) }
        finally { $stream.Dispose() }
        if ($got -cne $sha) { throw 'Hash mismatch; nothing was installed.' }

        Write-Host 'Running the installer...'
        $options = @{ FilePath = $installer; PassThru = $true }
        if ($env:YGG_SILENT -eq '1') { $options.ArgumentList = '/S' }
        $process = Start-Process @options
        # Not -Wait: it would also wait for the app if the wizard opens it.
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw "The installer ended with code $($process.ExitCode)." }
        Write-Host "Yggdrasil $version installed."
    }
    finally {
        Remove-Item -Recurse -Force -Path $temp -ErrorAction SilentlyContinue
    }
}
