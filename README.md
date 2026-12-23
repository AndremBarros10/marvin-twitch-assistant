# MARVIN

**M**oderation, **A**lerts, **R**aids & **V**iewer **I**nteraction **N**avigator: a live assistant for Twitch streamers.

Runs on your PC while you stream. It moderates chat, runs commands and timed messages, and draws the alerts, chat box, goals, polls and scenes in OBS.

## Try it first

Install [Node.js](https://nodejs.org) (LTS, version 20 or newer). In this folder, run:

    npm install
    npm run demo

Open http://localhost:4747. Demo mode uses made-up chat and never contacts Twitch.

## Go live

1. Double-click `start.bat` on Windows, or run `npm start`. Keep the window open while you stream.
2. In the dashboard's Setup tab, connect Twitch. It walks you through creating a free Twitch app and approving a code.
3. In OBS, turn on Tools > WebSocket Server Settings > Enable WebSocket server, and enter its password in Setup.
4. Press **Set up OBS**. This adds three break scenes and puts the overlays on a new scene or on one you already have. Your existing scenes and sources aren't changed.
5. Press **Test** next to an alert in the Overlays tab. If you see it but viewers wouldn't hear it, check that OBS is capturing Desktop Audio.

## What moderation does

| Message | What happens |
| --- | --- |
| Slurs, scam adverts with a link | Timeout, plus a suggested ban for you to decide |
| Links not on your list, blocked words, repeats, floods, mass tagging | Deleted. The third within 10 minutes is a timeout |
| Watched words, scam phrases with no link | Kept off the stream overlay and sent to you. Still visible in Twitch chat until you decide |

It never bans by itself. You and your mods are exempt. Rules can't read context, so keep Twitch AutoMod on too.

## Chat commands

- Everyone: `!commands`, `!uptime`, and your own
- Mods: `!so name`, `!permit name`, `!cmd set name reply`, `!cmd del name`

## Good to know

- Moderation stops when this program or your PC is off.
- The bot talks as your own account.
- Polls, predictions and channel points need Twitch Affiliate or Partner.
- Settings and your Twitch login are stored in `data/`. Don't share that folder.
- The dashboard only accepts connections from this PC.

See [requirements and features](docs/REQUIREMENTS.md) for the full version 1 scope.

Run `npm test` after changing the code.
