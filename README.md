# BT Biplanes — Serverless P2P & 4x HD Open-Source Web Edition

An open-source, multi-platform HTML5 & serverless WebRTC peer-to-peer recreation of **Bluetooth Biplanes** (*BT Biplanes*), the BAFTA-winning **2004 J2ME mobile arcade classic** originally developed by **Morpheme Ltd.**

Playable across desktop and mobile browsers with **zero backend infrastructure**—static files host directly on GitHub Pages while player discovery and real-time dogfighting run peer-to-peer over encrypted WebRTC DataChannels.

---

## Highlights

- **Authentic 2004 Morpheme Gameplay & Physics:** Direct port of the fixed-point (`<< 6`) 20 Hz flight model, 16-angle climb/dive momentum, low-speed stall drops, horizontal screen wrap-around, 3-hit smoke & fire damage, bouncing explosion sparks, drifting Zeppelin scoreboard, cloud cover, and all 4 original AI opponent profiles (*Arno*, *Hans*, *FiFi*, *STINKOR*) with speech-bubble taunts.
- **Bail Out, Parachute & Barn Rescue:** Eject from a burning plane, pop and steer your parachute (watch out—rivals can shoot out your canopy or score +2 points mid-air!), and sprint back into the central barn for a fresh biplane.
- **4x xBR HD Pixel-Art Upscaling + Retro Toggle:** Pre-upscaled 4x xBR edge-directed sprites (`1024×832` internal high-DPI canvas with smooth 60/120 FPS sub-pixel motion interpolation) for crisp visuals on modern Retina/4K/mobile displays, plus an instant **Original 2004 Pixel** toggle and **Full Sky (256×208)** vs **Classic Nokia Follow-Cam (128×128)** toggle.
- **100% Zero-Backend Serverless P2P Multiplayer:**
  - **Open Sky Discovery Lobby:** Uses decentralized public **Nostr relays** and **WebTorrent trackers** via [Trystero](https://github.com/dmotz/trystero) as a serverless bulletin board so players can broadcast open public matches and discover opponents without any custom backend server.
  - **Direct Friend Room Codes & Invite Links:** Share a 6-character code or `?room=CODE` URL to jump straight into a direct WebRTC 1v1 dogfight.
- **Cross-Platform Controls:** Keyboard (1P & 2P Local Hotseat), responsive multi-touch mobile arcade pads, and HTML5 Gamepad support.

---

## Credits & Attribution

- **Original Game (2004):** *Bluetooth Biplanes* was created and published by **Morpheme Ltd.** (Morpheme Wireless, London, UK — co-founded by Matt Spall), winner of the **2005 BAFTA Award for Best Mobile Game**. All original game design, characters, dialogue, artwork, and melodies are credited to Morpheme Ltd.
- **Community Preservation Research:** Special thanks to [`TheRealPinkie/BT_Biplanes_src`](https://github.com/TheRealPinkie/BT_Biplanes_src) and [`regular-dev/biplanes-revival`](https://github.com/regular-dev/biplanes-revival) (`regular-dev`, `xion`, `punchingdig`, `DvaMishkiLapa`) for documenting and keeping this classic alive.
- **License:** Source code in this repository is free and open-source software under the **GNU General Public License v3.0 (`GPL-3.0-or-later`)**. Extracted original 2004 visual/MIDI assets remain the property of their respective rightsholders and are included strictly for free, non-commercial historical preservation.

---

## Local Development

```bash
npm install
npm run dev
```

Build static bundle for GitHub Pages or any static host:

```bash
npm run build
```

Re-extract assets from an original `btbiplanes.jar` and regenerate 4x xBR HD sprites:

```bash
python3 tools/extract_jar.py /path/to/btbiplanes.jar public/assets
python3 tools/upscale_assets.py
```
