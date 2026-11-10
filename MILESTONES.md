# newbonk — milestones & context

> For humans and agents: read this at the start of a session. Update when something ships or plans change.

## Goal

Minecraft Bedrock **AFK bot** (Nethernet BDS) → later **VPS / SaaS** for friends; future **Relay** for packet debug (movement, interact, **player skin**).

## Server (Laughtale)

| Item | Value |
|------|--------|
| Address | `axolotl.skyes.id:19214` (panel may also use `laughtale.my.id`) |
| BDS | **1.26.60** (protocol **2225**) |
| Transport | **`nethernet`** (not RakNet — RakNet ping will fail) |
| Auth | **`online-mode=true`** (Xbox login required) |
| Metadata | `GET http://host:port/v1/join` → JSON version/MOTD |
| Idle kick | `player-idle-timeout=30` (minutes) |

## Done

- [x] **M0** — AFK bot via `bedrock-protocol` (`index.js`, `.env`, reconnect)
- [x] **Nethernet HTTP signalling** — `POST /v1/join/{networkId}` + SDP; identity `idp.domain=auth.minecraft.org` (error 37 if wrong)
- [x] **Multi-account cache** — `AUTH_PROFILE` → `data/profiles/<name>/`; `USERNAME` = prismarine cache key
- [x] **Deploy** — Docker on `ssh bonk` (`/root/newbonk`, `network_mode: host`); `npm run deploy:bonk`
- [x] Local `.env` loading in `scripts/ping.js` via `lib/load-env.js`
- [x] **M1 — Local BDS player simulation (1.26.61)** — damage, knockback, gravity, server corrections; not a floating immortal AFK ghost
  - **`lib/client-ready.js`** — `serverbound_loading_screen` (1+2), `interact`, early `set_local_player_as_initialized` on `start_game` (required for combat on 1.26+)
  - **`lib/world-sync.js`** — `player_auth_input` + `tick_sync`; apply `set_entity_motion` + `correct_player_move_prediction`
  - **`autoInitPlayer: true`** — bedrock-protocol only emits **`spawn`** when this is true; without **`spawn`**, auth input never started (silent “no movement” bug)
  - **`resolveBedrockVersion`** — 1.26.61 → library **1.26.60** (protocol 2225)
  - Local test: `HOST=127.0.0.1` `PORT=19132`, `PACKET_DEBUG=1` to see corrections
- [x] **Essentials** — auto respawn (`lib/auto-respawn.js`), chat log (`lib/chat-log.js`), graceful Ctrl+C leave (`lib/shutdown.js`)
- [x] **Skins (settled for now)** — capture `player_skin` → `data/skins/captured/`; `npm run skin:pick` / `skin:use` → login JWT in `data/skins/<profile>.json`. **Most reliable:** pick skin **before** `npm start`. **While online:** `!skin <key>` or `skin:pick` sends wardrobe `player_skin`, persists active file, then **soft reconnect** (`SKIN_LIVE_SOFT_RECONNECT`, **5s** re-login via `SKIN_LIVE_RECONNECT_MS` — faster reconnect often shows **Steve**). Some captures still **invisible or Steve** (BDS trust / `profile_hash` / persona hybrid); works on real client ≠ guaranteed on bot. No true dressing-room live swap without reconnect on this stack yet.
- [x] **Dashboard** — Solid + Material Web panel (`web-next/`, SSE `/api/events`): status, player map, seed biome map (cubiomes-bedrock, surface y=63), chat. Habbo labels. Glyph name-marks from the server pack (middle 16px of each cell, drawn at 2×, transparent sides trimmed). Minecraft `§` colors.
- [x] **Resource packs** — chunk download on 1.26.60 (`content_identity_version`, status string `downloading` / `downloadingfinished` / `resourcepackstackfinished`). Saved under `data/resource-packs/`. **Cache:** same id+version zip is reused; only a new pack is downloaded.
- [x] **Chat** — JSON `rawtext`, vanilla `en_US.lang` (`data/lang/en_US.lang`, fetched from the MCBVanilla pack), dashboard composer. A line is chat; a line starting with `/` is `command_request` with `version: "latest"` (the string `52` makes 1.26 close the connection).
- [x] **Dashboard chat log** — `data/dashboard-chat.json` keeps the last 100 lines across reconnects. Connection lines (connecting, joined, spawned, kicked, closed, reconnect) are gray rows in that same log.
- [x] **Trade sniff relay** — `npm run trade:sniff` (`scripts/trade-sniff.js`). Used to capture the real client's resource-pack handshake. Not a general debug proxy yet.

