# OffShare

Fast, **offline** file sharing between your phone and desktop over your local Wi-Fi.
No cloud, no accounts, no internet required. Your desktop hosts a small web app; your
phone opens it in the browser (or installs it as an app). Files stream directly over the LAN.

## Install on desktop (Windows)

**Easiest — the standalone app:**

1. Grab **`dist/OffShare.exe`** (self-contained; no Node install needed to run it).
2. Double-click it. A small window opens and the app launches in your browser automatically.
3. Received files are saved to an **`OffShare-Files`** folder next to the .exe.
4. Keep the window open while sharing; close it to stop. (Optional: drop a shortcut in your
   Startup folder — `Win+R` → `shell:startup` — to launch OffShare at login.)

**Build the .exe yourself** (needs Node.js, one-time):

```bash
npm install
npm run build:exe   # produces dist/OffShare.exe
```

**Or run from source** (developer mode):

```bash
npm install
npm start
```

Either way the console prints:

```
On this desktop:  http://localhost:3000
On your phone:    http://<your-lan-ip>:3000
```

## Install on your phone (Android)

1. Put the phone on the **same Wi-Fi** as the desktop (or use the phone's hotspot and
   connect the desktop to it).
2. On the desktop app, click the **device button (top-right)** to open **Connect a device** —
   it shows a **QR code** and the address, plus a live list of connected devices.
3. **Scan the QR** with the phone camera (or type `http://<lan-ip>:3000` into the phone browser).
4. In the phone browser, tap **⋮ / Share → Add to Home screen** — OffShare gets an app icon and
   opens fullscreen, just like a native app.

> **Why no Play Store APK?** OffShare runs as an installable web app (PWA). This is the right fit
> for offline LAN sharing — nothing to install from a store, and it works with no internet. A true
> native APK would require the Android build toolchain (Android Studio) or a cloud build service.

## Offline

OffShare never touches the internet. Everything runs on your local network, so it works on Wi-Fi
with no internet, on an isolated router, or on a phone hotspot. If the connection drops, the app
shows a **reconnecting** state (amber dot) and reconnects automatically.

### First-time Windows Firewall prompt

The first time a phone connects, Windows may ask to allow Node.js on **private networks** —
click **Allow**. (If you missed it: Windows Security → Firewall → Allow an app → enable
Node.js for Private networks.)

## Using it

- **Send files:** drag & drop anywhere (desktop) or tap **Choose files** (phone).
- **Send text:** switch the composer to the **Text** tab, type/paste, and send. Formatting
  (line breaks, indentation) is preserved exactly. `Ctrl/Cmd+Enter` sends.
- Everything lands in a shared space visible on **every** connected device, live.
- **Preview** images/videos in-app, **Copy** text snippets, **Download** files, **Delete** to remove.
- Filter by type (Images / Video / Audio / Docs / Text) and search by name or text content.
- Rename how your device appears in the **Connect a device** dialog.

## Where files are stored

By default: `./storage`. To keep large transfers off your C: drive, set an env var before
starting:

```bash
# Windows PowerShell
$env:OFFSHARE_DIR = "D:\OffShare"; npm start
```

## Change the port

```bash
$env:PORT = "4000"; npm start
```
