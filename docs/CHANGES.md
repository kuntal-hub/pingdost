# PingDost — Requirement Changes & Deviations

This log records every change to, or deviation from, `privacy_first_messaging_app_requirements.md` (REQ), newest first. Format: date · change · reason · affected phases.

---

### 2026-12-13 — Circle tab: one place to manage the circle
The user's request: a dedicated page for the circle, in the bottom bar, to see every member, add and remove people, open profiles, message members, answer requests, invite new people, search in the circle, outside it or both, filter and sort, be told about changes, and set circle privacy and notifications. Done as a follow-up to Phases 37 and 38, not a new phase. No REQ deviation; no server change. Design: `docs/superpowers/specs/2026-12-13-circle-tab-design.md`; ADR 0041 amendment 2026-12-13.
1. **Where:** Circle is the second tab (Chats · Circle · Calls · Games · Settings) on the phone's floating bar and the web's dock. Its badge counts waiting requests, or shows a dot for unseen activity. The Circle row in Settings is gone; old links (`/circle?tab=requests`) open the tab's Requests.
2. **Search:** one field. While typing, a switch picks **My circle** (matched on the device, nothing sent), **Others** (PingDost's people search, Phase 38) or **Both** (the default; circle first). Each result has one action: Message, Add, Requested (withdraw) or Accept. Offline, the circle still matches and Others says it needs an internet connection. New chat uses the same search.
3. **Members:** filters All · Added recently (30 days) · No chat yet · In a group with you, with counts; sort by name, date added or recent chats. Each row has **Message** and a ⋯ menu: Profile, Voice call, Remove from circle, Block (both asked first). All worked out on the device.
4. **Requests:** Waiting for you (Accept · Decline · Block) and Sent by you (Withdraw), each with "Expires in N days". **Invite people** opens the search on Others; **Share my username** sends a plain line ("…my username is @name. https://pingdost.com") through the share menu (web: share sheet, else copied). No invite links.
5. **Activity:** new requests, accepted requests, people who joined and people who left ("X is no longer in your circle", whoever removed whom), worked out by comparing the circle list before and after each refresh, plus requests expiring within 3 days. Declined, withdrawn and expired requests leave no entry (declines stay silent). Kept only on the device (phone setting `circle_activity`, web sealed setting `app.circle_activity`), 30 days, at most 200 entries; the first load after install records nothing.
6. **Circle settings** (gear on the tab): phone **New requests** and **Accepted requests** notification switches (`circleRequests` / `circleAccepted` in the notification prefs; removals never notify); web one **Circle notifications** switch (the browser's push carries no content, so it can't tell the two apart; IndexedDB `pingdost-sw`, read by the service worker). **Find me by name / by email** (the account's switches, also in Settings) and who sees the profile picture.
- *Limit (web):* with Circle notifications off and no PingDost tab visible, Chrome may show its own "This site has been updated in the background" notice for a circle push: the push itself can't be skipped without a server-side setting, which this change doesn't add.
- *Affects:* 37 (circle screens, notifications), 38 (people search moved into the Circle tab; New chat shares it). Phone: JS only, no new build needed.

### 2026-12-13 — Phone speed: icons as pictures; what the dev build adds
Continues the speed pass below. No REQ deviation; nothing looks different.
1. **Icons:** the phone's `Icon` draws each Lucide icon as a small SVG picture through expo-image (`components/icon-svg.ts`: the icon's own shapes with Lucide's attributes, in black, tinted to the colour; one picture per icon, stroke width and fill), instead of react-native-svg's view per shape painted into a bitmap on the main thread. An icon that isn't a Lucide component still draws the old way. Opening a chat (precompiled code on the user's phone): its first draw 85–97 ms → 44–51 ms, the whole opening about 20–25% shorter; building its views (~150 ms) is unchanged.
2. **Measured, not changed:**
   - The dev build gets 13.8 MB of plain JavaScript and compiles it on the phone: about 230 MB of its ~700 MB. The same code precompiled to Hermes bytecode (what a release build ships) levelled off at 175 MB.
   - The dev client's floating "Tools" button and its gesture detector take a large share of the main thread (redraws, about half of each touch's 25 ms). Release builds have neither.
   - The "app keeps closing": on the night of Dec 12–13 the user's phone (vivo) killed PingDost every 150 s (SIGNALED 9), whatever its memory (67–730 MB). The next morning it did not happen in either copy (main profile and App clone) over five 150 s marks, with the same code, 217–463 MB and the Nearby service running. So it was not the app's memory; the phone's own cause is unknown.
   - Memory on precompiled code (release-like) with the dev client: 255–460 MB in total, settling near 255–340 MB (native 30–78 MB, Java 17–27 MB, graphics 32–45 MB), not growing over 7 minutes of tab switching. The dev client alone, before PingDost loads, was ~300 MB.
- *Affects:* every phone screen with icons. Phone: JS only, no new build needed.

### 2026-12-12 — Phone speed: lighter tab switches and game logos
The user's request: the app should feel as smooth as WhatsApp, measured on their phone (vivo, Android 16, 120 Hz). Done as a follow-up to Phases 35 and 43, not a new phase. No REQ deviation; nothing looks different.
1. **Tabs:** the Chats, Calls and Games tabs each held a native stack with a single screen. Every time a tab came back into view, Android rebuilt that stack's screen and app bar, which cost one long frame on each tab switch and on Back from a chat. These tabs now render their screen directly (`Slot` in their `_layout.tsx`); Settings keeps its stack (it has many screens). The screens use nothing stack-specific.
2. **Game logos:** react-native-svg paints each drawing into a new bitmap on the main thread the first time it shows, and again after every re-attach. The 13 logos took about 270 ms per Games tab visit. `GameLogo` on the phone now shows the same drawing as an SVG image through expo-image (`gameLogoSvg` in `@pingdost/ui-tokens`, decoded off the main thread and kept in memory). The web keeps drawing them inline.
3. **Measured** (production JavaScript on the dev build; slowest frame of a tab switch): Games 200–290 ms → 124–136 ms, Calls ~100 → 66–77 ms, Chats ~89 → 52–56 ms; Settings unchanged (83–109 ms). Dev builds are slower than release builds, so these are upper bounds.
- *Still open:* opening a chat has one frame of roughly 130–250 ms (creating its views and drawing its icons and wallpaper). The dev build used ~700 MB on this phone and vivo's memory guard closed it every 2½ minutes; most of that is the dev setup compiling 13.8 MB of JavaScript on the phone, which a release build doesn't do (not yet proven on the device).
- *Affects:* 35 (tab bar), 43 (game logos). Phone: JS only, no new build needed.

### 2026-12-12 — Pass and play: several people take turns on one device
The user's request: "multiple people can play in one device", for every game where it works (up to each game's player limit, Ludo four), but not the card games, since every player's cards must stay hidden. Done as a follow-up to Phases 41–44, not a new phase. No REQ deviation. Design: `docs/superpowers/specs/2026-12-12-pass-and-play-design.md`; ADR 0049 amendment 2026-12-12.
1. **Games:** Ludo, Snakes and Ladders, Dots and Boxes (2–4 players), Tic-Tac-Toe, Connect Four and Chess (2). Last Card, Call Bridge, Poker and 29 have no pass and play.
2. **Where:** each of those games' cards on the Games tab gets a **Pass and play** button under Computer and Friends. Setup: the number of players, optional names ("Player 1", "Player 2"… when blank, at most 20 characters; the last names are remembered), the game's own rules. Ludo: Player 1 picks a colour and the others take the next corners. Chess: Player 1 plays White.
3. **Play:** the board takes taps (and the web's keys) only for whoever's turn it is; the status line names them ("Ravi's turn: roll the dice"). The board never turns: Player 1 stays at the bottom. Sounds and the win fanfare play for everyone. No computer players.
4. **Saving:** an unfinished pass-and-play game is saved after every step, apart from games against the computer (phone setting `game_pass`, web localStorage `pingdost.game-pass`), and gets a Continue card naming the players and whose turn it is. Starting a new one over it asks first ("Your unfinished game will be replaced."). Leaving only pauses. Nobody gets a loss and nothing goes into "Your record". Chess has **Resign for <name>** (the other player wins). **Play again** keeps the players and lets the next one start.
5. Works fully offline. Replaces the offline audit's note (item 4 below) that no game had a local mode for several people.
- *Affects:* 41–44 (games package, both apps). Phone: JS only, no new build needed.

### 2026-12-12 — Offline audit: what works offline, calls blocked offline, plain wording, double-tap guard
The user's request: an audit of offline behaviour, simpler words, edge cases and polish, on both apps, without changing the design. Done as a follow-up to Phases 10, 17–20, 25–26, 41–48 and 27, not a new phase. No REQ deviation.
1. **One rule for "offline"** (`@pingdost/chat-core` `connection.ts`, `reachOf`): the device's own network (expo-network; `navigator.onLine`) plus the engine's link to PingDost give `online`, `connecting` (a network, but PingDost not reached) or `offline`. A working link wins over a device check that says "no internet"; no network at all is always offline. "Connecting" shows only after 6 s (`CONNECTING_GRACE_MS`), so start-up and network changes don't flash a banner. Phone `src/engine/reach.ts`, web `src/chat/reach.ts` (`useReach`, `useSettledReach`, `currentReach`).
2. **Banners:** the web now has an offline banner on every page and screen size (before: only a status dot, hidden on narrow screens). An open chat, a game with friends and the friends picker show their own note in its place. The phone's banner, signed in, now says what still works, and also shows **Can't reach PingDost right now** when the phone has a network but no link for 6 s (before: nothing).
3. **Calls:** starting a call offline is refused at once with "You're offline. An internet connection is required to make calls." (from a chat, the Calls tab, the web call buttons and the history). While PingDost can't be reached, it says so instead. The web call buttons look dimmed offline but explain on a click (a disabled button's tooltip never shows on touch screens). A second tap while a dial is starting is ignored (before: "You are already in a call" popped up over the call that did start). During a call that lost its connection, the status says "You're offline. Waiting for the internet…" while the phone is offline. An outgoing call that failed, went unanswered or found them busy shows **Call again** and **Close** for 12 s (phone and web). Call engine: a device lookup that fails (offline) now fails the call as `signaling` ("check your internet connection") instead of `no_devices` ("this contact can't take calls").
4. **Games:** games against the computer need nothing online, as before. Games with friends are not blocked offline: an invitation or a move made offline is kept and sent once connected, like a message. The phone's Games tab says what works offline; the friends picker and the invitation screen say the invitation will wait; a game with friends says moves are kept and sent later. There is no local "Duo" (two people on one device) mode in any game, so none was enabled.
5. **Plain wording:** "Force relay (TURN)" → **Always use the relay** (one shared description); "Relayed (TURN), forced" and the web's candidate types → "Through the relay (always on)" / "Direct connection" (the technical details stay in dev builds); call errors say what to do next; "Clear cache" → **Clear temporary files** (phone) and **Remove saved files** (web, which now reports a failure); "Nearby relay cache" / "Clear relay cache" → **Messages carried for others** / **Delete carried messages**; "through the server" → "through PingDost"; "Wi-Fi Direct" in chats → "phone to phone over Wi-Fi"; "Check your connection" → "Check your internet connection" everywhere. Call wording is now shared by both apps (`chat-core` `calls.ts`).
6. **Double taps:** the phone's `Button` drops a second press within 500 ms (`components/press.ts`), so a quick double tap can't send, save or invite twice.
- *Affects:* 10, 17–20, 25–26, 41–48 (UI only), 25 (call engine). Phone: JS only, no new build needed.