## In progress / ops

- [ ] Run stable AFK on bonk (watch reconnect + 30m idle). Image is up as `newbonk-bot`. Phone panel is https://mop.yotbu.my.id/ (port 8787 stays on the machine; the domain proxies to it).
- [ ] Document which `AUTH_PROFILE` is active in `.env` on server vs local

## Backlog

- [x] **Farm tally** — Status card counts mobs whose health hits 0 (or `death_animation`) in view, once per `unique_id`, split by type. Saved in `data/farm-stats.json`.
- [x] **Session line** — Status shows how long this spawn has been online, and the last disconnect (`data/dashboard-session.json`). A kick is kept when the socket close follows it.
- [x] **Chunk cache** — this server sends `level_chunk` without blocks (`sub_chunk_count` 0), so the bot asks for each section. The top block of every column is saved under `data/chunks/<seed>/` and drawn on the map over the seed biome. Colors are flat swatches from the block name, not game textures. A restart shows the saved copy before the new sections arrive.
- [x] **Web control** — one Node process keeps the dashboard up. Start / Stop / Restart live in `data/control.json`. Stop disconnects and does not reconnect. A crash or SIGTERM still exits the panel with the process.
- [x] **Shown name** — header, map pin, and self row use the Xbox `displayName` after login (`data/account.json`), not the `USERNAME` cache key.
- [x] **Self on the player list** — online bot is the first row, tagged you. The map keeps the single facing pin.
- [x] **Chat master** — Commands card and a Set master button. Saved in `data/settings.json` (overrides `MASTER` and `COMMAND_PREFIX`). Match is gamertag, Xbox id, or the name-tag badge learned from `add_player` / `set_entity_data`. A player who has never entered simulation distance saves the gamertag and Xbox id only; the badge is filled the first time they come close. This server's chat has no gamertag and no Xbox id, so the badge is what matches. Prefix defaults to `!`.
- [ ] **Master badge picker** — later, not needed now. A dashboard page of stored unique chat nametags, so a badge can be pointed at directly. The current Set master button is enough.
- [ ] **Phone notice** — later. Checking the website on the phone is enough for now. A sticky ongoing Android notification needs a small native foreground service, not a native rewrite of this dashboard; tapping it would open the web panel. Web Push can send an ordinary dismissible ping with no app, and Android may delay or drop it.
- [ ] **Farm rate** — kills per minute and a reset on the farm card. Later.
- [ ] **Panel stays up if the bot process dies** — Docker `unless-stopped` brings both back, but while Node is down the phone cannot press Start. A parent that only serves the dashboard, with the bot as a child, would fix that.
- [ ] **Quiet command replies** — a master command is answered in public chat (`<yotbuafk> -w …`). Whisper the master, or show the reply only on the dashboard.
- [ ] **Home anchor** — save the farm spot and add a command to walk back. Knockback and movement corrections drift the bot off the glass.
- [ ] **Look through glass** — the map draws the roof (`tinted_glass` over the farm). A switch skips glass and shows the first solid block under it.
- [ ] **Loot glance** — folded into **Full inventory** below.
- [ ] **Safe deploy** — `scripts/deploy-docker.sh` rsyncs with `--delete` over `data/` and `.env`. That can wipe the VPS data dir and switch the Xbox account (`yotbu` cache key vs `sayaafkjuga`). Exclude `data/` from delete, and do not replace `.env` unless asked.
- [ ] **Blob cache** — the disk map is instant, but every join still re-requests every section. Turn on Bedrock blob cache only after a real-client capture. A wrong `client_cache_status` kicks the bot.
- [ ] **Chat file** — done as SQLite (`data/dashboard-chat.sqlite`). Each line is one insert. The old JSON is imported once and renamed `.imported`. The open tab keeps the latest 100 lines and loads older pages when you scroll up.

### Hands, look, and the world

The panel can already say, walk by chat command, and draw a flat roof. This set is the bot using its hands and the phone showing that world.

