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

## In progress / ops

- [ ] Run stable AFK on bonk (watch reconnect + 30m idle)
- [ ] Document which `AUTH_PROFILE` is active in `.env` on server vs local

## Backlog

- [ ] **M2** — Friends beta (manual billing, shared VPS)
- [ ] **M3–M5** — SaaS (multi-tenant workers, Stripe, dashboard) — see original effort estimate in chat
- [ ] **Relay / debug proxy** — `bedrock-protocol` `Relay`; hard on **Nethernet** upstream; skin = `player_skin` / cache / server `disable-custom-skins`
- [ ] Anti-AFK nudge if server/plugins require it
- [ ] Second concurrent bot (compose service per profile)

## Key paths

| Path | Purpose |
|------|---------|
| `index.js` | Bot entry |
| `lib/http-nethernet-signalling.js` | BDS HTTP WebRTC join |
| `lib/client-ready.js` | Loading screen + player initialized handshake |
| `lib/world-sync.js` | Movement / damage sync (`player_auth_input`) |
| `lib/auto-respawn.js` | Death → delayed respawn packets |
| `lib/chat-log.js` | Console (+ optional file) chat logging |
| `lib/shutdown.js` | SIGINT/SIGTERM graceful disconnect |
| `lib/resolve-version.js` | Patch → minecraft-data version |
| `lib/fetch-server-info.js` | `GET /v1/join` |
| `lib/profiles-folder.js` | `AUTH_PROFILE` / `PROFILES_FOLDER` |
| `docker-compose.yml` | `env_file: .env`, volume `./data` |
| `scripts/deploy-docker.sh` | rsync + compose on `bonk` |

## Commands

```bash
npm run ping          # /v1/join + legacy RakNet probe
npm start             # local bot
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

## Changelog

| Date | Note |
|------|------|
| 2026-11-03 | Initial Nethernet bot, Docker deploy to bonk, AUTH_PROFILE folders |
| 2026-11-04 | **M1** — Full player sim on local 1.26.61 BDS (client-ready + auth input + spawn fix) |