### 2026-12-12 — Profile pictures on our own server, in two sizes, with who-can-see settings (ADR 0057)
The user's requirements: upload a profile picture; keep pictures on the VPS and remove Cloudinary completely (an S3-compatible store may come later); never upload the raw photo but a square of at most 500×500 (never scaled up), compressed without visible loss, in a format every browser and phone shows; a thumbnail of at most 100×100 made from that picture; fast, cached delivery; who sees it (everyone by default, circle members, only selected people, the circle except selected people, only me) for both sizes, stored on the server and checked on every view; initials when there is no picture or it is hidden. Done as a follow-up to Phases 6–7, 17–20, 36 and 37, not a new phase. **⚠ Deviation from REQ and ARCHITECTURE A2:** profile pictures no longer go to Cloudinary; the server stores them.
1. **Making the picture:** on the device. Phone: the system crop (square), then expo-image-manipulator. Web: a framing dialog (drag, zoom), then a canvas. The full picture is at most 500×500, the thumbnail at most 100×100 from the full one, both **WebP at quality 0.85** (0.7 if a busy picture is over its cap: 256 KiB / 32 KiB). Browsers that cannot write WebP send both as JPEG. Re-encoding drops EXIF data such as the location.
   - *Not lossless:* lossless WebP or PNG makes a 500×500 photo 5–10 times larger (about 300–600 KB instead of 30–60 KB), which works against the "save bandwidth" requirement. Quality 0.85 shows no visible loss on faces; the thumbnail is about 3–6 KB.
2. **Server:** `PUT /v1/me/avatar` (both sizes, base64) and `DELETE /v1/me/avatar`. It checks headers only (WebP or JPEG, the same type for both, square, sizes, byte caps, no animation; no image decoder on the server) and keeps the files on disk at `AVATAR_FS_ROOT` (staging: the `avatars` volume). Old versions are deleted.
3. **Who can see it:** Settings → Profile → **Who can see my picture** and Settings → Privacy → **Profile picture** on the phone; Settings → **Profile picture** on the web. Five choices; the two lists pick people from the circle (at most 1,000). People you block never see it, and you always see your own.
4. **Delivery:** every profile the API returns carries a picture path signed for that viewer, or none if they may not see it. Loading the picture checks the current setting again, so a change applies at once, also for people who saw it before. Each version has its own path and is cached for a year (`private, immutable`, ETag, 304). Small avatars (up to 56 px) load the thumbnail. When someone changes their picture or setting, their circle's apps refresh at once (`CircleChanged`).
5. **Initials** show when there is no picture, when it is hidden from the viewer, and when a load is refused.
6. **Cloudinary removed:** `CLOUDINARY_*` settings, the signing route, the deletion call, client code, the web CSP entry. Old Cloudinary pictures are not copied over: users add theirs again (phone migration 016 clears the cached URLs).
- *User steps:* remove the `CLOUDINARY_*` lines from the VPS `.env` (they are ignored now), delete the old images in the Cloudinary console (Media Library → `avatars` folder) or close the account, and add the new `avatars` volume to the VPS backups if pictures should survive a disk loss. Deploying the new `compose.staging.yml` creates the volume.
- *Affects:* 06 (server account), 07 (phone profile), 17–20 (web), 36 (account deletion), 37 (circle). Phone: JS only, no new build needed.
### 2026-12-08 — Dots and Boxes: zoom and move boards above 6 by 6
The user's request: big boards (up to 25 by 25) were hard to play. Done as a follow-up to Phase 43, not a new phase. No REQ deviation.
- **Phone** (`screens/games/turn/zoom-board.tsx`): a board above 6 by 6 fits its square and zooms. Pinch around the fingers, move it with one finger, or use the **Zoom in / Zoom out / Show the whole board** buttons in its bottom-right corner. It zooms until a box is about 64 pt wide (at least 2.5×). A tap draws the nearest open line under it. The board is scaled on the UI thread (gesture-handler pinch + pan + tap, Reanimated), so it takes no touches itself. With a screen reader on, the board stays as before (per-line buttons up to 8 by 8, a scrolling window for boxes under 28 pt). The old fixed-size scrolling window is gone otherwise. Lines are a little thinner on zooming boards so they don't swell up close.
- **Web** (`features/games/turn/zoom-board.tsx`): the same for boards above 6 by 6. Ctrl + wheel (or a trackpad pinch) zooms around the pointer. The wheel or a mouse drag moves a zoomed board, and two fingers pinch on a touch screen. Use the three buttons, or the **+ / − / 0** keys with the board focused. A drag never counts as a click. The transform is written to the element directly (no React render per move), and the buttons glide (`pd-zoom-glide`; none at Calm and Off). At the whole board, touch still scrolls the page. The old horizontal scroll for boards above 12 by 12 is gone.
- Zoom starts at the whole board and resets when the board size changes. It is not saved.
- *Affects:* 43 (quick games). Phone: JS only, no new build needed.

### 2026-12-06 — Starred messages, Clear chat, and Back from a chat always goes to the chat list
The user's requests, done as a follow-up to Phases 11, 17–20 and 39, not a new phase. No REQ deviation: stars and clearing are local, like "delete for me".
1. **Starred messages** (phone and web). Star or unstar from the selection bar (the star button; it unstars when every selected message is starred) or from a message's menu. A starred message shows a small star by its time.
   - **In a chat:** the header's ⋮ menu holds **Search this chat** (moved there from the header's search icon), **Starred messages** and **Clear chat…**. **Starred messages** lists that chat's (phone: a screen, `/starred?conversationId=`; web: a dialog). A tap goes back to the chat, scrolls to the message and highlights it.
   - **Chat list:** a **Starred** filter tab lists starred messages from every chat, newest first. A tap opens the chat, scrolls to the message and highlights it. The star at the end of a row removes it.
   - Stars stay on each device and are never sent or synced. Phone: migration 015 `starred_messages` (encrypted database); web: `localStorage` `pingdost.starred` (IDs only), shared by tabs. A star goes with its message (deleted for me, cleared, its chat deleted). Notices and deleted messages can't be starred. Backups don't include stars.
2. **Clear chat** (phone and web): ⋮ → **Clear chat…** is "delete for me" for every message in the chat, files included. The chat stays in the list, empty. If the chat has starred messages, the dialog asks "Also delete the starred messages?": **Yes** clears everything, **No** keeps the starred ones. Other devices and people keep their copies. Engine: `clearConversation(conversationId, { keep })` (one batch, pages through the whole chat). Phone files go through the existing clean-up of deleted messages (`collectGarbage`); the web's `clearChat` leader call also drops the cleared files from the browser cache. Files already saved to the phone's PingDost folder or Downloads stay there.
3. **Back from a chat** (phone): the header's back arrow and Android's Back now always go to the chat list on the Chats tab (`router.dismissTo('/chats')`), whatever opened the chat (a notification, a contact, search, a game, the Starred tab). Back still ends message selection first. The web already went to the chat list (on narrow windows; the list is always shown on wide ones).
- *Affects:* 11 (chat features), 17–20 (web), 39 (selection). Phone: JS only, no new build needed.

### 2026-12-06 — Save received files to the phone's storage (on by default), Save to Downloads in the message menu, Save to gallery in the viewer
The user's request after the Phase 50–52 device checks: files kept only inside the app (encrypted) were confusing, and Save to Downloads under every big file was an extra step. Done as a follow-up to Phases 15 and 50–51, not a new phase. **⚠ Deviation from REQ's "attachments stay encrypted on the device":** received files can now also exist decrypted in shared storage, by default.
1. **Settings → Storage → Save to this phone** (phone only):
   - **Save received files automatically**: on by default. A received file is decrypted into the PingDost folder once it has downloaded and passed its checks. Photos and videos go to `Pictures/PingDost` (one album in gallery apps); other files go to `Download/PingDost`. Other apps can read them, and they stay there if the chat or PingDost is deleted (the setting says so).
   - **Which files**: Photos, Videos, PDF documents, Audio and voice notes, Other files. The default is photos, videos and PDFs. Kinds come from the sniffed type, never the name.
   - **Largest file saved by itself**: 25 MB, 100 MB (default), 500 MB, 1 GB or no limit.
   - Only received files are saved, and only those that arrive from now on. Files already on the phone, files restored from a backup, files this phone sent and files from the user's own browser are never saved. Each file is looked at once (migration 014 `attachments.saved_uri`). Files that finished while the app was closed are picked up at the next start.
2. **Save to Downloads** moved from under big files to the message's long-press bar and its ⋮ menu, for any file whose copy is on the phone. Big received files now open on tap like the others.
3. **The viewer's "Share" is now "Save to gallery"**: a native copy of the viewer's decrypted file into `Pictures/PingDost` (no second decryption). It's marked saved, so the automatic save doesn't save it again.
4. **Faster saving:** decrypted chunks are written to shared storage in 4 MiB batches (one native call each, not one per 64 KiB chunk), and the encrypted copy is read in 4 MiB blocks.
5. **Web:** "Save to this computer" is in the message menu, and the Save button under big direct files is gone. Browsers can't write into a device folder without asking, so the automatic save is phone-only.
- *Native:* `modules/pingdost-files` adds `createSaved` and `copyToSaved` (MediaStore, Android 10+), so **a new dev build is needed**. Older builds show "Needs the latest app build", and the viewer's button saves to Downloads there.
- *Affects:* 15 (attachments), 50 (Android direct files), 51 (web).

