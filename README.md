# MAGNUM OPUS

Build wands from 64 runes and survive five waves with three attempts. Play in the Observatory, Citadel and Grottoes. Each realm has its own gravity and terrain on a 1,920 × 1,080 map. Later battles begin on distant ledges or underground.

## Running locally

Install Bun, then run these commands from the project directory.

```sh
bun install
bun run build
bun run start
```

Open [the game](http://localhost:8080/). The development server watches TypeScript files. For static hosting, copy index.html, both CSS files, dist/ and img/*.webp.

For an offline copy, run `bun run portable` and open `dist/Magnum-Opus.html` in your browser. The file includes the game, artwork and styles.

## First run

Click a floating rune in the shop to buy it. Click its lock to reserve it through rerolls and new rounds. The bottom row offers new wands, extra slots and a reroll. The upper right realm selector also resets the range. Starting a battle restores the realm and refills mana.

Press **Tab** to assemble a wand. Drag runes into blank slots or onto another rune to swap. Esc cancels a drag. Between fights, the gold **+** at the end of a wand buys one slot on that wand. Slots five and six cost 40 gold each. Subsequent slots cost 60 each. Debug mode keeps these prices visible and lets you buy without spending gold. Try **Impact trigger → Bullet → Upside down** on the nearest practice target, then press **V** to see how gravity changes. You can edit during combat while time is paused. Buy, sell and import between waves.

Operators modify the next action, wrapping around the end of the wand. Empty slots are skipped. Superposition fires two actions together. Impact trigger releases the second on contact or expiry. Each pair allows one payload with its own modifiers. A cast waits for enough mana. Groups above your maximum are crossed out and skipped.

After each of the first four wins, pick one of three perks. Avoid damage to earn three stars and bonus gold. A death costs one attempt and restarts the same wave with your equipment.

| Default input | Action |
| --- | --- |
| A / D, hold W | Walk, fly |
| Mouse, hold left button | Aim, cast |
| Tab | Open or close inventory |
| Wheel or 1 / 2 / 3 | Cycle or select wands |
| V | Inspect fields, vectors and materials |
| R | Restore the practice range |
| Esc | Pause or go back |
| Backquote | Toggle debug mode |
| F / Shift + F | Cycle debug fields forward / backward |
| P, period | Freeze debug simulation, step once |

Settings lets you switch between Russian and English and reassign keys and mouse buttons. In debug mode, the V tooltip names the selected field. Choose **None** for normal sprites and scenery or **Hitboxes** to see collision boxes and enemy paths. Debug mode also shows the casting queue, grants free shopping and lets you add runes from the inventory. The spell library groups runes by school. Sort each school by name, mana cost or rarity. Debug runs and imported builds are excluded from local scores.

## Simulation

At 50 ticks per second the simulation updates a grid of 4 px cells with a 24 px damping margin. The initial layouts are deterministic. Cohesion creates stone, pressure can form temporary barriers, and water changes phase. Heat and stress erode terrain. Nearby mass changes acceleration. Local gravity, wind and metric influence movement and transport. Paired gates connect bodies, shots and fields in distant patches of the grid.

Rain seed creates flowing water. It spreads over ledges, drains through excavated openings and rises in connected basins. Wind and local gravity steer the current, which carries heat and pushes bodies. Freezing plugs a channel until it thaws.

Metric lenses show a tight cyan grid in slow space and a wider gold grid in fast space. Long mile slows movement to 30% at its center. Fold space doubles speed along its corridor. Reciprocal starts at half speed in ordinary space and inverts an existing lens. Fire across the edge to see shots bend toward slower space.

See [the artwork manifest](img/art.md) for the backgrounds, sprite sheets and UI assets.

## Checks

```sh
bun run typecheck
bun run build
bun src/selftest.ts
bun src/spelltest.ts
bun src/combinationtest.ts
bun src/realmstest.ts
bun src/liquidtest.ts
```
