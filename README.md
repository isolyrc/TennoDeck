# Tenno Deck

A free Warframe companion for Windows. World state, market prices, rivens, relics and your inventory in one window, with no ads and no Overwolf.

![World State in Tenno Deck](docs/images/world-state.png)

## Download

Get the latest version from [Releases](https://github.com/isolyrc/TennoDeck/releases/latest):

- **TennoDeck-Setup** installs it, and can update itself later.
- **TennoDeck-Portable** runs without installing. You update it by downloading the new one.

Needs 64-bit Windows 10 or 11. The app isn't code-signed, so Windows may show "Windows protected your PC" the first time. Choose *More info*, then *Run anyway*, if you trust it. The full source is here if you'd rather build it yourself.

## What it does

- **What now?:** the best relic you own for the fissures open right now, sets one more part would finish, complete sets to sell towards your platinum goal, and what's about to run out.
- **World State:** cycles, fissures, bounties, arbitration, Baro, Archon Hunt, Steel Path and more, with live timers. Hide or reorder any section, tick off a weekly checklist, and get told when a Steel Path Void Cascade starts.
- **Market:** sign in to warframe.market to list items, edit orders and have them updated after you trade in game. Look up prices, track things you bought to resell, and follow a platinum goal.
- **Inventory:** what your parts, mods and arcanes sell for, what's safe to sell, which sets are almost complete, and which mods turn Endo into the most platinum.
- **Rivens:** every roll graded, similar listings priced, and a suggestion to sell, reroll, hold or transmute. Search auctions and get alerts for new ones under your price.
- **Relics:** what each relic you own is worth on average, intact or radiant, alone or in a radshare.
- **Notes:** keep your WTB and WTS messages, shopping lists or anything else, copy them in one click, and save them as .txt or .md.
- **Overlays:** platinum and ducats over the relic reward screen, and grades over the riven cycling screen. They need Borderless or Windowed mode.
- **Whisper alerts:** a sound and a notification when someone messages you in game.
- **Three themes:** Classic, Midnight (nearly black) and Light.

![Rivens with grades and suggestions, using made-up example rivens](docs/images/rivens.png)

![The Light theme](docs/images/light.png)

## Is it safe to use?

Digital Extremes doesn't approve tools like this one, so nobody can promise it is safe under Warframe's terms. This is what it does, so you can decide:

- **Reading your inventory from the game is off until you turn it on.** When it's on, Tenno Deck finds the inventory Warframe has already downloaded in the game's memory and copies it to your PC. It only reads. It never writes to the game and never plays for you.
- You can skip that and import a file, or AlecaFrame's saved inventory if you have it.
- It reads the game's log file and debug messages for your name, whispers, trades and screens opening, and captures your screen for the two overlays.
- Your inventory, settings, notes and trade history stay on your PC, in `%APPDATA%\tenno-deck-b`. There is no Tenno Deck server and no tracking.
- Your warframe.market password goes straight to warframe.market and is never saved. The session it sends back is stored encrypted by Windows.

It connects to warframe.market (prices, listings, pictures), warframestat.us and browse.wf (world state), Digital Extremes' public world state file when warframestat.us is down, and GitHub (updates).

## Build it yourself

You need [Node.js](https://nodejs.org) 22 or newer.

```
npm install
npm run app
```

| Command | What it does |
| --- | --- |
| `npm run app` | Build, then open the desktop app |
| `npm run dev` | Browser version with live reload (no overlays or game reading) |
| `npm run dist` | Build the installer and portable version into `release/` |
| `npm run data` | Refresh item and node data after a game update (update `@wfcd/items` and `warframe-worldstate-data` first) |

A release needs `latest.yml`, the Setup `.exe`, its `.blockmap` and the portable `.exe`, uploaded with their names unchanged, or in-app updates won't find it.

## Credits and license

Made by **isolyrc**, with help from [Claude](https://claude.com/claude-code) by Anthropic.

[MIT License](LICENSE). Tenno Deck builds on work by [WFHelper](https://github.com/WFHelper/wfhelper), the [Warframe Community Developers](https://github.com/WFCD), [warframe-public-export-plus](https://github.com/calamity-inc/warframe-public-export-plus), [browse.wf](https://browse.wf) and [warframe.market](https://warframe.market). Details are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

A fan-made app, not made or endorsed by Digital Extremes. Warframe is their trademark.
