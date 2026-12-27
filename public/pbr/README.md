# PBR texture slots

The "PBR texture slots" debug flag looks for optional texture files in this folder.
Missing files are normal: the game keeps its procedural map.

For each slot, add these files (`.jpg` or `.png`):

- `<slot>_albedo` — color map (required for the slot to load)
- `<slot>_normal` — normal map (optional)
- `<slot>_roughness` — roughness map (optional)

Slots: `rock`, `siding`, `shingle`, `concrete`, `wood`, `brick`, `asphalt`, `ground`.

Example:

- `rock_albedo.jpg`
- `rock_normal.jpg`
- `rock_roughness.jpg`
