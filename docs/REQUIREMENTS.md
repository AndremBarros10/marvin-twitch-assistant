# MARVIN Twitch Assistant: requirements and features

| | |
| --- | --- |
| Version | 1.3.0 |
| Date | 2026-12-23 |
| Status | Version 1.0 was checked by hand on a real channel with OBS while offline (2026-12-23). The 1.1 to 1.3 changes are tested automatically but not yet on a real channel. Of these, only 1.1 was also tried in OBS. The redesigned dashboard and overlays are tested automatically and were checked in a browser, not yet in OBS. Not yet used for a full live stream. |

## 1. Purpose

MARVIN (**M**oderation, **A**lerts, **R**aids & **V**iewer **I**nteraction **N**avigator) is a live assistant for Twitch streamers. It runs on the streamer's PC during a live stream. It moderates chat, answers commands, and provides the on-screen components viewers expect: alerts, chat box, goals, polls and break scenes. The streamer controls it from one dashboard.

## 2. Users

| User | What they need |
| --- | --- |
| Streamer | Set it up once, then stream without watching chat for spam. Make the final call on bans. |
| Moderators | Manage commands, permit links and give shoutouts from Twitch chat. |
| Viewers | Use commands, and see their support acknowledged on stream. |

## 3. Product decisions

| Decision | Choice for version 1 |
| --- | --- |
| Streaming software | OBS Studio |
| Moderation method | Rules only. No AI and no usage cost. |
| Moderation authority | Acts on clear cases. Unclear cases and every ban go to the streamer. |
| Bot identity | Posts as the streamer's own account. |
| Where it runs | On the streamer's PC. No hosted service. |

## 4. Functional requirements

Everything in this section is in version 1.3. The **Checked** column says how each item was tested:

- **Test**: automated test, with Twitch and, where needed, OBS simulated. ALR-4 and NFR-5 run in a real browser
- **OBS**: run against OBS Studio 30.0.2
- **Demo**: exercised in a browser in demo mode
- **Channel**: checked by the streamer on a real Twitch channel and OBS, while offline

### 4.1 Moderation

| ID | Requirement | Checked |
| --- | --- | --- |
| MOD-1 | Time out slurs, including disguised spellings, and suggest a ban. | Test |
| MOD-2 | Time out scam and viewer-bot adverts that contain a link, and suggest a ban. Send offers to buy or sell viewers or followers without a link to review. Covers English and Portuguese. | Test |
| MOD-3 | Delete links to sites that are not on the allowed list. | Test and channel |
| MOD-4 | Delete messages containing words the streamer has blocked. | Test |
| MOD-5 | Delete repeated messages and message floods. | Test |
| MOD-6 | Delete messages that tag too many people or use layout-breaking text. Optionally, delete messages that are mostly capitals. | Test |
| MOD-7 | Time out a viewer on the third deleted message within 10 minutes. The number is adjustable. | Test |
| MOD-8 | Send watched words to review and keep the message off the stream overlay until approved. | Demo |
| MOD-9 | Never ban without the streamer's decision. | Test |
| MOD-10 | Never moderate the streamer or moderators. VIPs may post links and skip spam checks; this can be turned off. | Test |
| MOD-11 | Log every action, and let the streamer undo timeouts and bans. | Test |
| MOD-12 | Turn Twitch Shield Mode on or off from any tab, with a confirmation. | Test (the switch itself) |
| MOD-13 | Ask twice before a ban, and never move the decision buttons when a new message arrives. | Test |

### 4.2 Commands and timed messages

| ID | Requirement | Checked |
| --- | --- | --- |
| CMD-1 | Custom commands with a permission level, a cooldown and the placeholders `{user}`, `{args}`, `{uptime}` and `{count}`. | Test |
| CMD-2 | Built-in `!commands` and `!uptime` for everyone. | Test and channel (`!uptime`) |
| CMD-3 | Built-in `!permit`, `!so` and `!cmd` for moderators. | Test (`!so` and `!cmd`) |
| CMD-4 | Timed messages, posted only while live and only after enough new chat lines. | Test |
| CMD-5 | Never react to the bot's own messages. | Test |

