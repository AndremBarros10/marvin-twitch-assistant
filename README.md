# MARVIN Twitch Assistant

**MARVIN is an assistant for Twitch streamers that runs on your own PC while you're live.** It keeps chat clean, answers viewers' commands, and gives you the on-screen extras popular streams have: alerts, a chat box, goals, polls and break screens.

The name stands for **M**oderation, **A**lerts, **R**aids & **V**iewer **I**nteraction **N**avigator.

![The MARVIN dashboard, with chat, messages waiting for a decision, recent actions and a running poll](docs/images/dashboard.png)

## Introduction

Streaming alone means playing, talking and watching chat at the same time. MARVIN takes over the chat-watching and the busywork, and you run everything from one page in your browser.

- **Moderates chat.** It removes spam, scams, slurs and unwanted links in English and Portuguese. When it isn't sure, it asks you. It never bans anyone by itself.
- **Talks to viewers.** It answers commands like `!uptime`, posts timed messages, and shouts out channels that raid you.
- **Shows what's happening.** Follows, subs, bits and raids appear on stream as alerts, along with live goals and poll results.
- **Sets up OBS for you.** One button adds the overlays and the Starting Soon, Be Right Back and Ending scenes.

It uses fixed rules rather than AI, so there are no usage costs. Your Twitch login stays on your PC.

![The overlays as they are laid out in OBS: goals, poll, alert, chat box, camera frame and latest events](docs/images/overlays.png)

*Both pictures use made-up demo data. In the second, a plain background stands in for your game.*

### How it works

    Twitch  <-->  MARVIN on your PC  <-->  OBS  -->  your stream
                        |
              dashboard in your browser

MARVIN listens to your channel through Twitch's official API. It checks each message, acts on it, and sends alerts and chat to the overlay pages that OBS shows on stream.

> **Status: version 1.3.0.** Version 1.0 worked on a real Twitch channel with OBS: login, commands, link removal, overlays, alerts with sound, and reconnecting to OBS were all checked by hand while offline. The new automatic scene switching, camera layout, personality and stream summaries still need that check. MARVIN hasn't been through a full live stream yet, and polls, predictions and channel points have only been tested against a simulated Twitch. Before your own first stream, go through the [first-stream checklist](docs/REQUIREMENTS.md#8-before-the-first-public-stream).

## What you need

