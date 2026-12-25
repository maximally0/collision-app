# Install Collision

The browser, installed web app and native apps keep their libraries on **this device**. A new browser profile or a different origin starts with its own library. Export your collection before changing devices, clearing browser data or uninstalling. Opening the same web origin in an installed web app can share its existing browser storage.

## Get the right build

Open [Collision releases](https://github.com/maximally0/collision-app/releases) and select the release you want. The names below use version 1.0.0. Every native package includes the compiled reader and local processing assets. Pick one installer per machine.

| Platform | File | Installation |
| --- | --- | --- |
| Windows, Intel or AMD | `Collision-1.0.0-windows-x64.exe` | Run the setup wizard, choose a destination and launch Collision from Start. |
| Windows, Snapdragon or other ARM64 | `Collision-1.0.0-windows-arm64.exe` | Use the ARM64 installer. Check **Settings → System → About → System type** if uncertain. |
| Windows, managed x64 installations | `Collision-1.0.0-windows-x64.msi` | Use Windows Installer or your organization's software delivery system. Use either the MSI or EXE for a given installation. |
| Mac, Apple Silicon | `Collision-1.0.0-macos-arm64.dmg` | Open the disk image and drag Collision into Applications. Eject the image and open the copy in Applications. |
| Mac, Intel | `Collision-1.0.0-macos-x64.dmg` | Follow the same steps. The Apple menu's **About This Mac** shows the chip or processor. |
| Debian and Ubuntu, x64 | `Collision-1.0.0-linux-x64.deb` | Open with your package installer or use the apt command below. |
| Fedora and other RPM-based distributions, x64 | `Collision-1.0.0-linux-x64.rpm` | Open with your package installer or use dnf. |
| Linux portable, x64 | `Collision-1.0.0-linux-x64.AppImage` | Mark the file executable and launch it as your regular user. |

**Signing status.** The standard Windows installers have no publisher certificate. Windows may show an unknown-publisher warning. The application inside each disk image has a local ad-hoc signature. It lacks an Apple Developer ID signature and notarization. [Gatekeeper](https://support.apple.com/en-us/102445) may decline to open it. Linux packages are distributed with checksums and no distribution signing key. If your policy requires signed software, use the web app or ask an administrator to review a build from source. Leave system security settings enabled.

## Check a download

Download `SHA256SUMS.txt` alongside your selected package from the same release. The digest helps detect a damaged or mismatched file. A digest hosted beside an artifact does not independently verify its publisher.

In PowerShell from the download folder run

```powershell
$file = 'Collision-1.0.0-windows-x64.exe'
$rows = @(Get-Content -LiteralPath .\SHA256SUMS.txt | Where-Object { $_.EndsWith("  $file") })
if ($rows.Count -ne 1) { throw 'Missing or ambiguous checksum' }
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash -ne $rows[0].Split(' ')[0]) { throw 'Checksum mismatch' }
Write-Output 'Checksum verified'
```

On macOS use `shasum -a 256 Collision-1.0.0-macos-arm64.dmg`. On Linux use `sha256sum Collision-1.0.0-linux-x64.deb`. Substitute the exact file you chose, then compare its digest with the corresponding line in the release manifest. Stop if it differs.

## Linux installation commands

Choose the one package type for your system. Run from the directory containing the verified file.

**Debian or Ubuntu**

```sh
sudo apt install ./Collision-1.0.0-linux-x64.deb
```

**Fedora**

```sh
sudo dnf install ./Collision-1.0.0-linux-x64.rpm
```

**Portable AppImage**

```sh
chmod +x ./Collision-1.0.0-linux-x64.AppImage
./Collision-1.0.0-linux-x64.AppImage
```

If your system reports a FUSE error, see the [AppImage project’s distribution-specific guidance](https://docs.appimage.org/user-guide/troubleshooting/fuse.html). Some enterprise and Linux security policies limit Chromium's sandbox or executable mounts. Try the distribution package or web app. Avoid running the reader as root.

## Install from a browser

1. Visit the reader at `/app/` on the public site, your HTTPS server, or [localhost](http://localhost:8080/app/) when [self-hosting](SELF_HOSTING.md).
2. Look for the install icon in the browser address bar or the browser’s install command. On iPhone or iPad, use the share menu and choose **Add to Home Screen**. The precise label depends on the browser and OS.
3. Keep the first session online while the app shell initializes. Load a document and try the voices and tools you plan to use on a trip. Check availability with a short offline trial before disconnecting for an extended period.
4. To remove it, use the platform's app removal or browser's installed apps controls. Clearing site data removes local progress and files.

## Updates, backups and removal

The desktop app makes no background update requests. Download a later release from the same project, verify it and close the old version before replacing it. Back up first and use the same installer family. For a portable AppImage, replace the file. Remove DEB or RPM installations through the package manager. For Windows use **Installed apps**, and for macOS remove the application from Applications.

Uninstalling the executable can leave the local profile on disk. Use Collision's data controls for deletion. The usual Electron data locations are `%APPDATA%\Collision` on Windows, `~/Library/Application Support/Collision` on macOS and `$XDG_CONFIG_HOME/Collision` or `~/.config/Collision` on Linux. Browser, installed web app and Docker-served data live in the browser profile instead. Keep exports and any encryption passphrases safe.