### 4.3 Alerts

| ID | Requirement | Checked |
| --- | --- | --- |
| ALR-1 | Alerts for follows, subs, resubs, gifted subs, bits, raids and channel point rewards. | Test |
| ALR-2 | Each alert can be turned off, reworded and tested from the dashboard. Volume and duration are adjustable. | Demo and channel (test button) |
| ALR-3 | Minimum size for bits and raid alerts. | Test |
| ALR-4 | Show one alert at a time and queue the rest. | Test |
| ALR-5 | Leave a viewer's message out of an alert if it breaks the chat rules. | Test |
| ALR-6 | Show one alert per gift, not one per recipient. | Test |

### 4.4 Overlays and scenes

| ID | Requirement | Checked |
| --- | --- | --- |
| OVR-1 | Chat box with Twitch emotes. Deleted messages are removed from it. | Test, demo and channel, except loading real emote images |
| OVR-2 | Follower and sub goal bars that update live. | Demo |
| OVR-3 | Poll and prediction results on screen. | Demo (polls) |
| OVR-4 | Bar with the latest follow, sub, cheer and raid. | Demo |
| OVR-5 | Starting Soon scene with a countdown that begins when OBS switches to it. Break and Ending scenes. | Test and demo |
| OVR-6 | Accent colour, channel name and scene text are editable. | Test (saving) |
| OVR-7 | Camera frame with five positions and three sizes. The other overlays move out of its way, and the chosen camera is cropped to 16:9 and placed behind the frame. | Test and OBS (with a stand-in camera) |
| OVR-8 | Chat messages fade after a set time, and the overlay boxes can be made more or less solid. | Demo (appearance only) |
| OVR-9 | When the stream starts, open on Starting Soon. Skipped if the stream dropped within the last 10 minutes. | Test |
| OVR-10 | When the countdown ends, switch to the live scene, unless the streamer adds time, chooses to stay, or has moved to another scene. | Test |
| OVR-11 | Long names, ten outcomes and extra goals stay readable inside their boxes. | Test |

### 4.5 OBS

| ID | Requirement | Checked |
| --- | --- | --- |
| OBS-1 | Connect with a password, and reconnect by itself if OBS restarts. | OBS and channel |
| OBS-2 | Create the break scenes and add the overlays to a new or existing scene, fitted to the canvas size. | OBS (existing scene, with a stand-in source) and channel |
| OBS-3 | Never change or remove the streamer's own scenes and sources, except to position the camera they pick. Running setup twice adds nothing twice. | OBS |
| OBS-4 | Switch scenes from the dashboard. | OBS (the switch itself) |
| OBS-5 | Rename items made by version 1.0 from "SA" to "MARVIN", keeping their place. | OBS |
| OBS-6 | Applying the layout also updates the size of overlays made by an earlier version. | Test |

### 4.6 Polls, predictions and rewards

These need a Twitch Affiliate or Partner channel.

| ID | Requirement | Checked |
| --- | --- | --- |
| ENG-1 | Start and end polls. | Demo (starting) |
| ENG-2 | Start predictions, pay out a winner, or cancel and refund. | Test |
| ENG-3 | Create channel point rewards that show an alert or switch to an OBS scene for a set time. | Test |
| ENG-4 | Refund the viewer when a reward cannot run. | Test |
| ENG-5 | Shout out raiders automatically. This can be turned off. | Test |

### 4.7 Personality