- [ ] **1. Full inventory** — the whole inventory on the dashboard, not a one-line loot count. Icons come from the server resource pack the bot already downloaded (item atlas). Where a texture cannot be mapped, fall back to an automated snapshot from a real client. Replaces the short loot glance.
- [ ] **2. Dashboard movement** — walk, stop, yaw, and the saved home spot from the panel, not only from chat (`-w` and the home anchor). Hold-to-move matches a finger on the phone.
- [x] **3. Real UI framework** — Solid + TypeScript + Material Web in `web-next/` (served at `/`). The HTTP and SSE API stay.
- [ ] **4. Follow master** — path to the master and stop when they stop. The disk map is only the top block, so a walk needs the loaded sections and must not cut through the farm glass.
- [ ] **5. Hold to mine** — keep the break action held on the block the bot is looking at, for mining AFK. Needs the crosshair on that block, and a pick in the hotbar, before the hold starts.
- [ ] **6. Trade reroller** — open a villager, show the offers, and reroll when they are wrong. `scripts/trade-sniff.js` already watched the real client's trade packets. The bot still has to send the use and the job-site break itself.
- [ ] **7. Tap the bed** — interact with a saved bed when night starts or when the sleep vote chat appears (`sleeping in a bed`).
- [ ] **8. 3D world** — a view of the cached sections, not a second physics client. Flat colors first. Pack textures only from the pack already on disk. The top-down map and the glass switch stay for the phone.
- [ ] **9. Idle yaw and crouch** — a slow look and a crouch so the bot is not a statue, and so the 30 minute idle kick does not land. Stops the moment the master walks, mines, or follows. This is the anti-AFK nudge.
- [ ] **10. Aim** — set yaw and pitch from the dashboard, or by tapping a block on the map. Mining, the bed, and a villager all need the crosshair on a target.
- [ ] **11. Point and go** — tap the map to walk there. Same pathfinding as follow, with no player to chase. The home anchor is the saved version of this point.
- [ ] **12. Hotbar and use** — choose the held slot, then eat, place, or use. Mining holds a pick. A trade or a bed holds an empty hand.
- [ ] **13. Container window** — a chest or villager GUI drawn on the dashboard once the server opens it. Inventory icons and the trade list both come through this.
- [ ] **14. Safe blocks** — pathfinding and mining skip glass, the farm roof, and chests unless that action named them.
- [ ] **15. Walk home after death** — auto-respawn already fires. After the spawn, walk back to the home anchor.
- [ ] **16. Arm swing** — a short swing between the idle yaw and crouch, so a hit or a tap is visible to people standing next to the bot.

- [ ] **M2** — Friends beta (manual billing, shared VPS)
- [ ] **M3–M5** — SaaS (multi-tenant workers, Stripe, dashboard) — see original effort estimate in chat
- [ ] **Relay / debug proxy** — generalise `scripts/trade-sniff.js`; still hard on **Nethernet** upstream; skin = `player_skin` / cache / server `disable-custom-skins`
- [ ] **Anti-AFK nudge** — done as **Idle yaw and crouch** above. Laughtale `player-idle-timeout` is 30 minutes. The sway stops when the master has told the bot to walk, mine, or follow.
- [ ] Second concurrent bot (compose service per profile)

## Key paths

| Path | Purpose |
|------|---------|
| `index.js` | Bot entry |
| `lib/http-nethernet-signalling.js` | BDS HTTP WebRTC join |
| `lib/client-ready.js` | Loading screen + player initialized handshake |
| `lib/world-sync.js` | Movement / damage sync (`player_auth_input`) |
| `lib/auto-respawn.js` | Death → delayed respawn packets |
| `lib/chat-log.js` | Chat text, colors, vanilla `en_US.lang` |
| `lib/chat-send.js` | Dashboard say + `command_request` |
| `lib/dashboard-state.js` | Session snapshot, players, chunks, persistent chat |
| `lib/dashboard-server.js` | Dashboard HTTP / SSE, `/api/control`, `/api/settings` |
| `lib/bot-control.js` | Desired run/stop (`data/control.json`) and saved gamertag |
| `lib/bot-settings.js` | Chat master, prefix, Xbox id, name-tag badge (`data/settings.json`) |
| `lib/farm-tally.js` | Mob deaths by type (`data/farm-stats.json`) |
| `lib/chunk-store.js` | Top-down chunk cache (`data/chunks/<seed>/`) |
| `lib/resource-pack-download.js` | Pack download + cache |
| `lib/glyph-pack.js` | Glyph sheets for the web chat |
| `web-next/` | Dashboard UI (Vite + Solid; `npm run build:web`) |
| `data/dashboard-chat.sqlite` | Every chat line. The panel shows the latest 100 and loads older on scroll. |
| `data/lang/en_US.lang` | Vanilla language (cached download) |
| `data/resource-packs/` | Cached server packs |
| `lib/shutdown.js` | SIGINT/SIGTERM graceful disconnect |
| `lib/resolve-version.js` | Patch → minecraft-data version |
| `lib/fetch-server-info.js` | `GET /v1/join` |
| `lib/profiles-folder.js` | `AUTH_PROFILE` / `PROFILES_FOLDER` |
| `lib/skin-catalog.js`, `lib/skin-broadcast.js`, `lib/skin-hot-swap.js` | Captures, active skin, live swap + soft reconnect |
| `data/skins/captured/*.skin.json` | Wire-format captures (prefer over `.login.json` alone) |
| `docker-compose.yml` | `env_file: .env`, volume `./data` |
| `scripts/deploy-docker.sh` | rsync + compose on `bonk` |