### 2026-12-05 — Direct file transfer: any size with no server storage, and fast nearby sharing over Wi-Fi Direct (ADR 0056)
The user's request: an easy file-sharing system inside the chat app that also works offline. Nearby phones (two or more) connect over Bluetooth, Wi-Fi or anything else and send files. Online, files of any size (over 100 MB too) go straight between the two people while both are online and connected, with no temporary storage on the server. The user chose each option recommended in the session's discussion (ADR 0056). **⚠ Deviations from REQ §10:**
1. **Files go direct, not staged, when:**
   - the file is 100 MB or more (any chat), or
   - every device of the other people in the chat is online when it is sent.
   Each device then pulls the file from the sender's device over a WebRTC data channel, signaled like calls (E2EE over Olm, never stored). REQ §10.2's staged upload stays for smaller files to people who are offline. REQ §10.1's 100 MB limit no longer applies to direct files (technical cap 64 GiB).
   - *Relay:* direct first. If that fails, files under 100 MB go through the TURN relay; bigger ones show "Couldn't connect directly" with a Retry button.
   - *Delivery:* the message reaches every device as usual. Small files download by themselves (by the existing preferences), 100 MB and up on tap. The sender's app must be open while someone downloads; a running transfer continues with the screen off.
   - *Groups:* direct files reach at most 16 recipient devices; the sender serves 3 downloads at a time.
   - *Sender's copy:* none over 100 MB. Chunks are encrypted on demand from the original file. If it is moved, deleted or edited first, downloads fail ("The file changed or was moved"). The sender's offer lasts 7 days or until everyone has the file or the sender taps Stop sharing.
   - *Affects:* new Phases 49 (protocol, `@pingdost/file-transfer`, engine, sim clients, Rust by-index encryption), 50 (Android), 51 (web).
2. **Nearby sharing over Wi-Fi Direct** (contacts only, started from the chat). Bluetooth finds the contact and carries the Wi-Fi Direct group name and password inside E2EE. The sender's phone is the group owner, so several receivers join at once. Bytes go over Wi-Fi at tens of MB/s, with Bluetooth (ADR 0027) as the slow fallback.
   - With no Internet it's automatic; with the Internet the chat offers "Send nearby (faster, no data)" while the contact is in range.
   - This replaces ADR 0027's "BLE only" for phones that support it (Android 10+). Groups are included.
   - *Affects:* new Phase 52 (needs two phones).
3. **Browsers** get the online path in their first version (Phase 51). On the same Wi-Fi, WebRTC uses the local network by itself; signaling still needs the Internet.
4. **Old app versions** can't download a direct file (the manifest has new fields); both sides need the update.