| ID | Requirement | Checked |
| --- | --- | --- |
| PER-1 | Reply in character when a viewer types `!marvin` or starts a message with "Marvin", at most once every 10 seconds. | Test |
| PER-2 | React in chat to subs, resubs, gifts, bits and raids, once per burst. Test alerts never post in chat. | Test |
| PER-3 | Optionally greet viewers and fill long silences while live, using the streamer's own lines too. | Test |
| PER-4 | Never comment on a message that was deleted, timed out or sent to review. | Test |
| PER-5 | Work in English and Portuguese, with adjustable talkativeness and an off switch. | Test |
| PER-6 | Show an on-screen character that blinks, changes expression and shows his lines. | Demo |

### 4.8 Regulars and stream history

| ID | Requirement | Checked |
| --- | --- | --- |
| HIS-1 | While live, mark each chatter as new, returning or regular (3 or more streams). Skip the streamer, known bots and moderated messages. | Test |
| HIS-2 | Save a summary of each stream: length, viewers, chatters, followers, subs, bits, raids and moderation. | Test |
| HIS-3 | Treat a stream that drops for under 10 minutes as one stream, and survive a restart. | Test |
| HIS-4 | Forget a viewer on request everywhere in the history, keeping totals. Drop viewers from the list after a year away. | Test |
| HIS-5 | Greet regulars by name when personality is set to Chatty. | Test |

### 4.9 Bringing in an existing setup

| ID | Requirement | Checked |
| --- | --- | --- |
| IMP-1 | List the streamer's own browser sources in OBS without showing, logging or saving their addresses, which hold private keys. | Test |
| IMP-2 | Use the streamer's own source in place of an overlay, and go back. Never move, change, hide or delete the streamer's own. | Test and OBS (with image sources standing in) |
| IMP-3 | Warn when a swapped source is hidden, or overlaps a MARVIN overlay. | Test and OBS (overlap only) |
| IMP-4 | Copy blocked words from Twitch after showing what was found, with undo. | Test |
| IMP-5 | React to rewards made on Twitch. Never refund, complete or delete them. | Test |

## 5. Non-functional requirements

| ID | Requirement | Checked |
| --- | --- | --- |
| NFR-1 | Reconnect to Twitch by itself after a dropped connection, and refresh an expired login. | Test |
| NFR-2 | Show clearly when Twitch or OBS is not connected. | Demo |
| NFR-3 | Accept connections only from the same PC, and refuse requests from other websites. | Test |
| NFR-4 | Never show Twitch tokens or the OBS password in the dashboard. | Test |
| NFR-5 | Never run viewer text as code on any page. | Test |
| NFR-6 | Check a message against the rules in under 50 ms, even for hostile input. | Test |
| NFR-7 | Keep settings when the program restarts. | Test |
| NFR-8 | Offer a demo mode that never contacts Twitch. | Demo |
| NFR-9 | Say on every tab whether anything needs the streamer. | Test and demo |
| NFR-10 | Keep text readable with any accent colour or viewer name colour, on the default box setting. | Test |

## 6. What it needs

- Node.js 20 or newer
- OBS Studio 28 or newer, with its WebSocket server turned on
- A Twitch account and a free Twitch developer app with client type Public

## 7. Limits of version 1

- Moderation stops when the program or the PC is off.
- Rules cannot understand context. Twitch AutoMod should stay on as a second layer.
- The built-in slur list is short and covers English and Portuguese. Other languages must be added by hand.
- A message sent to review stays visible in Twitch chat until the streamer decides.
- The review queue and undo buttons are cleared when the program restarts. The history keeps up to 100 moderation actions per stream.
- There is no separate bot account, no custom alert sounds or images, and no support for other streaming software.

## 8. Before the first public stream

1. Connect a real Twitch account and confirm the dashboard shows "Twitch connected".
2. Run **Set up OBS** and confirm every overlay appears in the preview.
3. Send a test alert and confirm its sound is in an OBS recording.
4. From a second, non-moderator account, post a link that is not on the allowed list and confirm it is deleted.
5. Restart OBS and confirm the dashboard reconnects.

## 9. Candidates for later versions

These are ideas, not commitments: a separate bot account, custom alert sounds and images, AI review of unclear messages and larger word lists in more languages.
