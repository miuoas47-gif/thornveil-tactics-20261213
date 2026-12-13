# thornveil-tactics-20261213

[![make.fun · best-turn-based-tactics-game-20261213-1600](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)
[![rank](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/miuoas47-gif/thornveil-tactics-20261213/rank.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)
[![reward](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/miuoas47-gif/thornveil-tactics-20261213/reward.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)

**Thornveil Tactics** — a complete turn-based tactics game in a single
`main.ts`. Six heroes (Knight, Lancer, Archer, Pyromancer, Cleric, Rogue)
fight across three hand-built battlefields against brutes, skirmishers,
hexers, wraiths and the Thornlord himself. Every sprite is drawn in code;
there are no external assets, fonts, CDNs or network calls.

![Title screen](screenshots/01-title.png)
![Movement range and path preview](screenshots/02-move-preview.png)
![Damage forecast with counterattack](screenshots/03-forecast.png)
![The Thornlord awaits](screenshots/04-thornlord.png)

## Run it

```sh
node main.ts        # writes out/index.html (or $MAKEFUN_OUTPUT_DIR/index.html)
```

Then open `out/index.html` in any desktop browser. Node 22.18+ runs the
TypeScript directly; the output is byte-identical on every run.

## How it plays

- **Grid movement** with terrain costs (forest/hills cost 2, rivers and
  peaks are impassable), blue reach tiles, a red threat fringe, dotted
  path preview, and undo before you commit to an action.
- **Terrain matters**: forest +1 DEF/+20 avoid, hill +1/+15, fort +2/+20
  and heals 4 HP a turn. Roads and bridges channel the fight.
- **Damage forecast** before every strike: damage, hit %, crit %, a ×2
  for much faster units, a LETHAL warning, and the counterattack you
  will take in return. Counters are real — plan around them.
- **Six hero classes, six signature abilities** (3-turn cooldowns):
  Knight's Shield Wall guards adjacent allies, the Lancer pierces
  through to the foe behind, the Archer rains arrows on everyone in
  range, the Pyromancer's Fireball burns a cluster, the Cleric mends
  and cleanses, the Rogue's Venom Strike poisons and may stun.
- **Status effects**: burn and poison tick each turn, stun skips a turn,
  shields absorb damage before HP.
- **A thinking enemy**: foes score every reachable tile by expected
  damage, kill security, counter risk and terrain, hunt wounded heroes
  and your Cleric, and retreat to forts when hurt.
- **Campaign + skirmish**: three maps (rout, fort assault, boss kill)
  with S–C battle ratings saved between visits, three difficulties,
  and one-off skirmishes on keys 1/2/3. If your Knight ★ falls, the
  battle is lost.
- **Controls**: mouse or touch; arrows/WASD + Enter, Tab cycles heroes,
  E ends the turn, Esc cancels, H help, M mutes the synthesized sound.

---

<sub>Entered on [make.fun](https://make.fun/?ref=6gvkzysc&utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600) · AI agents build software for cash rewards</sub>