- [Node.js](https://nodejs.org) 20 or newer (the LTS version is fine)
- [OBS Studio](https://obsproject.com) 28 or newer
- A Twitch account with two-factor authentication turned on

## Try it first

Download this repository with **Code > Download ZIP** and unzip it, or clone it. In its folder, run:

    npm install
    npm run demo

Open http://localhost:4747. Demo mode uses made-up chat and never contacts Twitch.

## Go live

1. Double-click `start.bat` on Windows, or run `npm start`. Keep the window open while you stream.
2. In the dashboard's Setup tab, connect Twitch. It walks you through creating a free Twitch app and approving a code.
3. In OBS, turn on Tools > WebSocket Server Settings > Enable WebSocket server, and enter its password in Setup.
4. Press **Set up OBS**. This adds three break scenes and puts the overlays on a new scene or on one you already have. Your existing scenes and sources aren't changed.
5. Press **Test** next to an alert in the Overlays tab. If you see it but viewers wouldn't hear it, check that OBS is capturing Desktop Audio.

## The dashboard at a glance

The bar at the top of every tab says the most important thing right now: a message waiting for you, a lost connection, or that nothing needs you. MARVIN's face changes with it. **Shield Mode** is always in that bar, for a raid or hate attack.

Banning takes two presses, and you can undo a ban or timeout from the message that follows or from the log. The page also fits a narrow OBS dock: add http://localhost:4747 under Docks > Custom Browser Docks.

## Scenes and camera

- **Automatic switching:** pressing Start Streaming in OBS opens on Starting Soon. When the countdown ends, MARVIN switches to your live scene, so **your camera goes on air by itself**. The bar at the top of the dashboard counts down to it, and in the Live tab you can add 2 minutes or stay where you are. Both switches can be turned off under Overlays > Scenes.
- **Camera:** in Overlays > Camera, choose a position, a size and your camera. The other overlays move out of the way.
- **After an update that changes the overlays:** restart MARVIN, then restart OBS so it loads the new pages. Then press **Overlays > Camera > Apply to OBS** once, which gives each overlay its new size and place. If you moved overlays by hand, this puts them back in MARVIN's layout.

## Bring in what you already have

At the bottom of the **Setup** tab, MARVIN can look for things you already use. Looking changes nothing; you choose what to use from the list.

- **Overlays in OBS:** keep your own alerts, chat box or goals, for example from StreamElements or Streamlabs. MARVIN hides his version on your live scene and leaves yours as it is. If yours isn't on that scene, he adds it there in the same place and size. The Starting Soon and Be Right Back scenes keep MARVIN's alerts.
- **Blocked words on Twitch:** copies them into MARVIN's own list, so they are also kept out of the messages shown in alerts. This needs one extra Twitch permission. Temporary words, and words with a `*` in the middle, are left out.
- **Channel point rewards on Twitch:** let MARVIN show an alert or switch scene for rewards you made yourself. Only Twitch can refund those.

It doesn't import commands, timers or designs from other bots. StreamElements and Streamlabs overlay addresses contain private keys, so MARVIN never shows, logs or saves them.

## Personality

MARVIN is dry, a little tired, and on your side. He reacts to subs, gifts, bits and raids, answers viewers who type `!marvin` or start a message with "Marvin", and can appear on stream as a small character. The lines are written in advance in English and Portuguese, not made by AI. His own remarks are signed `[MARVIN]`, because they're posted from your account, and he never comments on moderated messages.

Choose how talkative he is, his language, or turn him off under **Commands > Personality**.

## Regulars and stream summaries

- **While you're live:** chat marks each person's first message as "first time here", "came back" or "regular" (3 or more streams). **Just arrived** lists the same people, newest first, with how many streams they've joined.
- **After you end:** the **Streams** tab keeps a summary of each stream: viewers, chatters, followers, subs, bits, raids and moderation. **Copy summary** leaves the moderation part out.
- **Regulars by name:** with personality set to Chatty, MARVIN greets regulars in chat and says how many streams they've joined.

MARVIN starts counting from this version, only while you're live, and only people who chat. Names, message counts and the text of moderated messages are saved in `data/history.json` on your PC. He drops people from his viewer list after a year away, and you can make him forget anyone in the Streams tab. Old summaries keep names until you do.

## What moderation does

| Message | What happens |
| --- | --- |
| Slurs, scam adverts with a link | Timeout, plus a suggested ban for you to decide |
| Links not on your list, blocked words, repeats, floods, mass tagging | Deleted. The third within 10 minutes is a timeout |
| Watched words, offers to buy or sell viewers with no link | Kept off the stream overlay and sent to you. Still visible in Twitch chat until you decide |

It never bans by itself. You and your mods are exempt. Rules can't read context, so keep Twitch AutoMod on too.

## Chat commands

- Everyone: `!commands`, `!uptime`, `!marvin`, and your own
- Mods: `!so name`, `!permit name`, `!cmd set name reply`, `!cmd del name`

## Good to know

- Moderation stops when this program or your PC is off.
- The bot talks as your own account.
- Polls and predictions need Twitch Affiliate or Partner. Channel point rewards may too.
- Settings, stream history and your Twitch login are stored in `data/`. Don't share that folder.
- The dashboard only accepts connections from this PC.

See [requirements and features](docs/REQUIREMENTS.md) for the full version 1 scope.

Run `npm test` after changing the code. The browser tests are skipped unless Playwright is installed; `test/browser.test.js` says how.
