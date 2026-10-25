# Packaging & Code Signing

This document describes how to build installable packages for Clipper and how to sign them.

## Local installer build

Build a production installer for the current platform:

```bash
cd Clipper
npm ci
npm run build:installer
```

Output locations:

- Windows: `src-tauri/target/release/bundle/nsis/*.exe` and `src-tauri/target/release/bundle/msi/*.msi`
- macOS: `src-tauri/target/release/bundle/macos/*.app` and `.dmg`
- Linux: `src-tauri/target/release/bundle/appimage/*.AppImage`, `.deb`, `.rpm`

A debug build (faster, no signing) is available with `npm run build:installer:debug`.

## Windows code signing

Clipper is configured to sign Windows installers and binaries during the Tauri bundle step.
The sign script lives at `scripts/sign-windows.ps1` and is invoked by
`bundle.windows.signCommand` in `src-tauri/tauri.conf.json`.

### With a PFX certificate (CI / local)

Set these environment variables before running `npm run build:installer`:

| Variable | Description |
| :--- | :--- |
| `WINDOWS_CERTIFICATE` | Base64-encoded `.pfx` certificate |
| `WINDOWS_CERTIFICATE_PASSWORD` | PFX password |
| `WINDOWS_TIMESTAMP_URL` | Optional RFC 3161 timestamp server (default: `http://timestamp.digicert.com`) |
| `WINDOWS_SIGNTOOL_PATH` | Optional full path to `signtool.exe` (auto-detected if omitted) |

If the variables are absent, signing is skipped and an unsigned installer is produced.

### With a certificate thumbprint

If you already have a code-signing certificate installed in the Windows certificate store:

1. Open `src-tauri/tauri.conf.json`.
2. Set `bundle.windows.certificateThumbprint` to the certificate thumbprint.
3. Leave `bundle.windows.signCommand` as `null` to let Tauri use the store certificate.

### Local PowerShell signing

You can also sign a file directly:

```powershell
$env:WINDOWS_CERTIFICATE = [Convert]::ToBase64String([IO.File]::ReadAllBytes("C:\path\to\cert.pfx"))
$env:WINDOWS_CERTIFICATE_PASSWORD = "password"
.\scripts\sign-windows.ps1 -Path "src-tauri\target\release\bundle\nsis\clipper_0.1.0_x64-setup.exe"
```

## macOS code signing

For distribution outside the App Store:

1. Obtain an Apple Developer ID Application certificate.
2. Install the certificate in your macOS keychain.
3. Set `bundle.macOS.signingIdentity` in `src-tauri/tauri.conf.json` to the certificate name.

For App Store distribution you also need entitlements, provisioning profiles, and notarization.

## GitHub Actions release workflow

`.github/workflows/release.yml` builds a Windows installer on every version tag (`v*`) or manual workflow dispatch.

1. Push a tag: `git tag v0.2.0 && git push origin v0.2.0`
2. The workflow builds the installer, optionally signs it, and creates a draft GitHub release.
3. The release assets are uploaded automatically.

### Required repository secrets

- `GITHUB_TOKEN` — provided automatically by GitHub Actions.
- `WINDOWS_CERTIFICATE` — optional; Base64 PFX for Windows signing.
- `WINDOWS_CERTIFICATE_PASSWORD` — optional; password for the PFX.

If the certificate secrets are omitted, the workflow produces an unsigned installer.

## Updater

The Tauri updater is configured in `src-tauri/tauri.conf.json` under `plugins.updater` but is currently inactive.
To enable self-updates:

1. Generate an updater key pair.
2. Set `plugins.updater.active` to `true`.
3. Provide `plugins.updater.pubkey` and the private key during build.
4. Host the update manifest JSON on a static endpoint and add the URL to `endpoints`.