## Commands

```bash
npm run ping          # /v1/join + legacy RakNet probe
npm start             # local bot
npm run skin:list     # captured skins
npm run skin:pick     # set active skin (+ live swap if bot running)
npm run deploy:bonk   # sync + docker on bonk
ssh bonk 'cd /root/newbonk && docker compose logs -f --tail=50'
```

## Pitfalls (don’t re-learn)

1. **`transport=nethernet`** → do not expect RakNet ping; set `TRANSPORT=nethernet`.
2. **`timeout N npm start`** kills the bot after N seconds (tests only).
3. **`USERNAME`** is cache label; in-game name = Microsoft account used at device-code login.
4. Agent **`timeout`** on live server disconnects players — use bare `npm start` / Docker for real AFK.
5. **`autoInitPlayer: false`** + custom init → **`spawn` never fires** → no `player_auth_input` (damage can work; body stays still).
6. **`server_id_conflict`** — same Xbox account connected twice (bot + real client); bot skips auto-reconnect by default.
7. **`WATCHDOG_MS`** — stale session reconnect; touches on tick_sync, heartbeat, movement, chat, death.
8. **`[pkt] health → 0`** is often another entity on the farm, not the bot. The bot's own death still goes through auto-respawn. The dashboard tally uses that same signal, keyed by `unique_id`.
9. **Spawn fallback** — `play_status` spawn can arrive well after `start_game` (packs, loading). Do not warn at 3s. The fallback starts `player_auth_input` only if spawn is still missing after 30s.
10. **`command_request` version** on 1.26 must be the string `latest`. `52` closes the connection.
11. **Resource pack ids** in the download request are `content_identity_version`, not `uuid_version`. Status string is `downloading`, then `downloadingfinished`, then `resourcepackstackfinished`.

## Changelog

| Date | Note |
|------|------|
| 2026-11-03 | Initial Nethernet bot, Docker deploy to bonk, AUTH_PROFILE folders |
| 2026-11-04 | **M1** — Full player sim on local 1.26.61 BDS (client-ready + auth input + spawn fix) |
| 2026-11-04 | **Skins** — capture + pick + soft reconnect workflow documented; live swap without reconnect deferred |
| 2026-11-09 | **Dashboard** — status, map, seed biomes, chat, Habbo, glyph sheets from the live server pack |
| 2026-11-10 | **Packs + chat** — chunk download and cache, vanilla lang, `§` colors, say/`/command`, persistent dashboard chat with connection lines |
| 2026-11-10 | **Farm tally + session** — mob deaths by type on Status, online time and last disconnect. Spawn warning waits 30s |
| 2026-11-10 | **Real map** — cached chunk columns drawn over the seed biome. Flat block colors, not textures |
| 2026-11-10 | **Panel control, gamertag, self row, chat master** — Start/Stop while the dashboard stays up, Xbox display name, bot listed as you, master + prefix. Badge comes from the name tag. Later: badge picker, phone notice, farm rate, panel that survives a dead bot process |
| 2026-11-10 | **bonk** — this build is running in Docker (`newbonk-bot`). Account cache is `sayaafkjuga`. Old remote `.env` had cache key `yotbu` and no dashboard. Remote `data/` was updated without deleting files that exist only there. Panel: https://mop.yotbu.my.id/ |
| 2026-11-10 | **Backlog extended** — quiet command replies, home anchor, glass-roof map, loot glance, safe deploy, blob cache, chat-file cap. Anti-AFK note names the 30 minute idle kick. |
| 2026-11-10 | **Hands and world** — inventory with pack icons, dashboard movement, Material Web rewrite, follow, hold-to-mine, villager reroll, bed tap, 3D sections, idle yaw and crouch. Plus aim, point-and-go, hotbar use, container window, safe blocks, walk home after death, arm swing. |
