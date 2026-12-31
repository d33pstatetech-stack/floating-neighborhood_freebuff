# Rootborne

A browser strategy game about a neighborhood that tore free of the ground, strapped itself to a zeppelin, and now drifts between rival floating blocks. Close in, fire cannons, grapple a rival, send a boarding party across, and tow the conquered block home as a new district.

Built with [Three.js](https://threejs.org/) and [Vite](https://vite.dev/).

## Install and run locally

You need Node.js 20.19 or newer (or 22.12 or newer) and npm. Vite 7 needs this version.

```bash
npm install
npm run dev
```

Then open <http://localhost:3000>. The dev server uses port 3000 on all network interfaces.

You need a browser with WebGL 2. WebGPU is optional and only used by the experimental `webgpuPipeline` flag.

## Build

```bash
npm run build     # writes the production files to dist/
npm run preview   # serves dist/ at http://localhost:3000
```

## Controls

The in-game manual ("How to play") lists the same controls. On touch screens, an on-screen pad, Climb/Drop buttons and zone buttons replace the keys.

| Action | Input |
| --- | --- |
| Fly the island | `W` `A` `S` `D` or arrow keys |
| Climb / drop | Hold `Space` / hold `Shift` |
| Look around | Drag with mouse or finger |
| Zoom | Scroll wheel or pinch |
| Broadside (fire cannons) | `F` or click the rival block |
| Fire balloon / war zeppelin | `1` / `2` |
| Grapple (34 m or closer) | `R` |
| Board (once alongside) | `B` |
| Pick a landing zone (boarding deploy) | `1`, `2`, `3`, a glowing marker, or a zone button |
| Grapeshot (during a clash or raid) | `F` |
| Patch hull / rebuild ground / recruit crew | `C` / `V` / `X` |
| Mute sound | `M` |
| Pause, or close a window | `P` or `Esc` |
| Start from the title screen | `Enter` |
| Graphics flags panel | `` ` `` (backquote) |

While the boarding panel asks for a landing zone, keys `1`, `2` and `3` pick the zone. In other moments they send the fire balloon and the war zeppelin.

## Graphics debug flags

Press `` ` `` to open the **Graphics flags** panel. Each flag turns on one visual upgrade. With all flags off, the game shows the original look. The panel needs WebGL 2. **Reset all** turns every flag off.

The game saves the flags in the browser (`localStorage`, key `rootborne-gfx-v1`), so they come back after a page reload.

| Phase | Flag | Id | Effect |
| --- | --- | --- | --- |
| A | Sun alignment | `sunAlign` | Match the sun light to the sun disc in the sky. |
| A | Sky environment | `pmremEnv` | Image-based light from the sky dome (PMREM). |
| A | Cloud deck | `cloudDeck` | Scrolling cloud layer below the islands. |
| A | Blue aerial fog | `aerialFog` | Cool blue distance haze. |
| B | Triplanar rock | `triplanarRock` | Blend the rock texture on all three axes, so steep faces do not stretch. |
| B | PBR texture slots | `pbrSlots` | Load optional texture maps from `public/pbr/`; keep the old procedural maps when files are missing. |
| B | Parallax windows | `parallaxWindows` | Room depth behind lit and dark window panes. |
| B | Swaying trees | `swayTrees` | Wind sway and see-through leaf canopies. |
| C | WebGPU pipeline (experimental) | `webgpuPipeline` | New render pipeline: half-resolution ambient occlusion (GTAO), HDR bloom, soft depth of field and split-tone ACES tone mapping. Phase B shader patches pause while it is on. |
| C | Cable thickness clamp | `cableClamp` | Keep thin rigging cables at least about 1 px wide at a distance. |

Notes:

- `webgpuPipeline` uses WebGPU when the browser offers it. If WebGPU is missing, or the GPU device is lost, the game switches to a WebGL 2 fallback and keeps the same effects.
- `pbrSlots` reads file names like `rock_albedo.jpg`, `rock_normal.jpg` and `rock_roughness.jpg` from `public/pbr/`. See [public/pbr/README.md](public/pbr/README.md) for the slot list.
