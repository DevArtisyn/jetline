# Jetline

A fast-paced single-player 2D twin-stick jetpack arena shooter built with **Phaser 4**, **TypeScript**, and **Vite**, featuring 11 original weapons, physics-simulated grenade trajectories, and AI bot free-for-all combat.

---

## Gameplay Video

[![Watch Jetline Gameplay Video](docs/screenshots/combat-skyreach.png)](https://drive.google.com/file/d/1g9fiD-Tes7Hagw_3U5lQe1S4-1chX-NR/view?usp=sharing)

- **Watch full gameplay recording on Google Drive:** [Screen Recording — Jetline Gameplay (`1g9fiD-Tes7Hagw_3U5lQe1S4-1chX-NR`)](https://drive.google.com/file/d/1g9fiD-Tes7Hagw_3U5lQe1S4-1chX-NR/view?usp=sharing)

---

## Screenshots

| Starter Loadout & Difficulty Menu | Jetpack Flight & Combat on Skyreach Ridge |
| :---: | :---: |
| ![Loadout Menu](docs/screenshots/loadout-menu.png) | ![Combat on Skyreach Ridge](docs/screenshots/combat-skyreach.png) |

| Grenade Trajectory Preview & Charge Bar |
| :---: |
| ![Grenade Trajectory Preview](docs/screenshots/grenade-trajectory.png) |

---

## Features

- **Twin-Stick 2D Jetpack Combat:** Smooth horizontal running, jumping, crouching, airborne jetpack thrusting, and full 360° cursor/touchpad aiming simultaneously.
- **Skyreach Ridge Arena (64 × 30 tiles):** Multi-level floating islands, cave underside, hanging center pillar with one-way ledges, rising staircase ridge, and stone bunker/hut structures loaded via Tiled JSON with procedural fallback art.
- **11 Original Weapons:** Primary, secondary, silenced, burst-fire, explosive rocket launcher (`Boomtube`), scoped sniper (`Longshot`), and `Cleaver` melee strike — all defined in [src/data/weapons.json](src/data/weapons.json).
- **Direction-Only Aiming, Range & Recoil:** Fixed per-weapon bullet ranges, dynamic movement/airborne spread cones clamped to 45°, recoil kick, body pushback, and hit-flash damage with 2× headshots.
- **Physics-Matched Grenade Aiming Mode:** Hold **Right Click** (non-scoped guns) or **G** (any weapon) to charge throw velocity and preview the live bouncing path and 90 px explosion radius (turning red when self-damage is in range).
- **5 AI Bots (3 Difficulty Tiers):** Bots share the exact same physics, fuel, ammo, spread, and grenade simulation rules as the player (`Easy`, `Normal`, `Hard`), seeking pickups, reacting to gunfire sound radius (except silenced `Hush`), and navigating waypoints.
- **Data-Driven Configuration:** All tuning values live in JSON files (`config.json`, `weapons.json`, `avatars.json`, `difficulty.json`).

---

## Controls

| Input | Action |
| :--- | :--- |
| `A` / `D` | Move left / right |
| `Space` | Jump (and thrust while airborne) |
| `W` | Jetpack thrust upward |
| `S` / `Ctrl` | Crouch |
| Mouse / Touchpad | Aim 360° |
| `Left Click` | Fire active weapon |
| `Right Click` | Zoom scope (`Longshot`) **or** aim/release grenade (non-scoped guns) |
| `G` | Aim grenade (any weapon; release to throw) |
| `Esc` / `R` *(while aiming grenade)* | Cancel grenade throw without spending a grenade |
| `R` | Reload active weapon |
| `Q` | Swap Primary / Secondary weapon |
| `F` | Melee strike (`Cleaver`) |
| `1` / `2` / `3` / `Enter` | Select starter weapon and deploy from menu |

### Debug Keys

| Key | Overlay / Tool |
| :--- | :--- |
| `F1` | Live Physics & Jetpack Tuning Panel |
| `F2` | Map Grid, Spawns, Pickups & Waypoints |
| `F3` | Waypoint Reachability Verification |
| `F4` | Tile & Actor Hitboxes / Headboxes |
| `F5` | Active Weapon Range Ring |
| `F6` | Live Spread Cones for All Actors |
| `F8` | Real Grenade Flight Trail vs Preview Overlay |
| `V` | Live 30 × 64 ASCII Collision Spec Diff |

---

## Weapon Roster

| Weapon | Class | Damage | Rate (/s) | Mag / Reserve | Range (px) | Notes |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| **Plinker** | Secondary | 10 | 4.0 | 12 / ∞ | 380 | Reliable starter pistol |
| **Hush** | Secondary | 14 | 3.0 | 10 / 40 | 520 | Silenced; does not alert bot hearing |
| **Thumper** | Primary | 28 | 1.5 | 6 / 24 | 480 | Heavy high-impact carbine (starter option) |
| **Rattler** | Primary | 7 | 12.0 | 40 / 160 | 300 | High-ROF SMG (starter option) |
| **Stinger** | Primary | 9 | 9.0 | 32 / 128 | 360 | Balanced tactical SMG (starter option) |
| **Hornet** | Primary | 7 | 11.0 | 60 / 180 | 320 | High-capacity suppressive spray |
| **Bruiser** | Primary | 16 | 7.0 | 30 / 120 | 520 | Mid-range assault rifle |
| **Trio** | Primary | 14 | 2.5 | 30 / 120 | 560 | 3-round fanned burst rifle |
| **Boomtube** | Primary | 90 | 0.6 | 3 / 9 | 650 | Rocket launcher (`110 px` splash, self-damage) |
| **Longshot** | Primary | 70 | 0.7 | 5 / 20 | 1100 | `1.6×` scope zoom on Right Click, `2×` headshot |
| **Cleaver** | Melee | 100 | — | — | 36 | `90°` front arc swing (`0.6 s` cooldown) |

---

## Project Structure

```text
├── assets/placeholder/   # Tiled map JSON, tileset PNG, background & aiming SVGs
├── docs/screenshots/     # README gameplay screenshots
├── src/
│   ├── ai/               # BotController (FSM, waypoint traversal, grenade sampling)
│   ├── data/             # JSON configs + TypeScript loaders & procedural weapon/avatar art
│   ├── entities/         # Shared Actor class (player, dummy, bots) & layered Avatar visuals
│   ├── maps/             # SkyreachMap Tiled loader & ASCII grid verification
│   ├── scenes/           # BootScene, GameScene, HudScene
│   └── systems/          # Input, Weapon, Damage, Spawn, Pickup, Grenade physics & test runners
├── index.html
├── package.json
└── tsconfig.json
```

---

## Running Locally

Requires **Node.js**.

```powershell
# Install dependencies
npm install

# Start Vite development server
npm run dev

# Typecheck & build for production
npm run build

# Preview production build
npm run preview
```
