# FRONTLINES

OpenFront-inspired real-time territorial strategy on a pixelated Earth map.
100% client-side (HTML5 Canvas + vanilla ES modules). Multiplayer is peer-to-peer (WebRTC via PeerJS): the host's browser runs the simulation and friends join with a short invite code.

## Files
| File | Purpose |
|---|---|
| `index.html` / `style.css` | Menu, lobby, HUD shell, pixel styling |
| `main.js` | Game engine, pixel renderer, lobby flow, host/client sync |
| `earthMap.js` | Earth polygons -> tile grid, terrain, nations, water pathfinding |
| `lobbySettings.js` | OG lobby options (modes, bots, modifiers, toggles) |
| `economy.js` | Population, gold, price ladders, industry networks, alliances check |
| `buildings.js` | Building defs, placement, upgrades (HP scaling) |
| `combat.js` | Attacks, God-Mode annex, artillery, diplomacy, bot AI |
| `groundUnits.js` | Tanks, trains, trade ships, transports, warships |
| `airUnits.js` | Trade planes, paratroopers, bombers |
| `weapons.js` | Atom / Hydrogen / Doomsday bombs, SAM logic |
| `networkP2P.js` | PeerJS invite codes + sync helpers |
| `ui.js` | HUD, radial menu, build bar, input, cheat listener |

## Run locally
ES modules need http (not file://):
`python3 -m http.server 8000` then open http://localhost:8000

## Deploy free
**GitHub Pages:** create a repo -> upload all files to the root -> Settings > Pages > Deploy from branch `main` / root -> URL: `https://<user>.github.io/<repo>/` (name the repo e.g. `frontlines`).
**Netlify Drop:** drag the project folder onto https://app.netlify.com/drop -> Site settings > Change site name -> `https://frontlines.netlify.app` (if free).

## Controls
Left-click attack / select - Right-click or Ctrl+click radial menu - Drag pan - Wheel zoom - 1-9 build - 0 warship - B/H/X bombs - P paradrop - T boat - Q/E attack % - U upgrade - Esc cancel.
Tanks/bombers: select factory/airport -> AIM -> click-drag a path on the map.
