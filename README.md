# Sunberry Valley - WebGL Multiplayer Farming Game (ITD183 Lab 4)

A complete, self-contained **Stardew Valley-like 2D top-down multiplayer farming game** built for **Lab 4: In-Browser Graphics & Multiplayer Loop**.

* **Strict WebGL / WebGL2 Rendering:** Powered by **Phaser 3** configured explicitly with `type: Phaser.WEBGL` (no 2D Canvas fallback), complete with a custom **GLSL `DayNightPostFX` fragment shader**, WebGL additive lantern/firefly lighting, GPU particle emitters, console verification logs, and a live on-screen `Renderer: WebGL2` badge.
* **Real-Time Authoritative Multiplayer:** Powered by **Node.js**, **Express**, and **Socket.io**, multiple farmers share the same farm grid, see smooth 60 FPS interpolated movement, floating name tags, emotes, speech bubbles, crop growth stages, and shared farm Gold (`G`).
* **Zero External Assets:** Every tile, farmhouse, shipping bin, pond animation, farmer outfit/hat, tool icon, and 4-stage crop (`Parsnip`, `Strawberry`, `Starfruit`) is generated procedurally in code and uploaded directly to WebGL textures.

---

## Project Structure

```text
ITD183_Lab4/
├── package.json          # Dependencies (express, socket.io, phaser fallback) & scripts
├── server.js             # Authoritative Express + Socket.io server & 1Hz crop/clock loop
├── README.md             # Setup, LAN/ngrok multiplayer guide, controls, and demo checklist
└── public/
    ├── index.html        # Entry point loading Phaser 3 (CDN + offline fallback) & HUD/Lobby
    ├── style.css         # Cozy Stardew-inspired wood & parchment pixel-art UI styling
    └── game.js           # Phaser 3 WebGL scene, GLSL day/night shader, procedural pixel art
```

---

## Quick Start Guide

### 1. Install & Run Locally

**Node.js** (v18+) should be installed, then run:

```bash
npm install
npm start
```

Open **[http://localhost:3000](http://localhost:3000)** in your browser.

### 2. Testing Real-Time Multiplayer

* **Same Machine (Side-by-Side Windows):** Open `http://localhost:3000` in **two or more browser windows** side by side. Enter different farmer names, outfit colors, and hats to immediately watch live multiplayer synchronization.
* **Same Wi-Fi / LAN (Teammates on Separate Laptops):**
  1. Find the host computer's local IPv4 address (`ipconfig` on Windows or `ifconfig` / `ip a` on macOS/Linux, e.g., `192.168.1.25`).
  2. Have teammates open `http://192.168.1.25:3000` in their browsers.
* **Remote Teammates Over Internet (ngrok / Cloudflared):**
  ```bash
  npx ngrok http 3000
  ```
  Share the generated `https://....ngrok-free.app` URL with your team.

---

## Controls & Farming Loop

| Input | Action |
| :--- | :--- |
| **`W A S D`** or **Arrow Keys** | Move your farmer across Sunberry Farm |
| **`1`** (or click slot 1) | **Hoe** - Till meadow/plot grass into farmable soil |
| **`2`** (or click slot 2) | **Seed Packet** - Plant seeds on tilled soil |
| **`Q`** (or click seed chips) | Cycle seed variety: **Parsnip (25G)**, **Strawberry (40G)**, **Starfruit (60G)** |
| **`3`** (or click slot 3) | **Watering Can** - Water tilled soil (darkens tile & activates growth); click the **Pond** to refill |
| **`4`** (or click slot 4) | **Scythe** - Harvest stage-4 ripe crops (`+5G` to `+12G` instant bonus + adds crop to Basket) |
| **Left-Click Tile** or **`Space` / `E`** | Use active tool on targeted tile, refill at **Pond**, or deposit crops at **Shipping Bin** |
| **`5` `6` `7` `8`** (or click emotes) | Pop floating multiplayer emote bubbles (`👋`, `❤️`, `❗`, `⭐`) |
| **`Enter`** | Open in-game multiplayer chat (displays in log & floating speech bubble) |

### Crop Growth & Economy Timing
* Watered crops automatically advance through **4 visual stages** (`Seeds` → `Sprout` → `Leafy Bush` → `Ripe Crop`) every **11 seconds** (~33 seconds total from seed to harvest)
* Harvesting adds crops to your **Basket** (plus a small instant harvest bonus), and clicking the **Shipping Bin** (or clicking **Ship Crops** while standing next to it) sells your basket into **Shared Farm Gold (`G`)** for the whole team!

---
