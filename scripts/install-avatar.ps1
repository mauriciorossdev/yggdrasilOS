# Installs the latest Yggdrasil Avatar release on Windows (x64):
#
#   irm https://yggdrasil-os.dev/install-avatar.ps1 | iex
#
# Run it again to update. The installer isn't code signed, so running this means
# trusting this repository's releases. The sha256 check catches a broken or
# incomplete download, not a tampered release. The desktop app: scripts/install.ps1.
#
# Avatar releases are never marked "latest" (that is the desktop app's), so this
# asks the releases list for the newest app-avatar-v* one. GitHub gives each
# file's sha256 there.
#
# Overrides:
#   $env:YGG_RELEASES   the releases list (default the GitHub API)
#   $env:YGG_DOWNLOADS  where release files are (default the GitHub releases page)
#   $env:YGG_SILENT     1 = install without showing the setup wizard
#   $env:GITHUB_TOKEN   sent to the GitHub API if set. Without it GitHub allows 60
#                       requests an hour per address, which a shared network can use up.

# A script block, so nothing leaks into the caller's session and a download cut
# short doesn't parse. Errors are thrown: `exit` would close the user's window.
& {
    $ErrorActionPreference = 'Stop'
    # Windows PowerShell 5.1: the progress bar makes large downloads crawl, and TLS 1.2 may be off.
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

    if ($env:OS -ne 'Windows_NT') { throw 'This installer is for Windows. On macOS and Linux use install-avatar.sh.' }
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'Only 64-bit Windows is supported.' }
    if (Get-Process -Name 'yggdrasil-avatar' -ErrorAction SilentlyContinue) {
        throw 'Yggdrasil Avatar is open. Quit it and run this again.'
    }

    $releases = if ($env:YGG_RELEASES) { $env:YGG_RELEASES } else { 'https://api.github.com/repos/mauriciorossdev/yggdrasilOS/releases?per_page=100' }
    $downloads = if ($env:YGG_DOWNLOADS) { $env:YGG_DOWNLOADS } else { 'https://github.com/mauriciorossdev/yggdrasilOS/releases/download' }
    $temp = Join-Path ([IO.Path]::GetTempPath()) ('yggdrasil-avatar-install-' + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $temp | Out-Null
    try {
        $headers = @{}
        if ($env:GITHUB_TOKEN) { $headers.Authorization = "Bearer $env:GITHUB_TOKEN" }
        try { $response = Invoke-WebRequest -UseBasicParsing -Headers $headers -Uri $releases }
        catch { throw "Couldn't read the releases (GitHub limits requests per address; try again later, or set GITHUB_TOKEN). $_" }
        $list = $response.Content | ConvertFrom-Json

        # Newest published app-avatar-v* release that has the Windows installer.
        $found = $null
        foreach ($release in $list) {
            if ($release.draft -or $release.prerelease) { continue }
            if ($release.tag_name -cnotmatch '^app-avatar-v\d+\.\d+\.\d+$') { continue }
            $asset = $release.assets | Where-Object { $_.name -cmatch '^Yggdrasil-Avatar-Setup-[0-9.]+\.exe$' } | Select-Object -First 1
            if ($asset) { $found = @{ Tag = $release.tag_name; Name = $asset.name; Digest = $asset.digest }; break }
        }
        if (-not $found) { throw 'No Yggdrasil Avatar release has a Windows installer.' }
        if ($found.Digest -cmatch '^sha256:([0-9a-f]{64})$') { $sha = $Matches[1] } else { throw 'Unreadable hash in the release.' }
        $version = $found.Tag -replace '^app-avatar-v', ''

        $installer = Join-Path $temp $found.Name
        Write-Host "Downloading Yggdrasil Avatar $version..."
        Invoke-WebRequest -UseBasicParsing -Uri "$downloads/$($found.Tag)/$($found.Name)" -OutFile $installer

        $got = (Get-FileHash -Algorithm SHA256 -Path $installer).Hash.ToLowerInvariant()
        if ($got -cne $sha) { throw 'Hash mismatch; nothing was installed.' }

        Write-Host 'Running the installer...'
        $options = @{ FilePath = $installer; PassThru = $true }
        if ($env:YGG_SILENT -eq '1') { $options.ArgumentList = '/S' }
        $process = Start-Process @options
        # Not -Wait: it would also wait for the app if the wizard opens it.
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw "The installer ended with code $($process.ExitCode)." }
        Write-Host "Yggdrasil Avatar $version installed."
        Write-Host 'It needs Google Chrome for browser control, and the Yggdrasil desktop app to open projects by voice.'
    }
    finally {
        Remove-Item -Recurse -Force -Path $temp -ErrorAction SilentlyContinue
    }
}