### 2026-12-05 — Games: Ludo's die rolls once, Tic-Tac-Toe matches, bigger Dots and Boxes with walls, colorful game logos
The user's requests, done as a follow-up to Phases 41–43, not a new phase. No REQ deviation. **Wire change** (`games.proto`, all fields optional with old-compatible zero values): an app without this change folds a new Tic-Tac-Toe match or walled Dots and Boxes game differently, so both sides need the update.
1. **Ludo: the die moves only when its player rolls.** After a roll that moves nothing (no 6 to leave the yard, a third 6), the solo controller still said `rolling` while the rules had passed the turn, so the *next* player's die tumbled; it then tumbled again on the real roll. The roll is now read as the roller's (as the friends controller already did; the saved state has passed the turn), and a die that becomes active shows its old number still instead of bouncing (`fresh` on both apps' `Dice`).
   - *Affects:* 41 (`ludo/controller.ts`, both apps' panels and dice).
2. **Tic-Tac-Toe is a match of 3, 5, 7 or 9 rounds** (the host picks; default 3). The players take turns to start a round and keep their marks. A finished round stays on screen until its next starter presses **Start round N** (a computer player waits a moment; a proxy move does it for an absent friend). The match ends after the last round or as soon as the leader can't be caught; most rounds won wins, equal is a draw. `TicTacToeSettings.rounds`, `TicTacToeMove.next_round`. Games from before keep playing as one round and hash as before.
   - *Affects:* 43 (rules, both apps' setup, board and players strip; web key N).
3. **Dots and Boxes: any size from 2×2 to 25×25** (Custom with a stepper next to the usual 3–6), and **starting walls** (None / Some / Lots, default Some): short chains of lines drawn before the first move that belong to nobody (stored as −2) and never give a box away (no box gets more than two). In games with friends the walls come from a seed drawn from every seat's salt (`layoutSeed`, like who moves first; `TurnRules.setup` takes it); solo games draw it in `soloSetup`. The computer players follow chains instead of rescanning the board, so a 25×25 game stays quick. Big boards: one tap layer that picks the nearest open line (above 8×8), one SVG path per color, and on the phone the board scrolls both ways once boxes would be under 28 dp.
   - *Affects:* 43 (rules, `fair-dice.ts`, `turn-network.ts`, both apps' setup and board).
4. **Colorful game logos** replace the Lucide icons on the Games screens, game invitations and chat game cards: a gradient tile with simple shapes per game, drawn from `GAME_LOGOS` in ui-tokens by `GameLogo` on both apps (no images, fonts or filters).
   - *Affects:* 41–48 (both apps).

### 2026-12-03 — Games feel smooth on the phone: tap to play cards, UI-thread motion, chess bounces (ADR 0054, 0051 amendments)
The user's request: on the phone, card games felt stuck. A swipe played a card, which then moved straight up, vanished and reappeared at its final spot. The web was smooth there: a click sends the card to its spot while the other cards close the gap. The user wanted the web's behaviour in every card game, a Ludo-like bounce for moving chess pieces, and every game smooth and lag-free. Done as a follow-up to Phases 41–48, not a new phase. No REQ deviation; no wire change.
1. **Cards on the phone play like the web:** a tap plays a card (a swipe up still works); an ask card (Last Card's wild) opens its question first. The card lifts under the finger, flies to the pile or the trick while the hand closes the gap, and the move is made only as it lands, so nothing jumps when the table redraws. A card that can't be played shakes.
   - *Affects:* 45, 46, 48 (the hand, `cards/hand.tsx`); 47 uses the same flights.
2. **Motion on the phone runs on the UI thread:** card flights, trick sweeps, cards turning over, chess glides, Connect Four drops, the Snakes and Ladders walk and the Ludo die's tumble. Reanimated's CSS animations take their clock from JS render time. A slow render (150–250 ms in dev builds) ate their start, so a card appeared at its end, a disc in its hole and the die stood still, and they ended before the next state arrived. They now run on shared values started as they mount (`useProgress` in `theme/motion.ts`). Loops (glows, the die's beckon) stay CSS.
   - *Affects:* 41, 43–48 (phone).
3. **Cheaper card tables:** a card is drawn from plain layers (offset shadows, gloss bands) instead of blurred shadows and gradients, and the playable-card glow pulses five times instead of forever. A table frame went from about 21 ms to 14 ms on the user's phone.
   - *Affects:* 45–48 (phone).
4. **Chess pieces bounce like Ludo pieces:** one hop per square crossed, a squash on landing; a knight makes one high jump. Long moves share their time (down to 60% of a hop's pace), and a turn waits for the piece to land before the next one starts.
   - *Affects:* 44 (both apps; `chess/glide.ts`, `chessMotion(…, hop)`, `chessTakeAt`, `chessBurstAt`).
5. **Other games:**
   - a Snakes and Ladders piece hops square by square, as in Ludo, before it climbs or slides (both apps);
   - a Connect Four disc drops faster (464 ms instead of 645 ms to the bottom row);
   - the Ludo die shows the real number as it lands (it showed the previous number for a frame or two);
   - Last Card's pile keeps each card's angle as the next card lands on it.
   - *Affects:* 41, 43, 45 (both apps).
6. **Saves no longer stall play:** a solo game is saved after a quiet 0.9 s (at most every 4 s) instead of after every step. The save is flushed when the app goes to the background or the game screen closes.
   - *Affects:* 41, 43 (phone `games/store.ts`).
7. **Reanimated's `ANDROID_SYNCHRONOUSLY_UPDATE_UI_PROPS`** (the user approved the EAS dev build): animated transforms, opacity and colours are applied to Android views straight from the UI thread instead of through a ShadowTree commit each frame. Reanimated's performance guide recommends it for the New Architecture; the cost is that such a style can lag a React commit by one frame. Set in `apps/mobile/package.json` (`reanimated.staticFeatureFlags`); it takes a native build.
   - *Affects:* every animated screen on Android.

### 2026-12-02 — Chess: a 3D set, a wooden board and motion (ADR 0051 amendment)
The user's request: the chess UI/UX looked poor next to the other games ("a simple 2d game with no animation"). Make it premium, with a beautiful board, 3D pieces, movement animations and other chess UI/UX improvements, without a game engine, and keep it smooth and easy to play. Done as a follow-up to Phase 44, not a new phase. No REQ deviation; no wire change.
1. **3D pieces and a wooden board on phone and web:** a turned Staunton set with light, shading and shadows, generated in code (no images, fonts or engine). The board has a frame, grain, a sheen and coordinates. One color set for light and dark mode.
   - *Affects:* 44 (both boards); ui-tokens `ChessColors`.
2. **Motion (Motion Full only):**
   - a moved piece lifts, glides and lands (a knight hops);
   - a taken piece topples, with a gold ring;
   - castling slides the rook too;
   - a pawn turns into its new piece as it lands;
   - a king in check pulses red;
   - a mated or resigning king falls over.
   - *Affects:* 44; new shared `chess/motion.ts`.
3. **Easier play:** a picked piece lifts and shows dots and capture rings. The drag is smooth (on the phone's UI thread): the piece rises above the finger, the target square is outlined, an illegal drop springs home. The promotion picker opens at the square.
   - *Affects:* 44.
4. **Sounds:** wooden `place`, `take` and `check` sounds as pieces land.
   - *Affects:* 44; `GameSound` gains three kinds.
5. **Players' strip and move list:** each player shows the pieces their side has taken and the material lead. The moves are a scrolling row with the newest highlighted.
   - *Affects:* 44 (turn screens on both apps).
### 2026-12-02 — Games with friends: away 15 minutes and you are out (ADR 0049 amendment)
The user's request: when a player leaves a game (without quitting) and doesn't come back within 15 minutes, they leave the game automatically: they lose, and the others play on or win. Quitting stays as it was. The user chose "15 minutes in every game" over keeping "three missed turns" in timed games.
1. **Every game with friends:** a player the game waits for who has been away 15 minutes is out, as if they had left. Before, timed games removed an absent player after three missed turns in a row (about 2–5 minutes), and Chess, Call Bridge and 29 waited for ever.
   - *Affects:* 42 (Ludo), 43 (quick games), 44 (Chess), 45 (Last Card), 46 (Call Bridge), 47 (Poker), 48 (29).
2. **Timed games** still play an absent player's turns after 30 s (proxy moves or skips), now for as long as they are away. Coming back within 15 minutes keeps their seat.
   - *Affects:* 42, 43, 45, 47.
3. **Games without a timer** remove the player once their turn has waited 15 minutes and nothing came from them in that time.
   - *Affects:* 44, 46, 48.
4. **Both apps** show a countdown on the status line: at once for a player who is missing turns, otherwise in the last 5 minutes.
   - *Affects:* phone and web game screens.
5. **Additive wire change:** `GameSkip.away`.
   - *Affects:* 42–48.

### 2026-11-23 — New game: 29 (Twenty-Nine) (Phase 48, ADR 0055)
The user's request: add the card game 29 to the Games section, with the same table and UI as Call Bridge. The user didn't know the rules, so the usual version (pagat.com) was chosen, with the common variants that online 29 apps use.
1. **29 on phone and web:** four players in two partnerships (partners opposite), 32 cards (7 up to ace) ranked J 9 A 10 K Q 8 7, card points J 3, 9 2, A 1, 10 1 (28 in all). Four cards each, then bids of 16–28 (the dealer must bid 16 if everyone passes); the high bidder picks a trump suit in secret; four more cards each; the opponents may double and the bidder redouble.
   - *Affects:* 48.
2. **Hidden trumps:** a player who can't follow suit may ask to see the trumps, and must then play a trump if they have one; trumps count from that trick on. King and queen of trumps in one hand ("pair") move the bid 4 points the holder's side's way. A round where the trumps are never shown doesn't count.
   - *Affects:* 48.
3. **Scoring:** making the bid wins a game point (2 doubled, 4 redoubled), failing loses one. Game to 2, 4 or 6 points (6 is the classic game; a side at minus that loses). Partners win or lose together ("Your side won!").
   - *Affects:* 48; the result lines of every turn game gained an optional `team` hook.
4. **Solo** with three computer players (your partner is one of them) at Easy / Medium / Hard. **With friends** in a group of four, no timers. Each hand arrives in two halves from the dealer's app; the trump suit is a commitment opened by the bidder's app when someone asks; every card is proved, and every play is checked when the dealer shows the deal at the round's end.
   - *Affects:* 48.
5. **Additive wire change:** `GameType.TWENTY_NINE`, `TwentyNineSettings`, `TwentyNineMove`.
   - *Affects:* 48.
6. **Invitations:** the player-count picker is hidden for games with a fixed table size (29 is always four, so it is offered only in groups).
   - *Affects:* 42 (start-game screens on both apps).

### 2026-11-22 — Card tables: landscape, seats round the table, motion, 3D; Call Bridge for 2–4 (ADR 0054)
The user's request while testing; done as a follow-up to Phases 45–47, not a new phase.
1. **Call Bridge for 2, 3 or 4 players, with one suit per player:** two play spades and hearts, three add diamonds, four the whole deck; 13 cards each, spades always trumps. Solo with 1–3 computer players; with friends in a one-to-one chat or a group. Four-player games deal exactly as before.
   - *Affects:* 46 (rules, bots, dealing, setup, invitations, sim peer `!bridge [2-4]`).
2. **Card games (Last Card, Call Bridge, Poker) turn the phone to landscape** and fill the screen with the table; every other screen stays portrait. The web fills a wide table, with a full-screen button that asks for landscape where the browser allows it.
   - *Affects:* 45–47 (phone and web screens).
3. **Players sit round the table:** the user at the bottom, the others in play order from the left over the top to the right, each with a name plate and their cards face down (only the user's are face up; Poker turns hands up at the showdown). The players' strip is gone from the card games.
   - *Affects:* 45–47.
4. **Motion:** dealing, playing, a trick going to its winner, drawing, board cards and showdown hands turning over, bets and pots moving, the player whose turn it is glowing, round results and confetti for a win. Only at the Full motion setting.
   - *Affects:* 45–47.
5. **3D look:** cards with thickness, shadow and light; a table in perspective with a wooden rail. New contrast-tested colors in ui-tokens.
   - *Affects:* 45–47.

### 2026-11-22 — Rules change: leaving a game (ADR 0049 amendment)
1. **With friends, when everyone else has left, the last player in wins and the game ends at once.** Every turn game already worked this way. Ludo had a gap: a leave took effect only at the leaver's own turn, so the last player had to finish their turn first. Now it ends at once. In Ludo with "play on for places", a player who already finished keeps their place, so the last one in takes the best place still open. Call Bridge is unchanged: it needs four players, so the first leaver already ends it (placed by the totals so far, the leaver last).
   - *Affects:* 42 (Ludo fold), 43–47 (already so; now tested).
2. **Solo: quitting an unfinished game counts as a loss and ends it.** "End this game" (Chess: "Resign"), "Play with friends" during a game, and starting a new game over an unfinished one ask first, then count a loss in the stats. The game ends with you last ("You left the game") and stays saved as finished. Leaving the screen, closing the app or a phone call still only pause the game (the user's choice).
   - *Affects:* 41, 43–47 (solo screens on phone and web, the controllers, the stores).

### 2026-11-22 — Phase 47 built: Poker (ADR 0053)
1. **Poker on phone and web:** no-limit Texas Hold'em for 2 to 6 players with **play chips only** (none are sold, cashed out or exchanged; no prizes, no ads). Starting chips 500 / 1,000 / 2,000 / 5,000; blinds 10/20 that double every 10 hands unless the host fixes them. The last player with chips wins. Solo against Easy / Medium / Hard computer players; a solo game ends when you run out of chips.
   - *Affects:* 47.
2. **With friends the button's app deals each hand** (ADR 0052's rotating dealer): it turns up the flop, turn and river as the hand goes, every card is checked, players' apps show their cards at the showdown, and the dealer's app shows its secret after the hand so everyone's app checks the whole deal. Accepted limit, as in Call Bridge: the dealer's device knows the hands it dealt.
   - *Affects:* 47.
3. **30 s timers** (unlike Call Bridge): an absent player checks, or folds to a bet; at the showdown their cards stay down and they give up the pot; an absent dealer passes (before the deal the next seat deals; during the hand every bet goes back; after it the deal goes unchecked). Three in a row take a player out.
   - *Affects:* 47.
4. **Store wording:** "Play chips: no real money, nothing to buy and nothing to win." The rating questionnaire must say yes to simulated gambling; Play's policy must be reread before release (`docs/release/play-console.md`).
   - *Affects:* 47, release.
5. **Additive wire change:** `GameType.POKER`, `PokerSettings`, `PokerMove`.
   - *Affects:* 47.

### 2026-11-22 — Phase 46 built: Call Bridge (ADR 0052)
1. **Call Bridge on phone and web:** 4 players, calls 1–13, follow suit or else trump, spades always trumps, 5 rounds; the call plus a tenth per extra trick, or minus the call. Solo with three computer players at Easy / Medium / Hard; with friends in a group of four.
   - *Affects:* 46.
2. **No timers** (slow play, like Chess): leaving ends the game for everyone, placed by the totals so far. A revoke found when the deal is shown costs the revoker their call for the round.
   - *Affects:* 46.
3. **Additive wire change:** `GameType.CALL_BRIDGE`, `CallBridgeSettings`, `CallBridgeMove`.
   - *Affects:* 46.

### 2026-11-22 — Phase 45 built: hidden hands and Last Card (ADR 0052)
1. **"UNO" is built as "Last Card"**: the same kind of shedding game (match color or number, skip, reverse, draw two, wild, wild draw four, a call with one card left), under a generic name and with PingDost's own card design, because UNO is a trademarked game. The catalog entry is renamed; you can choose another name.
   - *Affects:* 45, ROADMAP, the Games tab.
2. **Nobody sees anyone else's hand, not even the host:** each player deals their own cards from secrets they committed to when they sat down; every card played is checked. Cards come from the full mix every time (it never runs out). Wild Draw Four can be played any time.
   - *Affects:* 45.
3. **An absent player's turn is draw one and pass** (30 s timers as in the other games); three in a row take them out.
   - *Affects:* 45.
4. **Call Bridge and Poker will use a rotating dealer:** that round's dealer's device knows the hands (an honest app never shows them); the deal is jointly random and checked at the round's end.
   - *Affects:* 46, 47.
5. **Additive wire change:** seat data, a start salt, private `deal` events, Last Card settings and moves; `Game` messages up to 16 KiB.
   - *Affects:* 45.

### 2026-11-22 — Phase 44 built: Chess (ADR 0051)
1. **Chess on phone and web**, solo at Easy / Medium / Hard (the user picks White, Black or random) and with a friend in a chat (the host picks a side, or it is drawn). No clocks, as planned.
   - *Affects:* 44.
2. **Draws end the game by themselves:** threefold repetition, fifty moves without a capture or pawn move, and positions where nobody can mate (no claim button). A player can offer a draw with a move; the other accepts on their turn or plays on. Resigning ends the game at once.
   - *Affects:* 44.
3. **No new dependency:** PingDost's own move generator (perft-tested) and piece art drawn in code. Additive wire change: `GameType.CHESS`, `ChessSettings`, `ChessMove`.
   - *Affects:* 44.

### 2026-11-22 — Phase 43 built: quick games, decisions taken while building (ADR 0049 third amendment)
1. **Four quick games** on phone and web: Tic-Tac-Toe and Connect Four (2 players), Dots and Boxes (2–4, boards 3×3 to 6×6) and Snakes and Ladders (2–4, toggles: a 6 rolls again, bounce back from 100). Solo play against 1 to (players − 1) computer players at Easy / Medium / Hard; Snakes and Ladders has no levels (the dice decide).
   - *Affects:* 43.
2. **Games with friends use Ludo's 30 s timers**, but an absent player's turn is played for them by the others (the Medium computer's move, which every client checks) instead of skipped; Snakes and Ladders skips, like Ludo. Three missed turns in a row take a player out. Chess (Phase 44) has no timers, as planned.
   - *Affects:* 43, 44.
3. **The Snakes and Ladders board is PingDost's own layout** (8 ladders, 8 snakes), drawn in code.
   - *Affects:* 43.
4. **Additive wire change:** new game types, settings and move messages in `games.proto`; `GameRoll.state_hash`. Older builds show "Update PingDost to play" for the new games.
   - *Affects:* 43.
5. **From Phase 42:** Play with friends from every game screen, an unread badge and message toasts on the game screen, a "Back to the game" pill in the chat, and Rematch, on both apps (Ludo included).
   - *Affects:* 43.

### 2026-11-21 — Ludo look and feel; turn timers and invites for games with friends (ADR 0049 amended, ADR 0050)
The user's 12-point list after trying Phase 41, plus four choices they made.
1. **Look and feel (solo now, the same screens later for friends):**
   - more vivid board colors;
   - 3D-looking pieces (shaded pins);
   - a dice tumble of 500–1000 ms in the roller's color;
   - pieces that bounce square by square;
   - the active player's yard glows;
   - every player has a corner panel with their own dice;
   - pieces sharing a square stack with a count.
   - *Affects:* 41 (reopened for this follow-up; ADR 0050).
2. **Always 4 pieces:** the "Quick game" (2 pieces) toggle is removed. Saved quick games are dropped.
   - *Affects:* 41.
3. **Sounds** (the user's choice: yes, with a switch): dice, hop, capture, home, win. They are generated in code (no sound files, so nothing to license) and follow a "Game sounds" switch. Fair dice were already in place: the CSPRNG with rejection sampling when solo, commit-reveal with friends.
   - *Affects:* 41.
4. **Turn timers, only in games with friends** (the user's choices):
   - 30 s to roll, then 30 s to move, shown as two countdowns.
   - If the player's app is open, it rolls and moves for them when time runs out.
   - If it is closed or offline, the others' apps skip that turn (fair dice need the roller's device). After 3 missed turns in a row the player is removed.
   - Solo games have no timers. This replaces ADR 0049's "no timers in friend games"; a turn now travels as two events (roll, then move), so everyone sees the roll at once.
   - *Affects:* 42.
5. **Play with friends** (already planned as Phase 42) is reached from:
   - a 1:1 chat or a group (a "Play a game" option);
   - the Games tab;
   - the game screen itself.
   An invitation notifies the friend.
   - *Affects:* 42.

### 2026-11-21 — New requirement: games module (ADR 0049)
The user asked for games inside the app: simple multiplayer games played with friends in a chat, a Games section, and a play-with-computer mode with difficulty levels for every game. Ludo comes first, then the others one at a time. Not in REQ: an addition.
1. **Opponents: circle friends and group members only** (the user's choice). There is no matchmaking with strangers and no server lobby. Games live in a 1:1 chat or a group; group members without a seat can watch.
2. **Computer players only when playing alone** (the user's choice). From the Games screen the user picks how many computer players (Ludo: 1–3) and the difficulty (Easy, Medium, Hard). Games with friends never have computer players. The rule holds for every game.
3. **Ludo defaults: Ludo King-style classic** (the user's choice): roll a 6 to leave base; a 6, a capture or reaching home gives another roll; a third 6 in a row ends the turn; start and star squares are safe; no blockades; exact roll to finish. The host can change the toggles (tokens 4 or 2, need a 6, blockades, stop at the first winner).
4. **Privacy:** game moves are E2EE `Content` (a new `game` body, additive) sent like reactions through the normal outbox: offline players get them from the mailbox, and phones also play over nearby and the mesh. The server keeps no games, results or stats. Dice use hash commitments so no player can steer a roll. Stats stay on the device; rewards would need their own decision later.
5. **No game engine and no new dependency:** boards and pieces are react-native-svg and Reanimated views on the phone, SVG on the web. A new tab, Games, joins Chats, Calls and Settings on both apps.
6. **Old builds** show "Update PingDost" placeholders for game events (no public release yet; the phone change is JS-only).
   - *Affects:* new Phases 41 (games core, Ludo vs computer, Games tab), 42 (Ludo with friends in chats), 43 (quick games), 44 (Chess), 45 (hidden hands + UNO), 46 (Call Bridge), 47 (Poker). Finished phases are not reworked.

### 2026-11-20 — Camera effects redone, self view movable (ADR 0048)
1. **The effects catalog is replaced** (Phase 33's 21 effects become 54 in four groups: Beauty, Lenses, Fun, Filters). Lenses are shaded and animated; beauty smooths skin with detail kept, and on the phone it also reshapes slightly. There are 11 new face warps next to Big eyes, and graded filters. Clown, Party hat and Mustache are gone. No new dependency or asset.
   - *Affects:* 33 (done; reworked on the user's request).
2. **Android tracks the head's roll** from the eye line (pure Kotlin on `FaceDetector`'s output), so lenses tilt with the head. This needs a new build; the rest runs on the installed one.
   - *Affects:* 33; the next EAS or local build.
3. **The web still has no face effects** (no tracker). It offers beauty without reshaping, the picture fun effects and the filters. A web face tracker is left for a separate decision.
   - *Affects:* 33.
4. **The self view in a video call can be dragged to any corner** on both apps (and moved with the arrow keys on the web). A tap still swaps it with the big picture.
   - *Affects:* 26, 32 (calls UI).

### 2026-11-12 — Phase 40 built: decisions taken while building (ADR 0044)
1. **Locked recordings can also be sent directly** (Delete, Stop, and Send on the round button), as in other messengers. Stop opens review as planned.
2. **The screen-reader flow is now the locked state:** a tap starts a hands-free recording with Delete, Stop (review) and Send. Phase 15's version had only Send or Cancel.
3. **Leaving the chat** (not only the app) counts as an interruption. Recording during a call is refused with a hint, since the call holds the microphone.
4. **No wire, server or native change:** the current dev build runs it. The sim peer now opens received files and voice notes and replies with what it got (a dev tool).
   - *Affects:* 40 (done, phone check open).

### 2026-11-11 — Phase 39 built: decisions taken while building (ADR 0043)
1. **A forwarded file is a new attachment** sent from the forwarding device's own encrypted copy (new key, new upload per chat), since the server copy may already be gone (ADR 0017). A file that device never downloaded (or removed) is skipped, and the notice says so.
   - *Affects:* 39 (done, phone check open).
2. **Additive wire change:** `ContentHeader.forwarded` (E2EE; the server never sees it). Older apps ignore it.
   - *Affects:* 39; 29/30 (iOS) read it the same way once built.
3. **New native dependency `expo-clipboard` 58.0.4 (MIT)** for Copy on the phone: it needs a new APK. Older builds say copying needs the latest build; nothing else in Phase 39 needs a build.
   - *Affects:* 39; the next EAS or local build.
4. **The web starts selecting from a "Select" button in the hover toolbar** (then a click on any row selects it), rather than a checkbox always shown on hover, so incoming bubbles do not move when the pointer passes.
   - *Affects:* 39.

### 2026-11-11 — Phases 36 and 37 built: decisions taken while building (ADR 0040, 0041)
1. **Emoji data:** `emojibase-data` 18.0.0 (MIT) for both pickers, loaded on first use; emoji newer than the device's font are hidden; recents and skin tone stay on the device.
   - *Affects:* 36 (done, phone check open).
2. **No Enter-to-send on a phone's hardware keyboard:** Android cannot tell it from the soft keyboard's Enter, which stays a new line. Every send jumps to the newest message.
   - *Affects:* 36.
3. **Group co-members outside each other's circle may still exchange one-to-one envelopes through the server**, refined from "1:1 envelopes refused outside the circle": group receipts, room-key requests and session repair travel one to one over Olm. Their apps drop direct content from outside the circle; calls, key claims for strangers, typing outside the group and group adds still need the circle.
   - *Affects:* 37 (done, two-phone check open).
4. **Additive wire and API changes:** `ServerFrame.circle_changed`; `ClaimKeysResponse.refusedDeviceIds`; push payload `{"t":"circle"}` (APNs alert "Circle update").
   - *Affects:* 37; 29 (iOS) handles the new push the same way as Android once built.
5. **Request details:** declining is silent (the sender sees "Requested" until the 30-day expiry); a request to someone who blocked the sender is stored as declined; a blocker must unblock before asking. Limits: 20 new requests a day, 100 pending, 1,000 per circle.
   - *Affects:* 37.
### 2026-11-10 — The user's UI/UX list: account screens, chat look and composer, Circles, people search, selection and forwarding, voice-note gestures
The user's 22-item list is in `prompts/UI_modifications.txt`; item numbers below refer to it. Planned as Phases 34–40; nothing is built yet.
1. **Circles: consent before contact (item 8).** People can message, call or add to a group only those in their circle; getting in takes a request the other side accepts. A deviation from REQ §8.1 and §8.2 (anyone could start a conversation with any username), and a change to ARCHITECTURE A2 ("the server keeps no contact list") and A4.
   - **The server stores the circle links**, by the user's choice over enforcement on the phones only. A stranger's data then never reaches the recipient's phone. The cost: a lasting "who is connected to whom" list on the server, which the privacy policy and the in-app explainer will state. The apps also drop content from outside the circle, because nearby and mesh routes have no server.
   - Name chosen by the user: **Circle**.
   - *Affects:* new Phase 37; 38 and 39 build on it. Finished phases are not reworked, but their integration tests and the sim peer must link test users first (37).
2. **People search (item 9):** username and display-name prefix from 2 characters, and email only as a whole address. At most 10 results, rate-limited, never returning anyone's email; users can turn off being found by name or by email. Replaces A2's "exact-match username lookup only". The user chose this over partial matching of everything, which would let anyone discover email addresses by typing fragments.
   - *Affects:* new Phase 38.
3. **Group members come only from the circle (item 10)**, picked several at a time. **New groups get a description field (item 11)**; the description already travels E2EE in `GroupControl` and is editable in Group info.
   - *Affects:* 37 (server check), 38 (UI). Phase 13's group model is unchanged.
4. **Account screens (items 1–5):** live username availability (a new endpoint that needs no sign-in and has a per-IP rate limit; it only reveals whether a name is free, which `by-username` already reveals to signed-in users), a password visibility toggle, a keyboard-safe layout, specific error messages, and the logo and brand colours. A failed sign-in still never says whether the email or the password was wrong.
   - *Affects:* new Phase 34 (phone only; the web has no sign-up).
5. **Chat look (items 6, 7, 12–15):** smaller screen titles, the Chats "+" floating above a full-width tab bar, a time and state on every message, bubbles at most 80% wide with the time inline when it fits, "This message was deleted" at once on both sides, and a single emoji shown large.
   - *Affects:* new Phase 35 (phone and web).
6. **Composer (items 16–19):** an emoji picker (recents stay on the device), the composer directly on the keyboard, a jump to the newest message on send, and a new-message pill.
   - *Affects:* new Phase 36 (phone and web).
7. **Selection and forwarding (items 20–21):** multi-select with copy, delete for me or everyone, and forward to up to 5 chats. A new optional `forwarded` field in message Content (an additive protocol change) marks other people's messages; one's own forwarded messages carry no mark.
   - *Affects:* new Phase 39.
8. **Voice notes by hold and slide (item 22):** hold to record, release to send, slide left to cancel, slide up to lock, then review before sending. Replaces Phase 15's tap to start, which stays for screen-reader users.
   - *Affects:* new Phase 40.
9. **A new native Android build is required** from Phase 34 on: `react-native-keyboard-controller` 1.22.7 (MIT; ADR 0039). Phase 36 may add an emoji picker.
10. **Phases 34 and 35 were built on 2026-11-10** (ADR 0039). Decided while building: the availability check takes the name as a query parameter (request logs leave queries out); an unverified sign-up's name counts as taken; the password meter only advises (the rule stays 10–128 characters); "big emoji" now means exactly one emoji.

### 2026-11-09 — New requirement: camera filters and effects in video calls (ADR 0038)
1. **21 effects** (beauty, face, colour and fun) drawn on the device before encryption: Android for all of them, the web (Chrome and Edge) for all but the face ones.
   - *Affects:* new Phase 33. No protocol or server change.
2. **Face tracking uses Android's built-in `FaceDetector`**, not MediaPipe or ML Kit: MediaPipe Tasks send usage metrics to Google, and ML Kit's terms are not OSI. Face effects on the web are deferred.
3. **A new native Android build is required** (calls module).

### 2026-11-09 — New requirement: calls change while they go on (ADR 0037)
1. **Voice ↔ video without hanging up.** Voice → video is a request the other side accepts or declines; video → voice applies at once on both sides. Every call now carries a video section in its SDP; with an app from before this change, switching is refused with a notice.
   - *Affects:* new Phase 32. 25, 26 (done parts) are not reworked; the protocol change is additive (`CallSignal.TYPE_MODE`, `screen_sharing`).
2. **Screen sharing**, one app (Android 14+; a window in browsers) or the whole screen, after the system's or browser's own consent. PingDost's own window/tab never appears in the share. No screen audio.
   - *Affects:* 32. iOS screen sharing (ReplayKit) goes to 29/30.
3. **Background:** the call already ran in a foreground service (26); it now also holds wake and Wi-Fi locks. **Video calls shrink into picture-in-picture** when the user leaves the app; without it the camera pauses until the app is back (privacy default, not asked for by the user). In the app, a mini call window replaces the full-screen call when the user goes elsewhere; on the web, a minimized call window and browser picture-in-picture.
   - *Affects:* 32; iOS picture-in-picture goes to 29/30.
4. **Front/back camera** already existed on Android (26); the back camera's self view is no longer mirrored, and the web gets "Next camera".
5. **Camera filters:** feasibility only (ADR 0037); not built until the user decides.
6. **A new native Android build is required** (calls module, manifest, `with-call-pip` plugin).

### 2026-11-07 — New requirement: the whole UI redone for Gen Z and Gen Alpha, configurable by the user (ADR 0035)
1. **The UI of both apps was replaced by the "Pop" design system.** Requirements from the user: light and dark mode; several color schemes; configurable from settings; interactive animations; standard UI/UX guidelines; icons instead of emoji where applicable. Done before the open phases, by the user's choice.
   - *Affects:* new Phase 31. Finished phases are not reworked beyond their look; their behavior and tests are unchanged.
2. **Appearance is stored per device and never leaves it.** Not a change to the privacy promise; it adds no server data.
3. **Notification text and previews no longer carry emoji** ("Photo", not "📷 Photo"): `attachmentText` returns plain text and the UI draws the icon.
   - *Affects:* 11, 12, 15 (labels only).
4. **Quick reactions changed** to ❤️ 😂 🔥 😮 😢 👍 (🔥 in, 🙏 out). Older reactions still display: any emoji is valid content.
   - *Affects:* 11, 17.
5. **A new native Android build is required** (`react-native-svg`, `expo-haptics`, `expo-font`). Existing dev builds cannot run this JS.

### 2026-11-06 — Android: `DETECT_SCREEN_CAPTURE` is no longer blocked (corrects Phase 27, ADR 0030)
1. **`DETECT_SCREEN_CAPTURE` stays in the manifest.** On Android 14+, expo-screen-capture 58.0.6 registers its screenshot callback as soon as the module loads, whether or not anything listens. Phase 27 blocked the permission that call needs, so builds since then crash at launch on Android 14+ (`Permission Denial: registerScreencaptureObserver`, then `Capture observer already registered`). It is a normal permission: granted at install, no prompt, no access to images. The app still has no screenshot listener. `READ_MEDIA_IMAGES` stays blocked: only the listener for older Android versions uses it, and that code checks first. Needs a new native build.
   - *Affects:* 27 (done; release builds carried the same block).

### 2026-11-03 — Phase 30: iOS nearby and mesh, code only (ADR 0033)
1. **Phase 30 started before Phase 28 was done** (no iPhone, Apple account or Mac): the user asked for Phases 29 and 30. The code and Linux-testable core were written; the phase stays 🔄 until the device matrix (`docs/ops/nearby-ios-matrix.md`).
   - *Affects:* 30.
2. **Between Android and iOS the iPhone always connects** (ADR 0023's "lower token connects" cannot work: iOS cannot advertise a token). Android is unchanged; two iPhones both connect and the duplicate rule closes one.
   - *Affects:* 30 (done), 21–23's design (no Android change).
3. **MultipeerConnectivity and Wi-Fi Aware are deferred** (the phase called them optional): BLE is the only shared path; revisit after device measurements.
   - *Affects:* 30 (open), later.
4. **New dev tool: the Swift toolchain in Docker (`swift:6.4.2-noble`, Apache-2.0)** runs the iOS nearby core's tests on Linux and in CI. Not shipped.
   - *Affects:* 30 (done), CI.

### 2026-11-03 — Phase 29: iOS push and calls, code only (ADR 0032)
1. **Phase 29 started before Phase 28 was done** (Apple account, iPhone and Mac still missing): the user asked for Phases 29 and 30. The code that needs no Apple account was written; the phase stays 🔄 until device checks.
   - *Affects:* 29.
2. **On iOS the wake push is a visible alert with the constant text "New message"** (and `content-available`), not a data-only wake (A2, ADR 0015). iOS never delivers silent pushes to a force-quit app. The alert holds no content (REQ §4.1 holds); the app hides it while open and removes it after fetching. When the app cannot run, mute and preview settings cannot apply to it.
   - *Affects:* 29 (done), 12's design on iOS only.
3. **A Notification Service Extension that decrypts is deferred:** it would share Olm sessions across processes, which cannot be proved safe without a Mac and a device.
   - *Affects:* 29 (open), later.
4. **APNs is called directly** (token auth, `node:http2` + `jose`), not through FCM: VoIP pushes need APNs anyway, and Google then never sees iPhone pushes. New variables `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY_BASE64`, `APNS_BUNDLE_ID` (A11).
   - *Affects:* 29 (done), 20 (staging `.env`).
5. **iPhone calls use CallKit for every incoming call** and are kept out of the Phone app's Recents (iCloud syncs it). No new dependency: a Swift half of `modules/pingdost-calls`.
   - *Affects:* 29 (done).

### 2026-11-03 — Phase 28: iOS groundwork without a Mac (ADR 0031)
1. **Phase 28 started before its prerequisites** (Apple account, iPhone, Mac/EAS): the user asked to start it. Only no-cost groundwork was done; the phase stays 🔄 until the device steps.
   - *Affects:* 28.
2. **iOS builds go through a manual macOS GitHub Actions workflow** (unsigned simulator build) and Linux prebuild checks; device builds are decided once the Apple account exists (EAS or a signed CI archive).
   - *Affects:* 28, 29, 30.
3. **No video compression on iOS yet:** videos up to 100 MB are sent as they are; larger ones are refused with a message, until an AVFoundation module exists (REQ §10.1 allows sending originals that fit).
   - *Affects:* 28.
4. **Google Sign-In on iOS needs its own public variable** `EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID` (A11); without it iOS hides the button.
   - *Affects:* 28.

### 2026-11-02 — Phase 27: hardening and release readiness (ADR 0030)
1. **A per-sender mailbox budget** (REQ §18 asks to protect against never-delivered queues, without numbers): an account may leave at most 5,000 envelopes per recipient device and 32 MiB of ciphertext in the mailbox per 24 h; beyond that a `Send` is answered `RATE_LIMITED` and stays in the sender's outbox. Online deliveries are not counted.
   - *Affects:* 27 (done).
2. **The mailbox migration drains its backlog in one run, with bulk Mongo writes.** One batch per poll could let staged envelopes outlive their Redis safety TTL (the load test lost 9,400 of 10,000 that way). REQ §19.2's behaviour (verified write before the Redis delete) is unchanged.
   - *Affects:* 27 (done), 08's design (ADR 0010 budget unchanged).
3. **Atlas Free (M0) allows 100 operations per second** (REQ §22 lists only its 512 MB). It is the first capacity limit (docs/ops/capacity.md); a device-owner cache cuts the per-message reads.
   - *Affects:* 27 (done), operations.
4. **Backups exclude more** (REQ §18): the nightly dump also leaves out `attachments`, `email_otps` and `job_locks`. The privacy policy states that security events and abuse reports can stay in a dump up to 7 days past their TTL, and that encrypted remnants can stay in Valkey's append-only file and the host's VPS snapshots for a while.
   - *Affects:* 20 (script), 27 (done).
5. **No crash-reporting SDK; 64-bit Android only for the first release; TURN over TLS stays off** (decisions the plan left open; ADR 0030).
   - *Affects:* 27 (done), 26, 28.
6. **Screenshots are blocked on the recovery-phrase screens** with expo-screen-capture 58.0.6 (MIT; Phase 19 handoff). Its screenshot-listener permissions (`READ_MEDIA_IMAGES`, `DETECT_SCREEN_CAPTURE`) are removed in `app.json`. Needs a new native build.
   - *Affects:* 19, 27 (done).
7. **Release build fixes:** R8 keep rules for react-native-webrtc (the release build had failed since Phase 26) and `SYSTEM_ALERT_WINDOW` removed from the manifest (ADR 0030).
   - *Affects:* 26, 27 (done).
8. **The Play internal-testing release, the staging retention audit, the restore practice and the load re-run on the VPS are left to the user** (they need the US$25 Play account, the VPS or real devices).
   - *Affects:* 27 (open items).

### 2026-11-01 — Phase 26: Android calls (ADR 0029)
1. **Incoming calls use a full-screen-intent call notification and a local module, not a `ConnectionService`.** The phase asked to choose; react-native-callkeep (self-managed ConnectionService) was evaluated and not taken (Telecom coupling, unverified on the new architecture), notifee is unmaintained since 2024. So there is no system call log, car or headset-button integration.
   - *Affects:* 26 (done), 27 (a ConnectionService if wanted; Play Console declarations for `USE_FULL_SCREEN_INTENT` and the `phoneCall` foreground service).
2. **"A call while a GSM call is active" is read from the audio mode** (in a call or ringing), so no `READ_PHONE_STATE` permission is asked. Such a call answers new PingDost invites busy. A GSM call that starts during a PingDost call is not detected; Android's audio focus decides.
   - *Affects:* 26 (done).
3. **A Calls tab** (not in the plan) holds the phone's local call history, call back, the full-screen permission state and Force relay (TURN).
   - *Affects:* 26 (done).
4. **Phase 12's `calls` notification channel is replaced** by the native `incoming_calls` channel (it plays the ringtone), `ongoing_calls`, and `missed_calls`; the old channel is deleted on start.
   - *Affects:* 26 (done).

### 2026-11-01 — Phase 25: calls, TURN and web calls (ADR 0028)
1. **The server learns that a call invite was meant for an offline device.** Signaling is E2EE (REQ §12.2 asks only for authenticated signaling), but an invite carries `PacketFlag.RING` so the gateway can send that device a content-free `{"t":"call"}` push. The server keeps only the time of the last call push per device, in memory, for 15 s. Without it, a callee whose app is closed could not ring.
   - *Affects:* 25 (done), 26 (the phone's call wake), 27 (privacy notice).
2. **A call rings every device of the callee, linked browsers included; the first to answer takes it**, the others are told "answered elsewhere". A reject or busy on any device ends the call. REQ says nothing about several devices.
   - *Affects:* 25 (done), 26.
3. **TURN over TLS (5349) is optional and off on staging.** coturn runs as `nobody` and cannot read Caddy's root-only certificate files; the runbook describes a copy step. Plain TURN on 3478 UDP/TCP is set up.
   - *Affects:* 25 (done), 27 (decide for production).
4. **coturn uses host networking on the VPS**, not Docker-published ports (one proxy per relay port would be heavy). Its ports must be opened in Hostinger's panel firewall (and in ufw, if it is on). The dev Compose profile allows Docker's bridge as a relay peer so relay-to-relay works on one PC; staging refuses every private range.
   - *Affects:* 20, 25 (done).
5. **The TURN username carries the user ID** (`<expiry>:<user ID>`, as planned). coturn logs a line only for problems; those lines can name it with the client's address, and rotate with the other container logs (about a week).
   - *Affects:* 25 (done), 27.
6. **The call history is per device**, a sealed engine setting (at most 200 entries), never synced to linked browsers or uploaded.
   - *Affects:* 25 (done), 26.
7. **Web calls run in whichever tab the user uses**, not only in the tab that holds the connection: every tab runs a call manager on the leader's engine, and the Web Lock `pingdost-call` keeps one call per browser.
   - *Affects:* 25 (done).
8. **New dev dependency: werift 0.25.2** (MIT; its media dependency mediabunny is MPL-2.0, an OSI license) in `tools/sim-client` only, so a headless peer can make and answer real WebRTC calls (tests, and single-phone checks in Phase 26).
   - *Affects:* 25 (done), 26.

### 2026-11-01 — Phase 24: files over the mesh (ADR 0027)
1. **No Wi-Fi bulk path yet: files move over BLE only.** The plan had an optional Wi-Fi Aware or Wi-Fi Direct path. It was evaluated (ADR 0027) but not built: it cannot be tested without two phones, and Wi-Fi Aware hardware support varies. The default mesh file limit is therefore **25 MB** (configurable 10–100 MB in Settings → Nearby messaging, with a time estimate), not REQ's 100 MB.
   - *Affects:* 24 (done), 27 (Wi-Fi Aware once measured), 30.
2. **"Acknowledged after full verification" is the ordinary E2EE delivery receipt, held back.** The manifest says `mesh`; the recipient sends its delivery (and read) receipt only after assembling the file and checking the chunk-hash list, every AEAD tag and the whole-file hash. Per-chunk mesh ACKs only hand storage over from one holder to the next.
   - *Affects:* 24 (done).
3. **Mesh files go only to the contact's phones in a direct chat.** Groups, the sender's other phones and linked browsers are not sent the file over the mesh. A browser fetches it from the phone once online (ADR 0021). If the Internet returns mid-transfer, the file still completes over the mesh only.
   - *Affects:* 24 (done), 27.
4. **Per-chunk integrity is the chunk's own hash (checked by relays) plus the sender's signature (checked by the recipient)**, not a hash list sent ahead. The manifest's list hash is still checked at the end.
   - *Affects:* 24 (done).
5. **The simulation harness is in `packages/message-engine/src/mesh/`** and the key files moved accordingly (`packages/attachments/src/mesh*.ts`, `apps/mobile/src/nearby/files.ts`, `chunk-store.ts`), not `packages/mesh-protocol/src/chunks/*`.
   - *Affects:* 24 (done).

### 2026-11-01 — Phase 23: mesh store-and-forward relay (ADR 0025, ADR 0026)
1. **"Boot restart" is a notification, not a service start.** The plan asked for an optional, best-effort restart at boot. The relay's logic runs in the app's JavaScript, which Android does not start at boot, so a service started then would hold Bluetooth without relaying anything. With "Remind me to turn it back on" (Settings → Nearby relay, off by default), a `BOOT_COMPLETED` receiver posts "Nearby is paused since the restart"; opening PingDost starts nearby and relaying again.
   - *Affects:* 23 (done), 27 (a headless start, if wanted; the Play declaration for `RECEIVE_BOOT_COMPLETED`).
2. **Delivered-ID lists are not authenticated.** Holders drop copies that a peer says were delivered, so a malicious peer can make others drop copies; it could already drop what it carries itself. The sender never drops its own copy on such a list: only the E2EE receipt, or sending it another way, settles the message.
   - *Affects:* 23 (done), 27 (an authenticated delivery proof if abuse appears).
3. **Relay-visible data** (REQ §11.3 allows routing identifiers): daily routing tokens for the recipient and the sender, packet ID, times, hop budget, copies, size, crypto type, and for group traffic the group ID and Megolm session ID. A phone announces its tokens for the whole TTL window to every phone it links to, so the daily rotation hides little from a relay that meets it. No device IDs, names or contents. The Nearby relay screen says this.
   - *Affects:* 23 (done), 27 (privacy notice).
4. **Relaying is part of nearby messaging.** It needs nearby messaging on and is its own opt-in, off by default. The foreground service runs while nearby is on, and its notification reads "PingDost nearby relay active" while relaying. Turning relaying off stops taking and passing on other people's packets at once; packets already held stay until they expire or the user clears the relay cache.
   - *Affects:* 23 (done).
5. **The simulation harness is `packages/message-engine/src/mesh/`**, not `packages/mesh-protocol/test/sim/`: the scenarios need real engines, and `mesh-protocol` sits below the engine.
   - *Affects:* 23 (done).
6. **Nearby recognition stays key-based (ADR 0026).** Contact-only recognition would need a new protocol (A10). Strangers in range can recognise a phone's public device key, as ADR 0024 already says.
   - *Affects:* 23 (done), 27, 30.

### 2026-11-01 — Phase 22: direct nearby messaging (ADR 0024)
1. **After the recipient's phone acknowledges a message over Bluetooth, the state is `sent_to_server`, with the path recorded on the delivery row.** REQ §8.3's names have no state for "the recipient's own phone took it over Bluetooth". The state machine already means "the next hop holds it; only the E2EE receipt delivers it", so the state is reused. Labels and message info name the path ("Sent over Bluetooth to the recipient's phone — not yet delivered") and never show the raw name.
   - *Reason:* a new state would touch the shared enum, both stores, history sync and both UIs, for the same meaning.
   - *Affects:* 22 (done), 23 (relay acceptance stays `relayed`).
2. **The handshake shows strangers this phone's public device key.** While nearby messaging is on, a PingDost phone in range sees that a PingDost phone is near and, once linked, this device's Ed25519 public key. It does not see the device ID, account, name or number, and the app looks nothing up on the server. The key is stable, so a stranger could recognise the phone again. The Settings screen says this. Contact-only recognition (no stable identifier) needs its own protocol, so Phase 23 will consider it under a separate ADR.
   - *Affects:* 22 (done), 23, 27 (privacy notice).
3. **Nearby messaging is off by default and local to each phone.** REQ says nothing about a default. Turning it on goes through a screen that explains the permission first.
   - *Affects:* 22 (done), 27.
4. **An offline fan-out is partial.** When the sender's own directory is not cached (it never needed it), the contact's devices get the message now and the sender's own linked browsers get their copy once the Internet is back. Before this, the whole message waited.
   - *Affects:* 22 (done).

### 2026-10-31 — Phase 21: nearby spike (ADR 0023)
1. **No Google Nearby Connections.** The Phase 21 plan had an optional Nearby Connections path for bulk transfer between Android phones, and Phase 24 would have used it. `play-services-nearby` is closed source under the Android SDK License, which breaks the "permissive or OSI licenses" rule, and it needs Google Play services.
   - *Decision:* the user chose BLE only, with no Google library (2026-10-31).
   - *Trade-off:* no ready-made Wi-Fi upgrade. Phase 24 evaluates Android's own Wi-Fi Aware (which iOS 26 also supports) and Wi-Fi Direct as an optional fast path, and otherwise moves files over BLE, where 100 MB takes many minutes.
   - *Affects:* 21 (done in code), 24, 30.
2. **Nearby needs Android 8.0 (API 26) or newer.** The app still installs from Android 7.0 (minSdk 24); there the nearby screen says the phone is too old. REQ names no minimum version.
   - *Affects:* 22, 27.
3. **BitChat-android is GPL-3.0, not public domain** (the plan said "public domain; confirm the license"). It changed from MIT to GPLv3 in 1.7.x. It is used as a design reference only; no code is copied.
   - *Affects:* 21–24.
4. **The BLE link itself is not paired or encrypted.** Pairing shows system dialogs and leaves a lasting bond identifier. Confidentiality and integrity come from the E2EE layer and Phase 22's signed handshake (REQ §11.3).
   - *Affects:* 22, 23.

### 2026-10-31 — Phase 20: staging deployment (ADR 0013 verification)
1. **Atlas Free allows 500 connections** (REQ §22 says 100), 0.5 GB, 100 ops/s and 10 GB in plus 10 GB out per 7 days (checked 2026-10-31). Nothing changes in the code; the alerts use these numbers.
   - *Affects:* 20, 27.
2. **Monitoring is healthchecks.io plus UptimeRobot, without Grafana.** The server pings a heartbeat (`HEARTBEAT_URL`, new optional variable) from its job loop, and `deploy/scripts/monitor.sh` checks the REQ §18 metrics, Valkey, disk and RAM every 5 minutes and reports problems as a failed ping (one email path for everything).
   - *Trade-off:* no dashboards or history; UptimeRobot's free plan is non-commercial only, so production (Phase 27) needs another outside checker or a paid plan.
   - *Affects:* 20, 27.
3. **`/metrics` is not reachable from the internet** (Caddy answers 404); the monitor reads it inside the VPS. **Caddy keeps no access log** (attachment URLs carry their signature in the query string).
   - *Affects:* 20.
4. **Logs rotate by size** (5 × 10 MB per container), about a week at staging volume, instead of a strict 7 days.
   - *Affects:* 20, 27.
5. **No COEP header** on the web app: the WASM needs no shared memory, and COEP would block Cloudinary avatars. COOP is `same-origin`.
   - *Affects:* 20, 25 (recheck if calls need isolation).
### 2026-10-31 — Phase 19: backup, recovery and replacing the primary phone (ADR 0022)
1. **The recovery phrase's entropy is kept in the phone's secure storage** after it is shown once, so later backups reuse it. REQ §6.3 says the key must never reach the server, analytics or logs (it does not); REQ §7.5 asks for recovery keys in OS secure storage where practical.
   - *Trade-off:* someone with the unlocked phone can make a new backup, but cannot see the phrase that opens it.
   - *Affects:* 19 (done), 27.
2. **A restored phone is a new device**, so no 1:1 Olm session is restored or "marked stale": there are none. Contacts are asked for new sessions (`SessionReset`) and resend what the lost phone missed. This replaces the plan's "sessions marked stale, then reset".
   - *Affects:* 19 (done).
3. **Key-change notices:** only a changed account key shows "safety number changed" and resets verification. A new phone under the **same** account key (approved, or restored) shows "moved to a new phone; the safety number is unchanged" in the direct chat and **keeps** verification. Linked browsers add no notice. The Phase 19 plan said every `keyVersion` change resets verification.
   - *Reason:* only the account key's holder can certify a phone (ADR 0008), and the number the user compared did not change.
   - *Affects:* 19 (done).
4. **Only the active primary phone approves a new phone** (it alone holds the account key); a linked browser can only deny. The plan allowed a linked web device "if the policy allows".
   - *Affects:* 19 (done), 27.
5. **Approving from the old phone moves no history**; the app says to back up first and restore instead.
   - *Affects:* 19 (done), 27 (an online hand-over).
### 2026-10-31 — Phase 18: history sync and web attachments (ADR 0021)
1. **The server never holds sync data, not even briefly.** REQ §13.2 allows a relay to hold encrypted sync chunks "temporarily, with strict short expiry". PingDost relays them only to the online device, in memory, and otherwise answers `RECIPIENT_OFFLINE`.
   - *Reason:* nothing to expire or delete, and a test can prove no writes. Both devices are online during a sync anyway.
   - *Trade-off:* the phone must be online and PingDost open (or within 30 s of leaving it): there is no push wake for a sync, and the browser says "Phone offline — sync paused" meanwhile.
   - *Affects:* 18 (done), 27 (a wake for sync, if wanted).
2. **`device_sync_state` (REQ §14.1) is a sealed engine setting, not its own table**, on the phone (SQLCipher) and in the browser (Dexie).
   - *Reason:* one small JSON state per linked browser, written in the same atomic `apply` as each batch, with the same encryption as everything else.
   - *Affects:* 18 (done). Migration 002's empty `device_sync_state` table stays unused.
3. **History from before pairing comes with a cap per conversation (500 newest messages in the window) as well as the window.** REQ asks for a configurable duration/count; the window is 7/30/90/365 days in the browser's Settings.
   - *Affects:* 18 (done).
4. **Files sent before a browser was linked come from the phone, up to 25 MB by default (10–100 MB in Settings).** Larger ones say to open them on the phone. There is no video compression in the browser: a video over 100 MB is refused there.
   - *Affects:* 18 (done), 27.

### 2026-10-20 — Phase 15: attachments on Android (ADR 0018)
1. **Video compression uses AndroidX Media3 Transformer in a local Expo module (`apps/mobile/modules/pingdost-media`), not react-native-compressor.** ARCHITECTURE A6 and the Phase 15 plan named react-native-compressor, to be re-validated; REQ does not name one.
   - *Reason:* react-native-compressor 2.0.3 is maintained, but it pulls a Nitro C++ build, a JitPack LAME build and LGPL audio libraries we do not need. Media3 (Apache-2.0, Google) is already in the app through expo-video and expo-audio, and it has hardware encoders, progress and cancel.
   - *Trade-off:* about 150 lines of Kotlin to maintain; iOS (Phase 28) needs its own implementation.
   - *Affects:* 15 (done), 28.
2. **Attachment captions are searchable.** Phase 11 indexed text messages only and left captions open.
   - *Affects:* 15, 17 (the web store follows the store contract).
3. **The `AttachmentManifest` gains media details (width, height, duration, voice-note waveform; add-only fields).** Receivers lay out and label files before downloading them.
   - *Affects:* 15, 18 (web reads and writes them).

### 2026-10-20 — Phase 14: attachment staging (ADR 0017)
1. **The local S3 test service is SeaweedFS, not MinIO.** ARCHITECTURE A1 and the Phase 14 plan named MinIO; REQ does not.
   - *Reason:* MinIO's community edition is no longer distributed, and its image pulls were denied on the dev PC. SeaweedFS is Apache-2.0 and serves the same S3 API.
   - *Trade-off:* none in production: `fs` on the VPS disk is the production store, and `s3` stays an R2 option that needs a card.
   - *Affects:* 14 (done), 20.
2. **A total staging cap (`ATTACHMENT_TOTAL_QUOTA_BYTES`, 30 GiB) is added next to the REQ per-user quota.** When it is full, uploads get `ATTACHMENT_STAGING_FULL` (503) until space frees up; nearby transfer (Phase 24) still works.
   - *Reason:* the 50 GB VPS disk is shared with everything else.
   - *Affects:* 15 (show the error), 20 (disk sizing).

### 2026-10-19 — Hosting: one Hostinger VPS, Valkey only (ADR 0013)
1. **Upstash is dropped; the hot mailbox is self-hosted Valkey on the VPS.** REQ §2, §4, §17 and §22 name Upstash Redis.
   - *Reason:* Upstash free (500K commands/month) fits only about 50–60 active users (ADR 0010). Valkey costs nothing extra and was already the dev and test path.
   - *Trade-off:* we run Valkey ourselves (AOF, `noeviction`, a password, never exposed). Losing the VPS loses envelopes still in the Redis stage.
   - *Affects:* 20, 27. Phase 08 is done; ADR 0010 now points to ADR 0013.
2. **Host: one Hostinger KVM VPS (KVM 1 or 2, `x86_64`), bought by the user. Nothing else is paid.** This replaces "Hosting provider decided in Phase 20" (2026-10-18, item 10) and the Oracle Always Free candidate.
   - On the VPS, one Docker Compose stack: API, worker, Valkey, Caddy, attachment staging (`fs`) and coturn.
   - On free tiers: Atlas M0, Cloudflare DNS and Pages, GitHub Actions/GHCR, email and FCM.
   - *Reason:* the user's choice.
   - *Affects:* 14 (`fs` is the production store), 20, 25, 27.
3. **A production `REDIS_URL` must carry a password.** `@pingdost/config` enforces it.
   - *Affects:* 20.

### 2026-10-18 — Phase 3: Android native crypto build
1. **Android ships for 64-bit ABIs only** (`arm64-v8a`, plus `x86_64` for emulators). Phones that run a 32-bit-only Android (some low-end and Android Go devices) cannot install the app for now.
   - *Reason:* the chosen binding, ubrn's `jsi2` JSI player (ADR 0005), ships prebuilt only for 64-bit ABIs.
   - *Mitigation:* build the player for `armeabi-v7a` from ubrn's sources, or switch to ubrn's classic `jsi` flavour. Revisit in Phase 27 with real device data (REQ §14.1 asks for low-end device tests).
   - *Affects:* 03, 20, 27.
2. **Android Auto Backup is disabled** (`allowBackup: false`). REQ does not ask for it; ADR 0003 forbids restoring Olm state from backups. Account recovery stays with Phase 19.
   - *Affects:* 03, 19.

### 2026-10-18 — Initial planning deviations
1. **iOS deferred.** Android + web first; iOS moves to Phases 28–30. REQ §3 says all three platforms at launch, so iOS launch readiness is still required before a "full" launch.
   - *Reason:* the user has Android phones and no Mac or iPhone.
   - *Affects:* all mobile phases.
2. **Google-only social login in v1; Facebook deferred.**
   - REQ §3 lists Google + Facebook, while §6.1 lists only Google.
   - *Reason:* the user's choice; Facebook production login needs Meta app review.
   - *Affects:* 05–07.
3. **Worker is a second entrypoint** (`apps/server/src/worker.ts`), not `apps/worker`. `RUN_WORKER_IN_PROCESS` can co-host it with the API.
   - *Reason:* simpler deployment on a single small VM.
   - *Affects:* 05, 08.
4. **`REDIS_URL` replaces `UPSTASH_REDIS_URL`/`UPSTASH_REDIS_TOKEN`.** One native-protocol URL works with Upstash or self-hosted Valkey.
   - *Reason:* provider portability (REQ §21), given the free-tier command limits.
   - *Affects:* 01, 08, 20.
5. **No BullMQ or QStash initially.** Jobs use a small scheduler with Mongo leases, which REQ §21 allows.
   - *Reason:* the Upstash 500K commands/month free tier.
   - *Affects:* 05, 08.
6. **Temporary attachment staging uses an `AttachmentStore` interface** with `fs` (VPS disk, REQ §22) and `s3` (R2/MinIO) adapters.
   - *Reason:* REQ §10.3 (R2) conflicts with §22 (VPS storage); hosting is not chosen yet.
   - *Affects:* 14, 20.
7. **Cloudinary is used only for user profile avatars** (REQ §22). Group name and avatar are E2EE group-control content and are not stored on the server.
   - *Reason:* privacy.
   - *Affects:* 06, 13.
8. **Web devices authenticate only by QR pairing** from the primary mobile device; there is no password or Google login on web.
   - *Reason:* REQ §6.2 / §13.1 device model.
   - *Affects:* 16.
9. **REQ §20's Phase 0 spikes are scheduled just-in-time.** The crypto gate comes first (Phases 2–3); the other spikes open their tracks (8, 14, 21, 24, 25).
   - *Reason:* only the crypto choice shapes the core architecture; transports sit behind interfaces.
10. **Hosting provider decided in Phase 20.** Development is local on Docker until then.
    - *Reason:* the user's choice.
11. **Project is open source.** The license is confirmed in Phase 1 (AGPL-3.0-or-later recommended).
    - *Reason:* the user's choice.
12. **New env vars** (ARCHITECTURE A11), for example `MESSAGE_MIGRATION_POLL_SECONDS`, `MESSAGE_ONLINE_ACK_TIMEOUT_MS`, `ENVELOPE_MAX_BYTES` and `GOOGLE_CLIENT_IDS`. `GOOGLE_CLIENT_SECRET` is unused because sign-in verifies ID tokens.
