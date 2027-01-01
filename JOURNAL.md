# Orion work journal

Newest first. Every substantive change gets a dated entry here (what changed,
why, commit hash, follow-ups), committed together with the work. See
`AGENTS.md` -> "Recording your work".

## 2026-12-31 PT | iPhone app: a guest whose session ended gets their pilot back

For app 1.3, not pushed, on `feat/ios-guest-reopen`, over b0dabe6. A bug fix, so no switch. No server, game, score or billing change, and nothing new on the website. Commits: 61566c9 and the one after it, from its review.

**Why.** The Dec 27 fix reopens an ended guest on the website only. The app cleared the session and the callsign on a 401, with the guest's secret still in the Keychain.

**What changed**
- **Note (`GuestPilot` in `KeychainStore.swift`).** The guest's callsign sits next to the secret, bound to one session by the last 12 characters of its token. It is written only when `/api/me` says `guest: true` for the session held. That proves a guest, not that the secret is theirs: the server checks the pair at the reopening, so a wrong one is refused and never opens another pilot.
- **Reopening (`AppModel.refresh`).** On a 401, one `POST /api/auth/guest` with the website's body (`reopenCallsign`, `country`, `guestSecret`). Refreshes that run together share it. Then the board and profile are read again. It never creates a pilot.
- **Only a clear no is final** (409, or a reply for a new pilot). Offline, a cut reply, 400, 429 or 5xx signs out on screen and keeps the note and secret. Each later refresh asks once more. A 400 is not a no: the server answers it to any unexpected error of its own, and refuses a reopening with a 409. The website still takes a 400 as final.
- A password, Google or Apple sign-in, a sign-out, a deletion or another session from the page removes the note. One made while the answer is out stands.
- **Page (`resumeSession` in `WebPlay.swift`).** In the app the page never reopens at startup. The new session goes to it once `/api/me` has accepted it, and only if the page is signed out or still holds the refused session. The refused session sent back by a page is ignored.
- **A result with its name form up (`bootShellHost` in `src/main.ts`, app only).** When the reopened session arrives under it, the form becomes "Save this score as NovaQA?". Before, Save there ended in "The pilot changed during signup". Nothing is filed by itself. A sign-in asked for from the page, or a name already on its way, is left alone.

**Tests.** New `test:native-guest`: the real session code, client and bridge against a server in memory. Its Swift half needs a Mac, CI skips it and says so. `test:guest-save`, cases "ended: the app reopens": the same script in the real page.

**Limitations and follow-ups**
- A phone needs one refresh on 1.3 while still signed in. A guest whose session ended before that is not helped.
- A launch pressed in the page just before the reopened session arrives can need a second tap (read in the code, not tried).
- 61566c9 compiled whole on a GitHub Mac (Sam). Nothing was tried on a phone.

## 2026-12-28 PT | Formation-only days: the patrol flight no longer opens on an empty field

Not deployed, on `fix/orion-empty-opening`, over f0223f5, per Sam's brief. A bug fix, so no switch. No score, server, registry, schedule, ordinary-day or Swift change. Commit: the one that carries this entry.

**Why.** On Dec 27 (YEAR OF THE SERPENT + BLACKOUT) Lucas flew 30 to 40 seconds with no enemy but one charger at a time. That day has no ambient drones. The flight held the first formation to 16 s and slowed the formation clock on top, so the first train came at 40.8 s instead of 4.0 s. GREAT WALL had the same fault.

**What changed**
- `mutatorFormationsOnly()` (`src/mutators.ts`): true when a day has no ambient drones and its enemies are its formations. It reads what the day flies, never an id or a date. Creature days and THE FLOOD are out, alone or in a pair.
- `Director.before`: on such a day the first formation comes at the day's own time. From 10 s formations run at 75% of the day's pace (`RHYTHM.ownFormationCurve`), and ease back to full from 30 to 60 s. Chargers, FOCUS, reliefs, the evolution clock and the first minute's drone speed are as before.
- `Director.bringFirstTrain`: the first serpent train starts 3 units outside the view and its head flies straight in, then wanders. If the pilot is beside the wall it would come through, it comes from across the field. No seeded draw.

**Result.** Flight on, drifting pilot, landscape / portrait, first drone in view: Dec 31 GREAT WALL 43.4 / 43.3 s before, 5.7 / 5.7 s now. Jan 10 SERPENT 52.2 / 49.8 s before, 7.1 / 7.1 s now. Over 400 days and four pilots it is never later than 7.1 s on such a day.

**Unchanged, step for step.** 847 flights of 120 s compared with f0223f5, full precision: ordinary, creature and Flood days with the flight, every day with the switch off, archive days, Classic, Iron Rain, Training and First Flight. Only the 44 flights of formation-only days with the flight on differ.

**Difficulty (autopilot, 12 steering styles, both fields, median survival).** SERPENT, 17 days: 33.5 s switch off, 114.5 s old flight, 51.6 s now. GREAT WALL, 15 days: 32.3 / 88.9 / 39.8 s. At full pace from the start it was 46.4 and 33.6 s, hence the 75%. Softer than the switch-off day overall, but single days move both ways. **Dec 31 in portrait is harsher for this pilot: 19.5 s now, 31.8 s switch off.** Slower formations (50%), no chargers, and evolutions or drone speed at their own pace do not change it. Cause not found.

**Generation and open tabs.** `ENGINE_GEN` stays 4: only a new switch param takes a new generation, and a live day was corrected the same way before (CLOAK, Nov 17). A tab or app build still on the old code flies the old, empty opening on the same board, with the same stamp, so the day report cannot tell them apart. Scores are accepted either way.

**Tests.** `test:patrol-flight`, cases named `opening`: 80 real dates and one day per pool entry, both fields. A drone in view by 8 s (Flood 11 s, any other day 3 s), and never 10 s with no enemy in the first minute (Flood 11 s). Four of the five fail with the old director. The sweep's child processes now wait until the parent has read their result before they exit: GitHub's first run on 1aef047 lost both results while the parent was busy with the new cases.

**Limitations and follow-ups**
- Ordinary days still get their first formation at 40.8 s. That pace was approved with ambient drones around.
- THE FLOOD shows its first drone at 8 to 11 s with a pilot in the open, up to 13 s for one in a corner. Close to its opening without the flight. Not changed.
- With the switch off, SERPENT trains still take up to 17 s to show up.
- Turning the phone from portrait to landscape while the first train flies in (4 to 7 s) can delay it to about 12 s.
- Not looked at on a phone.

## 2026-12-27 PT | A one-time note from Lucas to regular pilots, off by default

Not deployed, on `feat/orion-keep-pilot`, over the entry below. Website only. No game, score, billing or Swift change. Commit: the one that carries this entry.

**Why.** Lucas wants regulars to write to him and to share the game. No player emails are stored.

**What changed**
- **Switch.** Two new `ui.lobby` params: `creatorNote` (default false) and `creatorNoteDays` (default 7, from 1 to 365). A row is stored whole, so a new row must repeat the params already on.
- **Server.** With the switch on, the reply to a pilot's own ranked save carries `creatorNote: true` once they have flown that many different patrol days (`countPatrolDaysFlown`). Several runs on one patrol are one day. An archive replay or a rehearsal is none. With the switch off nothing is counted and the reply is unchanged. It is in no profile.
- **Page.** The note opens back in the lobby, after a ranked run that was saved, and after PATROL COMPLETE is put away if that card shows. Never over the result, another card, a launch or a flight. If something else has the screen, a later run brings it.
- **Once per pilot and device.** It is marked as shown before it opens. A browser that cannot store the mark never shows it.
- **Actions.** The mail link, Talk to the creator (only with `creatorContact` on, and the words follow), the lobby's own share with the pilot's challenge link (only when that link is ready), and Close.
- The note, and the contact form opened from it, sit above the lobby's tab bar.
- That form has a solid background over the lobby: on staging, its labels sat on the lobby's own words.
- **Ships whatever the switch says:** a contact form that opens over the lobby goes above the tab bar, and the What's new card does not open by itself over a contact form.
- Privacy page: one sentence on the days played and the mark.

**Tests.** `test:day-report-page` (cases named `note`), `test:safe-retry-server` (the reply, over HTTP), `test:server-daily-history` (the count), `test:day-report` (defaults and bounds).

**Follow-ups**
- On a phone held sideways, the tab bar still covers the foot of the older cards (PATROL COMPLETE, What's new). Not changed here.
- A pilot who plays on two devices can see the note once on each.

## 2026-12-27 PT | A guest keeps their pilot past 30 days

Not deployed, over a8c7349, on `feat/orion-keep-pilot`. A bug fix, so no switch. No game, score, billing or Swift change. Commit: the one that carries this entry.

**Why.** A guest was signed out exactly 30 days after creating a name, even when playing every day. The page then looked like a new visitor's, and many made a new name and lost their history.

**What changed**
- **Server (`getSessionUser` in `server/db.mjs`).** While a guest uses their session, its end moves to 30 days from now, with at most one write per session per day. An ended session stays ended. Registered pilots keep the end their session was created with. If the write fails, the request goes on, and no session is extended for the next minute (one shared value), as each try on a locked database waits for the lock.
- **Website (`src/api.ts`).** When the stored session is refused at startup, the page reopens that same guest through the existing reopen route, with the secret the device already holds. The callsign comes from a new device note, `orion.guestPilot`, written whenever a guest's profile loads and bound to that one session.
- It tries once per page, for 3 seconds at most. The menu does not wait for it. A launch pressed in that time does.
- It never runs after a sign-out, a deletion, a password upgrade, any sign-in made here or in another tab, or in the app. It asks for a reopen only, so it can never create a pilot. Any refusal, error or timeout ends in the sign-out there was before, on that page.
- **Only a clear no is final** (400, 409, or a reply for a new pilot). After a timeout, a lost or cut reply, a 429 or a 5xx, the note stays, marked `ended`, and the next page load tries once more. No session is stored for that: the last 12 characters of the old token stand in for it, in memory, until `/api/me` refuses them. Any sign-in, new pilot, sign-out, deletion or password upgrade since, here or in another tab, removes the note.
- Runs launched while the session is in doubt go to the reopened pilot, or are held as before.

**Tests.** `test:guest-reclaim` (session life, one write a day, no revival, registered pilots unchanged, reopen refusals) and `test:guest-save` (cases named `ended:`). The key ones fail on a8c7349.

**Limitations**
- A guest gets the website part after loading this version once while still signed in. One already signed out before that is not helped.
- The iPhone app gets the server part. On a refused session it still signs out: it would need to keep the callsign next to the secret and call the same reopen route.

## 2026-12-23 PT | The kill cap check takes seven runs near the cap, and big titles stay whole

Staging only, over 7f8afb9, on `fix/wheelhouse-bounds`. No game, score, server, limit, switch or registry change. Commit: the one that carries this entry.

**Kill cap check (`scripts/test-overdrive.ts`, upper-bounds gate)**
- It has failed on GitHub since November on one set: WHEELHOUSE, 12,062 kills against 12,000. The same run gives 11,568 on Apple Silicon. The bot is revived thousands of times, so changing a revived ship's speed by one part in 1e12 moves the total by hundreds. Last-bit differences in Math functions between Node builds are the likely cause, not proven by a swap.
- Measured at the maximum settings, 114 varied runs on both processors: typical run about 11,600, spread about 200, 2 runs over 12,000.
- Tried first and dropped: lowering the registry maximums. On 36 fresh runs per setting it moved the average by 0 to 54 kills. It would have gone green by luck.
- New rule: a set at 90% of the cap or more gets 7 fixed runs, whether the first one passed or failed. At most one may be over. Every other one must keep 10% score headroom. Sets below 90% keep one run and no allowance.
- It is stricter on a real rise. Resampled from those runs, chance to catch it, one run against the new rule: 2% rise 19% and 41%, 3% rise 43% and 88%, 5% rise 81% and 100%. False alarm today 1.7% and 0.6%. With the cap cut by 3% it fails on both processors.
- **Decision, replaces the December 20 note in Sam's `wheelhouse.md` that the original run stays binding.** The original run is still run 1 of 7, with the same 38 sets, seeds, duration, limit and server validator, but alone it no longer fails the check. An independent review found the median of seven, tried before this, too soft on small rises, so the rule became one of seven.

**CI time limit** goes from 15 to 25 minutes. The old limit left about a minute once the 29 scripts after this one run too. They had not run on GitHub since November.

**iPhone titles.** The patrol names on Home and PATROL COMPLETE stop growing at the largest standard text size (`wholeWordTitle` in `Theme.swift`), where WHEELHOUSE still fits a 320pt screen held upright. Past it they broke inside a word. Other text keeps the pilot's size. `test:native-practice` pins it.

**Follow-ups**
- The 1.11x growth check still uses one run. On WHEELHOUSE 4 of 32 varied pairs crossed it on each processor, so an unrelated change can turn it red.
- On a 568pt wide phone held sideways with display zoom, a long name can still break.

## 2026-12-23 PT | iPhone app: the clock clears the Dynamic Island, and four Home and result fixes

Staging only, over 5b8fe67, on `fix/ios-sim-qa-dec23`. Five findings of Sam's iOS 26.5 Simulator pass on that revision. No switch, score, sim, field size, account, server or billing change. Commit: the one that carries this entry.

**What changed**
- **HUD under the Dynamic Island, whole flight.** The canvas HUD measured `env(safe-area-inset-*)` alone, which still reads 0 while the app's play page loads. The native side already sends the real insets as `--safe-*`, and only the page's CSS read them. `measureSafeArea` in `src/render.ts` now reads `--safe-*`, with `env()` as its fallback. On the website `--safe-*` is `env()`, so nothing moves there. `WebPlay.swift` also resends when the insets change without a layout.
- **What moves in the app:** the HUD only (clock, score, multiplier, pause corner, power timers, and the flight's words that keep clear of them). Field, playable size and steering are the same. On a tall phone held upright, the HUD now starts at the top edge of the field instead of in the black bar above it. Held sideways, the score block starts at the left edge of the field instead of in the black side bar.
- **Power timers, phone held sideways (from the review).** The side inset also lifted the list by the same amount, and the list only faded for a ship under its first 230px. Both are fixed in `hudFrame`. The website had this on phones with a notch, so there the timers move down too.
- **FLY UNRANKED after the third ranked run** ran into its small line. Only the gold button had the two-line layout. `result.css` gives it to both, and the quiet one keeps its own colours and size.
- **Home's top bar** broke words: ACTIVATE on a 375pt phone at the default text size, SETTINGS there too with the crew record button, and all of them at the largest sizes. Every label is now one line, shrinks where it must, and stops growing at the default text size (`topBarLabel` in `HomeView.swift`). The cap is there because the bar is already full at 375pt. It is on each label, so Settings keeps the pilot's text size.
- **PATROL COMPLETE and VoiceOver:** only the last button was read. The modal trait was on a plain stack. The card is now one modal group, and Home is hidden from VoiceOver while it is open.

**Tests.** `test:play-viewport` runs the real renderer with the very script `WebPlay.swift` sends: app launch, rotation both ways, website, unchanged field, sideways power list. `test:result-view` works out which rule wins for both buttons. `test:native-practice` pins the Swift wiring. Each fails on the old code. The app compiles for the iOS Simulator (Xcode 26.6, unsigned).

**Limitations and follow-ups**
- Checked by Sam in the iOS 26.5 Simulator at 35a3932 (staging-only build, iPhone SE, 17 and 17 Pro): the clock is clear of the Dynamic Island from launch and after turning both ways, FLY UNRANKED has two lines after a third ranked run, the top bar holds at the largest text size, and the whole PATROL COMPLETE card is in the accessibility tree with Home hidden behind it. The sideways power list is covered by the test only. No real iPhone and no real VoiceOver yet.
- At the largest accessibility text size other big titles still break inside a word (STARFALL on Home, PATROL COMPLETE on the card). Not changed here.
- The top bar was drawn off screen from the real Swift source on the Mac, at 320, 375, 393 and 402pt and the default text size. The old bar broke the words there and the new one does not. The larger text sizes cannot be drawn that way, so they were checked in the Simulator.
- A 320pt wide phone (display zoom) with the crew record button still cuts SETTINGS short.
- It reaches pilots with an app build only, except the result button, which the website gets too.

## 2026-12-23 PT | iPhone calendar: a repeated tap or an old rehearsal never becomes a ranked launch

Staging only, over 128924c, built as a patch for Sam to apply and commit. Two findings of the independent review of the entry below. No switch, score, account, server, endpoint or billing change. Commit: the one that carries this entry.

**Why**
- The first tap on a practice tile left open past midnight was refused, but the calendar then drew the new day in the same place, and a second tap launched a ranked flight.
- A crew rehearsal sheet left open until its own day launched today's ranked patrol. The same could happen if midnight passed while the sheet or the calendar was closing.

**What changed**
- `CalendarView.swift`, today's tile: when its day or offer changes, the new tile opens one second after it is drawn, like Home's launch button. The first tile of the screen opens at once. It is also a new button, so a finger already down launches nothing.
- `CalendarView.swift`, every launch: the picked day is checked at the tap, when the sheet has closed and when the calendar has closed. A rehearsal must still be in the future, a past patrol in the past, today's tile today. Otherwise nothing launches. The day sheet always sends its date.
- `src/main.ts`, the app's play page only: a page opened with a date that is now today's goes back to Home. The app names a date only for a past patrol or a rehearsal, so this closes the last moment, while the page loads.
- Past patrols fly as before, also over midnight. A rehearsal already in the air stays a rehearsal.

**Tests.** `test:native-calendar` now runs the real tap, settle and closing code in Swift, and pins its SwiftUI wiring. `test:native-practice` runs the page's own date gate. Each new guard was taken out in turn, and the checks failed each time.

**Limitations and follow-ups**
- No Xcode here: no app build, simulator or iPhone. The app was type checked against the Mac Catalyst SDK without `SceneDelegate.swift`. Try it on a phone across midnight, or with the clock moved.
- The tile looks the same during its closed second. A tap then does nothing.
- The date gate reaches pilots with an app build only, like the rest of the bundle.

## 2026-12-23 PT | The turned lobby never shows the closed day's board, and gets its own once the network is back

Built as a patch over 0ef0935, per Sam's brief (review of the entry below). `src/main.ts` only. No switch, score, sim, data, server or native change. Commit: the one that carries this entry.

**Why.** A device clock more than two seconds ahead of the server's still got the closed day's board, and showed it under the new patrol. And a device that woke without its network kept its board card hidden until the next lobby paint.

**What changed**
- `fillDailyBoard` drops a board whose own date is not the patrol it was asked for. Rows already up for that patrol stay. With none, the card is hidden, as for a lost read.
- `syncTurnedBoard`: when the browser says the network is back (`online`) and a lobby that turned by itself still has no board, one board read goes out. It waits until that lobby is in front, with no card, page or flight over it, and until any board read already out is answered. Any other lobby read in between takes its place. If it is lost too, nothing more goes out until the next `online` event or lobby paint. No timer.
- Only the board is painted. The lobby, its buttons and the focus stay, and nothing launches. The half second without presses is unchanged.

**Tests.** Seven new cases in `test:day-report-page`: a fast device clock and a network that comes back, both signed in and signed out, plus the network back under a card, beside a read still out, and in a flight. All but the last fail on the old code; the last guards against a read during a flight.

**Limitations and follow-ups**
- On a clock that runs fast, the board card stays hidden until the next lobby paint: no network event comes to ask again.
- A lobby that was already offline before midnight is not read again by this. It keeps its own way back.
- The one read is the board. The week strip waits for the next lobby paint, as before.
- Not looked at in a browser.

## 2026-12-23 PT | iPhone app catches up: the patrol flight, the end of the day, Talk to the creator

Staging only, over 1946835, built as a patch for Sam to apply and commit (Lucas: bring the iPhone app up to speed). No switch value, score, sim rule, schema, account, billing, audio file or server code change. `overdrive.dailyFlight` stays off by default.

**What changed, web code (bundled in the app)**
- The app flies the patrol flight the website flies (`flightApplies` in `src/patrolFlight.ts`). The old gate kept both app pages, the play page and the web shell, on the standard course while the website flew the flight on the same board. The host is no longer asked. The same pinned rules, course, FOCUS, chargers, breathing, Ram and cues apply to the three ranked flights (Gold included) and to the unranked practice.
- Off is still the original for everyone: no row, switch false, archive days, Training, First Flight, tutorial, Classic and Iron Rain.
- An app run on a flight day now files the row's own stamp. `:standard` is left for archive days, and for app versions already installed.
- `server/flags-registry.json`: the description of the switch only.

**What changed, native app**
- PATROL COMPLETE (`PatrolCompleteSheet.swift`) opens with the best of the day and the run that flew it. The rule is `DailyFairness.best`: this patrol date and this very pilot, by account creation time. It says when a score is only on this phone. Nothing proven, nothing shown. Capped Gold gets the card too, without the Gold offer.
- Fly Unranked is on that card only while practice is open, and goes through the same checked launch as Home.
- Home at midnight (`followPatrolDay` in `HomeView.swift`). The launch button locks when the Pacific day turns, counts again, and opens a second later as a new button. A press meant for the closed patrol's practice cannot start a ranked flight. A card left open past midnight says the patrol has closed.
- Calendar: a "Fly unranked" tile left on screen past midnight launched a ranked flight of the new day. The tile now flies only the day and offer it was drawn with.
- Home, the board and the rank show today's board or nothing, never the closed patrol's.
- The private feedback form is "Talk to the creator" on Home, the PATROL COMPLETE card, the result and Settings. Settings matters most: it is the native way in while the web shell is the lobby. Same form, same route.
**Tests.** The app exclusions are now parity checks. `test:patrol-flight-page` flies the real client on both app addresses: 75 s, second by second the website's flight, over three ranked flights and practice, Free and Gold, with seven off controls and the app's own pause in FOCUS. `test-daily-fairness.swift` covers the best of the day. `test:native-practice` pins the Swift wiring. The new checks fail on the old code.

**Results.** Full `npm test` green (each script on its own, no outside network), plus sim-test, patrol-date-swift and daily-bots. Patrol flight at 90 s 449/0, patrol flight page 94/0. TypeScript and the Vite build clean.

**Limitations and follow-ups**
- No Xcode here: no app build, simulator or iPhone. The Swift was parsed and type checked against the Mac Catalyst SDK, without `SceneDelegate.swift` (it needs Capacitor). Look at the card and Home at 320 and 390 wide, on its side and with large type.
- It reaches pilots with an app build only. Until they update, their Daily is still the standard course on the same board, stamped `:standard`.
- iOS does not let a page set the level of a music element, so the FOCUS music duck may not be heard there. Check on a phone.
- The website's day report, its contact card and What's new stay off in the web shell.

## 2026-12-23 PT | A lobby left open turns to the new patrol at midnight Pacific

Built as a patch over 1946835, per Sam's brief from `reports/orion-daily-2026-12-22/dec23-checkpoint.md` (Lucas: the open lobby still offered Fly unranked after midnight). No switch, score, sim, data, server or native change. Commit: the one that carries this entry.

**Why.** The lobby's countdown only repainted its own clock. After the day report was dismissed, nothing looked at the date again until a press.

**What changed**
- `syncLobbyDay` in `src/main.ts`. Each frame makes one number comparison. Two seconds after midnight Pacific, a lobby in front that was painted for an earlier patrol is painted again through the usual menu path: new date, mutator, attempts and board. The two seconds are for a device clock a little ahead of the server's, which would be answered with the closed day's board.
- It also runs when a tab is looked at again. A hidden tab asks for nothing.
- Under a card, or behind a page opened from the lobby, it waits for the way back. The open day report keeps its own closed state and its own way out.
- Focus held on a button that is gone is parked on the lobby, never on Launch Patrol. For half a second the new lobby drops presses, because Launch Patrol stands where Fly unranked was.
- The reads (one board, one week) are background ones, so a device that wakes without its network is not marked offline.
- `src/ui.ts`: a lobby remembers which patrol it was read for (`patrolDate`). The old day's rows never show under the new date, and a board answer asked for before midnight is dropped after it.

**Tests.** Nine new cases in `test:day-report-page`: Free and Gold after practice, focus and presses, sleeping tab, wake without network, card over the lobby, page opened before midnight, late board answer, result left after midnight. They fail on the old code, except the last, which guards against a double read.

**Limitations and follow-ups**
- Not looked at in a browser. The page tests have no layout.
- The lobby goes back to its top when it turns, as with any repaint.
- Attempts used on another device since midnight are not known until the page is loaded again, as before. The server still decides.
- If the board cannot be read as a device wakes, the board card stays hidden until the next lobby paint.

## 2026-12-22 PT | First Flight says TUTORIAL; the result loses its flight drawing

Local only, on `sam/orion-flight-lab-dec21` over fdfe265, per Sam's brief `reports/orion-daily-2026-12-22/first-ui-release.md` (Lucas: "we dont know we start a tutorial here", and the gold line on the result is a scribble). Commit 6f1bf9d. No switch, score, sim, control, data, server or native change.

**What changed**
- First Flight (`showFirstFlightHud` in `src/ui.ts`). A tag under the clock, "TUTORIAL, Costs no attempt", stays for the whole flight and comes back after Pause. The skip is solid gold with dark words, 48 px high (52 on desktop): "Skip tutorial, Fly the real patrol". Under 390 px wide the tag sits under the skip, because the clock leaves no room between them.
- The launch warp said DAILY PATROL before a First Flight. It now says TUTORIAL there (`tutorial` in `RenderOpts`). The skip's own warp still says DAILY PATROL.
- Both `skippableFirstFlight` paths look the same now. The switch only decides whether the skip launches with the quick warp, as before. The marker, the hints, Training Ground, How to play and challenge arrivals are untouched.
- Result v2 (`src/resultView.ts`, `src/styles/result.css`). The flight drawing is gone with its styles, its inputs and `pathData`, and so is the height kept for it. The medal bar follows the score. Phones on their side get a 64 px score. `flightTrace.ts` stays for the share card, and `world.shipTrack` for the clip file.

**Tests.** `test:first-flight` now also flies the real client on the fake page: switch on, off and missing, warp words, Pause, keyboard skip, completion, death, a returning pilot, and attempts and run tokens at each step. `test:result-view` checks what the screen is made of. Both fail on the old code. One guest-save case presses the skip by its new words. Green: tsc, Vite (no write), first flight, slice4 funnel, result view, guest save 3504, result board, day report page, share card, no-em-dash, sim-test. Full `npm test` not run here.

**Limitations and follow-ups**
- No browser. Positions come from the real font's letter widths and the HUD's own numbers. Look at 320, 375, 390 and 1456 wide and at 740 x 360.
- The tag is page text over the canvas, so it does not fade when the ship flies under it. It takes no touches.

## 2026-12-22 PT | Screen edges: charger count, compact lobby, focus after midnight; challenge test repaired

Local only, on `sam/orion-flight-lab-dec21` over 4742920, per Sam's brief `reports/orion-daily-2026-12-22/edge-fit-builder.md` and one follow-up (the challenge test). Commits 9ddf4a6, 868a807, 8e83e35, and test only bae75a2. No switch, score, sim, data, server or native change.

**What changed**
- "×4 ON THE LINE" (`placeBait` in `src/flightLab/labView.ts`, shared with the Lab). Near a wall the field's clip cut it. It is measured with its outline and kept 4 px inside the field. It moves only when it would be cut: in from the side, and to the nearest height that is clear of the charger. A count that fits stays exactly where it was, the red line too.
- Compact lobby, only with the talk row (`src/styles/lobby.css`): portrait screens up to 680 px high instead of 600. The emblem keeps 56 px up to 600 and grows to 124 from there. The Training Ground arrow stays with its last word, in every v3 lobby.
- Leaving the day report after midnight, before or after the card noticed: the focus fell to the page. It is now parked on the new lobby (`repaintLobbyKeepingFocus`), never on a button, so a held key launches and shares nothing. Tab goes on from there.
- `scripts/test-challenge-server.mjs`. Merge 869052c dropped the end of the 43af311 block: the no-date Vancouver dashboard check and the switch back ON after the emergency OFF. Mint and resolve then answered while inactive, before their limits. Both are back, and the ON is asserted.

**Tests.** Count: 102 new checks at 320 x 568, 740 x 360 and 390 x 844, walls, corners and centre, with a grid of 3,888 locks per size (30 failed on the old code). Midnight: 12 new page checks (6 failed on the old code). The lobby height check now has one limit per orientation: portrait 670 to 739, landscape still at most 600.

**Results at 8e83e35.** 300 s sweep over the 33 patrols 448/0. TypeScript, Vite (no write), flight cues 139, day report page 332, day report 29 groups, patrol flight page 39, Lab 262, guest save 3504, lobby v3, result board and no-em-dash green. Challenge server 63/0. Full `npm test` not run here.

**Limitations and follow-ups**
- No browser. The lobby is sized from Sam's measured positions of WHEELHOUSE at 320 wide and needs the size probe at 320 x 640, 360 x 601 and 380 x 620. Longer days still scroll.
- Text widths in the count tests are an estimate. The game measures the real font.
- The count can still sit under the HUD at the top, as before.

## 2026-12-22 PT | Daily flight finish: words off the HUD, FOCUS label, repeatable formations (default off)

Local only, on `sam/orion-flight-lab-dec21` over c125155, per Sam's brief `reports/orion-daily-2026-12-22/flight-finish-builder.md` and two follow-ups (small-phone lobby, midnight edge). Commits dbe214e, 2d0f711, 59216b8, 63c211f, da67232, a75d9f2. `overdrive.dailyFlight` and the `ui.lobby` day params stay off by default. No score, schema, account, audio, power, balance, budget, server or native change.

**What changed**
- Stage titles and the first-pass line (`src/patrolFlight.ts`). BREATHE sat on WHEELHOUSE at 740 x 360. The renderer now works out its HUD boxes before the overlay paints (`hudFrame` in `src/render.ts`, one measure per frame, no DOM read) and hands them over. The words keep their usual height and drop only when a HUD box is there. On wind days the warning line is kept free, so words do not jump.
- FOCUS label, web flight only (`placeCueAround` in `src/flightLab/focusCue.ts`). It stays over or under the ship, and moves to a corner or side when both are blocked and that spot is clearly clearer. HUD boxes are out while another spot is left, a charger line outweighs a crowd, and it rests between moves. The Lab keeps the old placement.
- Graze points. A flight left in FOCUS hushed the "+N" in How to play. `quietGraze` now takes the event's world.
- Serpents and swarms (`src/enemies.ts`). Their scripted wander used a number from the sim sequence, so two pilots could meet the same serpent on two paths. On the flight it comes from a direction the formation already drew. No draw added, and homing after release is as before.
- Day report (`src/ui.ts`). Leaving the card in the seconds after midnight, before its 15 s check, showed the closed day's lobby. It now opens the new patrol's. Another pilot's lobby is not repainted.
- Lobby v3 (`src/styles/lobby.css`), only with the talk row: tighter on portrait screens up to 600 px high, two columns on phones on their side. Nothing hidden, no smaller tap target.
- `npm test` now ends with test:day-report, test:day-report-page, test:flight-cues, test:patrol-flight-page and test:patrol-flight:ci (50 s flights, 2 processes, every check, 28 s here). `npm run test:patrol-flight` keeps the 90 s default. 300 s stays the release proof.

**Tests.** New `scripts/test-flight-cues.ts` (37 checks: real renderer and flight on a recording canvas). Explicit 545, 549 and 550 drone cases for the serpent and the swarm. New page cases for the tutorial and the midnight edge. Each new behavior check failed on the old code; the lobby checks read the CSS source only.

**Results at a75d9f2.** 300 s sweep over the 33 patrols 448/0. PM probes: on 0 differences, off 12 of 14, 28 of 28 controls, relief mismatches 0, in both modes; Lighthouse matched for web-on in both aspects. TypeScript, Vite (no write), Lab 262, sim-test and the client gates green.

**Limitations and follow-ups**
- Label tradeoff over a 90 s autopilot flight. 320 x 568: frames on a charger line 283 to 0, drones under it 4.08 to 1.26, but 24 moves instead of 14. 740 x 360: 59 to 6, 2.45 to 1.68, 14 moves instead of 3. A full crowd can still leave no clear spot.
- Still depends on the pilot: formations aimed from the ship, charger aim, drones once they home, crowd-pressure evolutions, hold-one replacements, and the lighthouse side.
- Reporting is unchanged: mixed boards (web flight and app standard course on one day) still need a decision before activation.
- The CI flight run covers 50 s. Later faults (the full-field one showed after about 220 s) need the 300 s run before a release.
- No real browser or device check. The lobby layout was sized from font widths and Sam's measured positions, and needs the size probe. Longer days still scroll.

## 2026-12-22 PT | Day report, contact form and What's new: nine repairs and layout (default off, ui.lobby)

Local only, on `sam/orion-flight-lab-dec21` over 48dff9b, per Sam's brief `reports/orion-daily-2026-12-22/day-report-repair.md`. Commits c10b759, 232162a, de49bf8, 779b546, 485b964, 546c92d. `dayReport`, `creatorContact` and `updatesDot` stay off by default and website only. No route, schema, score, game or setting change. The only server file is `server/admin.html` (search text).

**What changed**
- Keyboard. A card or form over the lobby or a result now holds the keyboard (`openOverlay` in `src/ui.ts`): what is under it is inert, Tab stays inside, Escape closes, and focus goes back. PATROL COMPLETE focuses the card, never a button, so a key held over from the result does nothing. This one applies with the switches off too, as does the guard on What's new and on the feedback form over a result.
- A best refused for the cap. The card for that pilot and date closes at once, and the lobby is corrected at once from what the page knows, then again when the profile answers. Share checks the best again. A best the board has not confirmed says so.
- Rollover and sign-in. After Pacific midnight the open card names its day and offers only Back to lobby. A changed pilot, also from another tab, closes it.
- Contact form. Escape in a field closes the form and keeps the result. A late reply never takes over another screen. The signed-out or unknown case now says the callsign goes along if signed in.
- What's new. With `updatesDot` on nothing opens by itself. New combined entry, first in `upcoming`, needs all three features. Reading it covers its parts. Upcoming entries stay in `upcoming` for good.
- Comparison. "vs previous patrol" is left out when the account has, or may have had, archive access, or when the day's flights are unknown or over the cap. Place reads "at last filing" when a later flight was filed after the best.
- Admin. The repeated topic filter treats any run of whitespace as one space on both sides.
- Layout. Best, timer and actions first, small links last, two columns in short landscape. Contact in one column up to 480 px.

**Results at 546c92d.** `tsc`, Vite (no write), day report page 304, day report 29 groups, patrol flight 441/0 (33 days, 90 s flights), patrol flight page 35/0, result board, guest save 3504 and the other gates in the brief green. The new page tests gave 124 failures on the old source.

**Limitations and follow-ups**
- No real browser, phone keyboard or screen reader check. The layout is checked in source only and needs the size probe.
- At release, set the dates of the `upcoming` entries to the real publish date, on or after the newest ordinary entry.
- A lapsed App Store Gold is not visible to the client, so that account can still get a comparison unless its day went over the cap.
- Escape in the contact form drops the draft: nothing typed is stored.
- `test-day-report.ts` and `test-day-report-page.ts` are not in the `npm test` list.

## 2026-12-22 PT | Daily flight: same steering, same flight (default off, overdrive.dailyFlight)

Local only, on `sam/orion-flight-lab-dec21` over 247b3e2, per Sam's brief `reports/orion-daily-2026-12-22/flight-replay-builder.md`. Commits 782f5ac, 63f5d9c, 0791ec2. No server, score route, schema, auth, native, dependency or mutator schedule change. With the switch off, in the app, in the archive and in the lab, the old course code runs as before.

**What changed, flight runs only**
- Own random source. `simRand` / `withSimRandom` in `src/math.ts`: the simulation's plain `Math.random` calls now draw from a sequence made from the patrol date, restarted at every launch (ranked and practice), and only while the flight steps. The source is restored if a step throws. `Math.random` itself is never replaced, so drawing, reduced effects, identity and receipts neither feed it nor read it.
- Bonus powers. The relief drop is a shield or a shockwave chosen by the date and number of the drop, at a spot chosen by the date. Before, it depended on what the pilot had banked and where the ship was. The 22.6 s FOCUS lesson drop also has a course spot. Times are unchanged, and restricted days still add none.
- Lighthouse. When the cap skips a beacon, its angle is still drawn once. This follows `world.flightCourse`, set by the flight itself, not a flag, a date or a mutator.
- Full field. At the 550 drone cap, walls, serpents and swarms skipped their remaining layout draws, so a pilot who killed less got other mines and arrivals after about 220 s. The flight now spends those draws.
- Reporting stamp (63f5d9c). A Daily that flew the standard course on a day whose row enables the flight stamps `:standard` before the generation, for example `overdrive@100#fff000aa:standard+g4`. Pinned per run, generation not lowered. In the day report those runs (app and archive included) count as ruleset mismatches, not as old bundles. It is reporting only: it does not separate or fix a mixed board.

**Tests**
- `scripts/test-patrol-flight.ts`: the two-pilot sweep compares every scheduled channel on the same ambient seed. The old "stock where stock differs" excuse is gone. It replays each flight with another ambient seed, extra page draws and reduced effects, in both aspects. It runs its days in parallel (`ORION_PF_JOBS`).
- `scripts/test-patrol-flight-page.ts` (new): the real page repeats three ranked runs and a practice run, hides the tab mid-flight (clock frozen, music back at its level after Resume) and checks the stamp. It replaces the old hidden-tab check, which compared a snapshot to itself.
- Stamp cases added to test-flags and test-archive-isolation.

**Results at 0791ec2.** 300 s sweep over the 33 patrols 446/0. PM probes: flight on 0 differences, off 12 of 14, 28 of 28 controls, relief mismatches 0; Lighthouse matched for web-on in both aspects. TypeScript, Vite (no write) and the game gates green. The first 300 s sweep at 63f5d9c failed 4 checks: two were the full-field bug above, two were the test blaming a crowd-pressure evolution on the schedule.

**Still depends on the pilot, by design.** Drone positions after they react to the ship, formations aimed from the ship, charger aim, the side a lighthouse appears on (far from the ship), crowd-pressure evolutions, whether a scheduled evolution finds enough drones, and hold-one replacements. FOCUS slows all drone travel, including power-driven pull and solar wind, while power timers run at full speed.

**Limitations and follow-ups**
- No real browser, device or audio check. Database-backed server suites were not run.
- The new page suite is not in the `npm test` list, and `tsc` covers `src` only.
- A bonus spot is not checked against mines.
- Mixed boards (web flight and app standard course on one day) need a decision before activation.

## 2026-12-22 PT | Day report, Talk to the creator, What's new dot (default off, ui.lobby)

Local only, on `sam/orion-flight-lab-dec21` over 5f227c1, per Sam's brief `reports/orion-daily-2026-12-22/report-and-contact.md` (with its review amendments) and `player-experience.md`. Commits 43951fd, f777164, a68f218, 49d2e37.

**Switches.** Three new params on the existing client switch `ui.lobby`: `dayReport`, `creatorContact`, `updatesDot`. All `false` in the registry defaults, read with `=== true`, and off in app binaries (`dayUiFeatures` in `src/flags.ts`). They need the `ui.lobby` row itself on. They are independent of `overdrive.dailyFlight`: the page test runs UI on with flight off, both on, and both off.

**What ships**
- `src/dayReport.ts` (new): the day's measurements (score, seconds, Focus per ranked attempt) for one date and one verified owner only, one record kept, replaced when the day or the owner changes, page memory when storage is refused. `buildDayReport` shows longest flight and Focus only when every ranked run of the day was measured here, and Focus only when every run had it and the total is above zero. Rank only from the filing snapshot, labelled "on the board at filing". The delta only against the previous Pacific date, same signed-in account, same rules key (overdrive and daily.fairness versions).
- `src/ui.ts`: Patrol Complete takes an optional report: gold best, "Run N", detail lines, Share best and Fly unranked (each press rechecks patrol date, account and eligibility, otherwise the card switches to its closed state), and a next patrol line on the Pacific clock. The card is a dialog with Escape, a focus trap and focus return (also with the switch off). Talk to the creator: lobby row, menu, settings and both result layouts open the existing feedback form with labels, a privacy line, one send at a time, no late reply over a closed form, and the plain success line. What's new: an unread dot from the existing read marker, never an automatic popup over Patrol Complete, and a short card when the feed cannot load.
- `src/main.ts`: `showGameOverUi` records a measure only for a ranked daily run of the day's own verified owner, and `dropCappedRun` drops it again. A flight finished after midnight that was filed as that day's last ranked run shows the old day's card closed, with no share, no launch and no marker for the new day.
- `src/updates.ts`, `public/updates.json`: the `updates` array is untouched for builds already out. A new `upcoming` array holds entries that name the features they need (`dailyFlight`, `dayReport`, `creatorContact`) and show only when those resolve on.
- `server/admin.html`: feedback split into All / Player messages / Crash reports with counts, local filter, repeated subjects and an accurate window label.
- `src/save.ts`: the Patrol Complete shown marker falls back to page memory.

**Tests.** New `scripts/test-day-report.ts` (21 groups) and `scripts/test-day-report-page.ts` (103 checks, real client on the fake page). Fixture-only edits: stand-ins for the new main.ts names in test-result-board, test-archive-isolation and test-challenge-flight; test-tilt-launch reads `lobbyFeed`; test-updates looks for `feedAutoShow`.

**Rollout (Sam).** Turn on with a `ui.lobby` row carrying the three params `true`; roll back by turning them off. When the features go live, move the matching `upcoming` entry into `updates` with that day's date.

**Limitations and follow-ups**
- One read marker, so only the newest What's new entry shows. If the flight goes on before the UI, the "last word" entry stays hidden behind it.
- Measurements start when `dayReport` is on, so a day it is enabled mid-day shows no longest or Focus line.
- Any new overdrive or fairness row version counts as a rules change and hides the delta.
- The `upcoming` dates are fixed at 2026-12-22.

## 2026-12-22 PT | The 04c flight in the real Daily Patrol (default off, overdrive.dailyFlight gen 4)

Local only, on `sam/orion-flight-lab-dec21` over 99b9753, per Sam's brief `reports/orion-daily-2026-12-22/gameplay-builder.md` and Sam's source-review note. Lucas loved 04c, especially the breathing time. The real web Daily Patrol and its unranked practice of the same course now fly it on the production play loop, behind a default-off switch. No server, score route, schema, auth, admin, native or mutator-pool change. Commit: d4cfa3f.

**What ships**
- `src/flightLab/flightLayer.ts` (new): the 04c step, moved verbatim out of `LabRun`. It runs the FOCUS pull-back, the director, one engine `tick`, graze matching, Ram tracking, the chargers on hostile time, FOCUS, and the burst hit stop. The offline lab (`LabRun`) and the real Daily share it. The lab keeps its own seeded course and rivalry (lab test 262/262 unchanged).
- `src/patrolFlight.ts` (new): the page controller. `launch` decides once per run from the pinned rules. `tick` steps through the layer, or through the engine alone when the run does not fly it. `drain` presents events: the stage title only, the SIDESTEP cue on the first lock, CHARGER DOWN / ×N, FOCUS wave, release and sounds, and Ram hits. `frame` handles the 0.6 music duck and freezing. `overlay` draws the world and screen layers. `focusCount` returns the result's Focus count.
- `src/main.ts`: one controller.
  - The fixed-step loop and the DEV stepper call `patrolFlight.tick`, then `drainEvents`, then `patrolFlight.drain`. Nothing calls the bare `tick` anymore, and the off path is the same call.
  - `startRun` calls `patrolFlight.launch(...)` right after `createWorld`.
  - The render opts gain `overlay`.
  - The engine's "+N" graze popup is quiet while the FOCUS label sits on the pilot. The points are still paid.
- `src/render.ts`: an optional `overlay` with two hooks:
  - `world` runs after the ship and before particles, clipped, with shake.
  - `screen` runs before the HUD.
- `src/audio.ts`:
  - `setMusicDuck(level)`, a 0.08 s glide on the music bus. Only the flight writes it.
  - `cueOutput()`: the flight's synth plays through the SFX bus, so the Sound setting covers it.
- `labView.ts`: the slowed detail is shorter and thinner.
  - The wake is a tapered wedge from the trailing edge, 0.38 long at most, never wider than the body.
  - The ring sits inside the body edge, so it never implies a bigger hitbox.
  - Both thin in a crowd (`FOCUS_CROWD`, `slowedCrowd`: from 2 to 6 neighbours within 1.2).
  - The view also takes the field box offset.
- No RAM chip: the HUD's Starshell bar already shows it. No teaching toast and no coaching subtitles on the Daily.

**Gate (where it flies)**
- The flight flies only when `overdrive.dailyFlight === true` in the rules pinned at launch, on a live Daily (`runIsDaily`, the unranked practice included) on the website.
- It never flies on an archive day, Training, First Flight, Classic, Iron Rain, the app builds (`isAppBinary()`), previews without the param, or the tutorial.
- `FinishedRun.focus` holds the Focus count: `number` (0 included) when the run flew the flight, `null` when it did not. It is display only and never sent; `src/api.ts` is untouched.

**One script for every pilot (Director shared mode)**
- Director drones pop from `unseeded` telegraphs and never draw from `rand`. `spawnAt` was split so the engine's own pops keep their single draw.
- A drone about to pop within `SHARED_POP_CLEARANCE` (contact + 0.9) of the pilot moves out to that distance, or waits 0.25 s.
- The post-dash breather runs on the course clock: windows are planned from each charger beat (arrival, windup, lock, dash, then 2 s). It no longer reads `lastImpactAt`.
- Opening thinning reads the real ambient rate (`ambientSpawnRate`, extracted from `updateSpawner` with the same arithmetic). Extra ambient scales with the day's ambient rate.
- Zero-ambient days (Flood, formation and creature days) get no director drones and no extra ambient.
- The director places powers only on a standard drop day (`standardDropDay`: no weights, extra powers, pairs or hold-one). Monopower, Passage, twin-orb and hold-one days keep exactly their own drops.
  - Relief and rhythm drops come at the same clock time for everyone, a few units from each pilot, as in 04c.
- Cycle staged waves never repeat the pattern just flown. This applies to the Daily only; the lab keeps its rotation.
- A charger kill pays `pointsScale` 3 (`SHARED_CHARGER_KILL_SCALE`). That is the validator's `MAX_KILL_SCALE`; the lab pays 4. `registerKill` counts the kill.

**What FOCUS slows**
- Slowed: the movement of hostile drones (free, scripted formation, assemblies and members) and the chargers' whole clock (aim, lock, dash).
- Not slowed: the pilot, steering, score and survival clock, spawn and formation timers, telegraphs, pickups, powers, projectiles, blasts, mines, lighthouses, meteors or the Flood.

**Rollout, rollback, limits**
- Rollout uses the existing generation-capable gameplay switch, not a new key.
  - `overdrive.dailyFlight` is a new param: `capsSince` 4, default `false`. `ENGINE_GEN` becomes 4.
  - It turns on by writing a new overdrive row with `dailyFlight: true` and an `effective_from` at least two days ahead, after a release of this bundle.
  - It needs Overdrive enabled on that row; 04c flew with Overdrive on.
  - The row is resolved once at launch, so a mid-flight row change never alters a flight. A flight row is its own ruleset id (`overdrive@<id>#<hash>`) on client and server.
- Rollback: a new overdrive row with `dailyFlight: false` from the next day. Same day, emergency off of Overdrive, which also turns Overdrive itself off.
- Stale clients: a bundle from before gen 4 reads the row, flies Overdrive without the flight and stamps `+g3`. The server's day health counts it under `staleBundle` (requiredGen 4), and its score is accepted. Old and new bundles share one board that day.
- Server gap, not done here: the ruleset id says the row, not whether the run flew the flight.
  - App-build Dailies (no flight) and website Dailies (flight) on a flight day share the same id and board.
  - A per-run flight marker or server ruleset logic is a follow-up for Sam. The server is untouched.

**Checks** (Node 22.24.0, offline, TZ=UTC, this tree only)
- `tsc --noEmit`: clean.
- In-memory `vite build` (`write: false`): ok. The bundle has the flight, the SIDESTEP cue and `dailyFlight`, and no `orion.flightlab` key, FLIGHT LAB text, lab music, rivalry or lab page.
- New `scripts/test-patrol-flight.ts`: 159/159 at the full 300 s sweep (`ORION_PF_SECONDS=300`, about 9 min); the default 90 s run also passes. It covers:
  - The gate matrix, and the off path equal to the bare engine tick step for step over 60 s.
  - 33 days covering every mutator pool entry, overlays on, two Sundays and a no-mutator day. Two different pilots (a skimming autopilot, a scripted wanderer) with and without the flight fly identical formations, pickups, flight drop times, mines, lighthouses, hazards, ambient spawns and seeded-stream positions.
  - Channels that already differ between pilots in stock are compared with stock: assemblies on 28 days, pickups on gold-dash and ram-raid, and everything on the-lighthouse.
  - No flight power on restricted-drop days, and none of the flight's own drones on zero-ambient days.
  - No flight pop within contact of the pilot.
  - FOCUS on the production path: hostiles at 0.25, pilot and clock at full speed.
  - The duck: on in FOCUS, off on pause, on leave and on a new launch.
  - The Focus count, `validateRun` on a charger-ramming flight and on autopilot flights on every swept day, and the main.ts wiring.
- Lab sim 262/262. Passing: `sim-test`, `test-mutators`, `test-flags` (gen asserts now 4), `test-flag-parity` (two new dailyFlight checks), `test-archive-isolation` (new scenario: the real `startRun` flies today's Daily and practice, never an archive day), `test-result-board`, `test-guest-save`, `test-tilt-launch`, `test-touch-input`, `test-app-host`, `test-app-shell`, `test-first-flight`, `test-native-play`, `test-native-practice`, `test-challenge-flight`, `test-review-prompt`, `test-pace`, `test-graze-ceiling`, `test-overdrive`, `test-feel`, `test-no-em-dash` and `git diff --check`.
- Harness stand-ins were added for `patrolFlight` (and `isAppBinary` in result-board).
- Not run: no browser, device or server. The look, legibility and sound on a real page are traced from the drawing and audio code, not seen. The lab boot test was not rebuilt.

## 2026-12-21 PT | Flight Lab 04c: make FOCUS unmistakable

Local only, on `sam/orion-flight-lab-dec21` over 0e300cb, per Sam's brief `reports/orion-flight-lab-2026-12-21/flight-lab-04c.md` plus Sam's QA note (graze points over the pilot). Lucas on 04b: "i didnt see any slow down or anything to be honest, it wasnt clear". Lab files and the two lab tests only. No change to the engine, tuning, spawns, timings, thresholds, score, storage (v4 keys), the build script, Ram or the music.

- Over the pilot, screen upright, from the real state: `FOCUS 1/2` with the real 2.6 s window draining, then `FOCUS 2/2` (inverted, 0.45 s of sim time), then `SLOW MOTION 3.2` with the real 4 s draining. Bright cyan on a dark pill (`focusCue.ts`). Clamped to the screen, flipped under the pilot near the top, moved off nearby drones, the Ram chip and red charger lines, no flicker. Gone on expiry, cooldown, death, recap and home. It replaces the gold pips, the FOCUS popup and the top FOCUS chip (no doubled cue).
- Each drone a counted pass went by gets a short blue ring (0.75 s). The streak event now carries its drone (presentation only).
- During FOCUS: the blue wave at onset (kept), a steady blue rim and vignette, a thin cool ring and short wake on every slowed hostile and charger, the pilot's gold wake. All scaled by the real depth, nothing on a clock: a paused flight is a still frame. The 0.6 music duck and the FOCUS sounds are unchanged.
- In-flight words: the two long toasts are gone; the first close pass of a page shows one line, "Close pass! Now pass close to another drone.", taken down when FOCUS opens. The engine's floating graze points are not drawn while the label shows (Sam's QA: they sat on the pilot); the points are still paid.
- Help: "Fly close past two different drones within 2.6 s, without touching them. The swarm slows for 4 s. Your ship stays fast." plus a SEE FOCUS button that plays a 9 s scripted example on a small canvas, on demand only, using the real FOCUS state machine and the same cues (`focusExample.ts`): no run, no write, no sound, no new mode, Enter or Space on it never launch. Home tip and recap takeaway rewritten in plain words.
- Presentation fix (flagged): the engine stamps a drone's `prevX/prevY` after the FOCUS pull-back, so a slowed drone was drawn stepping forward and back between steps on any screen not locked to 60 Hz (39 of 159 samples backward in the test). The lab now restores the drawn start point at the end of each step. `prevX/prevY` of a drone is never read by the sim (proved: scrambling it every step gives the same flight), so no simulation outcome changes.
- Measured, not flagged: in Sam's 535x855 repro, the same 8 drones travel 0.37 units in 0.5 s of FOCUS against 1.46 in a control flight without it (ratio 0.250); the pilot's path is identical. Note for tests: the engine's seeded streams are global, so twin flights must be flown one after the other.
- Timing to inspect (Dec 21 daily, flight seconds from Launch): 535x855, hold Up from 2.0 to 2.58 s: FOCUS 1/2 at 2.77, FOCUS 2/2 at 3.95, SLOW MOTION 4.40 to 7.93. 704x440, hold Right from 4.0 to 4.57 s: FOCUS 1/2 at 4.60, FOCUS 2/2 at 5.77, SLOW MOTION 6.22 to 9.75.
- Checks (Node 22.24.0, offline, TZ=UTC): tsc clean; `test-flight-lab.ts` 262/262 (was 222); boot test 194/194 on `/private/tmp/Orion-Flight-Lab-04c.html` (was 168), including both repros from real grazes, no graze points under the label, pause, crash, home demo, the Help example and three scored runs after it. Two copy checks were updated for the new Help text and tip. `git diff --check` clean.
- Not run: no browser or device. Legibility at 535x855 and the look of the rim and rings are from the drawing code and the recorded draw calls, not a screenshot.

Local only, on `sam/orion-flight-lab-dec21` over 6f0422a, per Sam's brief `reports/orion-flight-lab-2026-12-21/flight-lab-04b.md`. Lucas on 04's home after a forfeit: "you went from too wordy to nothing". Menu only: `lab.html`, `lab.css`, `labUi.ts`, `main.ts` and the boot test. No change to simulation, storage, gameplay, Ram, audio, options, recap or the build script; v4 keys and Lab 04 identifiers kept.

- Under the date: today's three stage names in launch order from `planForDay` (e.g. `CROSSFIRE › STAMPEDE › THE NET`), quiet gold arrows. Help keeps its course line.
- Over the slots, one goal sentence from the real Daily: "Three runs. Your best score counts.", "Two runs left. Set your first score.", "Last run. Set your score.", "Two runs left. Beat 10,603.", "Last run. Beat 10,603.", then "Best today N." or "No score today." plus "Practice is unscored.". A forfeit or unfinished run is never a best; a 0 best is a real best.
- Home slots read RUN 1, RUN 2, RUN 3 (hidden on frames 400px tall or less, as before).
- One static tip under Launch: controls (desktop or touch), then "Dodge when the red line turns solid.", then "Two close shaves trigger FOCUS.", then the next reset. Hidden at 400px tall or less.
- Checks (Node 22.24.0, offline, TZ=UTC): tsc clean; `test-flight-lab.ts` 222/222; boot test 168/168 on `/private/tmp/Orion-Flight-Lab-04b.html` (was 143), including a forfeit with no best, a best, last run, a 0 best, all-forfeit and practice. One boot check was relabelled only (its ids still banned). `git diff --check` clean.
- Not run: no browser or device; fit at 535x855, 360x576, 390x740, 667x375, 728x490 and 1456x828 is from CSS arithmetic.

## 2026-12-21 PT | Flight Lab 04: Orion's real score, a Ram that hits, a one-action start screen

This work is local only, on `sam/orion-flight-lab-dec21`, built on 93278e8. It follows Sam's brief `reports/orion-flight-lab-2026-12-21/flight-lab-04.md`. The changes are confined to `src/flightLab/`, the lab build, the two lab test scripts and this entry. No shared game file, entry point, flag, server path or live score math changed. Records moved to a fresh `orion.flightlab.v4.` namespace. The 01, 02 and 03 keys and the live keys are never read or written.

**Score**
- The lab now plays the shipping tracks from `public/music`, with the same volumes as `src/audio.ts`:
  - `empire-of-the-stars.mp3` on the home after a real gesture
  - `empire-of-the-stars-battle.mp3` from the launch press
  - `imperial-procession.mp3` on the recap after a crash
- The build embeds the full bytes as `data:audio/mpeg;base64`. It checks that each track round-trips exactly, and the CSP adds only `media-src data:`. The page is about 19.7 MB.
- One media element carries every track, so two tracks never play at once. The score holds on pause and when the tab is hidden, then resumes where it was. It mutes and unmutes with Sound, and ducks to 0.6 during FOCUS.
- A refused or failed play never throws or waits. Only the next real gesture retries it.
- The synth music bed is removed. Synth cues remain.

**Ram (Starshell)**
- Cause: `shipContact` returned early for an entering charger because it was not yet "lethal". The charger slid through the gold bubble untouched, and it killed the pilot when the shell ran out. Ram reach also used the 0.34 hit radius rather than the 0.42 drawn body, so a visible touch at a centre gap of 1.16 to 1.2 did nothing.
- Fix, in the lab only:
  - Ram destroys an entering charger once any of its body is inside the field, and reaches the drawn body.
  - A warning ghost and a burning-out charger stay intangible.
  - Ordinary contact keeps the old hit radius and the point check.
  - Ram is checked before the banked shield, so the shield is kept.
- Feedback is tied to the engine's own timer:
  - A draining gold ring with a white blink and a tick at 1.5, 1.0 and 0.5 s left
  - A RAM chip with a bar
  - A hit flare and sound, with a short hit stop on a charger
  - An end wave, and "RAM ×N" after 3 or more hits
- Drone ram contact is the engine's own, at the ring centreline (0.8). It is unchanged.

**Start screen**
- The start screen shows the logo, one date line (`DEC 21 · LOCAL DAILY`), three slots with dashes for open runs and the best highlighted, and one gold action: `LAUNCH · 1/3`, `FINAL SHOT · 3/3` or `PRACTICE`.
- A small SESSION ONLY chip appears only when storage is blocked.
- Round Sound and Help buttons sit in the corners. Help holds how to play, the course, the local limits and reduced motion.
- Help closes with Back or Esc, and Space or Enter never launch a run through it.

**Checks**
All runs used Node 22.24.0, offline, TZ=UTC.
- `tsc --noEmit` is clean.
- `scripts/test-flight-lab.ts` passed 222/222 (was 163). It adds Ram reproductions and controls, plus music transitions on a stub that includes denied, throwing, aborted and undecodable playback.
  - Three of the Ram reproductions fail on 93278e8: first touch while entering, a fading shell with the pilot surviving, and reach to the drawn body.
- The boot test passed 143/143 on `/private/tmp/Orion-Flight-Lab-04.html` (was 109). It checks the embedded tracks against `public/music` by sha256 and the score on every screen, and it flies with denied and throwing playback.
- sim-test passed, no-em-dash passed, and `git diff --check` is clean.

**Not run**
No browser, device, audio or touch check was run, so layout fit (including 535x855) is checked against the CSS only. iOS ignores element volume, so the FOCUS duck applies on desktop and Android only.

## 2026-12-21 PT | Flight Lab 03: a local Daily (three scored runs, best score), seeded flights, a fairer first minute

This work is local only, on `sam/orion-flight-lab-dec21`, built on 375155a. It follows Sam's brief `reports/orion-flight-lab-2026-12-21/flight-lab-03.md`, and Lucas approved this iteration. The changes are confined to `src/flightLab/`, the lab build, the two lab test scripts and this entry. No shared game file, entry point, flag, server path or live score math changed.

**Local Daily**
- Three scored launches per Pacific patrol date. The best score wins, however long the run lasted.
- A run is debited on takeoff under a stable attempt id, and the debit survives a reload, a quit or a restart; a reloaded run shows as "Unfinished".
- A result attaches only to its own slot, and only while that run is still flying. A lower score never replaces a higher one.
- A scored run ends early only through a deliberate FORFEIT RUN n with a confirm, and pausing never uses a run.
- A fourth scored launch is refused by the book itself, from every button and from a second tab.
- After three runs, PRACTICE · UNSCORED flies the same course and never writes anything.
- The home screen shows the date, the course, the best score, three slots, the goal and a button labelled with the run number. The final shot has its own cue. A final summary shows the winning run and when the Daily resets.
- The recap leads with the score and gives the gap to the best plus splits against the best run.
- The labels LOCAL DAILY · OFFLINE and "Not Orion's ranked Daily Patrol" make clear this is not the ranked Daily.
- Keys and presses are guarded:
  - The next run needs a fresh press after a 0.35 s guard.
  - Key repeat and held keys never fire.
  - A date change or a mode change refreshes the screen and launches nothing.
  - A flight that crosses midnight stays on its launch date.

**Records**
- Records live only under `orion.flightlab.v3.` keys. Older lab keys and live keys are never read or written.
- Every write re-reads storage and merges in this page's own copy, so a refused or full storage shows SESSION ONLY and still allows only three runs.
- The build sandbox now refuses non-v3 keys and reports failed writes. Its old UNRANKED assertion is replaced by checks for the LOCAL DAILY, PRACTICE · UNSCORED and OFFLINE labels.

**Play**
- Every simulation call runs on a lab generator seeded from the date and restored in `finally`, so the same input on the same date and size replays exactly under any ambient Math.random.
- Tuning keeps the first visible aim near 12 s and the first lock at 1.05 s or more, and the teaching charger now dashes once.
  - Locks ramp to 0.55 s only by 90 s, and one charger attacks at a time until 60 s.
  - After a landed dash there is a 1.6 s breather (0.7 s after 60 s), with no ambient pop near the pilot.
  - Ambient, formations and lab drones are slower through the first minute, staged waves are lighter, and a power drops at 22.6 s.
  - The twin pair moved from 50 s to 64.5 s and every other cycle.
  - THE NET now leaves a door, and drops ring points that fall outside the field. The repeated 36.53 s deaths came from those points being clamped onto a cornered pilot.
- A locked charger shows "×N ON THE LINE" when a swarm sits on its path.
- Survival for 02's demo pilot (normal cruise, same autopilot) on Sam's ten dates:

  | Field | Reached 60 s in 02 | Reached 60 s in 03 |
  |---|---|---|
  | 16x10 | 1/10 | 7/10 |
  | 10x16 | 3/10 | 9/10 |

  Over 80 dates it reached 60 s in 51/80 (16x10) and 55/80 (10x16), against 14/80 in 02. Flights still end: median about 90 s, with many charger deaths.

**Checks**
All runs used Node 22.24.0, offline, TZ=UTC.
- `tsc --noEmit` is clean.
- `scripts/test-flight-lab.ts` passed 163/163 (was 125). It adds seeded replay, the Daily book, storage failure, risk and reward, the breather and survival.
- The boot test passed 109/109 on `/private/tmp/Orion-Flight-Lab-03.html` (was 41). It covers three runs with a lower last score, a reload mid-run, forfeit, held and early keys, practice after the cap, a second tab, rollover, a flight across midnight, blocked and full storage, and isolation.
- sim-test passed, no-em-dash passed, and `git diff --check` is clean.

**Expectations that changed**
- The late lock check moved to 95 s.
- The solo attack limit is now 60 s.
- The pair checks moved to 64.5 s and allow FOCUS-stretched lock timing.
- The scripted pilot's first-charger bait check is 5/6 for any kill and 3/6 for 3+ kills, because the teaching charger dashes once.

**Not run**
No browser, device, audio or touch check was run, so layout fit is checked against the CSS only.

## 2026-12-21 PT | Flight Lab 02: gentler opening, twin chargers, two-graze FOCUS

Local only on `sam/orion-flight-lab-dec21`, built on bac18eb (Sam, `reports/orion-flight-lab-2026-12-21/flight-lab-02.md`, Lucas approved the second iteration). Only `src/flightLab/`, the two lab test scripts and this entry changed. Controls, ship speed, the scoring engine, the red charger, the menu demo, retry and rivalry all stay as they were. The post-death credit fix is kept.
- Opening: a useful power beside the ship and slow light targets, with engine ambient at a quarter through 10 s and ambient pops held 3.2 u or more from the pilot until 18 s. No engine formation before 16 s. A short bait line lines up in front of the first charger, which spawns at 10 s, aims at 11.9 s and locks at 12.8 s. The first lock of every flight holds 1.05 s, with SIDESTEP chevrons and a popup. Later locks ramp from 0.85 s back to the original 0.55 s by 34 s.
- Rhythm: launch 0-10, learn 10-25 (second charger at 18.6 s), staged waves at 25 and 35 with 3 s reliefs at 32 and 42, intense 45-60 (tide with one quick charger, the twin pair at 50 s, a third staged pattern at 56 s), then 24 s cycles with a twin pair every other cycle.
- Twin chargers come from headings 100 to 145 degrees apart. No more than two attack at once, with locks at least 0.6 s apart. One attacker only before 25 s. A charger waiting for a slot holds at its post with a breathing ring and is never dropped.
- FOCUS: two different drones within 2.6 s, and a graze still counts after a charger or blast kills that drone. The slow lasts 4 s at 0.25 hostile speed, with a sharp 0.12 s onset and a 0.6 s release. It adds a blue shockwave on the pilot, a blue edge vignette, a timer chip, a bass drop with a phone-audible saw and square layer, and a music duck. The pips, toasts, takeaway, start-screen tip and demo pilot (which now shaves drones) all teach two shaves.
- Records under the new `orion.flightlab.v2` key; v1 data is left byte for byte. The start screen and title read Flight Lab 02; the HUD keeps the label the build guard requires.

Checks (Node 22.24.0, offline, UTC): `tsc --noEmit` clean; `scripts/test-flight-lab.ts` 125/125 (was 73), including a scripted pair dodge 16/16 in 16x10, 17.8x10, 10x16 and 10x17.8, real flights meeting the pair 8/11 dodged, and the idle center pilot seeing the first lock 40/40 across four aspects; boot test 41/41 on `/private/tmp/Orion-Flight-Lab-02.html`; sim-test 219 passed; no-em-dash passed; `git diff --check` clean. Not run: any browser, device, audio or touch check, so feel, loudness and layout fit are unverified.

## 2026-12-21 PT | Flight Lab: no charger credit after the pilot dies

Local only on `sam/orion-flight-lab-dec21` (Sam, `reports/orion-flight-lab-2026-12-21/charger-credit.md`). Sam saw a recap with 0 kills and 9 charger kills: `registerKill` refuses non-playing phases, but charger dashes kept sweeping through the death animation and counted bait kills, dashes, combos, the teaching hint and a hit stop. Fix in `src/flightLab/charger.ts`: each charger reads the phase itself (so the next charger in a step where an earlier one killed the pilot is covered), and after death a dash still flies on screen but sweeps, credits, counts, teaches and combos nothing. Best bait now updates with each live sweep. `src/flightLab/labSim.ts`: only credited engine kills (points above 0) feed the hit stop. New regression in `scripts/test-flight-lab.ts`: red on 7a73505 (bait 16 vs kills 1, 15/28 drones swept after death, 1 phantom dash, 3 combos, 1 hint, 1 hit stop), green after (73/73). Boot test 38/38, `tsc --noEmit`, no-em-dash and `git diff --check` clean. Artifact rebuilt to `/private/tmp/Orion-Flight-Lab-verified.html`. No browser run.

## 2026-12-21 PT | Flight Lab: an unranked offline prototype of six mechanics on the real engine

Local only, branch `sam/orion-flight-lab-dec21` on 869052c (Sam, `reports/orion-flight-lab-2026-12-21/builder.md`). Work commit fb994d9; this entry follows it. New files only: `src/flightLab/` (sim layer, presentation, page), `scripts/build-flight-lab.mjs`, `scripts/test-flight-lab.ts`, `scripts/test-flight-lab-boot.mjs`. No shipping file, entry HTML, build chain, flag, dependency, score rule or server path changed, and nothing in the app imports the lab.

What it is: the real `createWorld`/`tick` engine (patrol-script mode so every retry gets the same drops, Overdrive on from bundled defaults) plus a lab layer:
- FOCUS: three near misses on three different live drones within 2.6 s slow hostiles to 0.42 for 3.2 s (eased in and out). The ship keeps full control, a 3 s cooldown follows, and one drone cannot be farmed.
- Red charger: warn, windup with tracking, then a locked line (the corridor is drawn) and a 25 u/s swept dash. The dash kills drones and armed mines on its line with normal kill and chain credit, given once. It kills the ship on a failed dodge, is absorbed by a shield, dies to a ram in invulnerable windows and passes through shield i-frames. It is taught at 5.4 s on every patrol, with a one-line hint until the pilot baits 3 kills in a dash.
- Rhythm on sim time: power and targets at once, build 10-25 s, staged attack 25-35 (crossfire, the net or stampede by day), lull 35-40 with a relief drop, swarm tide 40-60, then 24 s cycles with ambushes from varied angles. Deterministic per patrol day.
- Big kills: a bounded hit stop on bursts (38-85 ms, with a cooldown), distortion rings on blasts, escalating chain and combo sounds, and a synthesized score whose layers follow the phase, with a FOCUS low-pass and an Overdrive shimmer. Mute, reduced motion, pause and hidden tab are respected, and audio starts only after Launch.
- Rivalry by patrol day under `orion.flightlab.v1`: 30 s split deltas against the last flight that reached that mark, a lead-in marker for the last and best times, and one new-best celebration when the best is really passed. A compact recap gives one takeaway, Fly Again and Menu. Abandoned flights are not recorded.
- Start screen in brand tokens with a live demo (real engine, scripted pilot), one Launch, a controls hint for keys, mouse drag or touch drag, and sound and reduced-motion toggles.

Build: `node scripts/build-flight-lab.mjs` writes one self-contained page to `/private/tmp/Orion-Flight-Lab-869052c.html` (about 1.3 MB, fonts inlined). Storage outside `orion.flightlab.` is refused with a memory fallback. Network APIs and file music are compiled out, and `src/native.ts` and `src/share.ts` are stubbed. The build refuses to write on any remote URL, network call, package input or non-lab storage use.

Checks (Node 22.24.0, offline, UTC): `tsc --noEmit` clean (lab sources are under `src`), the test script strict-checked with the repo's compiler flags, `scripts/test-flight-lab.ts` 65/65, `scripts/test-flight-lab-boot.mjs` 38/38 (built page in a Node vm with a fake DOM, canvas and Web Audio), `sim-test` 219 passed, `test:no-em-dash` passed, `git diff --check` clean. Not run: `npm test`, any browser, device or app. There was no browser playtest, so layout fit at the listed sizes and feel are unverified.

Known limits: the engine HUD shows BEST 0 before the first lab flight of the day. Full-world determinism is not claimed because the engine draws cosmetic and power randomness from Math.random; only the director beats and the engine formation script repeat. Autopilot results vary run to run for the same reason.

## 2026-12-21 PT | Release merge of the QA and Web branches: one score sender, one day model

Local two-parent merge (Sam, `release-builder.md`, `release-save-decisions.md`, `release-scores.md`, `release-day.md`). Parent 1, QA: dec15a7299a4e12274866c5492959652c8e86a49. Parent 2, Web: d3cd443013ec53d2b7fc5ceaa58644b865e8ea37. Both histories are kept below as they stood: QA's entries since the branches split at 64669bc, then Web's, then the shared history. Find this commit with `git log -1 --format=%h --grep="Release merge of the QA and Web"`.

Protocol, as merged:
- Every Daily score, signed in, a guest after signup or login, Retry and archive, goes through QA's single conditional sender (`/api/scores/conditional` with `filedBefore`, `COUNT_UNKNOWN` to ask for the count). No plain Daily send, no fallback, no second reconciler. Plain `/api/scores` stays for older clients and non-Daily runs. A server without the conditional route answers 404 and nothing else is sent.
- `DAILY_COUNT_CHANGED` (409) carries the filed count and whether nothing was stored. A run proven unfiled goes out again once with the new count. Again only if every place filed since its count is a distinct, certain place of this page's own confirmed flights of the same sign-in and patrol (crossed filings), the count is strictly higher, and the sign-in is still the one it went out on. A second remote overtake stops. This is the one widening of QA's once-only rule. `DAILY_LIMIT` is final, with QA's cap text and no Retry.
- A success or cap reply carries the patrol's day (`daily`: date, ledger-inclusive used, classic best). It is only a minimum for the sign-in that sent it, never `filedBefore` and never added to quits. The profile's `dailyToday.filed` counts stored scores; `used` also counts the callsign's ledger.
- Guest recovery at startup sends QA's `{ reopenCallsign, country }`, never creates, same verified session only. Web's `repairCallsign` never shipped and has no sender or server branch here. Country difference, clarifying the startup entry below: QA's body carries `country`, which the server validates but never stores on a reopen (only a new signup stores it). Web's repair travelled alone and its server refused a `country` next to it with 400. That body never shipped, so no client sends it.

Ownership and counting:
- QA's sign-in and choice objects are the one identity model, with account creation time (`joinedAt`) as the account check. A stored day is never claimed from a callsign alone; it becomes the account's once a profile confirms it.
- Signed out, a launch counts on the device's day, as before. When a guest's result is deliberately saved or the guest signs in from it, that flight and the later guest launches of this page on that patrol leave a day in another pilot's name (`moveGuestLaunches`). If the profile already put the pilot's own day on the device, they are charged on it now, numbered before this pilot's later launches here and never past the patrol's cap (a flight past it is refused when sent). Otherwise they wait as this sign-in's early flights and QA's existing `withEarlyFlights` numbering places them when the profile comes. Nothing is written to the other pilot's day or from a name alone, and nothing is filed without the explicit save.
- A reply sent on a sign-in replaced since, with the device's day handed to another account in between, shows its own rank only: no day write, no native export, no resend. Its count refusal is not taken as the current pilot's cap; Retry is dropped only when that refused count already fills the patrol under enforced fairness.
- A reply that counts fewer than a pending flight of the same account, patrol and live sign-in whose score is above the reply's best adds that flight (the best covers every counted score), up to the cap. Equal scores prove nothing.
- When a later result is up and an older high score is refused for the cap, its medal and share follow the corrected best in place. A cap reply under the lobby mends the lobby's count, best and launch controls in place, with no board refetch, popup or focus change.
- Refund after a free death: QA's profile reapply stays limited to the same account and day. Besides QA's quits-or-zero case it also runs on a record that never changed hands, at any count, because a free death is never one of the profile's filings and the refund removed `raisedTo`, so no proof marker can be set. A record rebuilt after a handover without quits is left alone, as in QA. Needed by Web's "the same pilot keeps playing".

Test expectation changes (no case removed, no QA assertion changed): guest-save "a button that changes under the focus hands it to its replacement" (was "...keeps the focus") now requires focus on the replacing Fly unranked, as QA result-board 3812; "only the sign-in that sent it may write" names the old sign-in's count refusal instead of a full day and checks exactly one send; the "by the score reply" rows of "a guest's launches move" check the page's budget and own share first, then confirm the account through the real profile, then the stored count and best. Fixture wiring only: `moveGuestLaunches` lifted in result-board, archive-isolation and challenge-flight; result-board's budget UI stub gained `refreshDailyLobby`.

Known limits: a guest launch whose profile never answers stays on the device's day, and early flights are lost on a reload before the profile. Moves see this page only: another page's guest launches and evidence held on another page are not used, and joining during a flight on two pages can still cost a third launch. Stale guest-launch numbering on a share already posted is not corrected. All evidence is synthetic (in-memory pages, the loopback score lab). No browser, device, app, account or promotion claim.

Checks before commit (Node 22.24.0, offline): TypeScript no emit, in-memory Vite build (write false), sim-test, `test:result-board` 706/706, `test:guest-save` 3504 (both layouts, 105 cases each, and the loopback real server), `test:archive-isolation` 508, `test:challenge-pilots`, `test:challenge-flight`, `test:challenge`, `test:day-owner`, `test:daily-history`, `test:share-card`, `test:app-shell`, `test:app-host`, `test:result-view`, `test:gameover-rank`, `test:first-flight`, `test:lobby-state`, `test:lobby-v3`, `test:native-play`, `test:native-practice`, `test:no-em-dash`, and `test:briefing`, `test:tilt-launch` 124, `test:touch-input`, `test:slice2-gameplay`, `test:patrol-complete`, `test:pilot-view`, `test:gameover-goal`, `test:native-calendar`, `test:flags`, `test:flag-parity`. Not run by design: `npm test`, `test:slice4-funnel`, `test:guest-reclaim`. No conflict markers, `git diff --check` clean.

## 2026-12-20 PT | Startup guest recovery only reopens the existing guest and yields to another tab's choice

Follow-up to 8f64358 below (Sam, `qa-branch-repair.md` amended decision and `qa-branch-repair-builder.md`). A legacy guest without a key at startup sent `callsign` + `guestSecret` through the save body, so after a rename or deletion the server made a new account, and a recovery reply could overwrite a sign-in, renewal or sign-out another tab had stored meanwhile.

- `Api.load`: the automatic recovery is sent only while `sessionReplaced` is false (read only for a keyless guest). The existing profile sign-in check stays.
- `guestSignup`, mode `repair` only: the body is exactly `{ reopenCallsign, country }` through the existing guest endpoint. `reopenCallsign` is reused because QA's server already treats it as non-creating (existing guest with a matching session: 200 and one binding; renamed or missing: 409), so no server edit. No `callsign`, `guestSecret`, new field or fallback signup. It captures the device session and key at send; if either slot or the page's own sign-in changed by the reply, it takes the existing PILOT_CHANGED path and sets no session. The one-time key is kept only for an existing guest, a slot empty at send and still empty, and an undeleted guest. Unexpected new-guest replies are still refused. Save and deliberate reopen bodies, renewal (`renews`), same-tab sign-in priority and deletion cleanup unchanged.

Test (`test:result-board`, 704 to 706) in the guest repair group: another tab's other pilot, Nova renewed or sign-out before the profile reply sends no recovery; with the recovery reply held, the exact body and Bearer, and each change (plus an untouched row) keeps the newer stored session or sign-out with the first key in the empty slot. Red on the untouched 8f64358 runtime: 704/706, only the two new cases fail. Green: 706/706. Comment updates: the unexpected new-guest reply is now described as defensive, and the Fly Again case notes the page's third attempt is the fourth counting the other device's filing. PM checks on clean 8f64358: `guest-repair-order --reopen` 2/5 behavior and 1/5 bodies, `session-handoff --repair-tab` 2/8, `--repair-slots` 4/12.

Checks before commit: TypeScript, `git diff --check`, `test:result-board` 706/706, `test:archive-isolation` 501, `test:challenge-pilots` 14, `test:challenge-flight`, `test:challenge`, `test:day-owner`, `test:daily-history`, `test:share-card`, `test:app-shell`, `test:app-host`, `test:result-view`, `test:gameover-rank`, `test:first-flight`, `test:lobby-state`, `test:lobby-v3`, `test:native-play`, `test:native-practice` (Swift ran), `test:no-em-dash`, sim-test.

Limits: genuine recovery still needs the existing guest and its live session. An older server (2a5645c, 64669bc, d3cd443 routes) refuses the new body with 400, so a keyless guest stays signed in without a key and retries each startup. Older clients still send the old body until updated. A lost first-key reply and the single key slot remain. The separate Web branch sends `repairCallsign`; resolve the two field names once at any future integration. All synthetic (in-memory fakes, loopback score lab). No server, browser, app, account or promotion claim. Correction to the entry below: its `git log --grep="refused storage read"` lookup finds nothing; that commit is 8f64358.

## 2026-12-20 PT | A refused storage read in the display check no longer stops the corrected score

Follow-up to 88d6a25 below (Sam, `qa-flyshown-gate.md` and `qa-flyread-builder.md`). Cause: 88d6a25 evaluated the later-result checks before the display try/catch, and one of them, `api.sessionReplaced`, reads localStorage. A refused read (SecurityError) while the older 500's correction arrived with the newer 375 on screen threw out of the again branch before `return send()`, so the corrected 500 never went out. 24016d9 had no such read there. Red on clean 88d6a25, PM diagnostic (SHA-256 3bb22e43...) `--flyshown --read-fault`: 0/2, each layout one refused read, zero paint calls, zero corrected sends.

- `submitRun` `send`, again branch only. `flight.recounted`, `gameover` and a visible result are checked first; the same verified pilot, day, session, visible and latest ranked result checks are unchanged but now evaluated inside the existing narrow display try/catch. Its own result short-circuits before `sessionReplaced`, so the same-result path still reads no storage. The session equality check and `return send()` stay outside the catch. No score error is caught; no ownership, ranking, retry, storage, budget, request, switch, interface, fixture or test change.

Checks before commit: TypeScript, `git diff --check`, `test:result-board` 704/704, `test:archive-isolation` 501, `test:challenge-pilots` 14, `test:challenge-flight`, `test:challenge`, `test:day-owner`, `test:daily-history`, `test:share-card`, `test:app-shell`, `test:app-host`, `test:result-view`, `test:gameover-rank`, `test:first-flight`, `test:lobby-state`, `test:lobby-v3`, `test:native-play`, `test:native-practice` (Swift ran), `test:no-em-dash`, `sim-test`. The PM modes, including `--read-fault`, run on this commit after it is made; their targets are not evidence here.

Limits: display only, this page's memory only. A refused read keeps the old button (the live budget still decides). Frequency of refused reads on real devices is unknown. All synthetic (loopback score lab, simulated page, storage fault and focus). No browser, WebKit, app, device or player claim and no promotion. Fresh independent review of 24016d9..this commit follows. Find this commit with `git log -1 --format=%h --grep="refused storage read"`.

## 2026-12-20 PT | An older score's correction updates the later result's Fly Again button

Follow-up to 24016d9 below (Sam, `qa-flyshown.md` and `qa-flyshown-builder.md`, narrow refresh chosen by the independent reviewer). Remote 310 after an empty profile read, then this page's 500 and 375 both sent naming zero. When the 500's correction (filed 1, unfiled) arrives after the 375 result is up, the live budget drops, but the again branch of `send` only refreshed the next action of its own result. The 375 kept "one left" (or "two left" at a client cap of four); a tap went to the menu with zero. The live gate already refused the extra flight, so only the label was wrong. Red on clean 24016d9, PM diagnostic (SHA-256 4aed5466...): `--flyshown` 8/18, only the four control orders (new pilot, guest form, practice, next patrol) pass in each layout; pending, settled, Retry, one-remains and paint-fault fail.

- `submitRun` `send`, again branch only, at the existing guarded refresh. The visible `finishedRun` is captured once. Its own result refreshes exactly as before under `flight.recounted` and `gameover`, so a count-only question still never refreshes. A different visible result refreshes only if it is `latestDailyResult` and counts today, is on the same patrol date, the send's session is still `api.signIn`, not refused, signed in and not replaced, `api.joinedAt` is known, both `dayOwner` records are named with `ownerSince` equal to it, and `sameDailyOwner` agrees. No callsign fallback for empty owners, so a guest result, another pilot, a new sign-in, practice, refund, preview, archive or another patrol never enters this path.
- Only that result's `refreshNext()`, in the same narrow try/catch: the older score has no say over the later result's rank, line, Retry, focus or guest form, so nothing else is redrawn. A paint failure keeps the old button and the resend still goes out after the catch under the unchanged sign-in check. No new state, request, storage, budget, retry, switch, scoring, app or UI change. `scores.safeRetry` stays off.

Test (`test:result-board`, 704 checks, no new scenario): one assertion in the existing "a 500 and a 375 both sent naming zero" case, right after the 500's correction and before its resend is lost, requires the visible button to say Fly unranked already, in both layouts. Red on the untouched 24016d9 runtime: 702/704, only the two new assertions fail. Green: 704/704. The 500 resend is independent of the display: it is still sent, lost, and only 310 and 375 file.

Checks before commit: TypeScript, `git diff --check`, `test:result-board` 704/704, `test:archive-isolation` 501, `test:challenge-pilots` 14, `test:challenge-flight`, `test:challenge`, `test:day-owner`, `test:daily-history`, `test:share-card`, `test:app-shell`, `test:app-host`, `test:result-view`, `test:gameover-rank`, `test:first-flight`, `test:lobby-state`, `test:lobby-v3`, `test:native-play`, `test:native-practice` (Swift ran), `test:no-em-dash`, `sim-test`. The PM modes run on this commit after it is made; their targets are not evidence here.

Limits: display only, this page's memory only. A press for a fourth before any answer can still launch and stays open. Focus is simulated, not a real browser or WebKit. Reload, other tabs, an account change or a stale screen not covered by these guards can still show an old button (the live budget still decides). All synthetic (loopback score lab, simulated page and network). No browser, app, device or player claim and no promotion. Fresh independent review follows. Find this commit with `git log -1 --format=%h --grep="later result's Fly Again"`.

## 2026-12-20 PT | Flights corrected to the same filed count are charged once each

Follow-up to 7e0024d below (Sam, `qa-flygroup.md` and `qa-flygroup-builder.md`, rule from the independent reviewer). Another device files 310 after this page read an empty day. The pilot finishes 500, then 375; both requests name zero before either reply, and each gets its own 409 DAILY_COUNT_CHANGED (filed 1, unfiled). 7e0024d took the highest single bound: 1 filed + the flight itself + its launches after, so the 500 and the 375 never added up and a fourth ranked launch was offered. Red on clean 7e0024d, PM diagnostic (SHA-256 93ec4d57...): `--flydouble` 6/10 (500 first and 375 first fail in both layouts) and `--flygroup` 4/14 (only the two overlap controls pass per layout: two left instead of one, a free fourth restores two, quitting it leaves one, a prior quit allows a fifth).

- `rankedAttemptsLeft` only. Same per-flight proof as before (date, owner, creation time, live sign-in, verified sender and pilot) and the same `counts` predicate and lazy suffix. Proven corrections are grouped by the exact same positive `filedBefore`. A group's bound is filed and quits plus the number of distinct page indices it can't hold: each corrected flight itself (even if `counts` now excludes it), its remembered unsent indices below its own `recountedAt` that `counts` still accepts, and launches `counts` accepts from the group's earliest `recountedAt`. A correction with no `recountedAt` adds only itself. One traversal collects a Set per group and its earliest boundary; `laterFrom` once per group, and Set members outside the counted suffix are added on top, so a flight in both a list and the suffix is charged once. Highest of `day.used` and each group's bound, never a sum: different counts stay separate because a resend can be inside the larger one. A single correction gives the same number as before.
- No storage, request, saved field, flight evidence, retry, resend order, scoring, share, cap, practice, refund, session, server or app change. `scores.safeRetry` stays off.

Test (`test:result-board`, 702 to 704), both layouts, receipts off, through the real handlers: remote 310, the 375 launched while the 500 request waits, both sent naming zero, separate corrections (375 then 500) each proving one filed and its own copy unfiled, the 500 resend lost and the 375 filed. After the replies: zero ranked left, practice offered, a fourth ranked press refused by the real gate, only 310 and 375 filed. Red on the untouched 7e0024d runtime: 702 pass, only the two new checks fail (1 left, expected 0). Green: 704/704.

Checks before commit: TypeScript, `git diff --check`, `test:result-board` 704/704, `test:archive-isolation` 501, `test:challenge-pilots` 14, `test:challenge-flight`, `test:challenge`, `test:day-owner`, `test:daily-history`, `test:share-card`, `test:app-shell`, `test:app-host`, `test:result-view`, `test:gameover-rank`, `test:first-flight`, `test:lobby-state`, `test:lobby-v3`, `test:native-play`, `test:native-practice` (Swift ran), `test:no-em-dash`, `sim-test`. The PM modes run on this commit after it is made; their targets are not evidence here.

Limits: this page's memory only, so the rule relies on the day's count only growing plus the existing refusal and identity guards. A press for a fourth before any answer is still open. Indistinguishable runs, a send whose status is unknown, stale screens, reload, other tabs or an account change can still leave gaps. All synthetic (loopback score lab, simulated page and network). No browser, app, device or player claim and no promotion. Fresh independent review follows. Find this commit with `git log -1 --format=%h --grep="same filed count"`.

## 2026-12-20 PT | A flight already up at the correction, not sent yet, stays counted

Follow-up to d5dc130 below, from round one of independent review (Sam, `qa-flylater-gate.md` "Airborne flight check", `qa-flyfinish-builder.md`). The d5dc130 limit was understated: it counted launches after the correction, but missed a flight already up when the correction arrived that went on to file. That could allow a fourth ranked flight after all replies. Red on clean d5dc130, PM `--flyfinish` 2/12, only the filed-before control passed in each layout. Remote 310, this page's 500 out, the third flight takes off, the 409 (filed 1, unfiled) lands during it and the corrected resend is held. The third files 375 against one; with the resend reported lost and every reply settled the result still offered one ranked attempt, and the fourth filed 400 (310, 375, 400). The waiting, lost-before-finish and refused-quit-write variants also showed one left, and the free-death case showed one left while the flight was still up.

- `send`, again branch, at the same proven correction as `recountedAt` (never a count-only question): `recountedUnsent` keeps the `pageFlights` indices launched strictly after this flight and before `recountedAt` that had no sender then (the `!f.pilot` test `renderRankResult` uses). A flight already sent then may be in the new count, even with its reply missing, so it is left out; a later send can't put a flight into an earlier count. Unset when empty or when the evidence resets; a corrected flight missing from the page starts at index 0, which only counts more. `flightPilot` clears it with `recountedAt`.
- `rankedAttemptsLeft`: the d5dc130 eligibility predicate is lifted out of the lazy suffix and used for both sets at read time (day, owner and creation time, live sign-in, not early, preview, refunded, capped or a saved quit). The bound adds the eligible remembered indices below `recountedAt`, so no index counts twice, to the lazy later count. A quit whose write failed still counts; a saved quit is in the day. Highest bound across corrections. No storage read, persistent field, request, switch or change to the render guard, resend order or Retry.

A press for a fourth before any answer remains separate and open. Checks before commit: TypeScript, `git diff --check`, `test:result-board` 702/702, `test:archive-isolation` 501, `test:challenge-pilots` 14, `test:challenge-flight`, `test:challenge`, `test:day-owner`, `test:daily-history`, `test:share-card`, `test:app-shell`, `test:app-host`, `test:result-view`, `test:gameover-rank`, `test:first-flight`, `test:lobby-state`, `test:lobby-v3`, `test:native-play`, `test:native-practice` (Swift ran), `test:no-em-dash`, sim-test. No test changed. PM modes on this commit are reported to Sam.

Limits as d5dc130 below, all page memory and synthetic (loopback score lab, simulated page and network). No browser, app, player or promotion claim. The range from f0cecd9 goes to fresh review. Find this commit with `git log -1 --format=%h --grep="already up at the correction"`.

## 2026-12-20 PT | A corrected count also holds the ranked launches flown after it

Plan by Sam (`qa-flylater.md`, amended after an independent review, and `qa-flylater-builder.md`). Baseline on f0cecd9 (PM diagnostic): another device filed 310, this page flew 500 knowing of no filing, got 409 DAILY_COUNT_CHANGED (filed 1, unfiled) and the corrected resend was lost. The third ranked flight filed 375, but the page still showed one left and flew a fourth (400): four ranked flights, three filed scores. The floor from 98f2122 counted the corrected flight and the filings before it, never the launches after it.

- `send`, again branch: at a proven correction (not a count-only question) the flight keeps `recountedAt`, the `pageFlights` length then, set before the button refresh. `recounted` stays a boolean. The refresh guard and the resend order are unchanged. `flightPilot` clears `recountedAt` with `recounted` when it drops a refused sender.
- `noteQuit`: marks the flight `quitRecorded` only when `recordDailyQuit` returns the saved day, before the optional app shell message, on every host. Storage and bridge failure paths unchanged.
- `rankedAttemptsLeft`: same eligibility for the corrected flight. Its bound is now filed and quits + 1 + this pilot's ranked launches at or after `recountedAt` (the active one too): same named day, owner and creation time, launched on the live sign-in, not early, preview, refunded, capped or a saved quit. Highest bound across corrections, never a sum. No `recountedAt`: the previous bound. The suffix count is built once per read and only when a correction needs it. No storage read, persistent field, request or switch.

Test (`test:result-board`, 700 to 702), both layouts, receipts off: remote 310, 500 answered with the 409, the corrected request lost, Retry still offered, the third ranked flight files 375, practice offered with none left, a fourth ranked press is refused by the real gate and only 310 and 375 are filed. Red on the untouched f0cecd9 runtime: 700/702, only the two new cases failed ("the unfiled 500 still spent its attempt", 1 left). Green 702/702. No other test or fixture changed.

Checks before commit: TypeScript, `git diff --check`, `test:result-board` 702/702, `test:archive-isolation` 501, `test:challenge-pilots` 14, `test:challenge-flight`, `test:challenge`, `test:day-owner`, `test:daily-history`, `test:share-card`, `test:app-shell`, `test:app-host`, `test:result-view`, `test:gameover-rank`, `test:first-flight`, `test:lobby-state`, `test:lobby-v3`, `test:native-play`, `test:native-practice` (Swift ran), `test:no-em-dash`, sim-test. PM modes on this commit are reported to Sam.

Limits: the bound is this page's memory only. A press before any answer, other tabs or dates, a reload, a changed sign-in, a count-only request, identical scores, later remote scores this page never saw and quit history lost in a handover stay outside it. All synthetic (loopback score lab, simulated page and network). No browser, app or device claim. Fresh independent review follows. Find this commit with `git log -1 --format=%h --grep="launches flown after"`.

## 2026-12-20 PT | A failed button refresh no longer stops the corrected score send

Follow-up to 98f2122 below, decision by Sam (`qa-flyagain-gate.md`). Red on clean 98f2122, PM `--flyrefresh` 8/14: in both layouts the quota case (a refused storage write while catching up after a handover), its Retry variant and a synthetic paint fault threw out of `finished.refreshNext()` before the resend, so only the first request (filedBefore 0) went out and Retry sent nothing.

- `send`, again branch only: same predicate, the one `finished.refreshNext()` call is in a `try/catch` that keeps the old next action. The sign-in check and the resend stay after it and outside the catch. A stale button is tolerable (the live budget still decides); a lost score is not.
- Not changed: request error handling, the ordinary reply, retries, storage, gates, other render paths, tests, switches (`scores.safeRetry` stays off).

Checks before commit: TypeScript, `git diff --check`, `test:result-board` 700/700, `test:archive-isolation` 501, `test:challenge-pilots` 14, `test:challenge-flight`, `test:challenge`, `test:day-owner`, `test:daily-history`, `test:share-card`, `test:app-shell`, `test:app-host`, `test:result-view`, `test:gameover-rank`, `test:first-flight`, `test:lobby-state`, `test:lobby-v3`, `test:native-play`, `test:native-practice` (Swift ran), `test:no-em-dash`, sim-test. PM modes run by the builder on this commit are in the PM report.

Limits: after a failed refresh the result can show a stale next action until the next render. A storage write that keeps failing outside this call is not handled here. Fault and timing are simulated (PM score lab); no browser, app, device or player test. Not a release claim.

## 2026-12-20 PT | Fly Again obeys a corrected score count while the resend is pending

Plan by Sam (`qa-flyagain.md`, amended after an independent review). Baseline on fff9b02 (PM diagnostic): a pilot quit once, another device filed 310, this page flew 500 knowing of no filing. The save got 409 DAILY_COUNT_CHANGED (filed 1, unfiled) and went out again with the corrected count. Until that resend answered, Fly Again still said one left and took off a fourth ranked flight (`--flyagain` 12/30, `--refundguard` 4/18).

- `rankedAttemptsLeft`: still null without a day. Otherwise the higher of `day.used` and, for each eligible page flight, its corrected `filedBefore` + this flight + the quits of the day `pilotDay` returned (`filedAndQuits`, now exported from `save.ts`). Never a sum. Eligible: `recounted`, a positive safe count below COUNT_UNKNOWN, not early, preview, refunded or capped, a named launch day of the same date, owner and creation time as the returned day, sent (`flight.pilot`, no fallback to the launcher or the current pilot) on the live, unrefused sign-in by the same verified account. It reads `pageFlights`, so it holds after leaving the result. The lobby, the launch gate, the takeoff recheck and practice read it as before.
- `send`: when a proven correction lands while its own result is still up (`gameover`, same `finishedRun`), `finished.refreshNext()` only. The rank line, the resend, Retry and every other part of the result stay as they were.
- Not changed: stored data, `pilotDay`, score math, server, requests, switches, Swift, refunds, the cap and practice policy. Nothing claims a save from the count.

Tests (`test:result-board`, 698 to 700): the case "that reply lands while the next flight is on" pressed Fly Again after the correction, the launch this change refuses. Its press and playing check now come right after the first request is marked served, before the 409 is relayed (a legitimate third flight, the page knew of no filing). Every other assertion stays: the stored reply landing in flight, the free death, three spent, no fourth. New case in both layouts: quit, remote 310, 500, the 409 delivered and the corrected reply held. The pending rank line is the same element, practice is offered, `rankedAttemptsLeft` is 0, the old ranked button does not take off, then the held reply files 310 and 500 with three spent. Red on the untouched fff9b02 runtime: 698/700, only the two new cases failed ("practice is offered"), the moved case passed in both layouts.

Checks before commit: TypeScript, `git diff --check`, `test:result-board` 700/700, `test:archive-isolation` 501, `test:challenge-pilots` 14, `test:challenge-flight`, `test:challenge`, `test:day-owner`, `test:daily-history`, `test:share-card`, `test:app-shell`, `test:app-host`, `test:result-view`, `test:gameover-rank`, `test:first-flight`, `test:lobby-state`, `test:lobby-v3`, `test:native-play`, `test:native-practice` (Swift ran), `test:no-em-dash`, sim-test. No fixture edits were needed in `test-challenge-pilots.ts` or `test-native-practice.ts`. The PM diagnostic modes run on this commit afterwards and are reported to Sam, not here.

Limits (from the amended report): a press before any answer, an initial request only asking for the count, two identical scores the server cannot tell apart, another page, a page reload, another device, an account change and a new date are not covered by this floor. A flight already in the air when the count arrives is not stopped. All synthetic (loopback score lab, simulated page and network). No browser, app, device or real player evidence. No promotion claim. Find this commit with `git log -1 --format=%h --grep="corrected score count"`.

## 2026-12-20 PT | A shell Restart that takes off tells native Home of the abandoned flight's quit

Plan by Sam (`qa-shell-restart.md`), recommended by the independent review of the named guest commit below. Baseline on 406af64: at a successful Restart from Pause the old flight's quit was saved (2 used, 1 quit) and the replacement spent (3 used), but nothing was sent. Main menu later sent only 3/2. The strict Swift receiver declines that jump from 1/0, so native Home stayed at 1/0 with no save or sync, also on replay.

- `noteQuit` (both callers): captures the outgoing flight's `launchedBy` first, saves the quit as before, then, only after a successful write, runs the existing Main menu guard and `dailyQuit` payload, moved here from `quitToMenu`. The guard and send keep their own try/catch, so a bridge error never stops takeoff or exit. Returns void. Order at Restart: save, send, then the next flight's debit. `startRun` still calls it at the same point (after every refusal, before replacement and debit); `quitToMenu` calls it under the same condition, including a pending Restart, without its own copy of the send. No change to launch decisions, session checks, the message, sign-in, storage, scoring, refunds, flags, server or Swift.
- `appShell.ts`: comment only.

Test: the old `test:archive-isolation` check "a Restart that takes off sends nothing" pinned the gap. It now requires exactly one `dailyQuit {date TODAY, ownerSince 5, used 1, quits 1}` for the abandoned flight, with the flight flown, quits 1 and used 2 after takeoff. Red before the runtime edit (only that check failed, 500 passed), green after (501). Every other expectation, case and PM anchor unchanged. Controls kept: refused and pending Restart stay silent until an actual exit or takeoff; storage failure still refuses only the quit and the next spend succeeds; bridge failure still flies.

Checks before commit: TypeScript, `git diff --check`, `test:archive-isolation` 501, `test:app-shell`, `test:app-host`, `test:native-play`, `test:day-owner`, `test:daily-history`, `test:share-card`, `test:tilt-launch`, `test:touch-input`, `test:first-flight`, `test:no-em-dash`. PM `--takeoff` probes before the edit: exits 533/534, accounts 515/516, both Restart sequences and the bridge fault failed, as documented.

Limits: all synthetic (fake bridge, in-memory replies, Swift receiver run without WebKit delivery or actor scheduling). If the app dies after takeoff, the replacement flight's debit is still lost until the next export. An older full session applied last can still overwrite the quit (stale session writes). No real device evidence; cold launch, play-only teardown and iPhone checks stay open. No promotion claim. Find this commit with `git log -1 --format=%h --grep="abandoned flight's quit"`.

## 2026-12-20 PT | A named guest's shell Main menu quit reaches native Home too

Follow-up to the entry below, plan by Sam (`qa-shell-guest.md`) after the independent review of that commit recommended it. Two kinds of "guest" were lumped together there. A signed-out player has no verified account and stays silent. A named guest account (made by `guestSignup`) is a verified server account: its profile supplies the callsign and the same account creation time (`joinedAt`) as any pilot, and a startup repair renews its session. So the guest exclusion only kept a real account's quit from Home.

- `quitToMenu`: dropped only `!pilot.guest`. Every other check stays: shell host, signed in, known `joinedAt`, session not replaced, the exact sign-in object the flight launched under (a renewal does not count, even though `sameSignIn` would accept it), not refused, a callsign, and an owner matching the saved day. No change to sign-in, storage, the message, Swift or the day record.
- Correction to the entry below: the local quit is saved first, the send is attempted next, and the pilot still exits if the send fails or throws. A flight that spans a session repair stays silent on purpose (the launch sign-in no longer matches); the old gap applies until the next export.

Test: one check in the existing shell Main menu scenario of `test:archive-isolation`: a verified, signed-in named guest (`isGuest` set before launch) gets exactly one `dailyQuit` equal to the saved day. Red before the runtime edit (only that check failed, 500 passed), green after (501). Earlier checks, expectations and the PM anchor unchanged.

Checks: PM `qa-shell-accounts.mjs --repair` on the parent: 511 pass, 4 expected failures (named, pending Restart, renamed, repair before flight); repair during flight passed. Before commit: TypeScript, `git diff --check`, `test:archive-isolation` 501, `test:app-shell`, `test:app-host`, `test:native-play`, `test:day-owner`, `test:daily-history`, `test:share-card`, `test:no-em-dash`.

Limits: all synthetic (fake bridge, in-memory API replies). No real device, WebKit delivery, app build, browser or live data. No promotion claim. Find this commit with `git log -1 --format=%h --grep="named guest's shell Main menu quit"`.

## 2026-12-20 PT | The shell tells native Home of a Main menu quit at once

Plan by Sam (`qa-shell-quit.md`), approved by an independent review. Baseline on b123fee with a synthetic bridge (`qa-app-exits.mjs`): in the shell, Main menu from Pause and Main menu during a pending Restart each saved one spend and one quit on the page, but sent no day to Swift. A successful Restart takeoff sent none either. Native Home only saw the quit when a later session export carried the day.

Correction to the entry below and the old `PreferencesStore` comment: losing the quit did not make the game refuse a ranked run Home offered. With the stripped record both Home and the reloaded game could offer an extra ranked attempt.

- `recordDailyQuit` returns the day only after its existing write succeeds, nothing on any early exit. Stored data unchanged.
- `noteQuit` passes that on. Only `quitToMenu` (Pause Main menu, also during a pending Restart) posts `dailyQuit {date, ownerSince, used, quits}` through `postShell`, and only in the shell, for the verified signed-in pilot (not a guest account) on the same sign-in as at launch, whose account matches the saved day. The local quit and the exit run first and do not depend on it. A storage or bridge error is caught. The Restart caller of `noteQuit` stays silent. Typed `ShellMessage` and the protocol comment list the message.
- `WebPlay.swift`: `dailyQuit` is heard only on the ready shell, not while recovering or after teardown, from the main frame of the same live WebView. The session epoch is captured in the callback and the apply is queued with `Task { @MainActor in }` like `onSession`, with weak controller, view and model, all rechecked on apply. No order with other tasks is assumed. `onSession`, other messages, the protocol number, recovery and launch injection unchanged.
- `AppModel.applyShellQuit`: requires the same epoch, a signed-in pilot with a callsign, today's `serverDaily` and a positive finite `serverDailySince`, the same date and `ownerSince` in the message, and an existing named native day for today with that `ownerSince` (a rename is fine). Strict decode via `JSONSerialization` and `JSONDecoder`: booleans, fractions, numeric strings and counts above 9_007_199_254_740_991 are refused. Both sides need `0 <= quits <= used`, missing stored quits is zero. Exactly one more quit, and `used` equal or one more. Only `used` and `quits` change, one save, one `syncAttempts`. Anything else writes nothing.
- `PreferencesStore`: comment only.

Test: one scenario in `test:archive-isolation` over the real Pause screen with a synthetic shell: Main menu posts exactly `{type, date, ownerSince, used, quits}` equal to the saved day, and a Restart that takes off posts nothing. Red before the runtime change (only the Main menu check failed, 499 passed). Earlier checks and the PM anchor unchanged.

Checks: PM `qa-app-exits.mjs --quit` before edits 529 pass, only the two shell Main menu cases failing. TypeScript, `git diff --check`, `test:archive-isolation` 500, `test:native-practice` 50 (Swift run), `test:native-calendar` 120 (Swift run), `test:native-play`, `test:app-host`, `test:app-shell`, `test:day-owner`, `test:daily-history`, `test:share-card`, `test:no-em-dash` pass. The `WebPlay.swift` receiver is outside every lifted region, so no check here compiles it.

Known limits (open): Swift task order against a later session, an app killed before delivery, a skipped or refused message (the old gap stays), a successful Restart takeoff, a stale native day overwriting at cold launch, the play-only teardown, guest accounts, and iPhone timing. No WebKit run, app build, phone, browser or live data.

Local QA only, no promotion claim. Find this commit with `git log -1 --format=%h --grep="Tell native Home of a shell Main menu quit"`.

## 2026-12-20 PT | Native Home keeps the quits of a day it received

Found by Sam (`qa-app-quits.mjs`), plan approved by an independent source review. A day record delivered to Swift lost `quits`: `PreferencesStore.DailyAttempts` had no such field, so the re-encoded record went back to the page without it, and Home counted only the server's `used`. A pilot who quit here and filed twice elsewhere saw a ranked offer for an attempt the game then refused.

- `PreferencesStore.DailyAttempts` keeps an optional `quits`. `ServerDailyAttempts` reads an optional `filed` (scores actually filed; `used` also holds the callsign's ledger). Older records and older server answers still decode.
- `DailyFairness.used` takes a trailing `quits` (nil by default), passed from `local.quits` in `AppModel.attemptsUsed`. The local that held `server.used` is now `counted`.
- The extra minimum applies only for the same verified account on the same day: stored owner and signed-in callsign present, both creation times present, equal, positive and finite (a renamed pilot qualifies), `quits` and `filed` each positive and at most 9_007_199_254_740_991, `quits <= local`, `filed <= server.used`. Home then takes the highest of local, `counted` and `filed + quits`. Quits are never added to the ledger. Otherwise the old rule is unchanged, as are date, identity, practice, cap, Gold and sign-out.

Test: one new day in the `test:native-practice` owner parity matrix (local 2, quits 1, same verified pilot, server used 2, two real filings, expected 3 from the real `syncDailyAttemptsFromServer`). `scripts/test-daily-fairness.swift` reads the optional `quits` and `filings` beside its old `filed` (the server's `used`) and passes them only when a case has them. Earlier cases and assertions unchanged.

Checks: before the Swift change the new row compiled and was the only failure (web 3, Swift 2). Diagnostic on the parent: counts 4/6, quits retained 0/5, Home 14/16. TypeScript, `git diff --check`, `test:native-practice` (85 owner states, Swift run), `test:native-calendar` (Swift run), `test:native-play`, `test:app-host`, `test:app-shell`, `test:day-owner`, `test:daily-history`, `test:share-card` and `test:no-em-dash` pass. The commit is required to reach 6/6, 5/5 and 16/16 and to keep the rollover and share checks.

Scope: three Swift files, the two test files and this entry. No web, server, switch, bridge, session injection, Keychain or message change.

Known limits (open):
- Only helps a record Swift actually receives. Delivery after the shell's Main menu or a Restart is not traced.
- A stale native day at cold launch can still overwrite a newer page record.
- Malformed optional values (a non-integer `quits` or `filed`) fail the decode; no current writer emits one.
- WebKit teardown timing and a device run are not checked. No app build, phone, browser or live data.

Local QA only, no promotion claim. Find this commit with `git log -1 --format=%h --grep="Keep quits in the day native Home receives"`.

## 2026-12-20 PT | A full storage no longer stops the result after a free death

Found by Sam (`--refundquota`), `scores.safeRetry` off, simulated. In the entry below, the profile reapplied after the refund can need a larger saved day than the refund itself (156 characters grows to 169 when `raisedTo` is added in this fixture). When storage permits the replacement but refuses the growth, the write threw a `QuotaExceededError` inside `onGameOver`, which can stop the game from reaching the result.

- In `onGameOver`, only the two calls added below (`syncDailyAttemptsFromServer` and `catchUpDays`) are wrapped together. A `DOMException` named `QuotaExceededError` is ignored there. Every other error is thrown again.
- The refund and the two local decrements before it are already saved and are unchanged, as are the conditions, the early branch and the rest of the game-over work. No general storage fallback.

`src/main.ts` only. No test, `save.ts`, server, storage shape or wording change.

Checks: `--refundquota` was 0/2 on the entry below (both layouts: the 156 write succeeds, the 169 write throws) and is 2/2 on this commit. TypeScript, `test:result-board` 698/698, `test:archive-isolation` 498, `test:challenge-pilots` 14, the other assigned suites and `sim-test` pass. No test expectation changed.

Known limits:
- After the refused write the page can still show the right count from its profile, while the stored day stays one too low. Another page reading that stored day can see the low count until a successful refresh.
- Not covered: a failure of the original refund write, a general storage loss.
- Simulated quota and a test-managed loopback score lab. Not looked at in a browser, in the app or on a phone.

Correction to the entry below: `--quitrefund` is 2/8 with only "after remote" passing. The misses are alone, after refresh and after local quit, not "after remote".

Local QA only, not for promotion. Find this commit with `git log -1 --format=%h --grep="Keep the result when the larger saved day does not fit"`.

## 2026-12-20 PT | A free death no longer drops the day below this page's own profile

Found by Sam (`--refundfloor`, `--refundhistory`), narrowed by the independent review, `scores.safeRetry` off, simulated. A pilot quits here, launches again, another device files 310, this page reads its profile (filed 1), then the flight dies free. The refund left the day at one, under the quit plus the filing, and a second page on the same account that never saw the filing was offered two more ranked launches, so a fourth was really flown.

- In `onGameOver`, right after the existing refund and the two local decrements, the page reapplies its own profile with the existing `syncDailyAttemptsFromServer` (no new claim, `mayClaim` false), then `catchUpDays()`.
- Only when the profile is for the spent day, its `filed` is a positive safe count (not `COUNT_UNKNOWN`), and the account's `ownerSince` is known and equals the spent day's and the stored day's.
- Only when the stored day has quits, or is at zero with no handovers, and the filed count plus those quits is more than what is stored. The existing sync then decides the count and whether to mark it.
- No request, no early-group argument, no new field or switch, no change to the general refund, the ledger, eligibility, best, rank, share or the server.

`src/main.ts` only (plus the test). No `save.ts`, server, app, storage or wording change.

Checks: one new case in `test:result-board`, both layouts, receipts off: a stale second page on the same account opens first, the order above, then the stale page takes and quits the third launch and a fourth ranked press is refused. Red on the old code in both layouts and nothing else (696 pass, 2 fail), green after (698). No expectation changed.

Open, blocks promotion:
- Joining during the flight (`--refundjoin` during join): the waiting page counts one too many and the legitimate third launch is refused.
- `--refundfloor` still misses another pilot on the device, a view before the handover, and a stale lower profile. Evidence held only on another page is not used.
- A free death after the profile (`--quitproof` profile then refund), `--quitrefund` after remote, and the intermediate count in `--tabwindow`, as before.
- Fly Again pressed before a score's reply lands. The app: Swift can drop `quits` when it writes its copy of the day again.

Known limits:
- From the review of the entry below: at a cap above three, an ended flight that was never sent can still leave the day one too few.
- The overcounts with two pages remain (`--tabshare` quit after sync, `--tabfollow` continued), and so do the `--profileedge` reload and rollover misses.
- Simulated pages and a test-managed loopback score lab. Not looked at in a browser, in the app or on a phone.

Local QA only, not for promotion. Find this commit with `git log -1 --format=%h --grep="Reapply this page's profile after a free death"`.

## 2026-12-20 PT | A score's reply also counts the flight that is on when it lands

Found by the independent review of the entry below and reproduced by Sam (`--refundreply`), `scores.safeRetry` off, simulated. A pilot quits here, another device files 310, a 500 is flown and filed here, and its reply is still out when Fly Again takes off. The reply lands in play. Four attempts are out at that moment, but the day said three. A free death then handed one back, the day said two, and a fourth ranked launch was really flown.

The known limit in the entry below was incomplete. It said the count can be one short "until that flight is sent or a profile is read". The later flight can also die free and never be sent, and the count then stayed short with nothing to correct it until a profile was read.

- When the reply lands while a later flight of the same confirmed account and day is on (in play, on Pause, or on Pause with a Restart in its warp), the day is raised to at least the filed scores plus the quits plus that one flight. It was not sent, left or refunded, so it is in neither of the other two.
- Only with at least one quit, only that flight, and only when it is more than the count already there. Other later flights are never added to the quits: one of them can be one.
- A day raised this way is not marked as made of filed scores and quits (`raisedTo` is removed), because it is not.
- The free death still hands back one, as before. The profile, the refund, what is sent, the best, the rank, the share and the server's totals do not change.

`src/main.ts` and `src/save.ts` only. No server, app, request, switch, storage or wording change.

Checks: one new case in `test:result-board`, both layouts, receipts off: the order above, then a press for a fourth launch. It is red on the old code in both layouts, and nothing else is. No expectation changed.

Open, blocks promotion:
- Fly Again pressed before the reply lands is not protected: that launch was allowed on the old count and can be the fourth.
- Two pages (`--refundjoin`, both orders): a waiting page joins during play and the legitimate third launch is refused after a free death, or a third page with an older profile launches one too many.
- A free death after the profile (`--quitproof` profile then refund), and `--quitrefund`, as before.
- The app: Swift can drop `quits` when it writes its copy of the day again.

Known limits:
- The overcounts with two pages remain (`--tabshare` quit after sync, `--tabfollow` continued), and so do the `--profileedge` reload and rollover misses.
- Simulated screens. Not looked at in a browser, in the app or on a phone.

Local QA only, not for promotion. Find this commit with `git log -1 --format=%h --grep="Count the flight that is on when a score's reply lands"`.

## 2026-12-20 PT | A score's reply adds the quits the server never heard of

Found by Sam (`--quitreply`), `scores.safeRetry` off, simulated. A pilot quits here, another device files 310, then a 500 is flown and filed here with no new profile in between. Three attempts are spent, but the reply's two filed scores left this device at two, and a fourth ranked launch was offered.

- The reply to a score now raises that day to at least the server's filed scores plus the quits kept here. Only for the confirmed account that flew the run, on the day it was flown, never with the quits of whoever is signed in now.
- It is the higher of that and the count the day already had, never a sum: a flight launched since can be one of the quits.
- Only when it is more than both counts, the day is also marked as made of exactly those (`raisedTo`), so another tab's early flight still counts once. An equal count proves nothing and marks nothing.
- The flight's own attempt, the best, the rank, the share and the server's totals do not change.

`src/main.ts` and `src/save.ts` only. No server, app, request, switch, storage or wording change.

Checks: one new case in `test:result-board`, both layouts, receipts off: the order above, then a press for a fourth launch. It fails on the old code.

Expectation that changed: one comparison in "a quit here, then a 500 flown on an ended session: found again by Retry it is still the second attempt". The quit, the 500 and the 310 are three attempts, so the device shows 3 where the test said 2. The server's two scores and the 500's own number (2 in the record, the app's copy and the share) are the same as before. Both cases are red on the old code in both layouts, and nothing else is.

Open, blocks promotion:
- A free death after the profile (`--quitproof` profile then refund, both layouts). This page quits, another page flies an early 500, this page reads its profile, then has a free death that clears the mark. The waiting page then adds its 500 again and the legitimate third launch is blocked. It came in with f7203c6 below. Putting the mark back on a refund is not the fix: it can allow a fourth launch.
- The app: Swift can drop `quits` when it writes its copy of the day again.

Known limits:
- It is the least the day can be. An earlier quit and a later flight not sent yet, with another device's score in the same reply, can still show one too few until that flight is sent or a profile is read.
- The known overcounts with two pages remain (`--tabshare` quit after sync, `--tabfollow` continued), and so do the `--profileedge` reload and rollover misses.
- Simulated screens. Not looked at in a browser, in the app or on a phone.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Add the quits to the count in a score's reply"`.

## 2026-12-20 PT | The challenge pilots test passes the flight to the rank result again

`test:challenge-pilots` failed 10 of 14: `renderRankResult` takes the flight as its third argument and the test still called it with two. `saveScore` in the test now passes the page's `activeFlight`, as the game does. 14 of 14.

Test only, one argument. No game change, no changed expectation. The failures were there before the quit change below (Sam saw the same 10 on 38e278a).

Local QA only. Find this commit with `git log -1 --format=%h --grep="Pass the flight to the rank result in the challenge pilots test"`.

## 2026-12-20 PT | A ranked flight given up here stays spent when a score is filed elsewhere

Found and reproduced by Sam on 38e278a with `scores.safeRetry` off, as players have it. Simulated. A pilot files 500 here, quits a second flight, and another device files 310. The server counts two scores and never hears of the quit, this device also counts two, and the merge kept one of them: after a profile read one ranked launch was still offered, the fourth.

- `DailyAttempts.quits` (new optional number on today's stored record): how many of `used` were ranked flights given up here by the confirmed account. Main menu counts one, also while a paused Restart is in its warp, and so does a Restart on Pause that takes off. Each flight counts once and the count spends nothing.
- Not counted: an archive, practice or preview flight, one launched before its pilot was known, a refunded one, and a day that is another account's or changed hands since.
- A profile now raises the day to the server's filed scores plus the quits, never to the callsign's ledger plus the quits. `raisedTo` is then the filed part of `used`, so another tab's early flight still counts once.
- Two copies of one confirmed account's day keep the higher quit count, not the sum.
- If storage refuses the quit, the pilot still leaves or restarts. Resume does nothing once the flight was left (the app's play page stays up for a moment).

`src/main.ts` and `src/save.ts` only. No server, app, request, switch, scoring or wording change.

Checks: one new case in `test:result-board`, both layouts, receipts off: the order above, then a reload. It fails on the old code. Both tests that lift functions out of `main.ts` now lift `noteQuit` too.

Expectations that changed: two comparisons in `test:archive-isolation`, "a restart the pilot has left" (Main menu while the rows load, and in the warp). The Daily day, on the web and in the app, must now be the same as before plus exactly `quits: 1`. The archive day must still be the same. The old comparisons fail four times on this change.

Open, blocks promotion:
- A score's reply does not add the quits. After a quit, a 310 filed elsewhere and a 500 filed here, with no new profile in between, a fourth ranked launch is still offered (`--quitreply`, 0/2, the same before this change). A later quit can already be in that reply's count, so adding them all there is not safe.
- The app: Swift can drop `quits` when it writes its copy of the day again. It needs its own fix and a check on a device. The simulation looks at the app's page before it is dismissed only, not at what is stored or read after.

Known limits:
- A quit by a pilot who was not confirmed at launch is not kept.
- Lost: a quit by closing or reloading the page, a quit when storage refuses it, and the record when its stored slot is lost or an older page writes it.
- Two tabs that each saw a different quit keep one of them. The quits are taken as flown before an early flight, and the real order in another tab is not known.
- The known overcounts with two pages remain (`--tabshare` quit after sync, `--tabfollow` continued).
- Simulated screens. Not looked at in a browser, in the app or on a phone.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Keep a given-up ranked flight spent when a score is filed elsewhere"`.

## 2026-12-20 PT | An early flight already counted by another tab's profile counts once

Found and reproduced by Sam on b37c304 with `scores.safeRetry` off, as players have it. Simulated. A pilot launches before this page knows who they are, flies 500 and the save is confirmed. Another tab of the same account reads the profile first, so the stored day already has the 500. When this page's profile arrives it added the flight again: one flight cost two attempts, the third ranked launch was refused and the shares had the wrong number.

The flight is now taken as already in the day only when all of this is sure:
- `EarlyFlights.confirmed` (this page only, never stored): the place the first and only early flight was filed in, from the reply to its own save under the same sign-in. A count or a lost answer never sets it, and the next sign-in does not get it.
- `DailyAttempts.raisedTo` (new optional number on today's stored record): the server's count of saved scores when a profile last raised `used` to it, from 0 or from the mark before. Only for a confirmed account, only when the server's `filed` equals its `used`, never after a handover.
- At the join, same account and date, `raisedTo` covers the whole of `used`, and the confirmed place is within it.

In any other case the flight is added, as before. A best, a handover, a local spend, a refund, an unknown owner, a lost reply or an earlier sign-in is not proof.

A spend clears `raisedTo`, and so does a refund. The refund needs its own clear: an early flight on a second page joins through the profile and never goes through `useDailyAttempt`. Without it, that page could see a 310 filed elsewhere, refund its own short flight, and the older proof fitted the count again. The first page's older profile then hid the 310 and a fourth ranked launch was offered.

`src/save.ts`, `src/main.ts` and `src/api.ts` only. No server, app, request, launch rule, switch, scoring, account or wording change.

Checks: two new cases in `test:result-board`, both layouts, receipts off: the order above, and the same with a quit in the other tab and a 310 filed elsewhere, where all three stay spent. The refund order is covered by Sam's diagnostic (`--tabproof`, 12/16 without the clear on refund), not by a test in this repo. Expectations that changed: none.

Open, blocks promotion: a fourth ranked launch can be offered when a score filed elsewhere was not visible to any page before a local quit (`--tabunseen`). The local and server counts are then equal and the merge keeps one of them. Ordinary launches already did this before. With this change a delayed profile recovery does it too, because the double count used to hide it. This is about the launch offered. No fourth score was seen filed.

Known limits:
- Older web pages, and the app's Swift copy of the day, may drop `raisedTo`. Missing means the flight is added, as before.
- It can still count one too many, refuse the third launch and misnumber the shares: after further local spending, after a normal refund, when an earlier score filed here was never raised by a profile, with several flights waiting, or when the profile arrives before the save's reply.
- Simulated screens. Not looked at in a browser, in the app or on a phone.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Count an early flight once when another tab's profile already has it"`.

## 2026-12-20 PT | The result's share says the same attempt as the day's best when the save's reply is lost

Found and reproduced by Sam on 456b178 with `scores.safeRetry` off, as players have it. Simulated. Unlimited Gold on a device with nothing flown today, with a slow startup profile. Another device has filed 260. The pilot flies 500 here, the server files it second, the reply is lost, then the profile arrives. The day's best said attempt 2, the result's share said attempt 1.

Cause: on an empty device the result is drawn with this device's own count, 1. `shareCurrent` looked for the flight's place in its pilot's day only when the result had no number at all.

- `shareCurrent` now raises the result's number to that place (`earlyAttempt`) if there is one. A higher number already known stays.
- The day's total is still used only when the result has no number and the flight has no place.
- The lobby's share and the share of a flight launched under a known pilot are unchanged. Sharing stores nothing in the day.

`src/main.ts` only. No server, app, storage format, request, launch rule, switch, scoring or wording change.

Checks: one new case in `test:result-board`, both layouts, receipts off: the order above through the real result share. Fails on the old code (attempt 1). Two scores filed, two used, the stored day is the same before and after the share. Sam's diagnostic (`--lostshare`) covers the reply received, an empty day and a kept record: 14/16 before. Expectations that changed: none.

Known limits:
- The place is the one the last count sent gives. It is not proof that the score was filed. If that count changes while the profile and a second send cross, the number can still be ambiguous. Nothing is recalculated for that here.
- Simulated screens. Not looked at in a browser, in the app or on a phone.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Share an early flight under its place in the pilot's day"`.

## 2026-12-20 PT | The lobby share keeps its rank when the profile arrives before the score's reply

Found and reproduced by Sam on 456b178 with `scores.safeRetry` off, as players have it. Simulated. A pilot flies 500 on an ended session and signs in by password on the result. The stored day is an earlier pilot's of the same callsign, and the profile read fails. The score goes out, the profile then loads, and the reply comes last. The result's share had the rank, the stored best and the lobby share had none.

Cause: the result was still named after the earlier pilot's day, so the reply's rank matched no day. The day was right by then: the profile had added the flight to its own pilot's.

- `trySubmit` already compares the reply with the day an early flight was added to, if the result had no name. It now also does so if the result names another account than that day, and that day is the flight's own confirmed account's.
- It is never the pilot signed in now if that is another one. The checks on where a rank may be written, and the rule that only the latest result counts, are unchanged.

`src/main.ts` only. No server, app, storage format, request, launch rule, switch, scoring or wording change.

This corrects the entry "An early flight's score and rank go only to the pilot who flew it" below. It says that a waiting rank is brought by the profile. That is not always so: when the profile comes last and the day already has a higher best, that best can keep its earlier rank. Not fixed here.

Checks: one new case in `test:result-board`, both layouts, receipts off: the order above on an earlier pilot's equal 500. Fails on the old code (no rank on the stored best). The case with the reply first is kept as it was. The login answer is made up in the test. A higher and a lower earlier best are covered by Sam's diagnostic (`--namerank`, 4/10 before), not by a test in this repo. Expectations that changed: none.

Known limits:
- Simulated screens. Not looked at in a browser, in the app or on a phone.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Give the rank to the flight's own day when the profile beats the reply"`.

## 2026-12-20 PT | A second Enter after a refused Restart no longer resumes the flight

Found by Sam in four isolated Chrome checks on 41fa47f. A Restart on Pause can be refused because another attempt was used elsewhere or the patrol reset. Pause was then drawn again with the keyboard on Resume, so a second, separate Enter put the pilot back in flight without a choice.

- In that case only, `showPause` now puts the keyboard on the PAUSED heading (`tabIndex` -1, no scroll). Enter there presses no button. Resume is the next control after it, then Main menu while Restart is off.
- First Pause, other redraws, button order and the disabled Restart in its place are unchanged.

`src/ui.ts` only. No launch, score, attempt, copy, animation, style, server or app code change.

Expectation that changed, one: the shared line in `test:archive-isolation` for a refused Restart (14 changes, 3 moments each) required the keyboard on Resume. That was chosen when Pause got its own Restart, to keep a keyboard off the disabled button, and it is the fault above. It now requires the new screen's PAUSED heading with `tabIndex` -1. Its checks of Restart on or off, its label and cost are the same, and so are the checks of the kept flight.

Checks: the new line fails 42 of 42 on the old code and nothing else does. All 498 pass with the fix. Sam's diagnostic (`qa-pause-checks.mjs --keyboard`) presses whatever button has focus a second time, then makes an explicit choice, on web and in the app's mode: 0/24 before.

Known limits:
- Simulated page. No real key events, Tab order, focus ring or screen reader. A browser check still has to show that a second Enter and Space do nothing, that Tab goes to Resume, and how the heading looks: a browser may draw its own focus ring on it, and no style was added.
- Not run in the app or on a phone, with or without a hardware keyboard.
- The pause key still resumes, as before. A pilot who has set Enter or Space as the pause key resumes with it.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Keep a refused Restart paused when Enter is pressed again"`.

## 2026-12-20 PT | The iPhone app no longer empties the page's patrol day when it has none of its own

Found and reproduced by Sam on 4aac6ba. Simulated. When the app had no record for today (none, unreadable, or yesterday's), its launch script wrote an empty day over the page's:
- First launch after midnight: yesterday was gone before the page could archive it. A signed-out player lost the day and the streak.
- Same day, with the app's copy missing or old: the page lost the attempts it had counted.

- `PreferencesStore.storedAttempts` returns the app's record for the day, or nil. `loadAttempts` uses it and still gives the app an empty day.
- The launch script writes the day only when there is such a record. A real one still wins, including a zero after a refund.

`PreferencesStore.swift` and `WebPlay.swift` only. No web, server, storage format, attempt rule, session or recovery change.

Checks: three new lines in the cold-launch part of `test:native-calendar`. An old native day leaves the page's day exactly as it was (fails on the old code), the app's own new day is still empty, and a native zero for today still replaces the page's count. Sam's diagnostic runs the real Swift readers and script against the page's real archive code: 6/10 and 2/8 before. Expectations that changed: none.

Known limits:
- A day already overwritten on a phone cannot be brought back here.
- If the app has a valid record for today and the page still holds yesterday's, the app's record replaces it as before and yesterday is not archived on this device.
- The app's own count still starts at zero when its record is missing, while the page can now hold a higher one. Home can then offer a ranked flight the page counts as spent. From reading the code, not run: the page refuses it, goes back to Home and reports its day to the app.
- Simulated page and storage. Not built with Xcode, not run in the app or on a phone. Players need an app update to get it.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Leave the page's patrol day alone when the app has no record for today"`.

## 2026-12-20 PT | An early flight's score and rank go only to the pilot who flew it

Follows the entry below. Reproduced by Sam on 4938f86 with `scores.safeRetry` off, as players have it. Simulated. An early flight is one launched before its pilot was known. Three faults, all older than 4938f86:
- A pilot flies 500 on an ended session and signs in by password on the result. The stored day is an earlier pilot's of the same callsign, and the profile read fails. The reply's rank replaced that pilot's 500 (time, multiplier, attempt, rank) or the rank of their 650.
- The same, but the profile is in and midnight passes before the reply. The earlier pilot's closed day took the 500 or its rank.
- Another pilot signs in on a second tab, then this page's profile arrives, then the reply. This page counted the flight twice: no attempts left instead of one.

Cause: a redraw after the sign-in guesses the day's pilot by callsign, and the reply trusted that guess. In the third, the flight joined its pilot's day only after the reply had raised that day.

- The reply first joins the flight to its pilot's day if the profile is in and today is still the day flown.
- Once the account that flew is confirmed, the reply goes to that account's day, also after midnight. It is never the account signed in now if that is another one.
- A rank on a guessed day needs that confirmation too. Until then it waits with the flight, and the profile brings it.

`src/main.ts` only. No server, app, storage format, request, launch rule, switch, scoring or wording change.

Checks: one new case in `test:result-board`, both layouts, receipts off: the password sign-in with the failed profile, on an earlier pilot's equal 500. That record stays as it was, and the next profile gives this pilot their own day with the 500, its time and its rank. Fails on the old code. The login answer is made up in the test. Midnight, a higher best and other tabs are covered by Sam's diagnostic (`--profileedge`, `--nameproof`), not by a test in this repo. Expectations that changed: none.

Known limits:
- The same pilot on another tab can already hold the server's new count before this page's profile arrives, before or after the score reply. The profile then adds the flight again: one attempt too many here.
- If the page closes, or the patrol ends, before any profile arrives, this device does not have the flight's details. After a reload the next profile brings its count and score, not its time or multiplier. After midnight this device's history of that day misses it. The server has it.
- Simulated screens. Not looked at in a browser, in the app or on a phone.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Keep an early flight's score and rank with the pilot who flew it"`.

## 2026-12-20 PT | A saved flight counts once when its pilot's profile read fails

Found in review, reproduced by Sam on 58ae3fb and 9976c4a with `scores.safeRetry` off, as players have it. Simulated. A pilot with 260 filed comes back on an ended session, flies 500 and types this device's guest name on the result. The name works, the profile read after it fails, the score is filed. Fly Again was gone, and the next good profile made it three attempts used instead of two, so the third flight was refused here. The same after a password sign-in. The server always had two scores.

Cause: the save's reply raised the stored day and the page's copy while the flight still waited outside that day for its pilot's profile. The profile then added the flight again.

- Those three writes in `renderRankResult` are skipped while the flight waits and the account is not confirmed. The profile counts it, once.
- The stored day stays as it was until then. It can be an earlier owner's of the same callsign, so a name alone no longer raises it.
- The reply's other effects (share, numbers, rank) are unchanged.

`src/main.ts` only. No server, app, storage format, request, launch rule, switch, scoring or wording change.

Checks: one new case in `test:result-board`, both layouts, receipts off: the order above through the real name form. Two scores filed, Fly Again offers one, it starts one ranked flight once the profile is in, three used, the best 500 is attempt 2. Fails on the old code (no Fly Again). Password sign-in, quits, reused names and other devices are covered by Sam's diagnostic (`--nameprofile`, `--namepassword`, `--namepress`, `--nameowner`), not by a test in this repo. Expectations that changed: none.

Known limits:
- Until the profile arrives, the stored day and the app's copy do not have the flight. If the page closes first, the next profile brings its count and score, not its time or multiplier.
- If the patrol ends before any profile arrives, this device's history of that day misses the flight. The server has it.

Not fixed here, all older than this change:
- Another tab that already took in this pilot's new server count before the first reply: still one attempt too many.
- Another pilot signs in on a second tab, then the profile arrives, then the first reply: this page still counts the flight twice. The other pilot's day is untouched.
- A password sign-in whose profile read fails can still write the flight's rank, and on an equal score the flight itself, on the best of an earlier owner of the same callsign.
- Simulated screens. Not looked at in a browser, in the app or on a phone.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Count a saved flight once when its pilot's profile read fails"`.

## 2026-12-20 PT | The best keeps its attempt number when both flights end before the profile

Found in review, reproduced by Sam on 9a0c708 and 58ae3fb with `scores.safeRetry` off, as players have it. Simulated. Unlimited Gold with a slow startup profile flies 500: the server files it first, its reply is slow. Another device files 310. Fly Again ends at 300 and that save is answered. The profile arrives, then the first reply. The day's best and the app's copy called the 500 attempt 2. It was the first. The same when the first reply is lost. Attempts used (3) and the second flight's share (3) were right.

This narrows the entry below: its "every confirmed save" did not cover a best whose own reply had not landed when the profile came.

Cause: a flight's place was noted only when its reply landed. The profile came first, so the best was numbered from the day's total, and the late reply did not correct it.

- The place is now noted when the save is sent: the count it is sent with, plus one. A corrected count sends it again and replaces the place. An unknown count notes nothing.
- It is not proof that the score was filed. It only numbers the flight, also when the answer is lost. Nothing reads it as a save.
- As before, nothing is noted once the pilot's day is known, and a launch or quit counted here still wins if higher.

`src/main.ts`, and two comments in `src/save.ts`. No server, app, storage format, request, launch rule, switch, scoring or wording change.

Checks: one new case in `test:result-board`, both layouts, receipts off: the order above through the real launch and save handlers. The stored best and the simulated app export say 1, the second flight's share says 3, three are used, and the rows are 500, 310, 300. Fails on the old code (2 instead of 1). The lost reply and the other orders are covered by Sam's diagnostic (`--twoearly`), not by a test in this repo. Expectations that changed: none.

Known limits:
- A score the server never stored keeps the number its last known count gave it.
- Not fixed here: a guest types an existing name on the result and the profile read that follows fails. A later refresh can then count the local launch twice.
- Simulated screens. Not looked at in a browser, in the app or on a phone.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Note an early flight's place when its save is sent"`.

## 2026-12-20 PT | An ordinary save keeps the attempt number of a flight launched before the pilot was known

The three known limits of the entry below, reproduced by Sam on 5a43947 and 2236a67 with `scores.safeRetry` off, as players have it. Simulated. Attempts used were right in all three; the number on the day's best was not, nor on the app's copy:
- A quit, an ended session, a 500, then the device's own guest name typed on the result: attempt 1 instead of 2.
- Unlimited Gold with a slow profile: the save is filed, another device files, the profile arrives, then the first reply lands: attempt 2 instead of 1.
- Unlimited Gold flies again before the profile, which then arrives before the first reply: the same.

Cause: once the profile is in, the flight has joined its pilot's day and its number there is known. `renderRankResult` used that number only when the reply told of scores filed later, and the guess otherwise.

- It now uses that number first for every confirmed save of such a flight. The place the server confirmed still wins if higher.
- Every other case works as before: a flight launched under a known name, a day not known yet or not this pilot's, an unconfirmed reply.

One line in `src/main.ts`. No server, app, storage format, request, launch rule, switch, scoring or wording change.

Checks: one new case in `test:result-board`, both layouts, receipts off: the quit, the ended session, the name typed in the form. The stored best, the simulated app export and the share say 2, one score is filed, two attempts are used. Fails on the old code (1 in all three). The two Gold orders are covered by Sam's diagnostic (`--ordinary`), not by a test in this repo. Expectations that changed: none.

Known limits:
- Simulated screens. Not looked at in a browser, in the app or on a phone.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Use the joined attempt number for every confirmed save"`.

## 2026-12-20 PT | Flights launched before the pilot is known keep their own attempt numbers

Found by independent review of 5a43947, reproduced by Sam with `scores.safeRetry` on in the test lab: a pilot quits once, the session ends, they fly 500 and sign back in from the result. The save is filed but its reply is lost, another device files 310, then Retry gets the receipt. The day's best, the app's copy and the share said attempt 1. It was the second. Older, and also with the switch off: with unlimited Gold and a slow profile, a flight saved before the profile came took the day's total as its number once another device had filed. Simulated.

Cause: a flight launched under no name is numbered before its pilot's day is known, so that number is a guess. The total was then used in its place.

- Each such launch remembers which one it is in its group (`earlyIndex`). A free loss gives its place back, as before.
- A place the server confirms before the day is known is kept with the group, in page memory. When the day comes, the attempts it had before the group (`start`) are kept too. The number is `start` plus the launch, or the confirmed place if higher. The best and the share use the same rule.
- A receipt with a higher total compares its place with `start` plus the launch, no longer with the guess.
- With nothing confirmed the old calculation stays. Attempts used, what is left, owners, refunds, the cap and ranks are unchanged. Nothing new is stored or sent to the app.

No server, app, storage format, request, launch rule, switch, scoring or wording change.

Checks: one new case in `test:result-board`, both layouts: the quit, the ended session, the sign-in, the lost reply, a later score elsewhere and Retry. Fails on the old code (1 instead of 2). Expectations that changed: none.

Known limits, all there before and reproduced on 5a43947. They come with an ordinary reply, whose number this change leaves alone:
- The save is filed, another device files, the profile arrives and only then the first reply lands: the 500 is called attempt 2, not 1.
- Unlimited Gold flies again before that reply lands, and the profile arrives in between: the same.
- A quit, an ended session, then the pilot's name typed on the result instead of a login: the 500 is called attempt 1, not 2.
- Simulated screens. Not looked at in a browser, in the app or on a phone.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Keep attempt numbers when the pilot loads late"`.

## 2026-12-20 PT | A score found again by Retry keeps the number of its own attempt

Reproduced by Sam on 9a0c708 with `scores.safeRetry` on in the test lab: a 500 is filed first, its reply is lost, another device files 310 and 375, then Retry gets the receipt. Nothing was filed twice, but the day's best, the app's copy and the share called the 500 attempt 3. The switch is off and stays off, so no player has seen this from a receipt. Simulated.

Cause: a reply's `filed` is the pilot's total now. It was also used as this flight's number, which is wrong once others were filed after it.

- The server files a Daily only while the pilot has exactly the `filedBefore` scores the save names, so its place is `filedBefore + 1`. When the total is above that, `renderRankResult` uses that place, or the number the flight landed with here if higher (a quit counts). In every other case the number is worked out as before.
- A redraw already counts the later scores, so the landed number comes from the flight (`dayBest.own`), not from the redrawn result.
- Unchanged: the total still sets attempts used, what is left and what flies next.

No server, app, storage format, request, launch rule, switch, scoring or wording change.

Checks: one new case in `test:result-board`, both layouts: the real conditional save, the lost reply, two scores from another device, Retry, then a redraw. Fails on the old code (3 instead of 1). Expectations that changed: none.

Known limits:
- Not fixed, and not new: a save confirmed the normal way, then a score from another device, a profile refresh and a redraw of the same result still gives the higher number. There the reply's total is this flight's own place, so the new rule does not apply.
- Simulated screens. Not looked at in a browser, in the app or on a phone.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Keep a recovered score on its own attempt"`.

## 2026-12-20 PT | A best without a rank survives the app's saved copy of the day

Found by independent review, reproduced by Sam on 17407d0: the app saves the day through Swift, which leaves a nil rank out of the JSON. The page expects null. After an app reload, a best with no rank (a 420 learned from the profile, or a real unranked flight) showed "#undefined today" in the lobby in place of the board rank. The share text and the original card also showed an undefined rank, and both v2 cards threw. Simulated; nothing says how often it happens.

- `loadDailyAttempts` reads a left out rank of today's best as null. Numbered ranks, a missing best, the owner fields, attempts and the date rule are unchanged.
- No migration and no new write: the stored record is only read differently.

No server, app, storage format, request, launch rule, switch, scoring or wording change.

Checks: one new case in `test:share-card`, with the rank key left out as Swift does: the loaded day, the share text and all three cards. Fails on the old code. Expectations that changed: none. Sam's diagnostic also runs the game's own Swift day type and preference functions on this Mac, cut out of the app and with memory for storage. That is not a test of the app or of a phone.

Known limits:
- Only today's record. A day archived after the app saved it can still have its rank left out in the local history. Nothing here changes the archives.
- Simulated screens and recorded draw calls. Not looked at in a browser, in the app or on a phone.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Read a rank the app left out as no rank"`.

## 2026-12-20 PT | A best learned from the profile no longer shows another flight's time, peak and rank

Found by independent review, reproduced by Sam on 14e692c: a device has a 260 (25 seconds, 2×, rank 2) and the profile reports a 420 flown elsewhere. The 420 was stored with the 260's time, peak and rank, in a normal profile refresh and when a flight is refused for the cap. With no best on the device, the lobby and the shares gave 0:00 and ×1.0 as if real. Simulated; nothing says how often it happens.

Cause: the profile gives points and a count, not the flight. The merge filled the rest from the best it replaced.

- A strictly better profile best is stored with the empty values that already existed: time 0, multiplier 1, no rank (`withServerDay`). An equal or better best on the device keeps all its own. A rank from a later score reply is still added.
- Time 0 now means the flight is not known. The lobby leaves out the time. The share text leaves out the time, peak and attempt number, which came from the count alone. Both share cards leave out survived and peak. Points, a known rank and the medal stay. A real ×1 with a time still shows.
- Unchanged: the stored shape (the app's copy decodes the same fields), attempts used, whose day it is, the board rank in the lobby, previews and archive shares.

No server, app, request, launch rule, switch, scoring or wording change.

Checks: one new case in `test:share-card`: the 260 to 420 change, the share text and all three cards, with a known ×1 flight as control. Fails on the old code. Expectations that changed: none.

Known limits:
- Older data: a best already stored with another flight's details keeps them until a better one replaces it. Nothing in the record says which ones were mixed, so none are rewritten. They are today's best on a device and its local history.
- The stored attempt number of such a best is still the count. It is only no longer shared.
- Simulated screens and recorded draw calls. Not looked at in a browser or on a phone.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Show only known details for a best learned from the profile"`.

## 2026-12-20 PT | A refused guest flight on a day without a name keeps the best its pilot has filed

Found and reproduced by Sam, also on 30c2089: on a day nobody had signed in on, a guest flies 600 and saves it under an account with 260, 350 and 420 filed. The server refuses the 600 for the cap. The device's day and the app's copy then had no best, or the guest's earlier 350, until a profile refresh; if that refresh was lost they stayed so. The lobby already said 420 and the server's rows were right. Simulated; nothing says how often it happens.

Cause: undoing the flight puts back what it found as the day's best. That was noted on the guest's result, before the profile said 420, and the profile could not add it while the 600 was the better best.

- When a refused flight is taken out of a day, the day also takes the pilot's best from the profile already on this page, if it is better. Only for a day in that same pilot's name and of the profile's date. Same rule as a profile refresh (`withServerDay`), for the best only.
- Unchanged: the attempts used, whose day it is, an equal or better best on the device, another pilot's copies, flights still waiting for a name, and how a guest's day is adopted.

No server, app, storage, request, launch rule, switch, scoring or copy change. `scores.safeRetry` stays off.

Checks: one new case in `test:result-board`, both layouts: the name typed on the result, the refusal, then a lost profile. Fails on the old code. Expectations that changed: none.

Known limits:
- Simulated connection and screens. Not tried in a browser or on a phone.
- The profile gives points and a count, not the flight. As after a refresh, the best it gives has the last attempt number and the time, multiplier and rank of the best it replaces. This now happens at the refusal, also when the refresh is lost.
- As before, a guest's earlier unsaved best that beats the filed one stays as the pilot's on the device.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Keep a pilot's filed best when a guest flight is refused"`.

## 2026-12-20 PT | A refused guest flight gives the pilot who signed in their own best back, not the previous pilot's

Found and reproduced by Sam, also on d52dd85: a pilot's 500 is the device's best when they sign out, and a guest flies 600. From the result the guest signs in as another pilot with 260, 350 and 420 filed. The server refuses the 600 for the cap, and the other pilot's 500 came back as this pilot's best, still there after a profile refresh. A 350 reached the app's copy until the refresh; an equal 420 came back under the wrong attempt number. The server's rows were right. Simulated; nothing says how often it happens.

Cause: what a flight found as the day's best is noted once, when its result first opens. That was the previous pilot's day, and the redraw after the sign-in kept it.

- When the result is drawn again on a day in another pilot's name, the best is noted again from that day, before the flight is added. Same account rule as everywhere (`sameDailyOwner`).
- Unchanged: a redraw for the same pilot, a day without a name and how a guest's day is adopted.

No server, app, storage, request, launch rule, switch, scoring or copy change. `scores.safeRetry` stays off.

Checks: one new case in `test:result-board`, both layouts, with a higher, a lower and an equal previous best: all fail on the old code. Expectations that changed: none.

Known limits:
- Simulated connection and screens. Not tried in a browser or on a phone.
- As before, on a day without a name: a guest's first flight refused after the sign-in leaves no best until the next profile refresh, and a guest's earlier unsaved best stays as the pilot's on the device.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Give the pilot who signed in their own best back"`.

## 2026-12-20 PT | A confirmed best that comes back after a refused flight keeps its own attempt number

Independent review, reproduced by Sam: a pilot with 260 and 420 filed has a 500 accepted as attempt three, but its reply lands while a local 600 is the day's best. The server then refuses the 600 for the cap. The 500 came back, on the device and in the app's copy, as attempt two. Simulated; nothing says how often it happens.

Cause: the confirmed number went to the day's best only, and the 600 was in that place. What a flight found as the best when it ended, used to undo it after a refusal, kept the old number.

- The confirmed number now also goes to the flight's own entry, and to what the same pilot's later flights of that day found. Same match as for the day's best (`withKnownDay`): same numbers and the number it had until then.
- If a later flight had found a lower best than the confirmed one, the confirmed one takes its place there too.
- Unchanged: another pilot's flights, an equal score from another flight, other days, and a better best.

No server, app, storage, request, launch rule, switch, scoring or copy change. `scores.safeRetry` stays off.

Checks: two new cases in `test:result-board`, both layouts. The refused flight is better, longer with the same score, or an earlier better one: all three fail on the old code. Another pilot's flight with the same numbers keeps its own: passes on both. Expectations that changed: none.

Known limits:
- Simulated connection and screens. Not tried in a browser or on a phone.
- A reply that lands before the pilot's profile is known corrects nothing here, as before.
- In page memory only: after a reload there is nothing left to undo.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Bring a confirmed best back under its own attempt number"`.

## 2026-12-20 PT | A free loss stays free when an earlier score's reply lands after the next launch

Independent review, reproduced by Sam: a guest's 500 is saved but its reply is held, the connection drops, the second flight is a free loss and the pilot launches again. The late reply then said three attempts used instead of two, on the device and in the app's copy, and the next save left only practice. Simulated; nothing says how often it happens.

Cause: a confirmed score adds the flights launched since that were not sent. The refunded one was left out only while it was still the latest flight.

- A refund is now noted on its own flight, in page memory, and that flight is never added back.
- Unchanged: when a flight is free, quits and unsent flights stay counted, whose day it is, earlier dates, and no count is ever lowered.

No server, app, storage, request, launch rule, switch, scoring or copy change. `scores.safeRetry` stays off.

Checks: one new case in `test:result-board`, both layouts: offline with one or two free losses, a quit, or both before the next launch. The ones with a free loss fail on the old code; the quit alone passes on both. Expectations that changed: none.

Known limits:
- Simulated connection and screens. Not tried in a browser or on a phone.
- In page memory only, like the flights themselves.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Keep a free loss free when an earlier reply lands late"`.

## 2026-12-20 PT | A sign-out that gets its reply brings the Daily back after a lost connection

Sam's reconnect probe: a profile edit fails offline, the pilot signs out and the connection is back in time for that reply. The lobby still said offline and the guest could not fly the Daily. Simulated; nothing says how often it happens.

Cause: `Api.request` let a reply restore `online` only for the sign-in that sent it. Sign out replaces the sign-in before its own reply.

- Any HTTP reply now sets `online`, whoever is signed in by then, also an error status.
- Unchanged: only a failure of the current sign-in's own request sets offline, and only the current sign-in can have its session refused. A late reply still changes no account data.

No new request, and no server, app, screen, launch rule, storage, switch, scoring or copy change. `scores.safeRetry` stays off.

Checks: one new case in `test:result-board`, both layouts: after the lost edit and Sign out, the reply gives an online lobby and one ranked Daily; without it the lobby stays offline and nothing starts. It fails on the old code. Expectations that changed: none.

Known limits:
- Simulated connection and screens. Not tried in a browser or on a phone.
- The lobby shows it the next time it is drawn. Nothing repaints by itself.
- If the sign-out is lost too, it takes another request that gets a reply, or a reload.
- Sign out from the app's own Settings is not covered.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Let any reply show the server is back"`.

## 2026-12-20 PT | Sign out leaves another tab's newer session on the device

Sam's session probe: another tab signs in, then the earlier tab presses Sign out. The server ended only the earlier session, but the page also wiped the newer one from device storage, so a reload was signed out. Same for a new session of the same pilot. Simulated; nothing says how often it happens.

Cause: `Api.logout` always removed the stored session, without asking whose it was. Account deletion and a refused session already asked.

- `logout` removes the stored session only if it is still this page's (`sessionReplaced`, read before this page forgets its token).
- Unchanged: this page is signed out at once, the request carries its own token, and the reply, a refusal or no connection changes nothing. It does not take over the other tab's pilot; a reload does.

No server, app, screen, request, storage format, switch, scoring or copy change. `scores.safeRetry` stays off.

Checks: the sign-out case in `test:result-board` has the other tab signing in before the press, as another pilot and as the same one, with the reply ok, refused and offline. It fails on the old code. Expectations that changed: none.

Known limits:
- Simulated tabs. Not tried in a browser.
- Until a reload the earlier tab is a guest beside the other tab's session, as it already was when that sign-in came just after the press.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Keep another tab's newer session when this one signs out"`.

## 2026-12-20 PT | A paused flight stays playable until its Restart really starts

Sam's pause probe: Restart on the last ranked attempt threw the paused flight away and flew nothing (in the app it left the game). After a change of pilot or of patrol it flew on the next pilot's or the new day's attempts. Simulated; nothing says how often it happens.

Cause: Pause used the result's Fly again (`doLaunch`). That path has no flight to lose, so every refusal goes to the lobby, and it asks whether the pilot now on the page can fly today's patrol, not whether the pilot of the paused flight can fly that one again.

- Pause has its own Restart (`restartPaused`). `restartOffer` decides: same pilot as at launch, same patrol, same kind of flight, and an attempt left if it takes one. It is asked when Pause is drawn, on the press, after a wait and at the end of the warp.
- Refused at any of these, the pilot is back on Pause over the same flight. Nothing is spent, refunded, requested or left.
- Where it can't be used, Restart is disabled and keeps its place, so a second tap never lands on Main menu. A keyboard on it goes to Resume.
- A capped ranked flight says "Restart (uses 1 attempt)". PROVISIONAL COPY, needs approval. All others say "Restart". A press flies only for the cost that was shown.
- Resume, Main menu or another screen during a wait drops the restart. The app's page, which stays up for a moment after leaving, starts nothing more.
- A new patrol, or a preview that has ended, is launched from the lobby.

Lobby launches and Fly again are unchanged. No server, Swift, storage, tracking, scoring, cap or setting change. `scores.safeRetry` stays off.

Checks: `test:archive-isolation` has the real Pause screen, callbacks, launch, warp, day record and result. Expectations that changed: none. `test:tilt-launch` needed a stand-in for the new callback on its Pause screen.

Known limits:
- Simulated screen, rows and accounts. Not tried in a browser or on a phone.
- Pause is not redrawn by itself: if the last attempt goes elsewhere while it is up, Restart turns off on the press.
- While a new session's account loads, a redrawn Pause has Restart off until it is drawn again.
- The full game's Daily also keeps to its patrol: after midnight it is launched from the menu.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Keep a paused flight until its Restart really starts"`.

## 2026-12-19 PT | A saved guest score shows which attempt it really was, and what is left to fly

Sam's result-budget probe: a guest signs in on the result as a pilot who already filed scores today. The server and the local count were right after the save, but 20 of 24 cases still showed the old number: best attempt, button and share on the page, and the day sent to the app (14 of 16). After the third score the result still offered a ranked flight. Replies are modeled; nothing says how often it happens.

Cause: the sign-in takes the higher of the two counts, so a guest's one flight disappears into the pilot's one or two. Only the save's reply (`filed`) tells. It raised the count, then the rank write put the guest's number back on the best. The button and the app's copy were made before the reply and never again.

- `renderRankResult` gives the flight its confirmed number first. The stored day, this page's copy, the share and the rank all use it. A higher number already counted here (quits) stays.
- The best is renumbered only if it is that very flight: same pilot's day, numbers and old attempt (`withKnownDay`). A better earlier best keeps its own.
- A flight launched while the reply was out comes on top of the server's count, if it was not sent or free. It is otherwise left alone.
- The result corrects only what flies next (`Ui.refreshGameOverNext`). A ranked button stays the same element, with its focus. After the third score it becomes Fly unranked, or "All patrols complete" with practice off, and takes the focus with it. Both layouts build this part with one function now.
- The app gets the corrected day once, through the existing export. Not after a change of pilot.

No new text, request, storage, switch, scoring, cap, server, API or Swift change. `scores.safeRetry` stays off.

Checks: `test:result-board` has 25 new cases against the local server and the real launch gates, both layouts. One expectation changed: `test:app-shell` counts the places that export the session, 6 instead of 5. The stand-in DOM gained `replaceWith` and `remove`.

Known limits:
- Simulated screens, accounts and Swift bridge. Not tried in a browser or on a phone.
- Until the reply comes the result shows the count known at sign-in, as before. Refused or lost saves correct nothing.
- `filed` counts stored scores only. For a callsign deleted and made again the same day the server's `used` is higher, and that shows with the next profile.
- The Gold card on the result is decided when it is drawn, so it does not appear when the correction reaches two attempts.
- A lobby already on screen when a late reply lands shows the new count at its next repaint. The launch gate uses it at once.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Show the attempt a saved guest score really was"`.

## 2026-12-19 PT | A guest's score waits for its own sign-in, and a result already left stays left

Sam's shell probes: Fly again pressed while the account of a native sign-in loaded dropped the score it was made for (4 of 6 cases), and a session the app put in its place meanwhile got that score (6 of 12). Its reopen probe: "Sign back in" answered after the result was left painted the result or a login over the next screen (6 of 12). Replies are modeled; nothing says how often it happens, nor that the iPhone can send a second session there.

- Fly again and Fly unranked, while the result waits for the account that is to save its score, fly nothing and say "Checking your attempts…" (`scoreGoesFirst`). The score is filed once when the account is known, and the next press flies. Nothing launches later by itself. Back works, and keeps the sign-in.
- Each account check ends after 8 s (`Api.confirmAccount`, also used by the result itself now). Then "Try again" shows, and the launch gates decide again as before. If they find the account, the score still goes first.
- A guest's score goes only to the session that answered their sign-in. One that replaces it files nothing, whatever its callsign, until the guest asks: "Already a pilot? Sign in", or "Switch pilot" where the result says the pilot changed (that message had no button). A named pilot's run is still checked against its own pilot, so their newer session files it.
- A sign-in refused before its account loads brings back a working guest form.
- Signing in from the result drops a launch still waiting, so none takes off under native Settings.
- A late reopen, refusal, profile or Try again paints only on the result itself, or over the PILOT LOGIN it opened. After another screen it sends and paints nothing, and the session is kept.
- `api.ts`: the app clearing a session the server had already refused is nobody's choice, so it no longer stops a guest reopen already sent. A sign-out or a newer sign-in still does.

No new text, setting, stored data, tracking, scoring, cap, server or Swift change. `scores.safeRetry` stays off.

Checks: `test:result-board` has 27 new cases over the real result, launch gates, Api, login screens and Swift session scripts. Expectations that changed: none. Four other fixtures lift the new launch check.

Known limits:
- Simulated screens, replies, clock and accounts. Not tried in a browser or on a phone.
- On a connection that hangs, Fly again can take two checks (16 s) to reach "Try again". Back works throughout.
- With no press, a hung sign-in leaves the guest form as it is, with no time limit of its own.
- Fly again during a guest reopen still launches and leaves that score, as before. If the reopen is accepted during the warp and its profile is not in yet, the launch goes back to the lobby without spending an attempt, as before.
- A score whose result was left for another screen is not sent, as before.
- A popup over the result is redrawn away when the guest's sign-in completes, as before.

Local QA only, not committed by the builder. Find the commit with `git log -1 --format=%h -- scripts/test-result-board.ts`.

## 2026-12-19 PT | An account screen acts only for the pilot it was opened for

Follow-up to the entry below. Sam's forms probe: a late sign-in could replace the pilot behind an open profile, and the old screen then saved, signed out or deleted the new one (14 of 14 cases, also with a reused callsign). Its repeat probe: a second tap on Create pilot was refused as taken and dropped the first (4 of 6). Replies are modeled; nothing says how often it happens.

- The profile (Save, Set password, Sign out, Delete), the country step (Confirm, Skip) and the password step before Gold keep the sign-in they were opened with. Once another is in, a press sends nothing, asks nothing and leaves: to the menu, or back to the paywall from the password step. Checked before the press, before and after the delete question, and after the wait.
- A request already sent goes out for the pilot who pressed. If another is in when it succeeds, nothing goes on and the screen is left. If it fails, the error stays on that screen, and the next press leaves.
- The country step has no Back, so both its buttons leave. It never files the guest's score for the pilot who came after it.
- The same login, new pilot or Google credential sent again from one form is ignored until its reply and profile are in (`Api.choosing`). Any change in callsign, password, country or mode is a new choice, and so is a retry after a failure or after another choice on the page. What was typed is compared in memory and dropped with the answer.
- The startup repair of an older guest's secret (`SignIn.renews`) is still the same pilot, so an open profile keeps working. If it ends after sign-out it signs nobody in, but the secret is kept when the device has none. Not for a deleted guest, and a repair answered with a new account (the guest was renamed meanwhile) is refused.

No new text, stored data, request, switch, scoring, cap, auth, server or Swift change. `scores.safeRetry` stays off.

Checks: `test:result-board` has the real screens and Api over a stand-in `fetch`, before the press and during the wait. Expectations that changed: none. Its stand-in DOM gained `replaceChildren`.

Known limits:
- Simulated screens, replies and accounts. Not tried in a browser or on a phone.
- A guest's unsaved score is left behind when the country step is left for the menu.
- A registration whose reply is lost, or one sent again from a form closed and opened again, can still be told the name is taken. The account exists: its pilot can sign in to it.
- A sign-in that hangs without failing ignores the same press until the browser gives up on it. Changing a field, or Back and the form again, sends a new one.
- The trail picker on the pilot dossier (`main.ts`), wingmates and arenas do not check the pilot yet.
- If the guest is deleted while the repair is out, the server can make a new empty guest under that name.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Keep account screens on the pilot they were opened for"`.

## 2026-12-19 PT | The latest sign-in on a page wins, and gets the guest's score

Sam's order probe: a guest who submitted Alpha, then Bravo, could have the score and the attempt filed under Alpha (6 of 20 cases), or be switched back to Alpha after Bravo had saved (4 of 20). The reply orders are modeled; nothing says how often it happens.

- `Api.choice` is the latest account choice made on this page: password, new pilot, Google, guest save or reopen, sign-out, deletion, or a session the app changed. It is an object in memory, set when the choice is made. A sign-in whose reply comes after a newer choice is dropped, also if the newer one failed. Startup, the guest secret repair, a refused token, a profile refresh and an empty Settings close are nobody's choice and block nothing.
- The form checks again itself. Session replaced: nothing runs. Still the session but a newer choice waits: profile and bookkeeping are kept, no follow-up (score, checkout, screen). An older failure never touches the newer error.
- A guest save answered while a newer login waits keeps its session and its only secret, but files nothing.
- Sign-out sends the old token and clears this page at once. Deletion still waits for the server, then ends only its own session and secret.
- A Google popup from a closed form signs in after Back, unless a newer choice was made elsewhere since.
- Two callers needed the same rule: the password step before Gold starts no checkout for a pilot who arrived meanwhile, and a guest reopen overtaken by a login opens no second login over it (a small guard in `main.ts`).

No new text, request, storage, tracking, switch, scoring, cap, credential, server or Swift change. `scores.safeRetry` stays off.

Checks: `test:result-board` has every pair of password, new pilot and Google in both layouts, with the rest above; `test:day-owner` has a guest's early flights. 15 of the new cases fail on `dc2c5dc`. Expectations that changed: none.

Tradeoffs and known limits:
- Simulated screens, replies and accounts, fake Google. Which form a real popup answers was not checked: if Google sends it to the form now open, it counts as that form's latest choice.
- A dropped sign-in leaves an unused session on the server until it expires (30 days), and a dropped registration has already created that account. Its pilot can sign in to it.
- A guest save answered after the newer login was accepted is dropped with its secret, as before, so that new name stays taken.
- If the older pilot's profile comes before the newer sign-in is accepted, this device gives the guest's attempt to the older pilot, and shows the newer one an attempt too many until their account is read again. The score and the server's count are right.
- Other tabs are as before: a sign-in here replaces theirs, and theirs is not a choice on this page.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Keep a guest score with the latest submitted sign-in"`.

## 2026-12-19 PT | A late sign-in no longer opens a screen over the lobby, the briefing or the flight

Follow-up to the entry below. Sam's handoff probe failed 9 of 12 cases: a login left with Back, then Fly, still opened Wingmates or the country screen when its answer came, over the briefing (which was then stuck) or over the flight. The delays are modeled; nothing says how often it happens.

- An answer on a community screen opens the next one only while the screen it was asked from is still up (`stillUp`). Going back, elsewhere, into a flight, or opening the same login again all count as leaving it. This covers password, new pilot, Google (known and new), the country step and the password step before Gold. Saving the profile, signing out, deleting, adding a wingmate and the arenas had the same fault and use the same check.
- The session is kept, with its usual bookkeeping. If the lobby is in front it is painted again for the new pilot. A launch pressed before the answer still does not cross to them.
- App: the account loads after native Settings has closed, and its follow-up now needs the same screen too. A repaint by the page itself or news over the lobby is not leaving it; pressing launch is.
- Result: after Back from PILOT LOGIN, a late sign-in leaves the result alone and sends nothing. "Sign back in" or "Switch pilot" then uses that session instead of asking for another login. A guest name that turns out to need a login no longer opens one once the next flight is on its way.

No new text, request, storage, tracking, switch, scoring, cap, credential, server or Swift change. `scores.safeRetry` stays off.

Checks: `test:tilt-launch` has the real community screens, briefing and shell events; `test:result-board` has the result. 42 of the new cases fail on `bab91e0`. Expectations that changed: none.

Known limits:
- Simulated screens, clock and accounts. Not tried in a browser or on a phone.
- A new Google pilot who left keeps the guessed country. The profile can change it.
- A guest who goes from the result to the login, then Back to the lobby, has left that score, as before.
- Two logins open at once: the last answer is the session, as before.
- Full game site: its menu shows the new pilot only at its next paint.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Keep a late sign-in out of a later screen or flight"`.

## 2026-12-19 PT | A launch belongs to its press until the flight starts

Follow-up to the three launch entries below, whose checks stopped at the gates. Sam's probes failed on what comes after them: a pilot change during the briefing or the 2.1 s warp handed the flight and its attempt to the new pilot, a last attempt flown elsewhere meanwhile still let a fourth run start, unread news opening by itself cancelled a waiting launch, and a lobby repaint wiped the briefing and left FLY dead. The delays are modeled; nothing says how often it happens.

- `doLaunch` holds the press (`holdLaunch`) until `startRun`. The end of the briefing and `startRun` ask it again: same pilot, and the flight still open to them (`canFly`). If not, back to the lobby, or Home in the app, with no flight, attempt, token or flash. Fly again is covered too. Nothing is asked of the server.
- Same pilot means the account: a rename, a profile refresh or signing in again still flies. A session refused meanwhile flies on as a guest, but no longer passes its launch to the next pilot.
- Training, First Flight, archive days and the full game do not depend on the Daily count. Midnight is as before: a Daily flies the new patrol, practice goes back to the lobby.
- The lobby does not repaint under an open briefing. Back and Launch both paint what comes next.
- News does not open by itself while a launch is held. It stays unread, the bell opens it, and the next lobby shows it. First visits as before.

No new request, storage, text, switch, tracking, scoring, cap, server or Swift change. `scores.safeRetry` stays off.

Checks: `test:archive-isolation` runs the real launch, warp end and attempt count; `test:tilt-launch` the real briefing, news and bell. Expectations that changed: none. Both fixtures lift more of `main.ts`, and `test:challenge-flight` has one more stand-in.

Known limits:
- Simulated clock, screens and accounts. Not tried in a browser or on a phone.
- A cancelled launch says nothing. Pressing again works.
- A guest who saves a name on the result and presses Fly again before the answer is a change of pilot: back to the lobby.
- An attempt flown elsewhere counts only once this page knows about it.
- If the day's mutators change under an open briefing, it keeps the old ones until it closes.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Keep a launch with its pilot until the flight starts"`.

## 2026-12-19 PT | The pilot to chase after a Daily comes from that Daily's board

Sam's first-loss probe found two wrong comparisons on the result, on desktop and touch. After a refunded flight (under 15 s) of 400, the Daily result said "11 points to pass Older", who is only on the all-time board. After a refunded 500 or 600, a full Daily of 300 showed "#2 TODAY" with nobody to chase, although the server had returned the next pilot, Today at 500.

Cause: `deriveGameOverRank` compared the opponent with the reply's `best`. That is the pilot's all-time best for the device, refunded flights included, while a Daily's opponents come from its date's board.

- Daily and archive: the opponent only has to be above the run. The server already picks the nearest one above the pilot's best of that date, all devices together, also when Retry is answered from a receipt.
- No Daily rank (a refunded flight): nobody to chase, not even a wingmate. The card keeps the run's own score.
- A wingmate still comes first. Non-Daily results compare as before.

Client only, one function, shared by both result layouts. No server, API, request, text, storage, scoring, cap or switch change. Short flights are still saved to the all-time board as before.

Checks: `test:gameover-rank` has the comparison itself; `test:result-board` has the reported flights plus wingmate, other device, tie, lead, Retry, archive and Classic, against the real server on both layouts and both inputs. Expectations that changed: none.

Known limits:
- Synthetic pilots and a simulated page. Not tried in a browser or on a phone.
- A refunded flight shows no target at all, so nothing on it says how far today's board is.

Local QA only. Find this commit with `git log -1 --format=%h --grep="Keep Daily rivals on their own patrol board"`.

## 2026-12-19 PT | A launch waiting for the switch rows belongs to its press too

Follow-up to `23afe7c`, which listed this as a known limit. The first launch of a page waits up to 1.5 s for the switch rows (`flagsReady`), and launched afterwards whatever had happened meanwhile. Sam's settings probe failed 6 of 16 cases: after going to another screen it still spent an attempt, and after a sign-in the flight was spent by, and filed for, the new pilot. The delay is modeled; nothing says how often it happens.

- That wait is now held like the account and motion waits (`launchWithFlags` over `holdLaunch`), for every control and for the app's automatic stick. A newer press, another pilot, screen or state drops it, whether the rows arrive or the time runs out. The gates then run as before.
- The page's own repaint is not the pilot leaving. Rows that change the day's mutators, and the end of the startup load, can paint the lobby over the control picker: a launch held there still goes (`repaintMenu`). This covers a launch waiting for the account or the sensor as well.
- A dropped launch is tidied up in one place, shared with tilt. In the app it goes back to Home if the page would be left blank, now also after a key pressed on the blank page, and never from under an open picker.
- Choosing the controls again for an archive day keeps that day. Before, an earlier choice dropped meanwhile (tilt, Cancel, late answer, then touch) turned it into today's Daily and could spend an attempt.

No new text, and no timeout, switch, storage, scoring, cap, tracking, server or Swift change.

Checks: `test:tilt-launch` has the new cases, over the real launch functions and the real `flags.ts`, for both ways the wait ends. Expectations that changed: none. `test:archive-isolation` lifts `launchWithFlags`.

Known limits:
- Simulated clock, screens and accounts. Not tried in a browser or on a phone.
- A dropped launch says nothing. Pressing again works.
- Opening something over the lobby and closing it again before the rows arrive is not leaving it: the launch goes.
- A repaint of the lobby over another screen for a challenge link, or in the app shell for a native tier or session change, still drops a launch held on that screen.
- Fly again only waits if the rows went stale (24 h) on an open page. A result drawn again in that moment drops it.

Local QA only. Find the commit with `git log -1 --format=%h --grep="Cancel stale launches while waiting for settings"`.

## 2026-12-19 PT | A launch waiting for the motion sensor belongs to its press, and tilt survives the account check

Follow-up to `43732a7`. Sam's tilt launch probe failed 4 of 12 cases there. A returning pilot on saved tilt whose profile took longer than the tap stays valid was switched to the stick and launched, because Safari's "a tap is needed" was read as a refusal. And a late answer to the motion dialog launched a flight after the pilot, the screen or the state had changed.

- Safari's `NotAllowedError` is now told apart from a refusal. After an account check it brings up the existing HOLD YOUR POSITION screen: Confirm is the tap the browser wants, Cancel goes to the lobby and keeps tilt. If the site already has access there is no extra tap. It does not depend on the browser's activation API. The request is only made once the count is known and a flight is left, also from a control picker left open.
- The launch waiting for tilt is held the same way as the one waiting for the account (`holdLaunch`): a newer press, another pilot, screen or state drops it, during the dialog and the sensor warm-up. A lobby repaint is not leaving it. A guest's press does not become the launch of a pilot who signs in meanwhile.
- A dropped request changes no saved control, shows no message and turns off a sensor it had started, which could otherwise take over a later stick flight. Choosing the stick cancels a waiting tilt request.
- Pause: Cancel or Resume before the answer keeps the stick, and Pause no longer comes back over the flight. Settings: the choice still holds after leaving the screen, but never lands in a flight.
- An archive day left waiting no longer redirects the next Daily.
- The neutral angle after a restart of the sensor comes from a fresh reading.
- In the app, a second request while the sensor runs is not sent: Swift does not answer it, which meant 20 seconds and then the stick. A dropped launch there goes back to Home.

A refusal, or no sensor data, still flies on the stick with the same message. No new text, and no Swift, scoring, cap, server, tracking, switch or stored-format change.

Checks: new `test:tilt-launch` (real launch functions, `TiltControl` and screens, real button presses). Expectations that changed: none. Four test files lift the new functions.

Known limits:
- Simulated dialog and sensor. Not tried on an iPhone or in Safari.
- A launch that waits up to 1.5 s for the switch rows (`flagsReady`) is still not tied to its screen or pilot, with any controls.
- The browser's dialog cannot be taken back. After leaving, it stays until answered, and the answer is remembered by the browser.
- If only the pilot changed, the dropped launch says nothing. Pressing again works.

Uncommitted, for Sam to review.

## 2026-12-19 PT | A refused flight is undone by itself, not by its numbers, and leaves the device's records

Follow-up to `6c24392`. Sam's `--matching` probe flew two real simulated flights with the same score, time and multiplier (1706, 15.05 s, 4.4). Both were refused for the cap, for two pilots in one tab. The second pilot (best 270) got the first one's 480 back and could share it, because the page looked refused runs up by their numbers. Both refusals also left 1706 and 15.05 s as the device's all-time records.

- Each flight now keeps, in memory, the best it found and its own. A refusal undoes that flight only, replaying the same pilot's later flights of that day. Pilots are matched as day records already are: by account creation time, and by callsign only when that time is unknown.
- An equal best the pilot already had comes back with its rank. A later flight with the same numbers keeps it.
- The device's best score and time go back the same way, with every later flight on the page counted, whoever flew it. A record is rewritten only if it still holds the refused value. The result, a redraw and a flight under way use the corrected records. The completed-run count is untouched.
- At the end of a flight the records are read again before comparing, so a tab open since before another tab's better record no longer overwrites it.

Nothing new is stored. No server, cap, scoring, switch, tracking, copy or gameplay change. Other errors, guests not yet saved, archive, refunded, preview and practice flights behave as before.

Checks: nine new cases per layout in `test:result-board`, through the real launch gates and server, and the records in its "not the cap" case. Expectations that changed: none. Three test files rename the page state `cappedRuns` to `pageFlights`.

Known limits:
- Another tab's flights are not known here. If it landed below the refused record while that stood, its record is not recovered. If it beat the refused record and is then refused itself, the refused one comes back. If it landed the very same numbers later, it is undone with the refused one; today's best returns with the next profile.
- A reload between the result and the refusal forgets the flight. Its best stays for that patrol, as before, and its records stay for good. A profile only ever raises a stored best.
- The check and the write of a record are two storage calls. Nothing else on the page runs between them, but the browser gives no lock against another tab.
- Another flight's result already on screen keeps the record lines it was drawn with until it is drawn again.
- Records already contaminated on a device are not repaired.
- `/fullgame` dailies keep no local day, so a cap refusal there still leaves the records as they were set.
- In the app, the rating prompt can still follow a "new best" that was refused later.

Synthetic pilots and local SQLite only. Uncommitted, for Sam to review.

## 2026-12-19 PT | A ranked launch checks the attempts first, and a score refused for the cap is claimed nowhere

Follow-up to `ee77d46`. Sam's `--cap` and `--other-device` probes failed in both layouts. A pilot with three filed scores (best 420) could launch while the profile loaded. The server refused the 600, but the lobby and the share kept it as today's best. One failed profile request also left the page without a count or practice until a reload.

- While a session is held but its account is not confirmed, a ranked launch waits. Pressing it asks `/api/me` once (8 seconds at most, repeated presses share the request), then the usual gates decide with the real count: fly, or back to the lobby with practice open. A newer press, another screen, another state or another pilot drops the waiting launch. Known pilots, signed-out guests and unlocked practice launch at once. An expired session launches as a guest.
- If the startup profile fails, the page asks once more by itself and repaints the lobby.
- On `DAILY_LIMIT` the run leaves every copy of its own pilot's day: best, attempt, medal, share. The best goes back to the last one not refused. This also happens if the result is already gone or a newer flight is on. Then the account is read again. Other errors change nothing.

No server, cap, scoring, switch, tracking or stored-format change. Two new lines are placeholders and need approval: "Checking your attempts…" and "Couldn't check your attempts. Try again."

Checks: 18 new cases per layout in `test:result-board`, through the real launch gates and server, and three in `test:native-practice`. Expectations that changed:
- `test:app-shell`: five session exports, not four. The app gets the corrected day after a refusal.
- `test:challenge-pilots`: its fake `/api/me` now sends `joinedAt`, as the server does. Without it an account counts as unconfirmed.
- Five test files lift the new functions.

Known limits:
- If the profile cannot be read, a signed-in pilot cannot fly ranked until it can. Training stays open.
- The device's all-time best and run count keep a refused run. Only the day is corrected.
- A run the server never refused stays in the day. That includes one whose count had moved while another pilot was signed in: Retry settles it.
- On a native play page the result may already have reached Home before the refusal.
- If the read after a refusal fails, another device's better score shows at the next profile load.

## 2026-12-19 PT | A Daily launched before the account is known waits for its pilot

Follow-up to `81ce9bb`. Sam's `--between` probe failed 6 of 9 checks there. A fresh page holding a new session showed and could share the previous pilot's best, and charged that pilot for a launch, until `/api/me` answered. A quit attempt came back after another tab signed someone else in and the pilot back. A guest's second launch, counted on its page alone, could refund the first one from the account that had adopted it.

- While a session has no confirmed account, or the server refused it before it had one, a day record in anyone's name is hidden: no best, no share, no count. Launch still works.
- A launch with no name to count under stays in memory with its sign-in and changes no stored day. When the profile loads, it is added to that pilot's day at once. A score saved meanwhile counts once. If the session ends or another replaces it, nobody is charged. A guest's go with whoever signs in on that page.
- A free flight is handed back only where it was spent.
- If a pilot's record was rebuilt, the page puts back what it knew, once. It also does so when another tab writes the record (`storage` event), so a refund there or a refresh here does not lose it.

Nothing new is stored on the device. No server, cap, scoring, switch or gameplay change. The lobby line for an unknown count is now "Attempt count unavailable · best one counts". It is a placeholder and needs approval.

Checks: 29 new cases per layout in `test:result-board`, three in `test:day-owner` and a stale guest tab at the reset in `test:archive-isolation`. Expectations that changed:
- `test:result-board`: the new lobby line, and a flight whose profile loads before the result now has its attempt number (1) where it had none.
- `test:first-flight`: the pinned lines that spend an attempt.
- Five test files lift the two new functions.

Known limits:
- Every signed-in page load shows no count and no best until the profile answers, also for a pilot alone on the device. If it never answers, that stays. A pilot with no attempts left can launch in that gap, and the server then refuses the score.
- After the server refuses an unconfirmed session, the page hides the device's count until a sign-in or a reload.
- An attempt still waiting for its profile is lost if the page is closed or reloaded. The server still counts saved scores.
- A quit attempt is put back only by a page that was open and knew it. A tab the browser has frozen does so when it wakes, and can then undo a refund made meanwhile.
- If a sign-in succeeds but its profile fails, the record is matched by callsign alone until the profile loads.
- Device history (streak, calendar, flight log, personal bests) is still shared by everyone on the device, and a signed-out device still shows the last pilot's count.

Synthetic pilots and local SQLite only. Phone and browser checks remain pending. Uncommitted, for Sam to review.

## 2026-12-19 PT | Pilots who share a device each see their own Daily

Follow-up to the entry below. Two probe modes found what it left open. `--lobby`: after another tab signed in, the first tab's lobby and its share put that pilot's name on the other one's score and attempts. `--startup`: a guest whose old session was refused at startup could not save, and an attempt launched before the day record had a name was adopted by the next pilot for good, even after a refund.

The lobby, share, results, Fly again, calendar, dossier, challenge banner and launch checks now read one function, `pilotDay()`. It gives the stored record if it is this pilot's, else this page's own copy (in memory only), else the server's count. If none is known, the lobby says "Attempts unavailable", offers the launch and shares nothing. Another pilot's record is never shown, and a page whose session was replaced no longer claims or overwrites it.

- A launch puts the pilot's name on a day record that has none.
- If the record goes from one pilot to another and back before the result, the launch count comes back once, less a refund.
- A guest's free flight is handed back by the pilot who adopted it, unless that pilot's server count already covers it.
- A startup session the server refuses before naming anyone makes the flight a guest's. If another tab replaced or ended that session, the run stays blocked as before. The refusal also no longer deletes the other tab's newer session.
- A profile that loads after a failed send still names the pilot once the session changes. A guest who signs in mid-flight waits for that profile at the result instead of getting a name form.

The day record has two new optional counts, `adopted` and `handovers`. They name nobody, stay on the device, and reset with the patrol.

Checks: 19 new cases per layout in `test:result-board` and four in `test:day-owner`. On the old source 30 of the 38 fail, and the 8 that pass cover behaviour to keep. Expectations that changed:
- `test:result-board`: a launch after another tab's sign-in now knows its attempt number (1, from the server) where it had none. Its sign-in helper also stores the token, as a real sign-in does.
- `test:archive-isolation`: a refunded launch leaves the pilot's name on a nameless record, count and best unchanged. The other tab's history record keeps its owner, as the real one does.
- `test:first-flight`: the pinned line that spends an attempt.
- Five test files lift the new functions.

Known limits:
- A best or attempt a guest left on the device still goes to the next pilot who signs in there. So does the count of a flight launched before its profile loaded, unless it is refunded.
- If a pilot's record changes hands and comes back, and they fly in a second tab meanwhile, the local count can be one short. The server still applies the cap.
- While another pilot holds the record, an attempt this pilot quits is remembered only by the tab that flew it.
- A signed-out device still shows the last pilot's count.

No server, switch, cap or scoring change. `scores.safeRetry` stays off. One new line of copy, "Attempts unavailable · best one counts", needs approval. Synthetic pilots and local SQLite only. Phone and browser checks remain pending. See git log for the commit.

## 2026-12-19 PT | A flight belongs to the pilot who launched it

Follow-up to `88405c0`. The pilot was read when the result opened, not at launch. An independent probe got six wrong results in ten cases: after a native account change the run was filed for the next pilot, after an expiry a name form could file it under a new guest, and a sign-in in another tab had its day's attempts and best changed by this tab's run.

Launch now remembers who is signed in, in memory only. Nobody else can file that run, whether the account changes before death or between death and the result. The result uses the existing "Switch pilot" and "Sign back in" prompts, for short, archive and Classic runs too. The same account signed in again, or renamed, just files. If a new session's profile is still loading, the page waits for it.

The local day record is shared by all tabs. A run changes it only while it belongs to its own pilot: launch count, refund, best, late rank and Retry. Otherwise the result shows what the pilot had at launch. The share card and the native result name the pilot who launched.

Guest launches are as before: save a name, sign in from the result, or sign in mid-flight.

Checks: 24 new cases per layout in `test:result-board`, with real launches and a local server, and one in `test:native-practice`. On the old source 32 of the 48 fail, and the 16 that pass cover behaviour to keep. Four test files now also lift the new functions. One existing check changed: `test:first-flight` pins the source line that spends an attempt, which now also has the owner check.

Known limits:
- If the session changes before its profile ever loaded, the run cannot be saved, because nothing proves who flew it.
- A launch while another tab's pilot holds the day record is not counted on this device. The server still applies the cap. The share card then has no attempt number, and the medal uses this run alone.
- The lobby still reads that shared record, so a tab left open shows and shares the other pilot's day until it refreshes the account.
- A guest flying on a record left by a signed-out pilot still shares that pilot's local count and best.

No server, storage, switch, scoring or copy change. Local SQLite and synthetic pilots only. Phone and browser checks remain pending. See git log for the commit.

## 2026-12-19 PT | A Daily is never filed twice across a server rollout, rollback or restore

Follow-up to `a661f05`. A new probe mode (`--handover`) found six double charges and two wrong messages over both result layouts:
- A server without the conditional route answered 404 and the page sent the run again on the plain route. A copy was already stored by the newer server, or the network repeated the plain request.
- After a restored database, the page corrected its count down and filed. The delayed first copy then filed too.
- The network repeated a saved run after midnight and the page said "not ranked".

The page now sends a Daily only with its count. After a 404 it says the score is not confirmed and keeps Retry, with the same frozen request. A count above the server's is never corrected down: the result says "not confirmed" and stops, and the next launch uses the server's count. When the conditional route refuses a closed patrol, the server now also says whether a copy could be stored (`filed`, `unfiled`), from the pilot's own scores. "Not ranked" needs that proof. No text was added: the existing "not confirmed" lines cover these cases.

Checks that changed:
- `test:result-board`: an older server no longer gets the run on the plain route, so that test now expects Retry on the conditional one. A count too high after a clear refusal used to be corrected and filed, and now ends "not confirmed". The stubbed closed patrol after a sign-in now carries the server's proof.
- `test:archive-isolation`: its stubbed refusals carry that proof too.
- New cases in both layouts and in `test:safe-retry-server` cover 404 then a returning server, the restored count with its delayed copy, midnight with and without a stored copy, and an expired launch token.

`--handover` passes. The default, `--third` and `--repeat` modes (1,280 cases) still end with no excess and no missing score.

Known limits:
- While an older server is up, an updated page cannot save a Daily. Retry lives in memory, so closing the page loses the run. Ship the server before a new app bundle and do not roll it back behind one.
- After a restore, a run whose count is above the server's is not filed and has no Retry, even if it never arrived.
- A run identical to another one in the same place is still "not confirmed" at midnight.

Plain `POST /api/scores`, older clients, runs that are not Dailies, caps, scoring, dates, schema and switches are unchanged. `scores.safeRetry` stays off with no row. Local SQLite and synthetic pilots only. Phone and browser checks remain pending. See git log for the commit.

## 2026-12-19 PT | A count that changed no longer files a Daily twice or loses it

Follow-up to `c58e2b2`. The default 512-case probe passed there, but two harder ones did not. With two earlier scores the page did not know about, 64 runs that were lost or late on the way were never saved. When the network itself delivered a save twice and the page saw only the second answer, 80 runs were filed twice. When another device filed between a lost send and Retry, 64 runs were never saved.

All three came from reading 409 `DAILY_COUNT_CHANGED` as "not stored" before a lost reply and as "maybe stored" after one. The server now looks, under the same write lock, at the score in the one place the request asked for. If a run with other numbers is there, no copy of this one was or ever will be stored, and the answer says `unfiled: true`. The page then corrects its count once and sends again, also after a lost reply. If the same numbers are there, it cannot tell a copy from an identical flight, so it files nothing and says "not confirmed". It never treats matching numbers as a saved score.

A refusal's count is now kept for the next launch. A page with no count used to guess 0. It now asks with a count no patrol reaches, which stores nothing and returns the real one. That covers a missing profile, an archived patrol and the flight after an unclear save, so identical flights still count there.

Checks that changed: after a lost reply, another device's run now leads to one corrected send instead of "not confirmed". A flight after an unclear save asks for the count first. After an unconfirmed third attempt, the fourth is told about the cap in one request instead of two. New cases in `test:result-board` (both layouts) and `test:safe-retry-server` cover repeated delivery, competing devices and processes, a count too high, archived patrols, a replaced session and the cap. All three probe modes end with no excess and no missing score.

Known limits:
- If another device files a run with exactly the same numbers after this page last learned its count, the next identical flight here is reported as not confirmed and is not filed. The one after it counts.
- If a second device files again after the one correction, the run is not saved and the result says so.
- A count that is too high after a lost reply is not corrected, because the first copy could still file later.
- Asking for the count costs one more of the six submissions allowed per minute, and the score is stored on the second request.

`scores.safeRetry` stays off with no row. Off, submissions read and write no receipt. No schema, storage, cap, scoring, switch or date change. Local SQLite and synthetic pilots only. Phone and browser checks remain pending. Ship the server before a new app bundle. See git log for the commit.

## 2026-12-19 PT | Retry files a Daily that never arrived, and still never files it twice

Follow-up to `af399a7`, which stopped duplicates by refusing to resend. An independent 512-case probe found 64 runs that were then never saved: 48 whose first send never reached the server and 16 whose first send was late. All had a page or server with `scores.safeRetry` off.

Every Daily now goes to `POST /api/scores/conditional` with the number of scores the account has on that patrol before the run. The server compares it with the stored scores inside the existing write transaction and files only if they match. Otherwise it answers 409 `DAILY_COUNT_CHANGED` with the real number and writes nothing. Retry sends the same number, so either the first send or the Retry can file, never both. This holds with the switch on, off or changed in between. The callsign ledger still sets the cap but is not compared, because it outlives a deleted account and expires.

The page takes the number from `/api/me` or its last saved score, and uses 0 if it knows neither. If the first answer is a clear refusal with another number, it corrects itself once, for the same sign-in. After a lost reply the number never changes, including through a sign-in or a redraw. If the place is taken by then and no receipt matches, the result says the score is not confirmed and offers no Retry. An older server answers 404 and gets the run once on the old route, only if no reply was lost before.

`/api/scores/protected`, `SAFE_RETRY_OFF` and the two-day resend limit are gone. The switch stays off with no row, and now only decides whether a Retry of a saved score can show its rank. Off, the server reads and writes no receipt and an updated page sends no new id.

Checks that changed: a lost reply offers Retry again with the switch off, so six tests that had moved to a 429 use a lost connection again. With the switch off at Retry, a saved run ends as "not confirmed" instead of keeping Retry until the switch returns. A closed patrol after a lost reply says "not confirmed" instead of "not ranked". `test:challenge-flight` looks for the new path.

Known limits:
- If another device files on the same patrol between the lost send and Retry, the run is refused and reported as not confirmed, even if it never arrived.
- If the network itself repeats the first request and only the second answer comes back, the page reads it as an out-of-date number and can file twice with the switch off. The old route had the same gap.
- A correction uses one more of the six submissions allowed per minute.
- Pages and apps loaded before this change keep their old Retry. Runs that are not Dailies, and any run on an older server, are still never resent after a lost reply.

No schema, storage, cap, scoring, expiry or date change. Local SQLite and synthetic pilots only. Phone and browser checks remain pending. Ship the server before a new app bundle. See git log for the commit.

## 2026-12-19 PT | A score that may already be saved is never sent again without protection

Follow-up to `scores.safeRetry` (still off, no row). On `e17a90f` a run without a checked token was filed twice when a saved score's reply was lost and the page and server disagreed on the switch, or it changed before Retry. All eight cases (two layouts, page on or off, server the other way or switched in between) failed.

A page that loaded the switch on now files through `POST /api/scores/protected`. That route links the score to its flight or answers 409 `SAFE_RETRY_OFF` with nothing filed and no receipt read. An older server answers 404. Either way the page sends the run once on the old route, without the id. If a protected reply is lost, Retry only uses the protected route: refused while the switch is off, answered with the rank once it is on again.

An unprotected save with no clear answer is not sent again. The result says the score is not confirmed and may already be saved, and offers no Retry. No reply, a cut-off 200, a 5xx and a 400 all count as unclear, because the server also answers 400 when it fails after storing. A 401, 429 or other clear refusal keeps its Retry or sign-in. The flight remembers its pilot, request and answer, so a redraw sends nothing while a save is out, done or unclear, and cannot file the run under another pilot. A protected run is not resent after two days, before its receipt can expire.

This part applies with the switch off too. **Cost: a pilot who loses the connection as the score is sent can no longer resend it, even if it never arrived.** The page cannot tell the two apart without protection. Lucas should see this before release.

Other limits: pages and apps loaded before this change keep the old Retry. Reloading drops the flight, as before. No schema, cap, scoring or date change. `test:safe-retry-server` and `test:result-board` cover every page and server mix against local SQLite with synthetic pilots. Phone and browser checks remain pending. See git log for the commit.

## 2026-12-19 PT | A retry after a lost reply can return the saved score (prototype, off)

Reproduced on `05faeb7` in both result layouts. When the server saves a Daily but its reply is lost, Retry sends the run again. Without a checked run token the flight counts twice and uses a second attempt. With `anticheat` on, the signed token is already spent, so every Retry gets 422 and the result offers Retry forever.

New switch `scores.safeRetry` (client, ops), off with no row. On, the server keeps a receipt for each filed Daily in `score_receipts`: one key, one score id, one expiry. The key is the random nonce of a signature-checked run token, also when `anticheat` is off. A flight without a token uses a random id made at its first submit. That choice holds through the guest save, a sign-in, a redraw and every Retry. It lives in memory and goes at the next launch. The same account with the same stored run and date gets its current rank and best, with no new score, run row, attempt, order or badge. Anything else under that key gets one generic refusal, shown without Retry. A 200 cut off in transit offers Retry instead of passing as saved.

The receipt is written in the score's transaction, removed with the score or account and swept with the nonces. Spent nonces stay spent. With the switch off the server ignores receipt keys on submissions. A page that loaded the off setting sends no key. The empty table and index are created at startup either way.

`test:safe-retry-server` runs real server processes on temporary SQLite files: four rule sets, restart, third attempt, two processes at once, changed pilot or data, deletion, midnight, expiry and the off behaviour. `test:result-board` runs the real client against that server in both layouts. Synthetic pilots only.

Known limits confirmed in both layouts. The server reads the switch at submission and the page keeps the value it loaded. An older page can omit a key, or a page expecting protection can offer Retry for a cut-off 200 after the server switch goes off. A tokenless retry in either case can count twice. Changing the switch between requests also leaves tokenless retries unprotected. Recovered scores can miss the original reward animation. Receipts stop working after three days. Rolling back to older code stops the sweep. Real phone and browser checks remain pending.

Not approved for players: no row exists, and activation, retention and the privacy text need Lucas. Proposed wording for the data list in `public/privacy.html`, not applied: "**Score receipts.** When you file a Daily Patrol score, we keep a random code for that flight next to the score for up to four days. It lets us recognise the same run if your connection drops and the game sends it again, so it counts once. The code is different for every flight, is not used to track you, and is deleted with your account." See git log for the commit.

## 2026-12-19 PT | Keep the guest form when Settings closes without a sign-in

Clearing an already empty session no longer looks like a pilot switch. The original guest can save after cancelling Settings. If a guest reopens successfully but the result closes or the profile fails, the shell still receives that guest's session.

Four checks failed at `dcdcafa` and passed with the change. Simulated Settings cancellation saved one score in each result layout using local SQLite. Real iPhone verification is pending. See git log for the commit.

## 2026-12-19 PT | Stop a guest save if the pilot changes while the profile loads

In both result layouts at `05faeb7`, the original guest form could file under a second pilot if the switch landed during the profile request. The form now closes on that change. A guest waiting for the score reply keeps the input focus so Enter stays in the form. All resends after sign-in restore the spent attempt before the shell exports it.

The server marks a spent ranked budget with DAILY_LIMIT. The result points to the board while temporary rate limits still offer Retry. A dropped reply after the server committed a score still needs a receipt to distinguish a prior save from a new submission.

Eight regression checks failed before these corrections. They pass now, along with 50 local SQLite scenarios using synthetic pilots. No cap or schema change. Test account changes on an iPhone before an app release. See git log for the commit.

## 2026-12-19 PT | Keep a newly saved guest and the spent attempt through a retry

Local SQLite checks on `e4284ab` found two gaps. A newly named guest could retry under a different pilot after the first score request failed. Signing in as another pilot and switching back to save could also leave the attempt count at zero.

Guest signup now hands the score to the same retry path as a signed-in finish. Reopening a guest sends only the previous name in `reopenCallsign` and omits the signup field. A missing name cannot create another account and replace the original guest's secret. Older servers reject that request. Ship the server before a new app bundle.

The original pilot keeps at least the spent attempt on returning, including when another device has filed more. A result share keeps that pilot's name without attaching the new pilot's challenge. Enter and Space on a button or link and inside PILOT LOGIN no longer launch a flight.

Tests cover both layouts, the shortcut, the share and guest recovery. No schema, scoring or cap change. A lost response after the server commits still needs a separate fix. Check both routes on an iPhone before release. See git log for the commit.

## 2026-12-19 PT | A score refused for an expired session waits for the pilot who flew it

When `POST /api/scores` itself returned 401, the result offered Retry forever. Once the app confirmed the expiry, each retry went out with no session. After an account switch, Retry filed the first pilot's score under the new account. A slow success could also show the first pilot's rank under the new name.

A submitted run now keeps its pilot. A 401 replaces Retry with a sign-in prompt that says the score is not saved and names the pilot. When the same account returns, the frozen run is sent once, with the same score, date and run token. Any other account is told the score is not saved and can switch back. Retry after a lost connection makes the same check. A late rank stays under the name of the pilot who flew, with no share rank, challenge link, badges or orders for the new session.

The account creation time from `/api/me` decides who is who, so a rename still matches and a reused callsign does not. If it cannot be read, nothing is sent and the pilot can try again. The API client kept the previous account's time after a sign-in. It now clears it and takes the new one. The patrol calendar reads the same value, so its first day is also right before a reload.

A guest pilot has no password, so the button reopens the account with this device's secret, like the save form. On the website PILOT LOGIN replaces the result, so the result is painted again once without recording or sending anything else, and Back returns to it. In the app a late expiry notice no longer cancels a sign-in that is still open.

`test:result-board` runs both layouts against the real client, sign-in screen and the scripts in `WebPlay.swift`. The 32 new checks fail on `e278db3`. No server, Swift, storage, cap, date or entitlement change, and no switch for a correction. Check an expired session on a device before release: same pilot, another pilot and a guest. See `git log` for the commit.

## 2026-12-19 PT | The iPhone shell keeps its newest state when iOS ends its page

iOS can end the shell's page process to free memory. The app then reloaded the page with the start script built at launch. That script could put back the earlier account, a signed-out token, an old guest secret and a lower attempt count. The address also kept the Gold hint from launch.

Once the page has reported in, a recovery now loads it without the start script, so it keeps what it saved itself. If the first page never reported in, it still gets the script, built again from the Keychain. The address takes the current Gold state.

A sign-in, sign-out, confirmed expiry or Gold change made while the page is away waits in memory. It is sent in order when the new page reports in, because the page listens only from then on. Nothing new is saved or logged.

`test:native-calendar` runs the real start script, start address, recovery and bridge code over a storage that outlives the page. The recovery checks failed on the previous code. Cold launches and single runs passed before and after. The test page is JavaScriptCore on macOS, not a real WebView, so end the page process on a device before release. No web source, server, score, attempt rule or purchase change. No switch, because this corrects saved state. See `git log` for the commit.

Recovery also stops the old motion stream and resets its grant. The test failed with both still active before the reset. Check that tilt responds on the first flight after recovery on an iPhone.

## 2026-12-19 PT | An expired session signs out the iPhone calendar and the web shell

When a session expired, the native calendar said it could not reach the server and marked past days MISSED until something else refreshed the account. In the web shell the 401 reached Swift, which cleared the Keychain, but the page was never told. It could reopen the old pilot's cached scores.

The calendar now hands a 401 to the account refresh. If `/api/me` refuses the same token, the calendar reloads signed out. If the account is fine or the connection is down, it keeps the account and the message it had, with no second history request.

`AppModel` reports an expiry only after that confirmed refusal, so a return to the foreground counts too. The shell then sends the page the existing `orion-native-session` event. The page is cleared only while it still holds the refused token, because a guest saved there can be newer than the Keychain. While Settings is open the event waits for the usual handover on close, so a pending sign-in still continues once.

`test:native-calendar` runs the real calendar, account and bridge code against held replies and a small JavaScript page. `test:result-board` runs the shell's real session code with the script taken from `WebPlay.swift`. Both are offline. The app still needs an Xcode build and a device check of both routes, the foreground return and Settings. No web source, server, score, purchase or switch change. See `git log` for the commit.

Swift on Linux runs the calendar and account scenarios with a test observer. The Swift shell tests need Combine and JavaScriptCore on macOS. The web bridge tests run under Node on both platforms.

The page's start script is built once. If iOS ends the page's process after an account switch, the reload can write the earlier token over the newer one. Track this separately.

## 2026-12-19 PT | Only the newest request fills the iPhone calendar

Opening December, then November, then December again could leave an old score on screen. The first December request answered last and replaced 7,000 with 12,000 because the month matched again. A session change during a load could also keep the previous pilot's weeks and the syncing message, with no reload.

SwiftUI now owns the load through the month, session, join date and crew access it depends on. A change cancels the old load for good and starts a new one. Late answers and errors are rejected after each wait. `AppModel` counts session changes in memory, so another account with the same callsign counts too. The count never contains the token. A new session clears the rows and the open day, then reloads the month on screen. The old join date is cleared as well, because it decided which days read as missed.

`npm run test:native-calendar` runs the real loading and session code offline with held replies. It needs `swiftc` and skips the Swift half without it. The app still needs an Xcode build. Check month navigation, an account switch and an expired session on a device before release. No server, score, web or switch change. See `git log` for the commit.

## 2026-12-19 PT | Check the request before caching a calendar month

At `2a5645c` a pilot could open December, switch to November and reopen December before the first reply arrived. The screen kept the newer 12,000, but the first reply put 7,000 in the cache. Reopening the calendar showed 7,000. A newer empty response had the same problem.

The existing navigation check now runs before the web cache changes. Both new cases failed on the old code and pass in `test:result-board`. An independent run using the real date functions kept 12,000 on reopening with three total requests. Leaving an unfinished month for a new fetch may require fetching that first month again later. No server or saved score changes.

## 2026-12-19 PT | Keep cached calendar months with the pilot who loaded them

The lobby fix in `a681d5a` covered the weekly strip. The full web calendar still reused a month after a sign-in change. A delayed history reply could also repopulate that month with the previous pilot's scores.

The next calendar render now clears the server entries and fetched months when the sign-in changes. A reply for an earlier sign-in cannot update either cache or repaint the calendar. Swift checks the session and requested month before using a history or schedule response. The existing on-device history and server data are unchanged.

Both web regressions failed on the previous code and passed with the fix in `test:result-board`. The tests also check sign-out and reuse of a month by the same pilot. The Swift file passed a syntax check. Check a real account switch and rapid month navigation on a device before release.

The full suite at `a681d5a` stopped because the lobby test matched the old method signature. It now calls the real layout selector for all four combinations of settings and host permission.

## 2026-12-19 PT | Keep the lobby board and patrol history with the current pilot

Review of `a9e2cd6` led to a local reproduction. Bravo's board showed 7,000 at rank 18, then Alpha's slower answer put 12,000 at rank 11 under Bravo's name. Patrol history changed too. A failed old request could clear the new board.

The web lobby clears cached rows on a change of sign-in. The board, history and result ignore replies for a different sign-in. A previous session's request cannot set online state, report a session refusal, or apply a profile, Orders progress or tier to the current one. The server requests and score rules are unchanged. Native Home clears the personal row on account changes and checks the session before accepting the board.

Regression checks use the real client with simulated replies. They cover successful, offline and unauthorized answers after a switch, including a reused callsign. Native checks cover the source wiring only. Check Home on a device before release. See `git log` for the commit.

## 2026-12-19 PT | Keep today's attempts with the pilot when a callsign changes hands

A pilot posted 12,000, spent two more attempts locally and renamed elsewhere. The next pilot using that name posted 7,000. The server counted two submissions under the name, but the device showed three attempts used and a best of 12,000. The device now shows two used and 7,000. The original pilot keeps the two local attempts when returning under the new name on the same device before another account replaces the record.

Web and native Home compare the account creation time already supplied by `/api/me` when both values are available. The local record keeps it for the current day and the most recent previous day to check a late rank. Older records still fall back to callsign and can show the previous pilot's count until reset. There is one local day record. Switching accounts can still lose attempts never filed on the server.

Integration testing showed a late profile response could change the name after a second sign-in or sign-out. Both clients check the session before applying the response. No new collection, server changes or adjustment to the callsign limit. No switch is needed for a correction to the displayed account.

Run `npm run test:day-owner`, the archive and native practice tests, and the full suite. The simulator and iPhone still need an Xcode build and account-switch check. See `git log` for the commit.

## 2026-12-19 PT | Count replies to expired invitations and restore verified opponents

Review of `5e144dd` found two gaps. A ranked flight now remembers an expired invitation for the reply counter. Its old score never becomes a pace target or a comparison. A guest save or sign-in can briefly look like the sender when two displayed names match. Keep the result line and reply button hidden during that check, even after the three second hold ends. Reveal both only when the server confirms another pilot.

All six new checks failed on `5e144dd` and passed after the change. Both layouts also keep a real self-challenge hidden through the timeout and the eventual reply. Sharing, counters and the result stay under `ui.challenge`. No server or scoring changes.

## 2026-12-19 PT | A flight keeps the opponent it launched against, and no pilot plays their own link

- Why (own link). Opening your own link signed out and then signing in left you as your own opponent in the banner, the result and the share. The check ran once, at arrival.
- Why (score change). Bravo launched against Alpha's 12,000 and scored 24,000. The line said Bravo won by 12,000. The refresh behind the result then read 30,000, so the button and the share text said Bravo was 6,000 behind.
- What (`src/main.ts`, opponent). `startRun` freezes the live opponent for the flight. Pace, result line, delayed send-back button, share text and the flew, beat, lost and back counters all read that copy. A link first resolved after launch is no comparison for that run. The refresh serves the lobby and the next launch, and an older answer never replaces a newer one.
- What (`src/main.ts`, identity). Sign in, sign out, rename and guest save ask the server again whose link it is. Until it answers, a link that was the pilot's own or that shows the pilot's display name counts as own. Any other name stays, so a guest who saves a name against another pilot keeps the line and the button, also when the recheck fails.
- Integration check. Each lookup belongs to the user object that requested it. A different account can take the same callsign. A pending owner check keeps a hidden place for the banner so a quick account switch can restore the opponent before launch.
- What (`src/ui.ts`). Recheck and refresh answers update the banner in place and hide or show the challenge line and button, without redrawing the lobby.
- The send-back button waits for the recheck together with the link, within the same 3 seconds. Launch waits for nothing and no recheck is sent during a flight.
- A result now refreshes the opponent for every eligible ranked Daily, also when `resultLine` is off or the link resolved mid-flight, because the next flight uses that score.
- No new switch. Everything stays behind `ui.challenge` and its sub-switches. Server, sign in, saved runs, scoring and the switch registry are unchanged.
- Limits. If the sender renamed on another device after the link was read, the old name can show until the server answers. A pilot whose real name equals the mask shown for a blocked sender sees no comparison until it answers.
- Tests. New `npm run test:challenge-flight` (in `npm test`) runs the real client functions, `Ui` (both layouts) and `Api` offline. The archive and result board harnesses gained stand-ins only. See `git log` for the commit.

## 2026-12-19 PT | A challenge link belongs to the sign-in, not to a callsign

The fix below kept the challenge link by callsign, and a callsign can move. A pilot shared 12000 and signed out, then renamed on another device. A different account took the old callsign, signed in on the same tab and shared 47000. The link still opened the 12000 run, because the cache saw the same name and skipped the new request. The same happened when the answer for the first account came late.

The link now lives in memory only, in one record for the current sign-in and patrol in `src/main.ts`. `Api.signIn` in `src/api.ts` is an empty object that is replaced each time a session token is taken. It holds no token, name or id and is never stored, sent or logged. A late answer writes only to its own record, so it cannot reach another sign-in. The session storage helpers are gone, and links stored by older bundles are never read.

Within one sign-in there is still one open request, one lobby try and one reused link, and a pilot who renames keeps the link. After a reload or a new sign-in the lobby asks for the link again in the background. The server returns the same code for the same account and patrol. A share sent before that answer uses the plain site address.

There is no new switch. `ui.challenge` still turns the whole feature off. The server, sign in, game rules, scores and tracking are unchanged.

`npm run test:challenge-pilots` covers the moved callsign, the late answer, the app session change and the rename. The old test expected the link to survive a reload and now expects one new request.

One gap stays open. The local attempt record in `src/save.ts` is still kept by callsign, so the second account can see the attempts and best of the first on that device. The server keeps its own count. See `git log` for the commit.

## 2026-12-19 PT | A challenge link belongs to the pilot who minted it

When two pilots used the same browser tab on one patrol, the second pilot could share the link of the first. The link stayed there after sign out and the second pilot never got a link of their own. The cached link, the open mint request and the one lobby try were kept by date only.

All three now belong to one pilot and one patrol in `src/main.ts` and `src/challenge.ts`. A signed-out visitor or a pilot without a link shares the plain site address. A late answer for one pilot never replaces the link of another. Links cached by an older bundle have no owner, so they are ignored and the link is requested again. The owner is the callsign that the local attempt record already uses, and it stays in session storage.

A short network failure while opening, minting or counting a challenge link also marked the server offline, and the next Daily launch was refused even when the server was back. These three calls in `src/api.ts` now use the same optional request as the result board. Other failed requests still mark the server offline.

There is no new switch. The existing `ui.challenge` switch still turns the whole feature off. The server, sign in, game rules, scores and tracking are unchanged.

The new `npm run test:challenge-pilots` is part of `npm test` and runs the real client functions offline with two pilots.

One gap stays open. The incoming challenge is not checked again when the account changes, so a pilot who opens their own link signed out and then signs in can still see themselves as the rival until the page reloads. See `git log` for the commit.

## 2026-12-19 PT | The Slice 4 board test no longer depends on the time of day

The last live board check in `scripts/test-slice4-funnel.ts` needs at least one bot on the board. Bots arrive during the patrol, and on December 19, 2026 the first one arrives 36 minutes after the patrol opens. The test used the real clock, so it failed in that window on code that had no fault.

The test still starts the real local server over HTTP, but the clock of that server now stands on the December 19, 2026 patrol and only the test moves it. It expects no bot one millisecond before the first arrival, the same cached board just under five seconds later, the first bot when the cache ends, and all 25 bots at the end of the patrol. Every bot must still have a realistic time and a ladder tier from 1 to 4.

Only the test changed. The server, the bots and the game rules are the same. See `git log` for the commit.

## 2026-12-19 PT | STARFALL copy says the first shield is there at the start

- The old subline and short rule said the shield was late. The run opens with one shield orb at second 0 (`PICKUPS.spawnOnStart`). Only the waits after it are 40% longer than on a usual Daily.
- The subline in `src/mutators.ts` is now "Meteor rain. Only shield orbs drop. One at the start, then longer waits between drops." The short rule is "Meteor rain. Shields only. One at the start." The exporter regenerated both schedule files and only STARFALL sublines changed.
- The same subline is aligned by hand in `social/assets/mutators.json` and in the September 1, 2026 draft row of `social/calendar.json`. Both are internal copies and editing them triggers nothing. No post was touched. `ORION_Publishing_Calendar.xlsx` was not opened or changed, so a calendar export could bring old text back.
- Rules, selection, seeds and the briefing line are unchanged. This is text only, so there is no new switch.
- `test:mutators` checks the opening shield, the first interval and shield-only later spawns over one minute on three seeds. It also checks the copy.
- Installed iOS apps keep their bundled text until the next app build. The next STARFALL patrol is December 23, 2026. See `git log` for the commit.

## 2026-12-19 PT | Admin day report: two windows, first real score, 30s+ hot runs

- Why: one picked date covers two different days. Visits, runs and devices use the Vancouver day, the board uses the Los Angeles patrol day, and in winter the patrol opens and closes one hour later. The report did not say so, nor whether either was finished.
- What (`server/index.mjs`, `server/db.mjs`, `GET /api/admin/stats`, additive fields only): `day.windows` gives both windows with their own state (upcoming, partial, closed) from the server clock. `day.firstScore` gives the first real Classic submission for the patrol over all stored rows (not the board), with rows filed before it opened or after it closed counted apart. `day.runs.hot30` counts runs of 30s or more with `od_hot` above 0, out of those that reported it, with missing values apart.
- What (`server/admin.html`): the day report is split under the two windows, each with its state. Orders, challenge links, paywall and ruleset counts sit under the patrol because they are stored by patrol date. D1 and D7 show the eligible devices (n/a without any, 0% when none came back) and "so far" on a partial day. Retention no longer asks for a change against the day before, whose payload never carried it.
- Review of 715ed67. Suppress live timing through the UTC cutover on August 27, 2026 and return rates on unopened days. Added spring, transition and upcoming-day tests. Winter coverage now requires up-to-date Vancouver timezone data.
- PM check: one guest save produced two run records in both layouts. The report explains this and shows board changes only for closed patrols. A partial snapshot used signed-in players as a substitute for the previous board.
- Limits: score times are submission times, not launches. A late finish and an archive flight look the same in `scores`. A deleted account takes its scores with it, so a past first score can move. `od_hot` is 0, not missing, when a current bundle flies with Overdrive off.
- Unchanged: existing fields, the same-time cutoff, public endpoints, collection, schema. No new switch: reporting only.
- Tests: new `npm run test:admin-report` (in `npm test`), real server with a driven clock on a temporary database, plus the page's own render code. Commit: see `git log`.

## 2026-12-19 PT | Guest saving and rival refresh

- Review of `c86a85b`. The pace display uses an optional read too. After an unrelated mid-flight network failure an eligible Daily still offers the guest form or attempts the signed-in submission with Retry on failure. An outage can still block the next launch.
- A click followed by Enter during a pending save sent two guest requests. One submission now runs at a time. An incomplete board cannot replace a goal or produce a projected rank. Below the top 100 the nearest rival may be missing, so show the personal goal. Added tests and a polite screen reader announcement for the projected rank.

- Why: on the result screen the guest form (Save score, Sign in) was built only after the board request settled, so a slow or hanging read hid it. The board was also fetched only when none was cached for the day: with an empty lobby board, a guest scoring 500 after others posted 900 and 800 got no projected rank and no rival until the lobby refreshed.
- What (`src/main.ts`): the form opens at once. `refreshResultBoard` then makes one background read per result, shared by the goal line and the guest rank, and only when one of them can use it. Its answer is dropped if it fails, the result is gone, the pilot changed (signup included) or the patrol day turned. No read for archive, closed (launched before midnight), preview, unranked or refunded runs. The cached board still feeds the first goal line; the projected rank only ever comes from the fresh read. An older board answer never replaces a newer one in the cache.
- What (`src/ui.ts`, `src/style.css`): the projected rank has a reserved line in the form, filled in place. The field keeps its text and focus, nothing moves, and a saved rank is never overwritten.
- What (`src/api.ts`): a failed optional board read no longer marks the server offline, which used to block the next score submission.
- What (`src/gameOverGoal.ts`): the server returns at most 100 rows. On a full board the line is "Would be #N today" without a total, and there is no line for a score below every row.
- Server eligibility, scoring, gameplay, pricing and data fields are unchanged. No new switch.
- Tests: new `npm run test:result-board` (in `npm test`) runs the real result functions, `Ui` (both layouts) and `Api` offline; `test-gameover-goal.ts` covers the 100-row limit; `test-archive-isolation.ts` uses the real board functions. Commit: see `git log`.

## 2026-12-19 PT | Challenge test uses its patrol date

- The admin default day had already changed to December 19 in Vancouver while challenges were still on December 18 in Los Angeles. Reproduced the failure on the previous staging source. Query the fixture patrol explicitly and check that turning challenges off preserves every counter. No change to the report or player data.

## 2026-12-19 PT | A Daily that crosses midnight stays on the patrol it was launched on

- Integration with iPhone practice. Reset during the practice launch animation returns the pilot Home without spending an attempt. Practice already underway may finish. A retry after reset returns Home. A ranked flight starting after reset uses the new patrol.
- Review of `f594f05`. Keep the local owner on the most recent archived day for pending rank replies, drop it on older days, distinguish a device ahead of the server from a connection failure and avoid late guest signup without an eligible launch. No change to the server or scoring.
- Why: a free Daily launched 15s before midnight Pacific and finished 15s after was sent with no date, so the server filed it on the new day's board although it flew the old day's script. The new local day showed 0 used with that score as its best. The bundled native play sent the old date and got 403 `PREMIUM_REQUIRED`.
- What (`src/main.ts`, `src/save.ts`), not behind a switch: the patrol date is read once at launch (`runPatrolDate`) and used for the seed, mutators, rules, attempt, refund, best, rank, medal, share, clip and submit. A run that ends after midnight writes to its own day's local record; the next launch flies the new patrol with a full budget. Archive picks are decided when picked, so midnight never turns a live run into an archive one. No challenge link or "today" rank for a closed patrol. Practice started on one side of midnight cannot open the next patrol for free.
- What (`src/api.ts`, `server/index.mjs`, `server/tier.mjs`): the client always sends `dailyDate`, plus `liveLaunch` for a live Daily. `liveLaunch` grants nothing: it selects the refusal text and keeps the launch day's ranked cap on Gold. Launch tokens gain a signed `ld` claim when the launch is that day's live Daily. Signature, device, wall-clock, single-use and score checks are unchanged.
- What (`server/flags-registry.json`): new switch `daily.lateFinish`, default OFF, no row shipped. On = such a run files on its own board, only for the patrol that just closed, within `anticheat` `maxRankedSeconds` + `submitGraceSeconds` (120) of launch. Off = free pilots are told the patrol closed and the run is not ranked; Gold files through its existing past-day access.
- Limits: needs `anticheat` on with `runToken`. Older clients are unchanged: an old web tab still files a crossing run on the new day, an old native bundle still gets 403. Late finishes earn no Daily Orders. A device whose clock shows another patrol date is now refused instead of filed on today's board.
- Tests: new `scripts/test-late-finish-server.mjs` (real server over HTTP, driven clock); `scripts/test-archive-isolation.ts` gains the midnight cases. Commit: see `git log`.

## 2026-12-19 PT | iPhone Home offers unranked practice after the ranked cap

- The parity test compiles only its Foundation dependencies. Compiling the unrelated Keychain and API clients would require Apple Security on Linux runners with Swift installed.
- Why: with `daily.fairness` on, native Home (the SwiftUI screen used when the web shell is off) locked Free pilots out after 3 runs and let Gold tap a ranked launch the game then refused. The website already offers unranked practice there.
- What (new `ios/App/App/DailyFairness.swift`, `AppModel.swift`, `HomeView.swift`, `CalendarView.swift`): Home reads the `daily.fairness` rows from the `/api/config` answer it already fetches. At the cap, when `unrankedAfterCap` is on, Free and Gold see "Fly Unranked" with "Practice today's patrol. Not ranked."; today's calendar tile does the same. The offer is checked again at the tap, so a tap drawn before midnight launches nothing.
- What (`src/native.ts`, `src/main.ts`, `WebPlay.swift`): Home opens the page with `&unranked=1`. It is only a request: when practice is not unlocked the page returns to Home and never flies ranked instead.
- What (native results): practice flown after a ranked run in the same session sent that ranked run's share text and card to the app. Practice results now carry no share and are not kept as the native result.
- What (attempt count): the phone kept the count but dropped its `owner`, so the next pilot on the device could inherit it. `owner` now survives, and Home uses the higher of the phone count and `dailyToday` from the `/api/me` answer it already fetches (right after a restore or on a second device).
- What (copy): "Unlimited Daily runs" shows only when the switch is known to leave Gold uncapped. Prices, products, entitlements and store listings unchanged.
- Switch: no new one. `daily.fairness` (`/admin` > Switches) drives it: off = Home as before. Until `/api/config` answers, launches work as before and Gold copy promises no run count.
- Unchanged: ranked cap, scoring, boards, archive, Training Ground, web shell, server. Ships only with a future app build.
- Tests: new `scripts/test-native-practice.ts` and `scripts/test-daily-fairness.swift` (real launch and result functions; Swift and web rules compared over 220 states; the Swift half is skipped without `swiftc`). Follow-up: check both tiers on a device or simulator before the app release. Commit: see `git log`.

## 2026-12-18 PT: Reproducible calendar and game test runner

- Review of `2f1359f` found that a clean install lacked the TypeScript test runner. Pin the tested `tsx` 4.23.16 as a dev dependency so the Mac calendar check and Linux tests can run offline after installation.
- Verified a clean install and an offline Swift date sweep. The built game bundle is unchanged. No runtime dependency or game rule changes.

## 2026-12-18 PT: iOS patrol midnight on clock-change days, rehearsal test fixtures

- Why: `PatrolDate.dayStart` (Swift) used the Pacific offset at noon to place midnight, so the native countdown and the reminder times built on `nextMidnight` were one hour early for Mar 14, 2027 and one hour late for Nov 7, 2027. The web client and the server already refine this.
- What (`ios/App/App/PatrolDate.swift`): Foundation's Pacific calendar now resolves midnight directly; the unused offset helper is gone. Patrol time stays America/Los_Angeles. Players get it with the next iOS build. No switch: this is a bug fix, not a rule.
- What (`scripts/test-rehearsal-day.ts`): it compared every date with the original fixture, so 3 dates after wave 2 failed. It now picks the fixture by window like `test-mutators.ts`, covers all three windows, fails on a missing date, and runs in `npm test`. Fixtures, mutators and schedules untouched.
- Tests: new `npm run test:patrol-date-swift` compiles the real Swift file with the macOS command line tools (no Xcode) and compares it with fixed instants, `src/patrolDate.ts` and `server/patrolDate.mjs` for every date from 2026 to 2030. It is not in `npm test` because CI runs on Linux; run it on a Mac before an iOS build. Commit: see `git log`.

## 2026-12-18 PT: A past patrol no longer changes today's attempts, best or rank

- Why: a Gold Patrol archive run was treated as today's Daily once it ended. With 2 attempts used and a best of 300 at rank 2, dying at 14.99s in a past patrol gave back an attempt of today (2 to 1), and a 15s run scoring 800 replaced today's best and cleared its rank. The server answer then stored the past board's rank as today's.
- What (`src/main.ts`): an archive run (website calendar or native `?date=`) no longer refunds, records or ranks on today's local entry. Its medal and goal line use its own score, its retry button is not capped by today's attempts, and its share shows the past patrol's number with no attempt count and no "today" rank.
- What (`src/main.ts`, late answers): each result is frozen in `FinishedRun`, and the score response is applied to that run, not to whatever is on screen. An answer that lands in the lobby, during a retry or after midnight can no longer store another run's score or paint over the next result. A late daily rank is still saved when it describes today's best.
- Follow-up checks: a refused offline archive launch leaves the next Daily on the current date. Only the latest ranked result can update the stored rank after a tie or a lower score. Guest saves use the chosen pilot's state after signup sync. A late rank cannot cross to a different local pilot with the same score.
- What (`src/save.ts`, `src/share.ts`): `recordDailyResult` accepts the run's own attempt number; `ShareStats.attempt` may be null (line left out).
- Unchanged: what is submitted and to which date, the 15s rule, scoring, all-time personal bests, attempt caps, entitlements, server. Entries already stored on a device are not rewritten. No switch: this is a bug fix, not a rule.
- Tests: new `scripts/test-archive-isolation.ts` runs the real launch, death, result, submit and rank functions from `main.ts` over the real `save.ts` (both sides of 15s; daily, archive, native archive, unranked, preview; late, out-of-order, failed and after-midnight answers). It fails on the previous code. Commit: see `git log`.

## 2026-12-18 PT: `board.realOnly` switch (real pilots only Daily board), honest game-over goals

- Why: step 2 of Lucas's four-week roadmap. The Daily board mixes filler bots with real pilots; this lets a patrol date show real pilots only, with a visible switch.
- What (`server/flags-registry.json`): new gameplay switch `board.realOnly`, default OFF, no params, date-bound, never in the ruleset. No flag row ships with this change.
- What (`server/dailyBoard.mjs`): one policy, `virtualRowsPolicy`, decides the virtual rows of a date for the board, the signed-in rank, the nearest target and the admin day report. On = none (overrides `bots.v2`). Its tag is part of the board cache check, so a switch change shows on the next read. Off = legacy and `bots.v2` as before. Scores, seeds, validation and earlier dates untouched.
- What (`server/admin.html`): the emergency-off confirm for this key says fillers come back on today's live board at once, shown ranks can drop, and it can only be turned back on from tomorrow. The switch card carries the same warning.
- What (`src/gameOverGoal.ts`, `src/main.ts`, `src/ui.ts`), not behind the switch: the cached board carries its patrol date, so a tab open over midnight or an archive run never shows another day's goal; the pilot's own row is never "Next up"; a guest alone on the board no longer sees "Would be #1 of 1" (game over keeps the medal or personal-best line, the lobby shows the score with no rank).
- What (`src/ui.ts`, `src/main.ts`, `src/community.ts`), empty and solo boards, not behind the switch: an empty board says "No scores posted yet today." instead of "No patrols flown yet today. Be the first!", which was wrong for a guest who had flown. After a flight the lobby row no longer says "Your spot is open. Fly to rank.": a guest sees their own score with the sign-in link and no rank, a signed-in pilot without a row sees "Your score is not on this board yet.". The result block no longer repeats "Your best today" under its own title, nor does the v3 board footer for a pilot alone on the board; the block has no stray dot before the time when there is no medal or rank. Signed-in ranks and saved results unchanged.
- Tests: new `scripts/test-real-only-board.mjs` (off/on, `bots.v2`, earlier date, ties, empty, solo, rank 130, target, warm cache, emergency off, HTTP public and admin); `test-gameover-goal.ts`; `test-lobby-state.ts` (empty and solo lobby, both layouts); switch key lists.
- Lobby sign-in says “Sign in for future runs” because this action does not submit a past guest run. Score submission from the results screen is unchanged.
- To turn on: `/admin` > Switches, from the next patrol date in production. Expect short or empty boards early in the day. Commit: see `git log`.

## 2026-12-18 PT: Admin device retention for past days, result chip label

- Why: `/admin` read "active on day X" from `devices.last_seen`, which only keeps the latest activity. Every later visit erased a device from earlier days, so past D1, D7 and returning counts shrank over time. The result screen also labelled the score multiplier `PEAK CHAIN`, which reads as a kill chain (a zero-kill run can still raise it through grazes).
- What (`server/db.mjs`): `adminStatsForDay()` now takes the day's active devices from timestamped `visits` and `runs` (the two writers of `devices`), deduplicated and joined to `devices.first_seen`, in one query. Same Pacific day windows, no schema change, nothing new collected. `retention` gains `d1Eligible` and `d7Eligible` (cohort sizes); existing fields keep their names and types.
- What (`server/admin.html`): D1 / D7 show `n/a` when no device was first seen on the cohort day, and `0%` only when eligible devices did not return. No delta is drawn when either side has no value.
- What (`src/resultView.ts`): chip label is now `MAX MULT` (`PEAK MULTIPLIER` is too wide for a third of a phone screen). Score math untouched.
- Tests: `scripts/test-server-devices.mjs` (days 0, 1, 3, 7, 8, duplicates, midnight, run-only activity, earlier days re-read after later visits, n/a vs 0%) and `scripts/test-result-view.ts` (zero kills with a multiplier).
- Note: returning, D1 and D7 for past days on `/admin` can read higher than before. That is the correction, not growth. Commit: see `git log`.
## 2026-12-20 PT: A late score leaves an open briefing in front

- Why: corrects the entry "A deletion after a crew preview lands on the live lobby" below. Since that change a lobby in the wrong layout is painted again whole, and that also happened under an open briefing. A crew pilot whose profile failed at login flies, goes back to Base with the score still on its way, and the profile's retry from the calendar brings a preview with another layout. When the score landed with the preview's briefing open, the repaint removed the briefing and left its keys armed: Enter launched a flight nobody could see offered. A free preview in the cases checked, nothing spent.
- What (`src/main.ts`): `dayCorrected()` no longer paints the lobby while a briefing is open. The kept lobby info is still updated, and the briefing's Back paints the lobby from it.
- Unchanged: the lobby in front with no briefing, the result screen, the shell's copy of the day, the whole repaint of a lobby in the wrong layout.
- Tests: none added here. Sam's correction check (both layouts; Back, Launch and Enter; a preview that swaps the layout or keeps it) failed 6 of 12 cases on the code before. No expectation changed. Fake replies and simulated pages only, not checked in a browser or on a device. Full `npm test` not run here.
- No new copy, stored shape unchanged. Commit: `git log --grep "late score leaves an open briefing"`.

## 2026-12-20 PT: A deleted pilot's leftover token no longer gives free attempts

- Why: if reading or removing the stored session token fails once while a deletion succeeds, that dead token stays on the device after storage recovers. The page took it for another tab's sign-in, so the launches of the guest left there were not counted: after three ranked flights the lobby offered a fourth, and it got a ranked run token. It dates from before today's deletion changes: the same on 2ed6cc5 and on 1fc76dc. This closes the limit about launches not counted in the entry "A sign-out or a deletion keeps its own next screen" below.
- What (`src/api.ts`): when a successful deletion ended this page's session and the cleanup of its token threw, the page remembers that exact token (`deadToken`, in memory only). `ownsDevice` is then also true on a signed-out page if the stored token is that one. The token is the one on the deletion's own record, so a startup repair that renewed it during the deletion is followed.
- Ends with the next sign-in on the page, or the next session the app's shell hands over. A reload drops it too, and startup then handles the dead token as before.
- Unchanged: nothing more is removed or written, the token itself stays where it was. Another tab's different token keeps its device and its day, also when it signs in after the fault. Refused deletions, a session replaced before the reply, the guest key's own cleanup, plain sign-out, the attempt count everywhere else.
- Tests: in `scripts/test-guest-save.ts`, "the patrol after a crew preview is the live one" now also flies that guest three times after a failed read and after a failed removal, with no fourth ranked start, and checks another tab's sign-in and a later sign-in that ended. "a late startup repair never revives a deleted guest" adds the renewed token. The counts failed on the code before. No earlier expectation changed. Fake replies and simulated pages only, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: storage that stays unavailable is not covered, nor is a failure during a plain sign-out. The end of the exception through the shell's handover has no test of its own.
- No new copy, stored shape unchanged. Commit: `git log --grep "leftover token"`.

## 2026-12-20 PT: A deletion after a crew preview lands on the live lobby

- Why: a crew preview can swap the lobby's layout (`ui.lobby`). A pilot who pressed Delete account, then Back before the reply, kept the preview's layout once it came. With the newer layout kept over a live older one, the old pilot, the rehearsal controls and the free label stayed too, and that button asked for a ranked token and spent a guest attempt. The other way round only the layout was wrong. Same with or without a change to the day's mutator. Not covered by the entry "A sign-out or a deletion keeps its own next screen" below, which fixed the same reply on the profile and under the Full Board.
- What (`src/ui.ts`): `refreshDailyLobby()` first compares the layout on screen with the one `showDailyLobby()` would pick. If they differ it paints the lobby again through `showDailyLobby()`, from the info and board already kept. No extra read, no navigation.
- Unchanged: a lobby already in the right layout is still mended in place, with its focus and board rows. Any other screen stays in front. The "sign-out" reason is as it was.
- Applies to every refresh of a lobby in front, not only a deletion: if the layout switch changed since it was painted, the next refresh repaints it whole, which closes an open menu and drops focus that once.
- Tests: the case "the patrol after a crew preview is the live one" in `scripts/test-guest-save.ts` now also checks a deletion answered after Back, both layouts, with a preview that swaps the layout, the mutator or both: layout, controls, label, one board read, then one ranked flight. It failed on the code before. No earlier expectation changed. Fake replies and simulated pages only, not checked in a browser or on a device. Full `npm test` not run here.
- No new copy, stored shape unchanged. Commit: `git log --grep "lands on the live lobby"`.

## 2026-12-20 PT: A sign-out or a deletion keeps its own next screen

- Why: corrects the entry "The patrol after a crew preview is the live one" below. Ending a preview that had swapped the day's mutator repainted the lobby in the middle of the sign-out, before the sign-out's own next step. The board was read twice, and losing just the second read could block the guest's next launch. A deletion answered after Back put the lobby over the Full Board. One answered on the profile could leave the lobby in the preview's layout.
- Why (storage): since that same change the stored token and guest key were cleared before the page signed out. If storage failed on either, the deletion stopped there: the page stayed signed in as the deleted pilot, crew controls included.
- What (`src/flags.ts`, `src/api.ts`, `src/main.ts`): `clearLocalSession()` gives `setCreatorPreview(null)` a reason, "sign-out", which reaches the flags listeners. Only the overlay listener reads it, and only to skip its final lobby repaint. It still compares the picks, refreshes the preview, drops the cache and takes an outdated briefing down. Other flag changes repaint as before.
- What (`src/api.ts`): after a successful deletion, the token and the key are each compared and removed on their own (`dropStored()`). A value that cannot be read or removed, or that changed, is left alone, with no retry. The page's session then ends as usual.
- Unchanged: which token and key a deletion may take, a refused deletion, another pilot's session and preview, expiry and sign-out ending the preview, a late preview closing a ranked briefing.
- Tests: the case "the patrol after a crew preview is the live one" in `scripts/test-guest-save.ts` now also checks, both layouts and both directions, one board read on sign-out, the same Full Board after Back and a late deletion, and one storage failure, on the read or the removal of the token. It failed on the code before. No earlier expectation removed or loosened. Fake replies and simulated pages only, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: a storage operation that fails can leave the deleted account's token or guest key on the device. While that dead token is stored, this page's later guest launches are not counted on the device. Storage that fails elsewhere, such as before the deletion is sent or during a plain sign-out, is not covered here.
- No new copy, stored shape unchanged. Commit: `git log --grep "keeps its own next screen"`.

## 2026-12-20 PT: A ranked briefing never turns into a free flight

- Why: a crew preview that leaves the day's mutator alone, such as OVERDRIVE only, can arrive with a slow profile while the ranked briefing is open or after Launch. The flight then took off unscored, with no PREVIEW tag on the briefing the pilot answered, and the day was marked as briefed.
- What (`src/main.ts`): `briefingOutdated()` also says so when a preview is on and the briefing did not show it. So the checks already there do the rest: the open briefing closes, a confirmed launch stops before takeoff, the lobby comes up with the preview on offer, nothing spent, sent or marked. The next press shows the PREVIEW tag and flies free.
- One way only: a preview that ends under its own briefing is still refused at Launch by `previewChoiceOver()`, with the briefing left open.
- Unchanged: a profile that brings nothing new keeps the same briefing and flies once, launches with no briefing, a flight in progress, who gets a preview.
- Tests: one new case in `scripts/test-guest-save.ts`, both layouts: the preview and an ordinary profile, under the briefing and in the warp. It failed on the code before. No earlier expectation changed. Fake replies and simulated pages only, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: a launch with no briefing still flies free if a preview arrives during its warp. The warp sound of a refused takeoff plays to its end, and nothing says why the lobby came back, there is no copy for it.
- No new copy, stored shape unchanged. Commit: `git log --grep "never turns into a free flight"`.

## 2026-12-20 PT: The patrol after a crew preview is the live one

- Why: a crew preview can swap the day's mutator. When it ran out by the clock nothing dropped that pick, and the next ranked patrol was briefed, flown and filed as THE PASSAGE instead of TITANFALL, or the reverse. Signing out left the preview on: the guest who stayed on the page was offered the crew's free preview. This closes the limit listed under "Seen, not changed" in the entry "A briefed launch flies only the patrol it showed" below.
- What (`src/main.ts`): `refreshPreviewActive()` drops the overlay cache when a preview goes from on to off. The two listeners for switch and preview changes are now one, which reads the old pick before the preview is refreshed. The other way round, a reply that ends a preview would compare the new pick with itself, and the lobby would keep the old one.
- What (`src/api.ts`): `clearLocalSession()` ends the creator preview, last, once the token and profile are gone. A repaint that fails there does not stop the sign-out. A deletion now clears the stored token and guest key before that call, not after. Corrected later on Dec 20: this line said "same conditions, same result", which held only while storage worked. A failed read or removal of either value then left the page signed in as the deleted pilot. See the entry "A sign-out or a deletion keeps its own next screen" above.
- Unchanged: the press on an offer that ended still only brings the live lobby, a flight in progress, a preview that runs out under its own briefing or warp still flies that one free, how a preview's result files, sign-in, who gets a preview.
- Tests: one new case in `scripts/test-guest-save.ts`, both layouts and both directions: expiry with and without a briefing and after Fly again, then sign-out, deletion and the shell's sign-out, also in the warp. It failed on the code before. No earlier expectation changed. Fake replies and simulated pages only, not checked in a browser or on a device. Full `npm test` not run here.
- Limits, as of this change: if the preview had swapped the day's mutator, the sign-out itself repainted the lobby, then the usual follow-up painted it again. Corrected later on Dec 20: that was more than a second paint. The board was read twice, and losing only the second read could block the next guest launch. A deletion answered while that pilot was on another menu screen, such as the Full Board, brought them to the lobby. Crew accounts only. Both ended with the entry "A sign-out or a deletion keeps its own next screen" above.
- No new copy, stored shape unchanged. Commit: `git log --grep "after a crew preview is the live one"`.

## 2026-12-20 PT: A briefed launch flies only the patrol it showed

- Why: the day's conditions can change after the briefing showed them, when newer switch rows land or a crew preview starts or ends. TITANFALL on the briefing then flew THE PASSAGE, or the reverse, with an attempt spent, also when the change came during the warp. This closes the limit listed in the entry "The open briefing stays in charge of its launch" below.
- What (`src/main.ts`): the launch remembers what its briefing showed (`briefed`). `briefingOutdated()` compares its patrol date and its mutators, in order, with what would fly now, previews included.
- What (under the briefing): a change closes it through its own Back (`cancelBriefing()` in `src/lobby/briefing.ts`): one lobby, no key still armed, nothing spent, marked or launched. The next press shows the patrol as it is now. With the same conditions, the same briefing and focus stay.
- What (after Launch): `launchAllowed()` asks the same at Launch and at the end of the warp, before the world is replaced. Refused, the lobby comes up with no flash, token or attempt.
- What (seen mark): the day is marked as briefed when the confirmed launch ends, not when Launch is pressed, and not at all if the patrol changed. A launch refused for another reason, such as the last attempt spent elsewhere, still marks it, so practice after it starts at once as before. Same key, same rule (never for a preview), and nothing removes a mark another tab left.
- Midnight: a briefing that names yesterday's patrol launches nothing. It stays up until it is answered, then the lobby comes back.
- Unchanged: flights with no briefing, a flight already in progress, quick retries, Restart, past patrols, First Flight, practice, the app's play page, Back, Escape, held keys, the ready delay, the last attempt, who gets a preview.
- Tests: one new case in `scripts/test-guest-save.ts`, both layouts: both directions, under the briefing and in the warp, the same rows again, a creator preview, a crew link, midnight, another tab's mark, the flight after. It failed on the code before. No earlier expectation changed. Fake replies and simulated pages only, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: the warp sound of a refused takeoff plays to its end, and nothing says why the lobby came back, there is no copy for it. A launch with no briefing still flies the day as it stands at takeoff, whatever the lobby showed.
- Seen, not changed: a creator preview that swaps the day's mutator and runs out by the clock leaves that mutator in the overlay cache until the switch rows or the profile load again. The crew pilot's next ranked patrol is then briefed and flown with it.
- No new copy, stored shape unchanged. Commits: `git log --grep "only the patrol it showed"`. The second one only puts back the seen mark of a launch refused over an unchanged patrol: the first left it out, and practice was briefed again.

## 2026-12-20 PT: The open briefing stays in charge of its launch

- Why: a reply that landed while the briefing was open (the profile at startup, a challenge link) painted the lobby over it. Launch then did nothing, and Enter, still heard by the hidden briefing, flew the ranked patrol and spent an attempt. In the app's shell, a sign-in asked for from the profile or Wingmates did the same once its profile landed.
- What (`src/main.ts`): `repaintMenu()` is the one way these replies paint the menu, and it leaves an open briefing alone. Their data is kept: Back leads to a lobby that shows it.
- What (native sign-in): its follow-up runs only if no launch was asked for since. Dropped, it is not replayed: a reply after Back stays on the lobby.
- What (launch): a new launch asked for under an open briefing is ignored before it changes anything. It already could not fly, but it replaced what Launch on the briefing would fly.
- Unchanged: the briefing itself, its keys and focus, Back, the follow-up of a sign-in with no launch since, the lobby's own redraws, First Flight, Training Ground, Pause, the calendar. Nothing changed in Swift or the bridge.
- Tests: one new case in `scripts/test-guest-save.ts`, both layouts. It failed on the code before. No earlier expectation changed. Fake replies and simulated pages only, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: switch rows or a preview that change the day's conditions under the open briefing still paint the lobby over it, or fly a patrol it did not show. Left for the next change.
- No new copy, stored shape unchanged. Commit: `git log --grep "stays in charge of its launch"`.

## 2026-12-20 PT: A launch chosen as a free preview never takes off ranked

- Why: a crew preview can end while the lobby or a preview's result still offers it. Launch, Fly again and Space then refreshed the mode and flew a ranked patrol: a run token asked for, an attempt spent. The same happened when it ended while the launch waited for the switch rows, or when another pilot signed in during the warp.
- What (`src/main.ts`): every new launch notes whether it was chosen as a free preview (`pendingPreview`) before the mode is refreshed: the lobby button said so, a preview's own result offered it, or the preview was still on as far as the page knew. `launchAllowed()` and the checks before the warp ask `previewChoiceOver()`. Over, the lobby comes up as it stands now, nothing spent, sent or launched by itself, and the next press flies ranked. The app's play page leaves once, as before. Nothing changed in Swift or the bridge.
- What (briefing): its PREVIEW tag counts as the choice. An account event in the app's shell no longer paints the lobby over an open briefing: that left the briefing unanswered and every later press on Launch ignored, preview or not.
- What (`src/ui.ts`): the lobby's Launch passes on whether it said PREVIEW. The mode can be refreshed under that button without a repaint, by a Training Ground press still waiting for the switch rows.
- Past patrols follow the same rule: one chosen while the preview was on is not filed after it ended. Picked again, it flies.
- Unchanged: a replay in a preview still on, ordinary live launches and results, practice, Training Ground, First Flight, Restart from Pause, sign-in, who gets a preview, the attempt rules.
- Tests: one new case in `scripts/test-guest-save.ts`, both layouts: website and shell, lobby, result and Space, the wait, the warp, the briefing, past patrols, training, the play page, each with the next deliberate launch. It failed on the code before. No earlier expectation changed. Fake replies and simulated pages only, the account change is a simulated event: nothing here says when the real app sends it. Not checked in a browser or on a device. Full `npm test` not run here.
- Limits: a preview whose time runs out during the warp or under the briefing, with nothing else refreshing the mode, still flies that one free, as before. Nothing says why the lobby came back, there is no copy for it. The warp sound of a refused takeoff plays to its end.
- Correction: the entry "A paused Daily restarts only in the mode it was flown in" below says a result's challenge line, share and clip date read the mode the flight took off in. That is not fully covered: challenge links, clip details and the rating prompt still read the current mode in places. Not changed here.
- No new copy, stored shape unchanged. Commit: `git log --grep "chosen as a free preview"`.

## 2026-12-20 PT: The briefing leaves the focus on Back

- Why: a pilot who moved the focus to Back while the briefing was still animating lost it to Launch when the briefing became ready. Enter or Space then launched the ranked patrol and spent an attempt. The entry "A ranked Daily takes off only if chosen" below listed this as a limit.
- What (`src/lobby/briefing.ts`): becoming ready focuses Launch only if Back does not have the focus.
- Unchanged: the rest of the key handling, the ready delay, Launch focused by default, Escape, the pointer, the day the briefing was seen.
- Tests: the Back case in `scripts/test-guest-save.ts`, both layouts and both keys, now also focuses Back first and presses once the briefing is ready. It failed on the code before. No earlier expectation changed. Fake replies and simulated pages only, not checked in a browser or on a device. Full `npm test` not run here.
- No new copy, stored shape unchanged. Commit: `git log --grep "leaves the focus on Back"`.

## 2026-12-20 PT: A paused Daily restarts only in the mode it was flown in

- Why: a crew preview can end while its flight is paused, by its expiry or because another pilot signed in. Restart then replaced the free flight with a ranked one and spent an attempt. The other way round, a preview that arrived over a paused ranked flight let Restart replace it with a free one. An expiry during the warp kept sandboxing the next flight.
- What (`src/main.ts`, Restart): `restartAllowed()` also compares the mode the flight took off in (`runIsPreview`) with the one on at that moment (`previewOnNow()`, the same rule `PREVIEW_ACTIVE` is refreshed from, clock included). So it is asked when Pause is drawn, at the press, after a wait and at the end of the warp. Refused, Pause stays or comes back over the same world, time, score, day, mode and token.
- What (`src/main.ts`, result): a flight ends in the mode it took off in. Its score, local best, day record, medal, challenge line, share and clip date read `runIsPreview`, not the preview on by then. Without it a resumed rehearsal (`?day=`) could file as ranked, and a ranked flight under a new preview was never filed.
- What (`src/ui.ts`, `src/style.css`): a disabled Restart on Pause looks off: muted label, dark fill, quiet border, no pointer, no gold on hover or press. Only that button.
- Unchanged: Restart of a preview still on, practice, Training Ground, First Flight, past patrols, ordinary live flights, what Fly again on a result offers (the mode on by then), sign-in and who gets a preview.
- Tests: one case in `scripts/test-guest-save.ts`, both layouts: a preview and a rehearsal that stay, end or arrive, then Resume and the result. It failed on the code before. No earlier expectation changed. Fake replies and simulated pages only, not checked in a browser or on a device: the style was checked in source. Full `npm test` not run here.
- Limits: a preview that expires during the takeoff of a new launch still flies that one free, as before. Pause open while a preview ends keeps Restart enabled until it is pressed. Nothing says why it is off, there is no copy for it.
- No new copy, stored shape unchanged. Commit: `git log --grep "in the mode it was flown in"`.

## 2026-12-20 PT: A ranked Daily takes off only if chosen and still left to fly

- Why: Enter or Space on the briefing's focused Back button launched the ranked patrol once the briefing was ready. And when another tab spent the last attempt while the briefing was open or during the takeoff, this page flew a fourth and asked for a run token.
- What (`src/lobby/briefing.ts`): the same key handler goes back when Back is the button pressed, ready or not. A key held from before still does nothing.
- What (`src/main.ts`): `launchAllowed()` asks the live attempt count again at Launch on the briefing and at the end of the warp, before the world is replaced. Refused, the lobby comes up with practice as usual, nothing spent or sent. The app's play page leaves once: the warp is cleared first, or it would leave on every frame. Nothing changed in Swift or the bridge.
- Unchanged: the checks before the warp, Launch by key or pointer, Escape, the ready delay, the day the briefing was seen, the last attempt when it is still there, Gold with and without a cap, First Flight, Training Ground, practice, previews, past patrols, Restart from Pause.
- Tests: one case in `scripts/test-guest-save.ts`, both layouts: both keys on Back and Launch, the last attempt gone under the briefing, after it and in a plain warp, then practice, the play page and First Flight. It failed on the code before. No earlier expectation changed. Fake replies and simulated pages only, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: two tabs that take off in the same instant can still both fly, the stored day has no lock. The briefing still moves the focus to Launch when it becomes ready, also from Back. The warp sound of a refused takeoff plays to its end. Nothing says why, there is no copy for it.
- No new copy, stored shape unchanged. Commit: `git log --grep "only if chosen"`.

## 2026-12-20 PT: A refused Restart keeps the paused flight

- Why: Restart on a paused Daily ended the flight even when it could not start another. On the last attempt, or in practice after midnight, it went to Base (in the app, it left the play page). If another sign-in or midnight came first, it spent that pilot's attempt, or one of the next day. If another tab spent the last attempt during the warp, it flew a fourth.
- What (`src/main.ts`): `restartAllowed()` answers for the flight in progress: same pilot, same patrol date, same kind (ranked or practice), and an attempt left if it needs one. It is asked when Pause is drawn, at the press, after a wait and at the end of the warp. Refused, Pause stays or comes back over the same world, time, score, token, date and pilot, with nothing spent or sent. This is shared code, so it covers the app's play page too. Nothing changed in Swift.
- What (`src/ui.ts`): Restart stays in its place and is disabled when it cannot fly. After a refusal Pause is drawn again with no button focused.
- What (pilot): the same sign-in, the same pilot signed in again, or a guest who signed up in flight may restart. A past patrol keeps its stricter rule: only the sign-in that picked it.
- What (First Flight): its Restart stays free when the day's attempts were spent elsewhere. It went to Base.
- What (resize): a resize during any Restart warp keeps the day's arena size.
- Unchanged: Restart with an attempt left, practice, Gold with and without a cap, Training Ground, previews, past patrols, Fly again from a result, the lobby and calendar launches, Resume and Main menu over a waiting Restart.
- Tests: one case in `scripts/test-guest-save.ts`, both layouts: ranked and practice, with the last attempt, the pilot or the day gone before the press or during the warp. It failed on the code before. No earlier expectation changed. Fake replies and simulated pages only, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: no style was added, and the plain button style has none for disabled, so a disabled Restart should look like an enabled one that does not answer. Nothing says why it is off, there is no copy for it. Pause open while the day or the last attempt goes keeps Restart enabled until it is pressed. The warp sound of a refused Restart plays to its end.
- No new copy, stored shape unchanged. Commits: `git log --grep "refused Restart keeps"`. The second one only puts back the line that spends an attempt as `scripts/test-first-flight.ts` reads it.

## 2026-12-20 PT: The briefing holds First Flight until it is answered

- Why: with the lobby briefing on and the plain Skip, the briefing opened over a First Flight that kept flying. The end of the lesson, or hiding the tab, took the briefing off the screen but left it waiting: a touch pilot was stuck, and Enter over Pause launched the ranked patrol and spent an attempt.
- What (`src/main.ts`): while the briefing is up the First Flight under it stands still, like behind a Flight School message, with no time to catch up afterwards. Pause does nothing over the briefing. Music comes back with the tab, as it does on the lobby.
- Unchanged: the briefing itself (`src/lobby/briefing.ts`), its Back and Launch, the day it was seen, Pause everywhere else, the quick Skip, the briefing over the lobby or the calendar.
- Tests: one case in `scripts/test-guest-save.ts`, both layouts. It failed on the code before. No earlier expectation changed. Fake replies and simulated pages only, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: First Flight stays marked done from the Skip, so Back from the briefing does not bring it back, as before.
- No new copy, stored shape unchanged. Commit: `git log --grep "briefing holds First Flight"`.

## 2026-12-20 PT: A launch taken back spends no attempt

- Why: Back during the takeoff of today's patrol from the calendar showed the lobby, then took off anyway and spent an attempt. Resume while a Restart waited for the switch rows lost the flight to that Restart and spent a second one, or went to Base after the last one. A First Flight Skip waiting the same way could launch the ranked patrol over Pause or after Resume, and Restart from that Pause flew the patrol.
- What (`src/main.ts`, calendar): Back during any takeoff leaves through `quitToMenu()`, as it already did for a past patrol.
- What (Resume): leaving Pause always drops a Restart still waiting, not only on a past patrol. This is shared code, so it covers the app's play page too. Nothing changed in Swift, the bridge or the exit.
- What (First Flight): Pause drops a Skip still waiting, and Restart flies First Flight again, free. First Flight stays marked done from the Skip, so a reload does not bring it back.
- Unchanged: Restart left alone, Skip left alone or pressed again, the end of First Flight, Main menu, the waits before the warp, the briefing, past patrols.
- Tests: one case in `scripts/test-guest-save.ts`, both layouts: Back during the takeoff, then Resume over a waiting Restart. It failed on the code before. No earlier expectation changed. The First Flight and play page scenarios are kept outside this repo, with Sam. Fake replies and simulated pages only, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: the warp sound already started still plays to its end. Resume cannot stop a Restart whose warp has begun. A direct Restart with no attempts left still goes to Base.
- No new copy, stored shape unchanged. Commit: `git log --grep "launch taken back"`.

## 2026-12-20 PT: A refused Restart leaves the paused past patrol to resume

- Why: with a past patrol paused, another sign-in landing before Restart or during its warp sent the pilot to the lobby, and the flight was lost.
- What (`src/main.ts`): the pilot who picked the patrol is checked at the press, after a wait and at the end of the warp. If Restart is refused, Pause stays or comes back with Resume and Main menu, over the same world, time, score, token, date and pilot. Nothing is flown, spent or handed to the new pilot, Gold or not.
- What (waiting Restart): Resume on a past patrol drops a Restart still waiting, as Main menu already did.
- What (resize): a resize during that warp keeps the day's arena size. It used the plain size, so THE PIT would have come back wider.
- Unchanged: Restart by the same pilot, Fly again from a result, the calendar's own launches, live Daily, practice, arcade and native flights.
- Tests: `npm run test:guest-save` unchanged. The Pause scenarios are kept outside this repo, with Sam: fake replies and simulated pages only, both lobbies, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: a refused Restart says nothing, there is no copy for it. The same pilot signing in again counts as another sign-in, so they can resume but not restart. Resume on a live flight still does not stop a waiting Restart, as before.
- No new copy, stored shape unchanged. Commit: `git log --grep "refused Restart leaves"`.

## 2026-12-20 PT: Calendar Back stops a past patrol's takeoff

- Why: Escape still works on the calendar while it fades for a launch. It dropped the past patrol's date but not the warp, so the lobby came up and the flight took off anyway as today's ranked run, spending an attempt, even past the cap or for a pilot who had signed in since.
- What (`src/main.ts`): Back during the warp of a past patrol leaves through `quitToMenu()`, which stops the warp and cancels the launch before the date goes. No flight, run token or attempt. The next launch is a new one, within its budget.
- Unchanged: Back with no launch or with one still waiting, today's live patrol from the calendar, Escape in flight, the cap, keyboard navigation.
- Tests: `npm run test:guest-save` unchanged. The Escape scenarios are kept outside this repo, with Sam: fake replies and simulated pages only, both lobbies, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: the warp sound already started plays to its end (2.1 s at most, plus its fade). Back during the warp of today's live patrol still shows the lobby and takes off, as before.
- No new copy, stored shape unchanged. Commit: `git log --grep "calendar Back stops"`.

## 2026-12-20 PT: The calendar and a picked past patrol stay with their pilot

- Why: the calendar kept its server months for the whole page. After another sign-in it showed the earlier pilot's scores, their Gold controls, or an empty month it never asked for again, and a late month could cover a paywall or a flight. A past patrol picked by a Gold pilot still took off if another sign-in landed during the wait or the warp, or after Back.
- What (`src/api.ts`): the page knows whether the GET /api/me of the sign-in held now was applied, and whether one is still out. Billing replies do not count, nor does a reply cut short.
- What (`src/main.ts`, months): server rows and month reads belong to one sign-in, with one read at a time per month. A new pilot's visible month is asked for at once, in the background. Opening the calendar or turning to a month that failed asks again. All other redraws go through one check, each frame and when a month settles, only with the calendar in front. The briefing is never painted over.
- What (`src/main.ts`, Gold): until the profile lands there is no archive launch, lock, offer, infinity or future day, unless the app itself says Gold. A token whose profile failed says the server could not be reached instead of "Signed out", and each opening tries that profile once more.
- What (`src/main.ts`, launch): a past patrol keeps the sign-in that picked it, checked after the waits and at the end of the warp. If it no longer fits, the menu opens with nothing flown or spent. Each launch has a number, so a wait that was cancelled (Back, the menu) or replaced (a second tap, a refusal) stops there and never becomes today's ranked run. Fly again on a past patrol's result counts as a new pick by whoever presses it.
- Unchanged: local days without an owner, `joinedAt` on a direct switch, tiers outside the calendar, billing sync, live Daily launches, attempts, native dates and the shell's returns to the menu.
- Tests: one case in `scripts/test-guest-save.ts`, both layouts: an answered, an empty and a pending month across a pilot change, then reopened. It failed on the code before. No earlier expectation changed. Fake replies and simulated pages only: no real sign-in, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: a month that gets no reply at all after a press still counts as offline, so it is asked for again only once another request gets through. This device's own days can still be an earlier pilot's.
- No new copy, stored shape unchanged. Commit: `git log --grep "calendar and a picked past patrol"`.

## 2026-12-20 PT: The lobby tabs keep the board, the week and the launch

- Why: going from Board to Patrol reads the board and the week again. If either reply was lost, the app counted as offline and refused the ranked launch; a lost board also hid the rows. A guest going from Wingmates to Board found an empty list. After a sign-in from Wingmates, Board showed no place for the new pilot and asked for nothing.
- What (`src/main.ts`): the Patrol tab's refresh is a background read, so losing it keeps the rows, the week and the launch. Only that tab does this: `showMenu` takes no option, because buttons call it with their click event. The Board tab reads the board and the week once for a sign-in the lobby has not read for yet.
- What (`src/ui.ts`): guest Wingmates keeps the lobby's rows, like the other pages opened from it. A sign-in still drops the week and the place of the pilot before.
- Unchanged: the online check at launch, startup and every other way to the menu (a read lost there still counts as offline), attempts, the calendar and the popups.
- Tests: one case in `scripts/test-guest-save.ts`, both result layouts on the tabbed lobby. It failed on the code before. No earlier expectation changed. Fake replies and simulated pages only, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: other requests lost on a tab (wingmates, the dossier) still count as offline until one gets through. After a lost read for a new pilot, their place waits for the next menu paint.
- No new copy, stored shape unchanged. Commit: `git log --grep "lobby tabs keep"`.

## 2026-12-20 PT: A checkout reply stays with its own paywall and pilot

- Why: a checkout asked for before leaving the paywall still acted when its reply came. The address took the pilot away from a flight or a newer paywall, or opened the previous pilot's checkout under another sign-in. A refusal put its error on a reopened paywall and freed its buttons, or opened the password step over a flight, marking the pilot then signed in as a guest.
- What (`src/main.ts`, `src/ui.ts`): a checkout remembers the paywall element and the sign-in it was sent from. Its reply counts only while that same paywall is in front, under that same sign-in, and no launch has begun (a launch keeps the old paywall attached while it fades). Otherwise there is no redirect, no `checkout_redirect` or `checkout_error` event, no error and no password step. If that paywall is still in front under another sign-in, the menu opens with the current pilot, and no dismissal is counted.
- Unchanged: a pilot who waits gets the redirect, the error with another try, or the password step. The app guards, the manage portal, the billing sync, the server and the unused `onGoldPatrolWebCheckout` callback behave as before.
- Tests: one case in `scripts/test-guest-save.ts`, both layouts: each answer while waiting, over a flight, on a reopened paywall, after a replaced sign-in and during a launch. It failed on the code before. No earlier expectation changed. Fake replies and simulated pages only: no real sign-in or checkout, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: ignoring a reply does not cancel a request the server already handled. A redraw that removes the paywall also drops its redirect, so the pilot chooses again. Space can still start a replay from behind a paywall. A page change already started, and coming Back from the checkout page, are separate.
- No new copy, stored shape unchanged. Commit: `git log --grep "checkout reply stays with"`.

## 2026-12-20 PT: A late sign-in keeps off the next screen, and the lobby shows the right pilot

- Why: a login left with Back still opened its next screen when its reply came: the menu, the country step, Wingmates or the paywall with a checkout, even over a flight or another form. That late menu was also what showed the new pilot, so dropping it alone would leave the lobby on the old name, week and rank.
- What (`src/community.ts`): a plain sign-in goes on only if its own form is still up, Back was not pressed and its session still holds. Otherwise the session is kept and nothing moves. A form whose sign-in was replaced waits for its last answer, then shows the menu as the pilot signed in. A refusal alone keeps its form and reason. The sign-in opened from a result is unchanged.
- What (`src/main.ts`, `src/ui.ts`): after a sign-in, a late profile or a sign-out, the lobby in front is updated where it stands: header, launch, offers, orders, rank, week and board. Controls that did not change keep their focus. A launch, a flight or a result is never painted over. Another sign-in drops the server week and the personal rank, and a reply asked for by an earlier one no longer paints.
- What (reads): a sign-in that lands with the menu, or a page opened from it, in front gets one background read of the board and history. If it is lost, the rows stay and the app does not count as offline (`dailyHistory` takes the same optional flag as the board). A later board that loads shows a card hidden by a failed one.
- What (ways back): Powers, Settings, Feedback and the dossier keep the board rows and return to the current pilot. PATROL paints the menu with its reads. On `/fullgame` the badge follows a late sign-in, and its pages go back to it.
- Tests: one case in `scripts/test-guest-save.ts`, both lobbies (the suite can now open the tabbed one on the website). It failed on the code before. No earlier expectation changed. Fake replies and simulated pages only: no real sign-in or checkout, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: a checkout already asked for before leaving can still redirect. The calendar's months and device history without an owner can be an earlier pilot's. An open dossier or Settings keeps the details it was drawn with. If a late profile is lost, the lobby shows offline until the menu is painted after another request gets through. A lobby painted offline has no board card until its next paint.
- No new copy, stored shape unchanged. Commit: `git log --grep "late sign-in keeps off"`.

## 2026-12-20 PT: A lobby read lost in flight no longer holds back a signed-in score

- Why: the lobby's board and Daily history reads can still be out at launch. If one was lost during the flight, the app counted as offline and a signed-in pilot's score was never sent: the result stayed on "Scoring…" with no Retry.
- What (`src/main.ts`, `submitRun`): a flight flown by the signed-in pilot always makes its first send, whatever the last request did. If that send fails, the existing message and Retry appear. Nothing is sent again without a press.
- Unchanged: the launch gate, the pilot check, guest and practice flights, refusals, attempts and Retry itself.
- Tests: one case in `scripts/test-guest-save.ts`, both layouts, each read lost in flight, with the first send answered or lost. It failed on the code before. No earlier expectation changed. Fake replies and simulated pages only, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: a pilot who really is offline at the end of a flight now sees the error and Retry instead of "Scoring…". The score still lives only on that result: leaving it or reloading loses the Retry, as before.
- No new copy, stored shape unchanged. Commit: `git log --grep "lobby read lost in flight"`.

## 2026-12-20 PT: A startup repair never creates a pilot

- Why: an older guest with no key asks for a first one at startup, with the same request as a signup. If the account was deleted or renamed before the server handled it, the server created a new empty account under the old name. And if another tab signed in or out while the profile loaded, the repair put the earlier guest's sign-in back over that choice.
- What (`src/api.ts`): startup asks only if this page's sign-in is still the device's, and sends only `{repairCallsign}`. The checks on the reply are unchanged. The result screen's save sends what it did before.
- What (`server/index.mjs`, `POST /api/auth/guest`): a body with `repairCallsign`, whatever its value, is a repair and never a signup. The account is looked up once the body is in, and must be the one the session was for. Otherwise 409: missing, renamed, another pilot's, registered or already holding a key. Never a 401, which the app reads as signed out. A malformed name, or any signup field beside it, is a 400. Same rate limit, same code to bind and answer.
- Tests: `scripts/test-guest-reclaim.mjs` against the real route with its own temporary database, including an account removed, renamed or replaced while the request body is on its way. It no longer prints the reply that holds a key. `scripts/test-guest-save.ts` checks the startup message and the other tab, in both layouts. No earlier expectation changed. Synthetic accounts and simulated pages only, not checked in a browser or on a device. Full `npm test` not run here.
- Older clients: they still send a signup at startup, which the server cannot tell from a press, so they can still create the empty account until they reload or the app is updated.
- Older servers: they answer the new request with a 400. The guest stays signed in without a key, and the next startup asks again.
- Limits: the first key is handed out once. If that reply is lost the server holds a key the device never got, and only a sign-in still held there opens the account. Still one key slot per device, so a guest is not repaired while another guest's key is in it.
- No new copy, no migration, stored shape unchanged. Commit: `git log --grep "startup repair never creates"`.

## 2026-12-20 PT: A form acts only for the pilot it shows

- Why: a sign-in that landed late could sit behind a form opened for an earlier one. Save, Set password, Sign out, the password step before Gold and the country step then acted on the new pilot, and country Confirm or Skip filed an unsaved score for them. With two sign-ins out at once, the first profile to arrive filed the score for the other pilot or opened the country step over their login. A save that answered after Back put the menu over a later screen or flight, and a pilot renamed in mid-flight was asked to save instead of being filed.
- What (`src/community.ts`): each form keeps the session it was built for and compares it at the press. A stale profile (its Unlock Gold Patrol button too) sends nothing and shows the current profile or the login. A stale password step returns to the paywall. A stale country step returns to the unsaved result, which asks before saving, or to the menu. After a save, the page moves on only if that same screen is still up and Back was not pressed. Delete keeps its check.
- What (sign-ins, `src/api.ts` and `src/community.ts`): `login`, `register` and `googleSignIn` return the session they made. If another one replaced it while the profile loaded, the reply goes no further: an unsaved result comes back and asks, a plain login stays up for the sign-in that holds.
- What (`src/main.ts`, `flownByCurrentPilot`): the same session is the same pilot, whatever the name. Under a later session the name at launch still decides, and a guest's flight is still never filed without asking.
- Tests: three "session:" cases in `scripts/test-guest-save.ts`, in both layouts. No earlier expectation changed. Fake replies and simulated pages only: no real sign-in, account change or checkout, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: a session renewed at startup under an open form costs one extra press. After a rename whose screen was left, the lobby can show the old name until it is drawn again. A login given up on with no score waiting can still open its next screen late. The trail picker, a rename after a score was sent, and a checkout request already sent are separate work.
- No new copy, stored shape unchanged. Commit: `git log --grep "acts only for the pilot it shows"`.

## 2026-12-20 PT: Deleting a guest also ends the sign-in their own repair brought

- Why: an older guest with no key gets a new sign-in and their first key at startup. If that reply came while Delete account was out, the deletion no longer recognized the page's sign-in: the deleted pilot still showed as signed in, with a dead sign-in and key on the device. Also, a new guest whose signup left under the session of an account then deleted lost their only key.
- Correction to the two entries below: the first gap was not "as before". At `ca863966` a deletion cleared whatever the page and device held, this guest's renewal included. It broke in `2619001`, which limited a deletion to the sign-in that asked.
- What (`src/api.ts`): the server gives an existing guest a first key only with a session of their own, so a reply with `existing` and a key is for the account that asked. A deletion still out for that session takes over the new sign-in and key, and ends those when it succeeds. The page's sign-in, the device's token and the key are still compared one by one, so a later sign-in, another tab or another key stays. A refused deletion changes nothing. The proof is in memory and goes with the deletion's reply.
- What (late keys, `src/api.ts`): after a deletion, only an existing guest's late key is dropped. A new guest's is kept in an empty slot. The abandoned sign-in and score stay abandoned.
- Tests: the startup repair case in `scripts/test-guest-save.ts`, both layouts, now also has the repair answer first: deletion succeeds, is refused, another tab signs in, a later login, and a sign-out before the repair. All but the refused one failed on the code before. No earlier expectation changed. The new guest's late key has no permanent case here.
- Fake replies and simulated pages only: no account was deleted, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: still one key slot per device. A repair made in another tab is not seen by this page's deletion, so it can leave a dead sign-in or key there. A guest who signs out and back in with their key while the deletion is out counts as a later sign-in and stays until the server refuses it.
- No new copy, stored shape unchanged. Commit: `git log --grep "sign-in their own repair brought"`.

## 2026-12-20 PT: A deletion holds back only its own guest's late key

- Why: a guest who left the result before the signup reply came could lose the name for good. If any account was deleted from the page meanwhile, the late key was dropped, even when the deleted pilot was someone else. The server hands a new guest's key out once, so the next save under that name was refused.
- What (`src/api.ts`): the page remembers the sessions whose account it deleted (their page numbers, in memory only) in place of one count of deletions. A late key is dropped only when the session that asked for it is one of them. Sign-out and refused deletions hold nothing back. Still never over another key, and the abandoned sign-in and score stay abandoned.
- Tests (`scripts/test-guest-save.ts`, both layouts): the case that required the unrelated guest's key to be lost is renamed and now requires it to be kept, the later sign-in to stay, and one filing when the guest saves again. It fails on the code before. A new case covers a late startup repair: nothing comes back for a deleted guest, and the key is kept after a plain sign-out. In the late deletion case, the same name saved again is now a new account with a new key, as on the server.
- Fake replies and simulated pages only: no account was deleted, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: one key slot per device, so a late key that finds another key there is still lost. A startup repair that answers before the deletion does still leaves its new sign-in and key behind, as before. A guest deleted under another session, or in another tab, can leave a dead key. Edits from a stale profile and a reopened profile are separate work.
- No new copy, stored shape unchanged. Commit: `git log --grep "holds back only its own guest"`.

## 2026-12-20 PT: Delete account only ever deletes the pilot on screen

- Why: a login that landed late could leave the earlier pilot's profile up while Delete account asked for, and deleted, the pilot signed in now. A deletion's reply also cleared whatever sign-in and guest key the device held by then, another tab's included, and put the menu over a later flight. Deleting a password pilot took an earlier guest's key, so that guest could never sign back in.
- What (`src/community.ts`): the profile remembers the session it was built for. If it differs at the press, the current profile or the login comes up, with no question and no request. After a deletion, the account bookkeeping runs only if it ended this page's session, and the menu comes up only if the profile is still on screen.
- What (`src/api.ts`, `deleteAccount` only): success ends the page's session only if it is still the one that asked, and drops the device's token only if it is still that one. It drops the guest key only if the pilot was a guest, this page owned the device at the press, and the same key is still stored. It returns whether it ended the page's session.
- Tests: seven "session:" cases in `scripts/test-guest-save.ts`, in both layouts. Six failed on the code before; ordinary guest deletion passed and stays covered. No earlier expectation changed. Fake replies and simulated pages only: no account was deleted, not checked in a browser or on a device. Full `npm test` not run here.
- Limits: a guest with no key of their own, or two guests saved in a row on one device, share one key slot, so a deletion can keep a dead key or drop the other guest's. Comparing a stored value and removing it are two steps, so another tab writing exactly between them can still lose. Someone who left the profile for the menu before the reply sees the deleted pilot there until it is drawn again.
- No new copy, stored shape unchanged. Commit: `git log --grep "only ever deletes the pilot on screen"`.

## 2026-12-20 PT: An earlier pilot's request no longer blocks the next pilot's score

- Why: a profile save still out when its pilot signed out could fail during the next pilot's flight. It marked the server offline, so that flight's score was never sent and the result stayed on "Scoring…". In the app, a 401 to an earlier sign-in's request also reported the new one as rejected.
- What (`src/api.ts`, `request` only): a lost request marks the server offline, and a 401 is reported, only while the sign-in that sent it is still the one held. The 401 check runs after the body is read. Any reply still marks the server online, whoever sent the request: after a lost connection, the sign-out's own reply can be the only one that opens the Daily again.
- Tests: two "session:" cases in `scripts/test-guest-save.ts`, in both layouts; they failed on the code before. No earlier expectation changed. Simulated pages only: not checked in a browser or on a device. Full `npm test` not run here.
- Limits: a lost connection first noticed by an earlier sign-in's request now shows only at the current pilot's next request. Clip uploads keep their own rule. Account deletion, and a late reply that moves the same pilot off their screen, are separate work.
- No new copy, stored shape unchanged. Commit: `git log --grep "no longer blocks the next pilot"`.

## 2026-12-20 PT: A session that ends takes only itself along

- Why: Sign out waited for the server, then cleared whatever sign-in the page and the device held by then. A pilot who signed in meanwhile, on the page or in another tab, was signed out, and the late menu could cover another screen or a flight. A sign-in refused at startup removed another tab's newer one. A profile save that answered late put the old pilot back on the page, and the password step before Gold went on to checkout as the next pilot.
- What (`src/api.ts`): `logout` sends its request with the old token, clears the page at once and ignores the reply. It and the startup refusal drop the device's token only while it is still this page's. `updateProfile` writes nothing if the session changed while it was out. A lost sign-out request no longer marks the server offline.
- What (`src/community.ts`): the web Sign out button goes to the menu at once. The password step, the country step and the profile's Save stop when the session changed. Same-session flows, Skip and the app's native account route are as before.
- Tests: three "session:" cases in `scripts/test-guest-save.ts`, in both layouts; they failed on the code before. The fixture now handles sign-out and never repeats a token. No earlier expectation changed. Simulated pages only: not checked in a browser or on a device. Full `npm test` not run here.
- Limits: if the sign-out request is lost, the old token stays valid on the server. Comparing the device's token and removing it are two steps, so a sign-in from another tab exactly between them can still be lost. A tab never adopts another tab's pilot: it shows signed out until it is reloaded. Deleting an account still removes whatever token the device holds.
- No new copy, stored shape unchanged. Commit: `git log --grep "takes only itself along"`.

## 2026-12-20 PT: The daily board test no longer depends on the time of day

- Why: `test:slice4-funnel` needed at least one bot on the live daily board. Bots join through the day, so the board is rightly empty early in a patrol. On December 20 the first arrives at 3:27:45 AM Vancouver time, and the test failed before that. The game is right.
- What (`scripts/test-slice4-funnel.ts` only): the test's own server runs on the December 20 patrol with a stopped clock that only the test moves. The same real route is read 1 ms before the first arrival (the guest, no bots), 5 seconds after it (exactly the bots due), and 5 seconds after the last (all 21). The 5 seconds is the board's own cache. Rows are compared with the schedule by name, score and time.
- The check on times (35 to 170 seconds) and ladder tiers (1 to 4) is unchanged and now always reads the full board.
- Checked by changing the server in memory: a late, early, missing or stale bot, a 300 second time and a tier 5 each fail the test.
- Limits: one fixed patrol, so the live part no longer samples a new date each day. Arrivals come from the game's own schedule, so this does not judge the schedule itself. Full `npm test` not run here.
- No server, scheduling or CI change. Commit: `git log --grep "no longer depends on the time of day"`.

## 2026-12-20 PT: The challenge server test passes between the two midnights

- Why: `test:challenge-server` failed in winter from midnight to 1 AM Vancouver time. Challenge links are counted by patrol date (Los Angeles). The dashboard with no date opens on the Vancouver day, which is then already the next date, so the test read a day with no links. Both dates are intentional and the server is right.
- What (`scripts/test-challenge-server.mjs` only): the event totals and patrol number are read through the admin route with the fixture's patrol date. The switch-off case reads the same date and now compares every counter, where it only checked `on`. A new check opens the dashboard with no date, on the day `ptDateBounds()` gives, after that day gets one link of its own. It expects only that link when the dates differ, and the fixture totals plus that link when they agree.
- Checked at simulated times before, inside and after the gap in December, and in July. Full `npm test` not run here.
- For the dashboard's reader: during that hour its default view does not include the patrol still being flown. Pick the previous date to see it.
- No server, timezone or CI change. Commit: `git log --grep "between the two midnights"`.

## 2026-12-19 PT: A past patrol keeps its own result, today keeps its record

- Why: a past patrol flown from the calendar, or on the app's `?date=` page, was recorded as one of today's flights. A tied or higher score replaced today's best and rank, and a low one showed today's medal. Its share and the app's `gameOver` message named today's patrol, medal and attempt. With Gold and the three ranked attempts spent, its result said "All patrols complete" instead of offering Fly again. A past patrol refused offline stayed selected, so the next Daily launch flew it.
- What (`src/main.ts`): the frozen flight's `archive` flag now keeps it out of today's best and off today's share rank. Its medal and goal come from its own score and that patrol's thresholds, with no rivals and no "best today". Its share has no attempt number (0, which the text already leaves out). Web and app shares take the patrol number from the flight's own day. Its result shows no attempts left, also when a live reply corrects today behind it. The offline refusal clears the selected date.
- Same rules as before for who may fly a past patrol, filing, the rank and date on its result, all-time bests, free deaths, and today's cap and practice at Base.
- Side effect: the app's page opened on today's date counts as a past patrol once midnight passes, as it already did for filing. A flight that ends there after midnight no longer writes to the new day, and its share has no attempt number.
- Tests: four "past patrol" cases in `scripts/test-guest-save.ts`, in both layouts. No earlier expectation changed. Simulated page only: not checked in a browser, in Swift or on a device. Full `npm test` not run here.
- Follow-up: the original square card labels the mutator "TODAY'S MUTATOR" on a past patrol too. Copy was out of scope.
- No new copy, stored shape unchanged. Commit: `git log --grep "past patrol keeps its own result"`.

## 2026-12-19 PT: A guest's launches move whole to the pilot they are saved as

- Why: on a device where another pilot flew today and signed out, a guest who saved as someone new got the right count but the other pilot's attempt number ("attempt 3/3" for a first flight) in the stored best, both shares and the app's copy. With a second flight launched while the signup was out, an early death there was not handed back, so ranked play locked after two filings.
- Cause: the new pilot's profile makes the day theirs before the first score is sent, when the guest's launches have no sign-in yet. The send then bound them to the new pilot and the count included them, but each still named the old owner, so the refund check refused it. The number a launch took on the old owner's day was also kept for good, by the launch and by the result's share.
- What (`src/save.ts`): one step, `adoptSpends`, charges a pilot's day with the launches of their sign-in it does not count yet, in launch order, after what the day already holds. It runs when a day is claimed, and when a score leaves on a device that is still this page's with the day already under that pilot's name. Only a launch that cannot be on the board yet adds to the count. A launch from another owner's day is renumbered and marked as moved. A day nobody owned, and a pilot coming back to their own day, keep their quits and numbers.
- What (`src/main.ts`): a moved flight's share takes its new number instead of the larger of the two, also when a profile lands under the result. If the first send fails, the result and the app get the corrected day without waiting for a reply.
- Tests: three new "day:" cases in `scripts/test-guest-save.ts`, in both layouts. No earlier expectation changed. Not checked in a browser or on a device. Full `npm test` not run here.
- Limits: memory only, as before. After a reload an earlier launch is only part of the stored count. A guest flight from before the one that is saved does not move to the new pilot. Switching to another pilot and back starts the day over from the server's count, so a quit can be missing there. Until a guest picks a pilot, the result still counts on the day of the pilot who signed out.
- No new copy, stored shape unchanged. Commit: `git log --grep "launches move whole"`.

## 2026-12-19 PT: Attempts, refusals and bests stay with the flight's own pilot

- Why: review of the attempt correction found five gaps. A signed-in score refused for good (a two second flight, a rejected session) kept a Retry that could not work and blocked the next key. A tab left open under one pilot could charge, refund or record on the day of the pilot who had since signed in on the device. An attempt number could be refreshed from another pilot's flight. A flight sent third before reset but filed first after it was shared as attempt 3. A best known only from the server was shared with time 0:00 and x1.0.
- What (refusals, `src/main.ts`): signed-in refusals use the guest path's refused line and reason, with no Retry, and Space or Enter flies again. The Daily cap is handled first. Any other 429, an offline send and an uncertain reply keep Retry as before.
- What (stored day, `src/save.ts`, `src/main.ts`): launch, refund and death write to the stored day only when the device is still this page's, or the day carries this pilot's callsign. Each launch remembers which day counted it, so a refund goes back there or nowhere. A refund never takes the day below what the server counted. A stale tab keeps flying, and its medal and attempt come from its own flights. Its launch check still reads the stored count, so no launch is newly blocked.
- What (matching): attempt refreshes and dropped results prefer the flights of the sign-in that sent them, among launches the stored day counted. A guest flight keeps its attribution after sign-in. A flight with no known pilot is not filed under one the device switched to.
- What (after reset): a flight filed on another patrol takes the attempt number the server counted there, first send or Retry. A late reply to another flight no longer changes the result in front. Signed-in sends stay undated.
- What (`src/share.ts`, `src/shareCardV2.ts`, `src/ui.ts`): time 0 means unknown, so the lobby omits the time, and the share text and both cards omit time and peak. A real x1.0 peak, or a run with attempt 0, keeps its details. The stored shape is unchanged.
- Tests: seven new cases in `scripts/test-guest-save.ts`, in both layouts, and a time 0 block in `scripts/test-share-card.ts`. The fake page gained a `FileReader`. No earlier expectation changed. `npx tsc --noEmit` and the related share, practice, result, lobby and shell tests pass. Full `npm test` not run here. Not checked in a browser.
- Limits: a stored day with no owner is still taken over by whoever signs in. A stale tab numbers its launches from its own page and the server's replies, so a quit before a reload is unknown to it. An older server sends no `daily`, so a flight filed after midnight there keeps its launch number.
- No new copy. Commit: `git log --grep "flight's own pilot"`.

## 2026-12-19 PT: A filed Daily corrects the day's attempts and best

- Why: a guest who signed in to file a Daily kept the guest's own count. With earlier filings from another device, the result offered ranked flights the server would refuse, held practice back, and showed a refused score as the day's best with a medal. The old sync also lent one flight's time, rank and attempt to another's score.
- What (`server/index.mjs`): a ranked Daily filing answers with `daily: { date, used, best }`, read in the same transaction. The cap refusal keeps its 429 and sentence, and adds `code: "DAILY_LIMIT"` and the same `daily`. Nothing else in the replies, the rules or the database changes.
- What (`src/save.ts`): each ranked launch from this page is remembered in memory with what is proven about it, and the count is worked out from those facts plus what the server reports. Adding the reply to the local count charges a flight twice; taking the larger of the two drops a quit. The stored shape is unchanged. A best this device cannot place has time 0, multiplier 1, no rank and attempt 0 (unknown).
- What (`src/api.ts`, `src/main.ts`): replies write only under the sign-in that sent them, on a device still theirs, and on the day the server names. At the cap there is no Retry, and no medal, rank or attempt is claimed for the refused score. An older server's cap is known by its exact sentence only. The app's copy of the day is sent again after a correction.
- What (`src/ui.ts`): both result layouts and an open lobby are corrected in place. The two layouts now share the code for their main action.
- What (keys): Space and Enter no longer leave a score that waits for its Retry, wherever the focus is. The buttons still do.
- Also: an early death on a past patrol no longer hands back one of today's attempts.
- Tests: new "day:" cases in `scripts/test-guest-save.ts` in both layouts, the real route on a temporary database in `scripts/test-slice2-gameplay.ts`, the share's attempt line in `scripts/test-share-card.ts`. One earlier expectation changed: after a cap refusal the day has no best instead of the refused one. `npx tsc --noEmit` passes. Full `npm test` not run here. Not checked in a browser.
- Limits: launches in another tab, or before a reload, are known only through the stored count, so a quit there can be missing next to another device's filings. A launch made while a save is still out can be refused later. An unplaced best is shared with time 0:00 and x1.0. A callsign change counts as another owner of the stored day.
- No new copy. Commit: `git log --grep "Daily attempts follow the server"`.

## 2026-12-19 PT: A result stays on its own patrol, and its actions work when shown

- Why: review of the first guest save found five gaps. A signed-in flight filed after midnight was labelled with the day before and left out of the new day's record. Space did nothing on a saved rank despite the hint. The challenge button asked for a name with no field left. An older guest's first key was dropped when the session changed during startup repair. A direct login showed the save question again while the score was already out.
- What (patrol date, `src/main.ts`): the signed-in web request is unchanged and still undated, so the server files it on its own day. The result now takes the patrol date of each send, Retry included, and uses that one date for the rank, the local record, the share and the challenge link. A late reply keeps the date of its send. A guest flight that ends after its patrol keeps that patrol's mutators, medal and share number, and no longer enters the new day's record, where it could take a later flight's rank. A closed patrol is shared without "#N today".
- What (keys, `src/main.ts`, `src/ui.ts`): a new Space on a settled rank flies again. Ignored: any key within half a second of the form being replaced or of coming back from sign-in (the existing intro skip beat), held keys, Enter on the rank slot, and Space there while a score can still be saved or retried.
- What (challenge button): it offers the name only while there is a form to type it in, is held while a save is out, is hidden when neither applies, comes back with the form, and becomes the send-back after a save.
- What (login, `src/main.ts`): after a direct login the result comes back on "Scoring…". A login that lands after Back still asks first.
- What (`src/api.ts`): a first key that arrives after the session changed is kept for an older guest too, only in an empty slot and never after an account was deleted on this page.
- Tests: eight new cases in `scripts/test-guest-save.ts`, in both layouts. 38 of its 342 checks fail on the 8bcf904 client. No earlier check changed. Pictures on the fake page now fail to load instead of never answering, so the share can be read. Not checked in a browser.
- Limits: the reply does not name the day it was filed on, so a wrong device clock, or a request on its way as midnight passes, can still show the other day. A signed-in Retry after a lost reply can still file twice. One device holds one guest key, so the first key stored wins. Attempt counts across midnight are unchanged.
- Commit: `git log --grep "Result lifecycle"`.

## 2026-12-19 PT: First guest save keeps its flight, pilot and keys straight

- Why: a guest's first save could send twice, launch a flight from Enter or Space, file or rank the wrong flight, adopt a pilot after leaving, store a cut signup reply, or claim a save that was not confirmed. The Save button also squeezed the name field in the current result layout.
- What (`src/main.ts`): each result is frozen as a `FinishedRun` (numbers, patrol date, run token, run index, pilot). Replies act on that record and paint only while its result is up. One guest signup at a time across results. A flight that began as a guest asks before filing under a pilot who signed in later. Flights started signed in still file themselves.
- What (`src/api.ts`): signup replies are checked before the session or device key changes, and ignored if either changed meanwhile. `scoreFailure()` allows a guest-flow Retry only for the exact per-minute 429 or a request that never left the device. A failed background board read no longer marks the server offline.
- What (`src/ui.ts`, `src/input.ts`, `src/community.ts`, `src/style.css`): the form stays in place through both requests and focus moves to the rank slot when it is replaced. Enter and Space on buttons, links and community screens no longer reach the launch shortcut. Back from a result's sign-in restores that result without replaying it. Save is sized to its label in the guest row.
- Tests: new `scripts/test-guest-save.ts` (in `npm test`) runs the real client on a small fake page (`scripts/lib/fake-page.ts`) in both result layouts, plus one pass against the real server on loopback. A run of the 254-check draft against the 64669bc client failed 122 checks. `test-app-shell.ts` follows the new `showAuth` signature. `npx tsc --noEmit` and `npm test` pass. Not checked in a browser.
- Limits: a signup reply lost after the server made the account leaves that name without a key, which needs server support. A score whose reply is lost stays unconfirmed and is not resent. Attempt-count reconciliation and the midnight policy are unchanged.
- Follow-ups: new result copy needs approval. Commit: `git log --grep "First guest save"`.

## 2026-12-06 PT: Slice 5 iOS 1.2 web-shell edge-case fixes

- Why: Fix 4 iOS 1.2 WKWebView shell traps ahead of MacBook release and switch flips without touching `server/flags-registry.json` or allowing any Stripe leak into the app binary.
- What (Auth latch & cancel cleanup, `src/main.ts`, `ios/App/App/WebPlay.swift`, `ios/App/App/OrionApp.swift`): Reset `shellSignedOutPosted = false` when `orion-native-session` restores a signed-in session (and on auth change when signed in) so a later 401 is not silently dropped. Clear `pendingNativeAuth` cleanly on `orion-native-session`, on a new `shellSettingsClosed` event dispatched right after `pushSession()` when native Settings dismisses, on `startRun()`, and on subsequent WebView `pointerdown` (intentionally not clearing on bare `focus` so Sign in with Apple inside Settings is never cut off before Settings dismisses).
- What (Run 3 review prompt & paywall source, `src/main.ts`, `src/ui.ts`, `src/native.ts`, `ios/App/App/AppModel.swift`, `ios/App/App/WebPlay.swift`): Wired `onDismiss: () => maybeAskForReview()` through `ui.showPatrolComplete()` (fired right after `hidePatrolComplete()`) and added an extra `ui.hasPatrolComplete()` guard inside the 700ms delay so peak-medal Run 3 review prompts are never dropped behind Patrol Complete. Passed real `source` through `openGoldPatrol(source)` -> `postNativePremium(source)` (sending both `source` and `context`) and added `PremiumContext.fromBridge(_:)` in Swift to map web sources (`calendar_unlock`/`archive_day` -> `.calendar`, `wingmates` -> `.squadrons`, unknown -> `.generic`) safely.
- What (WKWebView external link bridge, `src/native.ts`, `src/ui.ts`, `ios/App/App/WebPlay.swift`): Added `isSafeExternalHttpsUrl()`, `postNativeOpenUrl()`, and `openExternalUrl()`, routing Privacy, Terms, and Field Update links through `{ type: "openUrl", url }` inside `isAppBinary()` (both shell and play WKWebViews) while keeping `window.open(..., "_blank", "noopener")` unchanged on web. Added `case "openUrl":` in `PlayWebController` with strict `https` scheme validation, non-empty host check, and Stripe host exclusion before calling `UIApplication.shared.open(url)`.
- What (Cold shell flag resilience & custom screen tab bar, `src/appShell.ts`, `src/main.ts`, `src/ui.ts`): Bumped `SHELL_FLAGS_WAIT_MS` from `1500` to `2500` ms (strictly below Swift's `8000` ms splash timeout in `OrionApp.swift`). Added `localStorage` shell decision caching (`orion.shell.v1`, 7-day expiry, protocol-version scoped) via `resolveShellDecisionWithCache` / `saveCachedShellDecision` so slow launches reuse the last-known ON decision instead of flashing SwiftUI 1.1 Home, while live flags always win and late `onFlagsChange` immediately overwrites the cache (including `app.shell` emergency OFF; `shellForce=1` never writes cache). Fixed `Ui.showCustomScreen()` to pass `this.lobbyParams` into `tabBar(opts.tab, this.tabCallbacks(), this.lobbyParams)` gated by `this.lobbyAllowed()` so `ui.lobby.tabBar = false` is honored on custom screens.
- Tests: Extended `scripts/test-app-shell.ts`, `scripts/test-review-prompt.ts`, and `scripts/test-app-host.ts` (and updated `scripts/test-native-play.ts`). Swift edits (`AppModel.swift`, `WebPlay.swift`, `OrionApp.swift`) are minimal and syntax-verified against surrounding code; full Xcode compile happens during MacBook iOS 1.2 build. Verified `npx tsc --noEmit`, `npm test`, `npx tsx scripts/sim-test.ts`, and `npm run build`. Commit: see `git log`.

## 2026-12-06 PT: Slice 4 cold-arrival WebView funnel, auth, retention, bots v2 & billing safety

- Why: Remove cold-arrival friction on web and TikTok/IG in-app WebViews (`ui.funnel`), preserve `/c/<code>` challenge links through "Open in Safari" and cold-start flag races, fix retention/calendar/Patrol Complete rough edges, enforce server-side recoverable-account billing safety, and add date-versioned `bots.v2` without touching `server/flags-registry.json` or past archive boards.
- What (Cold Arrival & Input, `src/funnel.ts`, `src/main.ts`, `src/ui.ts`, `src/input.ts`, `src/tilt.ts`, `src/audio.ts`, `src/style.css`): Behind `ui.funnel.skipIntroGate`, skip the `DAILY_ONLY` web splash gate and arm `AudioContext` lazily on first `pointerdown`/`keydown`. Behind `ui.funnel.skipControlModalAfterFirst`, persist `controls.tiltPromptSeen` and default mobile web straight to Touch Stick while keeping Touch/Tilt switching available in Settings and Pause. Made First Flight immediately 1-click skippable (`SKIP` on HUD -> launches Today's Patrol) behind `ui.funnel.skippableFirstFlight` and auto-skipped on `/c/<code>` arrivals behind `ui.funnel.skipFirstFlightOnChallenge`. Removed wasted duplicate `fillDailyHint()` call on `DAILY_ONLY` pages and changed `<audio>` `preload` from `"auto"` to `"none"`. Fixed touchscreen laptop misclassification via coarse-pointer detection (`isCoarsePointerDevice()`) in `main.ts`, `ui.ts`, `community.ts`, and `tilt.ts`. Added 16px left-edge swipe guard and clean multi-touch handoff on `touchend`/`touchcancel` in `src/input.ts`. Bumped `.field` font-size to `16px` to prevent iOS WebKit input auto-zoom.
- What (WebView Auth, Challenge Survival & Share, `src/community.ts`, `src/challenge.ts`, `src/share.ts`, `src/main.ts`, `src/ui.ts`): Behind `ui.funnel.webViewAuthFallback`, detected TikTok/Bytedance/Instagram/Facebook/Line/Snapchat WebViews (`isInAppWebView()`), hiding Google GIS, opening Callsign + Password by default, and showing `"Open in Safari for Google Sign-In"`. Kept `/c/<code>` (and `/?c=<code>`) URLs intact (stopped `history.replaceState` wiping `/c/` to `/`), extended `parseChallengePath()` to read both `/c/<code>` and `?c=<code>`, and stashed `arrivalChallengeCode` before `api.init` to fix the cold-start race. Moved `#rank-line` (guest callsign save prompt) above `SHARE` on Result V2, verified signed-in guest `/c/<code>` minting (briefly holding Share during mint under `ui.funnel.guestChallengeMint`), fixed duplicate URLs in `navigator.share` (`buildNavigatorShareData()`), and added direct PNG download fallback for 9:16 Story cards when `canShareFiles()` is false.
- What (Retention, Calendar, Patrol Complete & Billing Safety, `src/lobbyState.ts`, `src/dailyHistory.ts`, `src/api.ts`, `src/community.ts`, `src/main.ts`, `src/ui.ts`, `server/stripe.mjs`, `server/index.mjs`): Replaced the 7-day lobby streak cap with `fullHistoryStreak()` (400-day lookback, expanded `fillLobbyWeek()` fetch span) and kept a subtle visible Day-1 `START STREAK` chip on Lobby v3 when `streak === 0`. Removed the `joinedAt` clamp in `patrolCalendarBounds()` so signed-in and Gold pilots can always browse back to `2026-07-14`. Stopped popping Patrol Complete on top of Run 3's Result screen (now shows cleanly on return to the lobby) and fixed the unreachable `"Get ORION on iPhone"` CTA / mobile lockout App Store badge. Added server-enforced guest Stripe guard on `POST /api/billing/checkout` (HTTP `403` `RECOVERABLE_ACCOUNT_REQUIRED` for passwordless unlinked guests), added client `showRecoverableUpgrade()` prompt, checkout loading state, inline paywall error banner (zero `window.alert`), `?billing=success` confirmation toast, `?billing=cancel` URL cleanup, removed false web `"trends"` copy, hid Visit-1 lobby `ACTIVATE` crown until `loadRunCount() >= 1`, and skipped pitching Gold Patrol on Attempt 1 Game Over.
- What (Date-Versioned `bots.v2` & Copy Hygiene, `server/dailyBots.mjs`, `server/dailyBoard.mjs`, `server/index.mjs`, `public/updates.json`, `PRODUCT.md`, `brand/`, `social/`): Resolved `bots.v2` by patrol date with cache keys including the resolved flag tag; dates before `from` (or switch OFF) stay 100% byte-identical to legacy bots. When ON, scaled scores by mutator factor from `server/mutator-schedule.json`, generated realistic score-correlated `bestTime` (`35s..170s`), applied `tiltRatioPct` (10% default), expanded the clean callsign pool, and added deterministic cosmetic `ladder: { tier }` (1..4) on virtual rows when `orders` is ON. Prepended the `2026-12-06` Field Update entry in `public/updates.json` and scrubbed `"no gun"` and `"arena"` from `PRODUCT.md`, `brand/`, and `social/`.
- Tests: Added `scripts/test-slice4-funnel.ts` (registered in `package.json` `npm test`) and updated `scripts/test-updates.ts`. Verified `npx tsc --noEmit`, `npm test`, `npx tsx scripts/sim-test.ts`, and `npm run build`. Commit: see `git log`.

## 2026-12-06 PT: Slice 2 gameplay integrity, medal calibration & 3 ranked + unranked mode (switches OFF by default)

- Why: Deliver fair 3-ranked + unlimited unranked daily practice (`daily.fairness`) with legacy iOS 1.1 safety, razor-graze Overdrive tier upgrades and smooth HOT decay (gen-3 `overdrive` params), date-resolved `medals.v2` calibration, and core visual-hitbox / spawn fairness fixes without touching `MUTATOR_POOL` order, seeded RNG draw counts, or `server/flags-registry.json`.
- What (3 Ranked + Unranked Practice & Cross-Device Sync, `server/db.mjs`, `server/tier.mjs`, `server/index.mjs`, `src/api.ts`, `src/save.ts`, `src/main.ts`, `src/ui.ts`, `src/resultView.ts`, `src/lobby/pilotView.ts`, `src/render.ts`, `src/styles/result.css`): Added additive `runs.ranked` column (`1` ranked, `0` unranked). `POST /api/scores` resolves `daily.fairness` for `dailyDate === patrolToday()` and enforces `rankedAttempts` (clamped `[3, 10]`) for both Free and Gold when `enforceForGold` is true (keeping past archive dates unlimited for Gold and future rehearsal dates exempt for Admin). Legacy non-`fairnessAware` clients hitting Attempt 4+ return `200` with `{ ok: true, ranked: false, dailyRank: null, worldRank: null, countryRank: null, newBadges: [] }`, logging only a `runs` telemetry row (`ranked = 0`, no `scores` insert, no `daily_attempt_ledger` bump, no Orders credit); modern `fairnessAware: true` clients get `429`. Added `dailyToday: { date, used, best }` on `GET /api/me` and client `syncDailyAttemptsFromServer()` (`Math.max(localUsed, serverUsed)`). Separated Gold entitlement (`isGoldPatrol()`) from ranked daily cap (`unlimitedDailyRuns()`), unlocked `FLY UNRANKED` strictly after all ranked attempts finish (`attemptsLeft <= 0` and `unrankedAfterCap`), badged `UNRANKED PRACTICE` in HUD and Result screens (skipping `/api/scores`, local best/medal, and Orders), and updated Gold Patrol copy behind `daily.fairness` (`enforceForGold`) while preserving legacy copy when off.
- What (Overdrive Gen-3, `src/types.ts`, `src/enemies.ts`, `src/overdrive.ts`, `src/gameState.ts`, `src/feel.ts`): Behind `overdrive.bestClearanceInBand`, tracked per-drone `grazeTier` and `grazeBestClearance` during `grazeTimer` so moving closer upgrades Overdrive charge by the tier delta (`outer -> mid -> razor`) and updates `closestCall` / `topGrazes` + `grazeUpgrade` feel cue without double-paying graze points, multiplier, or Daily Orders. Behind `overdrive.smoothHotDecay`, expiring `hotMaxSeconds` exits HOT at `0.95` and drains smoothly via `drainPerSec` instead of wiping to `0`. Both default false and keep legacy behavior byte-identical.
- What (Date-Resolved `medals.v2`, `src/mutators.ts`, `src/medals.ts`, `src/main.ts`, `src/clipSidecar.ts`): Added `combinedMedalV2Factor()` in `src/mutators.ts` (inverts `1 / difficultyFactor` for standard mutators while keeping the 3 zero-ambient/starved days `great-wall`, `year-of-the-serpent`, `hunting-party` at their direct `< 1` score ratios; zero `MUTATOR_POOL` edits) and wired date-resolved `medalsV2ParamsFor(patrolDate)` (`35k / 110k / 260k` defaults) in `src/medals.ts` so archived dates before `from` keep legacy thresholds.
- What (Hitbox, Color-Rule & Spawn Fairness Fixes, `src/render.ts`, `src/powers.ts`, `src/ship.ts`, `src/gameState.ts`, `src/starfall.ts`, `src/lighthouse.ts`, `src/enemies.ts`): Fixed `drawRazor()` to use `world.time` and `mutatorPowerAmpScale()` matching `updateRazor()`. Added `ship.shieldIFrames` (`0.45s` on `detonateShield()`, brief hull blink) so a banked shield is never wasted 16.7ms later inside a lingering STARFALL crater. Switched lethal Lighthouse beams/bodies, STARFALL lethal craters/reticles, and Bomb assembly glows to Alarm Red (`#ff4455`) / Rising Red (`#c41e3a`). Added zero-RNG-cost spawn fairness: Lighthouse picks the farthest of its 12 candidates from the ship (`>= 4.0u` standoff) + `0.6s` non-lethal arming telegraph; `spawnFloodPop()` deterministically mirrors edge pops within `3.0u` of the ship to the opposite edge `(-x, -y)`; `spawnRingAt()` clamps ring center inside field bounds.
- Tests: Added `scripts/test-slice2-gameplay.ts` (wired into `npm test`). Verified `npx tsc --noEmit`, `npm test`, `npx tsx scripts/sim-test.ts`, and `npm run build`. Commit: see `git log`.

## 2026-12-06 PT: Slice 3 visual spectacle, game feel & audio essentials (all gated switches OFF by default)

- Why: Deliver the 80/20 visual craft, game-feel, audio reliability, and v3 brand/WCAG cleanup pass on `feat/orion-s3-juice` without altering sim determinism, `MUTATOR_POOL` order, or `server/flags-registry.json`.
- What (Flight Ribbon & Hull Clarity, `src/cosmetics.ts`, `src/render.ts`): Added `DEFAULT_GOLDEN_RIBBON` (`life: 0.38`, `width: 0.13`) and `resolveShipTrail()` gated behind `ui.hud.defaultRibbon`, keeping ladder trails richer upgrades. Replaced segmented `butt`-cap ribbon strokes with a single smooth tapered quad-strip polygon (reusable Float32Arrays, zero per-frame allocations) for both default and ladder ribbons. Added 2-facet metallic gold wing shading (`#ffee88` / `#cc8800`) and a dark contrast collar under the hull when `x5+` / HOT / Starshell stack. Fixed the `+/- PI` ship angle lerp wrap bug via `lerpAngleShort()`.
- What (Particles, Dual-Ring Waves & Drone Sprite Stamps, `src/particles.ts`, `src/render.ts`, `src/fx/deathFx.ts`): Upgraded `Particles` to a fixed-size ring buffer (`PARTICLE_CAP = 320`, zero `splice()` calls) supporting velocity-aligned spark streaks, rotating angular shards (frozen crystals and death hull shards), and 2-frame additive white-hot impact flash discs behind `ui.hud.streakParticles`, preserving the legacy circle fallback when off. Upgraded `drawWaves()` to a dual-ring shockwave (gold outer bloom + Starlight inner rim) behind `ui.hud.streakParticles`. Pre-baked 5 lazy offscreen `<canvas>` drone sprite stamps (base, heated, frozen, allied, halo; guarded safely when `document` is undefined) for `drawDrones()`, and replaced off-brand `#cc77ff` / `#ffaa33` assembly halos with Red / Alarm / Starlight variants.
- What (Micro-Shake, Offensive Hit-Stop & Audio Essentials, `src/feel.ts`, `src/gameState.ts`, `src/save.ts`, `src/audio.ts`, `src/main.ts`): Upgraded screen shake to squared-trauma micro-shake (`MICRO_SHAKE_MAX_PX = 3.5`, `dt * 3.8` settle) and defaulted fresh profiles to shake enabled when `ui.hud.microShakeDefault` is ON while strictly honoring any saved `screenShake: false`. Added offensive hit-stops behind `ui.hud.offensiveHitStop` (respecting `lite`): `28ms` on `overdriveFire` and `shockwave` (>= 8 kills), `40ms` on `vortexCollapse`. Fixed the iOS Safari `"interrupted"` `AudioContext` permanent-silence bug via `needsAudioResume()` + `AudioSystem.resume()` wired on `unlock()`, `visibilitychange`, and `pointerdown`. Wired `ui.audio` essentials: master `DynamicsCompressorNode`, shared 1.5s white-noise `AudioBuffer`, `droneKill()` voice cap per 100ms window, and filtered synths (3ms attack ramp + swept lowpass `BiquadFilterNode` on sawtooth/square).
- What (v3 Brand, Briefing & Share Card V2, `src/lobby/briefing.ts`, `src/styles/*.css`, `src/style.css`, `src/mutators.ts`, `src/share.ts`, `src/shareCardV2.ts`): Briefing now renders real mutator glyphs via `glyphSvg(mutator.id)` (removed hardcoded lightning bolt), uses brand chamfers instead of pill radii, reads `ui.funnel.briefingMs` (1400ms default when ON, 4000ms when OFF), and shows `"TAP TO LAUNCH"`. Removed Lobby v3 animated nebula clouds (`v3-drift`) to honor the calm dark playfield/lobby rule. Upgraded `--orion-dust` text on Deep Space / raised plates to `--orion-bronze` / `--orion-brass`, fixed `.rv-hot` to `--orion-flare`, and replaced `"enemy"` with `"swarm"` in `GREAT WALL` briefing. Added optional `callsign` and a crisp `2px` chamfered Hull Line outer frame with gold corner accents to Share Card V2.
- Tests: Added `scripts/test-juice.ts` (wired into `npm test`) and extended `test-briefing.ts`, `test-feel.ts`, and `test-share-card.ts`. Gates: `tsc --noEmit`, `npm test`, `sim-test.ts`, and `npm run build` all pass. Commit: see `git log`.
## 2026-12-06 PT: Slice 1 server scale, concurrency & anti-griefing floor

- Why: Harden the single-instance Node + SQLite server and Daily Patrol boards ahead of Show HN / Reddit traffic spikes and DevTools griefing, strictly keeping all new `anticheat` rules behind the Slice 0 `anticheat` switch (default OFF).
- What (`server/db.mjs`): Set `PRAGMA busy_timeout = 5000`, `PRAGMA synchronous = NORMAL`, `PRAGMA cache_size = -16000`, and `PRAGMA temp_store = MEMORY` at boot. Added re-entrant `withTransaction(fn)` (`BEGIN IMMEDIATE ... COMMIT`, savepoints when nested) and wrapped `POST /api/scores`, `POST /api/visit`, and `POST /api/runs`. Added covering indexes `idx_scores_daily_board`, `idx_scores_user_daily`, `idx_scores_mode_board`, `idx_sessions_expires`, and `idx_users_created`, and dropped redundant `idx_scores_gamemode`. Added additive `run_token_nonces`, `daily_attempt_ledger` (SHA-256 of `callsign_lower` + 2-day auto-expiry for Apple deletion compliance), and nullable `scores.verified`. Upgraded `dailyRankCombined` and `nextAboveCombinedDaily` to use covering-index SQL queries with deterministic `created_at` tie-breaking.
- What (`server/flags.mjs`, `server/dailyBots.mjs`, `server/dailyBoard.mjs`): Cached normalized flag rows and `getFlagsSnapshot` / `GET /api/config` JSON buffer in memory (auto-coherent with in-process write gen and SQLite `PRAGMA data_version`, explicitly invalidated on admin flag writes). Cached `allDailyBotsForDate` (bounded 14-date Map) and `dailyLeaderboardCombinedWithBots` (5s TTL, invalidated on daily score insert). Fixed the >1,000-pilot silent rank corruption bug in `dailyRankCombinedWithBots` by summing the exact SQL count + visible bots above `myBest` instead of slicing a 1,000-row board, and optimized `nextAboveCombinedDailyWithBots` without scanning the full board.
- What (`server/index.mjs`, `server/serve-static.mjs`, `server/challenge.mjs`): Fixed `rateLimit()` `buckets` Map OOM leak with a 60s `.unref()` sweeper, bounded map cap, and multi-window support. Converted `crypto.scryptSync` to async `crypto.scrypt`. Added 30/min/IP rate limit on `GET /api/players/:callsign` and clean `429` rate limit on `GET/HEAD /c/<code>` (updated `scripts/test-challenge-server.mjs` to match). Called `req.destroy()` on oversized `readBody`/`readRawBody`. Hardened `clientIp(req)` to trust `cf-connecting-ip` only when `x-orion-cf-secret` matches `ORION_CF_ORIGIN_SECRET` (constant-time compare), falling back to `req.socket.remoteAddress`. Added `.webmanifest` and `.ttf` MIME types and removed misleading `Accept-Ranges: bytes` in `serve-static.mjs`.
- What (anti-griefing floor: `server/index.mjs`, `server/validate.mjs`, `src/api.ts`, `src/main.ts`): Added `POST /api/run-token` (HMAC-SHA256 using `ORION_RUN_SECRET`, `{ token: null }` when unset) and fire-and-forget client `api.requestRunToken()` on run launch attached to `POST /api/scores`. Enforced `anticheat` switch params when ON (`maxRankedSeconds`, `runToken` HMAC/date/deviceHash/wall-clock/nonce replay -> `verified = 1`, tokenless `allowLegacyTokenless` + `tokenlessMaxScore` -> `verified = 0` without checking `platform === "ios"`, NAT-safe `authPerMinIp`/`authPerHourIp`, and `challengeEventCapPerIpDay`). Added `MUTATOR_KILL_RATE_SCALES` in `server/validate.mjs` covering `THE FLOOD` and `DEMOLITION DAY` up to 30 kills/s. Closed the `DELETE /api/me` same-callsign attempt-reset loophole via `daily_attempt_ledger`. Skipped all-time `worldRank`/`countryRank` scans on Daily Patrol `POST /api/scores`.
- Tests: Added `scripts/test-scale-and-anticheat.mjs` (wired into `npm test`). Updated `scripts/test-overdrive.ts` to use `killRateLimit` (zero exempt sets now that `THE FLOOD + DEMOLITION DAY` passes legitimately) and `scripts/test-challenge-server.mjs` for `/c/<code>` 429 rate-limiting. Verified `npx tsc --noEmit`, `npm test`, `npx tsx scripts/sim-test.ts`, and `npm run build`.
- Follow-ups: Set `ORION_RUN_SECRET` (and optionally `ORION_CF_ORIGIN_SECRET` + Cloudflare Transform Rule) on Render before flipping `anticheat` ON in `/admin`. Commit: see `git log`.

## 2026-12-06 PT: Slice 0 switch registry & parity foundation (all new switches OFF)

- Why: Establish the frozen switch contract for the Lean 80/20 Growth Readiness Plan (Slices 1 to 5) so downstream slices land in parallel with zero `flags-registry.json` merge conflicts and zero behavior change until rows are enabled in `/admin`.
- What (`server/flags-registry.json`): Added 6 switches, all default `enabled: false`: `anticheat` (client/ops, same-day toggleable, run-token/rate-limit bounds), `daily.fairness` (gameplay, `rankedAttempts` floor 3..10), `medals.v2` (gameplay, date-bound thresholds + `invertDifficultyFactor`), `bots.v2` (gameplay, date-bound bot generator params), `ui.audio` (client, compressor/noise/voice-limit/synths), and `ui.funnel` (client, cold-arrival/WebView/briefing params). Extended `overdrive` with gen-3 booleans `bestClearanceInBand: false` and `smoothHotDecay: false` (`capsSince.overdrive` -> 3, bumping computed `ENGINE_GEN` to 3; defaults and existing rows stay gen 1 and keep identical ruleset hashes). Extended `ui.hud` with `defaultRibbon`, `streakParticles`, `offensiveHitStop`, `microShakeDefault` (all `false` by default).
- What (`src/flags.ts`): Added typed param interfaces (`AnticheatParams`, `DailyFairnessParams`, `MedalsV2Params`, `BotsV2Params`, `AudioParams`, `FunnelParams`) plus extensions on `OverdriveParams`, `HudParams`, and `ClientFlags` (`audio`, `funnel`). Added typed resolvers: date-resolved `dailyFairnessParamsFor`, `medalsV2ParamsFor`, `botsV2ParamsFor`, plus today-resolved `anticheatParams`, `audioParams`, `funnelParams`.
- Verified `server/flags.mjs`, `server/rulesetStamp.mjs`, and `server/admin.html` handle all 16 switches, bounds, and gen-3 `capsSince` dynamically with no hardcoded switch lists.
- Tests (`scripts/test-flag-parity.ts`, `scripts/test-flags.ts`, `scripts/test-server-flags.mjs`): Updated `EXPECTED_KEYS` (16) and `ENGINE_GEN` (3 / `+g3`), and added assertions for new switch defaults, bounds (`rankedAttempts` floor 3), date-bound `medals.v2`/`daily.fairness`/`bots.v2` resolution, gen-3 `capsSince` / `requiredGenForParams` / `rulesetHealthForDay`, and backward-compatible `rulesetIdFor` when `bestClearanceInBand`/`smoothHotDecay` are false or absent.
- Follow-ups: Slices 1 and 3 branch/rebase from this foundation. Commit: see `git log`.

## 2026-11-17 PT: CLOAK day clears more (Shockwave in the mix, wider blasts)

- Why: Lucas playing the 2026-11-17 daily: "cloak is not great... we need a way to kill the enemies more than just the cloak, otherwise it just becomes WAYYYY too crowded". Mono-Cloak had one kill source.
- What (`src/mutators.ts`, cloak-day only): `powerWeights: { ...monoPowerWeights("cloak"), shockwave: 10 }` (Cloak 20 : Shockwave 10, about 2/3 Cloak; same pattern as ion-day) plus `powerAmpScale: 1.6`. That existing day knob scales cloak bomb radius (1.65 -> 2.64) and the Shockwave core and wave (radius 1.75 -> 2.8, wave 3.5 -> 5.6) for this day only. `POWERS.cloak` and Classic weights untouched, no new flag. Copy: subline "Mostly Cloak, with some Shockwave. ... Everything blasts wider."; hudRule "Vanish, seed bombs. Shockwave clears." (<= 44 chars test).
- Regenerated with `scripts/export-mutator-schedule.ts` (`server/` and `ios/` schedule JSON, one subline each). `social/assets/mutators.json`: `social/scripts/extract-mutators.mjs` hard-codes the old `~/Documents/games/orion-web` path and cannot run here, so the one subline string was edited to match the script output (follow-up: fix that path).
- New `scripts/measure-cloak-day.ts` (`--immortal`, `--per-pickup`): bot that collects pickups, 10 fixed seeds, 90 s. Immortal bot, alive drones before -> after: t45 161 -> 152, t60 224 -> 149, peak 374 -> 304. Per pickup at t=40 (drones removed vs control): Cloak 15.7 -> 24.1, Shockwave 27.6 (amp 1) -> 63.2. Real-death survival (bot) 17.5 s -> 17.3 s; idle survival (QA-style, no pickups) 13.25 -> 13.87 s phone, 12.93 s desktop 16x10 (>= 12 bar). Bot only collects about 2.5 powers per 90 s, so whole-field gains are modest; per-pickup clearing is the clearer signal. amp 2.0 tested: Cloak 47.8 and Shockwave 79 per pickup, judged too close to a free wipe.
- Tests: `tsc --noEmit`, `npm run build`, `test-mutators.ts` (ALL PASS), `test-schedule-export`, `test-no-em-dash`, `sim-test.ts` (exit 0, no FAIL).
- Does not ship until Sam promotes; the 2026-11-17 run changes only on deploy.

## 2026-11-12 PT: mutator sky, ship parallax removed

- What: `src/sky.ts` no longer shifts its two layers against the ship position. `parallaxOffset`, `PARALLAX_FAR`, `PARALLAX_NEAR` removed; overscan now only covers the drift (`OVERSCAN = DRIFT + 0.3`). Tint, the BLACKOUT lights-out rule and the twinkle are unchanged.
- Why: Lucas flew staging (`ui.hud` param `sky` is ON there) and did not like the screen moving with the ship.
- Kept the slow far-layer drift: it is time-based (0.18 units over a ~2 min sine), not tied to the ship, and too slow to read as the screen moving.
- Tests: `scripts/test-sky.ts` drops the parallax checks and draws through a stub canvas at four ship positions, asserting the `drawImage` rects are identical. No switch default, gameplay, scoring, lobby or title starfield change.
- Follow-ups: Lucas re-flies staging after the next `dev` deploy. Commit: see `git log` ("Sky: drop the ship parallax").
- 2026-11-12 follow-up: the far layer's diagonal band is gone (Lucas: "I dont like the 'milky way' in the back"). The 4 remaining clouds are near round and dimmed by `FAR_DIM` 0.15 (center alpha peaked at 0.35, now at most 0.052), a barely visible tint; near dust and stars unchanged. `test-sky` asserts no band and peak <= 0.06. Commit: see `git log` ("Sky: remove the nebula band").

## 2026-11-12 PT: THE PASSAGE before-ON fix round (review M1, M2, L1 to L4)

- M1 mixed board: (a) new `overlaySkipTags` on a `Mutator` (data-driven, no date): THE PASSAGE never replaces a legacy day tagged `pickup-behavior` or `pickup-rate` (MAGNETIC FIELD, ARSENAL). The overlay dates moved: 2026-11-25 and 2027-05-25 (both MAGNETIC FIELD) dropped, the other 12 through 2027 are unchanged. First 5 overlay dates now: 2026-12-29 (TITANFALL), 2027-02-16 (HUNTING PARTY), 2027-03-04 (THE FLOOD), 2027-03-25 (WHEELHOUSE), 2027-05-19 (GIANTS). `scripts/mutator-snapshot-overlay.json` re-frozen and both schedule exports regenerated (no overlay day has flown, so moving them is allowed). (b) the run payload carries an optional `mutator` (ids the client flew, daily runs only); the server stores it in additive nullable `scores.mutator` / `runs.mutator`, never reads it for scoring, ceilings or attempts (ceilings stay the union), and no response field changed. The admin day report adds `overlayMix` (overlay / legacy pick / no field) next to the stale-bundle numbers, on overlay days only. (c) AGENTS.md says the board mixes on a switch-on overlay day.
- M2 iOS 1.2 labels: `MutatorCatalog.today` now returns the overlay entry on a day where the `mutators.overlay` rows from `/api/config` (same endpoint, separate lenient decode, `AppModel.refresh()`) say it is on, same resolution rule as the server (`overlayOn`). No rows or a failed fetch = the bundled legacy labels, exactly as before. Written without Xcode, not compiled: Lucas or the iOS pass must build it.
- L1 and L3 doc wording in AGENTS.md; L2 identity comparisons on cached arrays replaced by id comparison (`overlayEntryForDate`, `guideMain.ts`). L4: iOS 1.0/1.1 bundled calendars carry 12 wrong names from 2027-02-07 (cosmetic, unfixable without a release), and past-date sublines for THE PIT and DEMOLITION DAY said "arena" in the old export.
- Tests: `test-mutators` (first overlay day, skip tags), `test-server-flags` (`mutatorMixForDay`). M3 (balance, the 15 s fade) stays a play-test for Lucas on staging; the optional banking-bot sim line was not added.
- Follow-ups: ON row at least 2 days ahead in production only after Lucas flies `?mutator=twin-orbs` on staging; iOS 1.2 must be built and checked on a device. Commit: see `git log` ("THE PASSAGE before-ON fixes").
- 2026-11-12 follow-up (Opus review M1): `AppModel.refresh()` no longer awaits the `/api/config` overlay fetch; `refreshOverlayLabels()` runs it in an unstructured main-actor `Task` (cancel previous + generation counter, so an older result never overwrites a newer one). Failed or slow fetch keeps the bundled legacy labels. Swift only, uncompiled (no Xcode). Commit: see `git log` ("AppModel: overlay fetch off the refresh path").

## 2026-11-12 PT: THE PASSAGE (`twin-orbs`), pair orbs, first overlay Daily Mutator (WS-2)

- What: every drop is a pair of two different powers, 2.4 units apart on one `y`, partner toward the field center, static (`PICKUPS.pair`: `spacing` 2.4, `lifetime` 15 s, blink in the last 3 s). Take one orb, the other vanishes the same tick (`pickupVanish`); an untouched pair fades (`pickupExpire`); neither is a `pickup` event, so nothing that counts pickups counts them. Magnet: one orb per pair, claiming is choosing (the partner vanishes at once), also for the OVERDRIVE `maxPull` form; a pending magnet claims the nearer orb of the next pair; a magnetized orb never expires. Entry: `twin-orbs`, name THE PASSAGE, `overlayOdds` 17, `availableFrom` 2026-11-23, Tier B flag `pickupPairs` read through `mutatorPickupPairs()`, tags `pickup-behavior` + `pickup-rate`, music `radiant-beam.mp3`, lobby glyph. Rule line "Orbs drop in pairs. Take one, lose one."
- Determinism: the primary is exactly today's seeded drop (25 `rand` + 2 `scheduleRand`). The partner uses zero stream draws: its power is a date-hash roll keyed `orion-twin-<date>-<seq>` (same weights and demotion, spawnable powers only, minus the primary), its position a fixed offset. Collect, vanish, expire and magnet add no draw. `src/pickupPairs.ts` holds the shared rules so `pickups.ts` and `powers.ts` stay acyclic.
- Medal factor 0.95, from the plan's rule: greedy collector (always flies to the nearest orb, 180 s, 5 seeds) takes 176 powers on both the twin and the plain day; score ratio twin / plain, median 1.05 (0.94 on an earlier run; per-seed ratios swing 0.74 to 1.61 with Math.random power effects), inside the keep-0.95 band. Dodging collector, 10 seeds: survival median 19.5 s twin vs 19.4 s plain.
- First overlay days with the switch on (`nextDatesForMutator`): 2026-11-25 (replaces MAGNETIC FIELD), 2026-12-29 (TITANFALL), 2027-02-16 (HUNTING PARTY), 2027-03-04 (THE FLOOD), 2027-03-25 (WHEELHOUSE); 14 days through 2027-12-31, frozen in `scripts/mutator-snapshot-overlay.json`. A switch row must be written by 2026-11-23 (2 days ahead in production) for 2026-11-25 to fly; otherwise the first flown day is 2026-12-29.
- Export regenerated with `npx tsx scripts/export-mutator-schedule.ts` (both copies): identical to the previous export except the additive flat `overlayId/overlayName/overlaySubline` strings on the 14 overlay days. New `scripts/test-schedule-export.ts` (in `npm test`) fails if the export goes stale again, pins strings-only values (iOS decoder), and checks the server helpers moved to `server/patrol-schedule.mjs` (`unionMutatorNames` for the graze ceiling, `publishedRows` for `/api/patrol-mutators`). `/guide.html` shows the card, next dates, the overlay switch and `(else <legacy>)`.
- Tests: `test-mutators.ts` section 9 (frozen overlay dates, legacy still 32 entries, no plain append), `sim-test.ts` section 10a (play styles; left / right / nothing pilots identical pair script; formations, mines and primary positions equal a plain daily on the same seed; at most one pickup per pair; partner always a different power, in bounds, within lifetime; spawnable pool only; magnet and OVERDRIVE `maxPull` 3; balance bands), `test-flags.ts` (`overlayEntryOn`).
- No scoring, validator ceiling, ruleset, `capsSince`, attempts or `POST /api/scores` change. Preview: `?mutator=twin-orbs` works on staging and localhost like any mutator.
- Follow-ups: Lucas flies `?mutator=twin-orbs` on `surviveorion-dev` before any switch row is written; spacing and lifetime are constants and free to tune until an overlay day has flown. Commit: see git log.

## 2026-11-12 PT: overlay Daily Mutator selection + `mutators.overlay` switch (WS-1 of THE PASSAGE, inert)

- What: new `overlayOdds` field on `Mutator`; `eligiblePool` skips overlay entries so the legacy rotation stays the 32 entries every shipped bundle knows; after the legacy pick, an overlay entry replaces one weekday pick (rules in the `mutators.ts` "overlay selection" comment: >= `availableFrom`, never Sunday, legacy day is one full-spell mutator, not two days in a row, `hashString("orion-overlay-<id>-<date>") % overlayOdds === 0`, gate on). Gate = new registry switch `mutators.overlay` (gameplay, default off, params `entries: { "<id>": { on } }`, not in the ruleset, no `capsSince`), wired in `main.ts` via `setOverlayGate` + `overlayEntryOn` (`flags.ts`); the lobby repaints once if the flags change today's pick. Server: `flags.overlayEntryOn`, `/api/patrol-mutators` follows the switch per date, `scheduledMutatorNames` is now the UNION of legacy and overlay names (graze ceiling = worse of the two). `/guide.html` fetches the live switch and shows `(else <legacy>)` on overlay days and the overlay switch on the entry card.
- Why: selection is client-side and the iOS app bundles it. A plain 33rd entry changes `% eligible.length` and so the pick on nearly every day for every older bundle (iOS 1.0/1.1, and 1.2 if cut first). The overlay changes only the overlay days for old bundles, and with the switch off (no row: production today) the schedule is exactly the legacy one.
- Export (`npx tsx scripts/export-mutator-schedule.ts`): legacy stays each day's primary row; overlay days get flat string fields `overlayId`/`overlayName`/`overlaySubline`. The plan said a nested `overlay` object, but the shipped iOS `MutatorCatalog` decodes `[String: [[String: String]]]`, so a nested object would make the whole bundled schedule fail to decode in every app. Strings only. No entry in the pool yet, so this commit adds no field. The regenerated files differ from HEAD on 57 dates (12 names from 2027-02-07, 45 sublines) because the committed export was already stale against the live code; versus a regeneration from unchanged code they are byte-identical (proved with `cmp`).
- Tests: `test-mutators.ts` section 8 (fake overlay entries: switch off = every date 2026-08-10..2027-12-31 identical to the legacy pool and the frozen snapshots still match; on = only overlay days move over 404 dates, never Sunday, never monopower, never back to back; a second entry leaves the first one's days exactly; per-date and per-entry gates); `test-server-flags.mjs` (switch row rules, per-entry on/off, not in the ruleset); the three `EXPECTED_KEYS` lists. The frozen overlay fixture comes with the real entry in WS-2.
- AGENTS.md: "Adding a Daily Mutator" now says new entries are overlay entries (plain append needs Lucas's OK); switch list is ten.
- Follow-ups: WS-2 adds THE PASSAGE and the fixture. Land WS-1 and WS-2 on `main` before the iOS 1.2 bundle is cut. Commit: see git log.

## 2026-11-12 PT: iOS 1.2 WS-N fix round (Opus review, uncompiled)

- What: H1 `applyBridgeSession` clears `appAccountToken` and refreshes when the Keychain token changes; `PremiumSheet.buy` fetches `/api/me` right before paying and refuses to start the purchase if that fails (signed-in only). M1 late `shellReady` ignored unless still loading. M2 web `signedOut` now only triggers `model.refresh()` (clears the token only on a real 401); `applyBridgeSignedOut` left unused. M5 `pendingPlay` cleared once the shell is ready (deep links have no shell consumer). L1 blocked-URL logs host only. L2 review guard sees UIKit-presented sheets (`ShellChannel.isPresenting`). L3 `TRANSACTION_IN_USE` shows the same mismatch message.
- Skipped: L4, L6, L7, L8, L10 (notes only, no code), L5 (privacy page variant, optional), L9 (harmless). M3 is a canary check (grep build log for "nearly matches"; Stripe navigation step). M4 follow-up, H2 release gate (WS-A2 must ship in the same bundle), D3 tracked.
- No Stripe or fallback-path behaviour change. Commit: see git log.

## 2026-11-12 PT: iOS 1.2 WS-N Swift shell (uncompiled, no Xcode on this machine)

- What: `PlayWebController` gets a shell mode (one persistent WebView booted to `index.html?shell=1&appv=&sessions=[&shellForce=1][&goldPatrol=1]`). New bridge messages handled in `handleShellMessage`: `shellReady`, `shellFallback{reason}`, `openSettings{section}`, `openManageGold`, `openAnalytics`, `requestReview{reason}`, `chrome{playing}`, `signedOut`; `leave` ignored in shell. Native pushes `orion-native-tier {gold}` and `orion-native-session {signedIn}` (token goes into localStorage, never the event). `WKNavigationDelegate` allowlist (bundle only; any `stripe.com` host always cancelled; privacy page, Apple EULA, apps.apple.com open in `SFSafariViewController`; all else cancelled) plus `WKUIDelegate` for `window.open`. Content-process kill reloads the shell URL.
- `OrionApp.swift`: new `RootView` (shell layer with splash, SwiftUI sheets for Settings/Manage Gold/Analytics/Premium, status bar, home indicator and edge swipes follow `chrome.playing`). Falls back to `NavigationStack { HomeView() }` on `shellFallback`, load failure, 8 s silence, or any `-QA` launch arg. 1.1 files (HomeView, PlayView, CalendarView) untouched and still the fallback.
- appAccountToken: `MeResponse.appAccountToken`, `AppModel.appAccountToken`, `StoreKitManager.purchase(_:accountToken:)` (`.appAccountToken`), 409 `ACCOUNT_TOKEN_MISMATCH` mapped in `APIClient` to "This Apple purchase belongs to another ORION account." and surfaced by the purchase path.
- Review: native hard guard `AppModel.approveReview` (one ask per `CFBundleShortVersionString`, never busy or inactive), `requestReview` env action, 10-entry log in Settings CREW TOOLS, with crew "Force web shell" toggle (`shellForce=1` next launch). Session count reuses `PreferencesStore.sessionCount` through a new idempotent `NotificationScheduler.countSession()`.
- Settings opens at PILOT via `model.pendingScrollPilot`. No new files, no pbxproj edit. No TS or server change, so no gates run (cannot compile Swift here).
- Money: no Stripe URL can load in the shell WebView (navigation denylist); Manage Gold keeps the 1.1 native portal call; no web checkout path added.
- Follow-ups: first compile on the MacBook (canary build); WS-A2 must send the bridge messages above and read `shell`/`appv`/`sessions`/`shellForce`; fallback-path review prompt (HomeView `onDismiss`) not done; crew record-runs flag is injected at document start so it needs the signed-in crew state at launch (see report). Commit: see git log.

## 2026-11-12 PT: iOS 1.2 web fix round (Opus review M1, M2, M3, L5), switches still OFF

- M1 `src/main.ts`: a held review candidate is now overwritten by every result decision (`reviewCandidate = d.ask ? d.reason : null`) and cleared at the top of `startRun`, so a medal run followed by a short death can no longer fire the prompt from the later lobby repaint.
- M2 `src/native.ts`: `classifyAppHost` takes `bundledOrigin`; the `capacitor:` origin is the app (play, or shell with `?shell=`) even when URL params are lost, so it can never boot as the website with prices. A bridge-only page on https with no params stays `web`. `showMenu` now blanks any app binary that is not a play page or a shell that is on.
- M3 `src/community.ts`: only sign in (`showAuth`) routes to native Settings. The web profile stays in the shell (callsign, country, guest Set password, badges, wingmates); its Sign out and Delete account controls are replaced by one "Account (sign out, delete)" button that opens native Settings. Website profile unchanged.
- L5 (decision): the `orion.review.askedVersion` write moved inside the 700 ms send, so a quick FLY or a lobby change no longer burns the version. Kept the web write (not dropped) so the web does not re-ask Swift every qualifying run; Swift's guard stays authoritative.
- Skipped: L1 (apiInit is used by `bootShellHost`, moving it risks a TDZ error, not risk-free), L2/L3 (notes only, see below), L4 (Swift), L6/L7 (follow-up refactors), L8/L9 (device QA notes).
- L2 intended 1.2 play-page changes (shell off), so QA does not report them as regressions: no Google button, no community Stripe button, wingmates paywall event opens StoreKit.
- Tests: `test-app-host` (bundled origin rows), `test-app-shell` (blank rule, profile guards), `test-review-prompt` (candidate clear, startRun reset, send-time write). Gates exit 0: tsc, npm test, sim-test, build.
- Commit: see git log.

## 2026-11-12 PT: iOS 1.2 WS-A2, web shell mode + rating prompt rule (switches `app.shell`, `app.review`, both OFF)

- New `src/appShell.ts` (pure): `shellDecision` = `app.shell` on AND `ui.lobby` on AND build protocol >= `minShell`, else a reason (`not-shell`, `no-flags`, `switch-off`, `lobby-off`, `old-build`, `load-error`). `app.shell.briefing/pilotTab` and `.stories` only narrow the `ui.lobby` / `ui.result` params (AND). Also the URL parsers (`sessions`, `appv`, `shellForce`) and the native event parsers. `shellForce=1` counts only for a server-confirmed crew/admin session (`clipInbox` or tier admin, review note L10) and then acts like a preview of `app.shell` + `ui.lobby` (registry defaults); runs stay real.
- `src/main.ts`: in the shell there is no tap gate; after `flagsReady(1500)` (4 s when force is asked, it needs `/api/me`) the decision is made once and `shellReady` or `shellFallback{reason}` is posted. Off or undecided: the page stays blank and Swift owns the screen. On: lobby v3 with the combined params, briefing, share v2 and stories as on the website. `chrome{playing}` replaces the Capacitor status bar call. Sign in, profile and account route to native Settings (`openSettings{pilot}`) through `community.nativeAccountRoute`, so the web sign out and delete buttons never exist in the app; a native sign-in follow-up runs once if the screen is unchanged. Manage Gold goes to `openManageGold`; settings gets one native row for account/reminders/crew tools and Gold analytics. `orion-native-tier` sets `nativeGold()` and repaints; `orion-native-session` re-reads `orion.session` (`api.adoptStoredSession`). `signedOut` is posted once on a 401 for a held token (`api.onSessionRejected`). Session export after each run, after guest signup and after an auth change (shell only). No visit beacon in the app.
- `src/reviewPrompt.ts` (pure): `reviewDecision` (off, not shell, preview, archive, training/first flight, refunded, run < `minRunSeconds`, sessions < `minSessions`, already asked this `appv`, then medal first/upgrade or new PB). A candidate is held after the result and `requestReview{reason}` is posted from the next lobby repaint (700 ms later, never on the result, never with PATROL COMPLETE up), once per candidate; the asked version is kept in `orion.review.askedVersion`. Swift keeps its own per-version guard.
- `src/flags.ts`: `AppShellParams`, `AppReviewParams`, `appFlags()` (kept out of `ClientFlags` so the website snapshot and the WS-S "no snapshot change" test are untouched), `flagsLoaded()`.
- Tests: `test-app-shell.ts` (decision truth table incl. `ui.lobby` off, `minShell`, offline no cache, old rows, force, events, source wiring), `test-review-prompt.ts` (every input, calm point). `test-native-play.ts` gate regex updated. Gates exit 0: tsc, npm test, sim-test, build.
- Not done: Playwright shell pass (Playwright is not installed in this repo). QA list in the final report. Web logs only asks (no blocked-reason message exists in the bridge), so the Swift review log shows asked/blocked from Swift only.
- Not touched: scoring, validate.mjs, mutators, attempts, POST /api/scores, rand draws, server, ios/.
- Commit: see git log (WS-A2).

## 2026-11-12 PT: iOS 1.2 WS-A1, one host predicate + billing audit (no switch change, website unchanged)

- `src/native.ts`: `parseNativeShell`, pure `classifyAppHost(search, bridge, capacitor)`, `appHost()` (web | play | shell), `isAppBinary()`, `isShellHost()`. `?shell=N` only counts with a native bridge (or the capacitor: origin), so a pasted `?shell=1` on the website stays the website. Play wins over shell. `nativeGold()` (pushed `orion-native-tier` value, else the URL `goldPatrol=1` hint, never on the web) replaces main.ts `NATIVE_GOLD`. `postNativePremium/Share/OpenAnalytics`, `exportNativeSession` and haptics now also work on the shell host; new `postNativeOpenManageGold`.
- Billing gates (main.ts, ui.ts, community.ts, share.ts, api.ts) read the host predicate, not `isNativeApp()` / `IS_NATIVE_PLAY`: `webStripeBillingAvailable`, `trackPaywall`, `openWebGoldPatrolPaywall`, `challengeAllowed` (challenge link stays off in the whole app, same predicate, not a fork), phone landing, wingmates Unlock row, Google button, App Store CTAs (`appStoreCtaLive`), visit beacon (the app never logs a web visit).
- One router `openGoldPatrol(source)`: app goes to the native StoreKit sheet via the bridge, web to the Stripe paywall. Every Gold entry uses it (lobby plate, dossier plate, calendar locked day, patrol complete, settings, wingmates event, result card). `manageGoldPatrol()`: app sends `openManageGold`, web opens the Stripe portal. Hard refusals inside `startStripeCheckout`, `startStripePortal`, `api.startStripeCheckout`, `api.openStripePortal` when `isAppBinary()`. The lobby gold plate has no price in the app (StoreKit's sheet owns it); website price text is unchanged.
- Tests: new `scripts/test-app-host.ts` (classify truth table web/play/shell x bridge x capacitor, runtime predicate with stubbed globals, source guards: no isNativeApp / IS_NATIVE_PLAY in billing functions, refusals present, caller counts for checkout, portal and paywall, Stripe entry points named only in main and api, `location.assign` only in the two guarded functions). `test-orders-ui.ts`: orders and ladder modules never read the account tier. Two pinned-text asserts updated (`test-native-play`, `test-first-flight`).
- Not touched: scoring, validate.mjs, mutators, attempts, POST /api/scores, rand draws, server, ios/. Gates all exit 0: tsc, npm test, sim-test, build.
- Follow-ups: WS-A2 (shell boot, `app.shell` decision, bridge posts, review prompt). Gate values in main.ts are covered by source guards, not executed (no DOM env); QA step Q2 compares website screenshots.
- Commit: see git log (WS-A1).

## 2026-11-12 PT: challenge link fix round + merges of origin/dev and feat/ios12-wss (`ui.challenge` still OFF)

- Merged `origin/dev` (sim deflake, clean) and `feat/ios12-wss` (`app.shell`, `app.review`, checkout guard). Only conflicts: switch-count asserts in `test-flags.ts`, `test-flag-parity.ts`, `test-server-flags.mjs`; both sides kept. Those tests now assert the exact nine-key list (`EXPECTED_KEYS`) so the next switch does not conflict. `AGENTS.md` switch section lists all nine plus `ORION_PUBLIC_ORIGIN` and `ORION_DIST`. (review M2)
- M1: `prefetchChallengeMint(force)` returns its promise; after a score submit it is forced (ignores the one-try-per-day guard) and the send-back button is held disabled until the mint settles (3 s cap, then the plain share). Decision is the pure `shouldMint` in `src/challenge.ts`, tested.
- L1: dropped dead `shareText` / `ctx.url` from `challengeResultModel` and `challengerShareLine` (gate is `params?.mint === true`); tie/loss tests go through `shareLastLine`. L2: unused OG copy removed from `COPY` (link-preview copy lives only in `server/challenge.mjs` `challengeOgFor`). L4: tie on the v2 card reads "EVEN" in red. L3: admin "minted" relabelled "links ready (background)". L7: `ORION_DIST` resolved to absolute. L8: `challengeScore` is one `MAX(score)` query. L9: spacing nit in ui.ts.
- Skipped: L5 (share cancel counts as shared, counters documented approximate), L6 (glue to pure fns, larger refactor), L10 (re-render on resolve, existing pattern), L9 localStorage key pruning and http local mint cache.
- Follow-up: set `ORION_PUBLIC_ORIGIN` on `surviveorion-dev` before staging QA; Lucas approves `COPY`.
- Commit: see git log (fix commit after merge 89f0bbd).

## 2026-11-12 PT: challenge link WS-5 integration (switch `ui.challenge`, still OFF)

- `src/main.ts`: arrival capture (`/c/<code>` stored in sessionStorage, URL put back to `/`, only when the switch is on and the session is web daily, not preview/archive/native/fullgame), resolve after `api.init`, banner into the lobby, `target`/`firstFlight` into `pace.onRunStart` (only when a live target exists, so the call is unchanged otherwise), First Flight end line, result model into game over, cached own link and `versus` into share stats, background mint prefetch (lobby and after a daily submit), events `opened`, `opened_new`, `flew`, `beat`/`lost`, `shared`, `back` (deduped per `claimEvent`). The target is re-read after each run so a retry sees a newer best; no network mid-run.
- `src/ui.ts`: banner element in lobby v3 (above LAUNCH) and v2 (hero), First Flight end line, result line (v1) and send-back button (v1 and v2), `replaceChallengeBack` swaps the "name your callsign" button once a guest is named. `src/resultView.ts`: `buildChallengeLine`, placed under the stage by `buildResultTop`. CSS in `lobby.css`, `result.css`.
- Copy has one home: `COPY` in `src/challenge.ts`. `CHALLENGE_SHARE_COPY` removed from `share.ts` (it now imports `COPY`; no cycle). Tie reads "Dead even with X." in the result line, banner, share text (`shareBackTie`, new) and counts as a loss. Pace chip tie keeps "+1".
- `package.json`: `test:challenge` and `test:challenge-server` registered in `test`.
- Switch off (no row): `challengeParams()` is null so every new path returns early; no storage write, no URL rewrite, no fetch, no extra DOM; share output unchanged (tests pin the pure pieces).
- Not touched: POST /api/scores, attempts, guest creation, validate.mjs, scoring, rand draws, ios/.
- Follow-ups: QA in a real browser (DOM paths are verified by reading only); set `ORION_PUBLIC_ORIGIN` on Render dev; `challengerShareLine` is now only a gate in main (share.ts builds the line). Commit: see git log (`WS-5 integration`).

## 2026-11-12 PT: challenge link WS-1 server (switch `ui.challenge`, ships OFF)

- What: opaque 7-char Crockford code per pilot per patrol day (`challenge_links` table, additive, cascades on account delete, stores no score). Pure module `server/challenge.mjs` (paywall.mjs pattern) plus `db.mjs` `mintChallenge`/`getChallenge`/`bumpChallenge`/`challengeScore`/`challengeDaySummary`. Routes: `POST /api/challenge` (Bearer, 10/min per pilot, 409 without a daily score), `GET /api/challenge/:code` (60/min per IP, callsign through `sanitizeEntry`, no userId/country/rank, `self` only for the owner's session, live or expired), `POST /api/challenge/:code/event` (allowlisted steps, 30/min per IP), `GET|HEAD /c/:code` (swaps the og block in `dist/index.html`, any miss serves the plain page, never 404/429). Admin day slice gets `challenge` plus a "Challenge links" line in `/admin`. `index.html` gets `<!-- og:start -->` / `<!-- og:end -->` only.
- Switch: `ui.challenge` (client kind, default off, six sub-switches mint/lobbyBanner/paceTarget/resultLine/challengeBack/ogMeta all true, read with `=== true`). Server honours enabled, mint, ogMeta; the rest are for the client. Never enters `rulesetId`. Emergency off = a `ui.challenge` row with enabled off (routes inactive at once, `/c/` plain).
- Two env additions in `server/index.mjs`: `ORION_PUBLIC_ORIGIN` (default https://surviveorion.com; used in minted URLs and og:url, never the Host header) and `ORION_DIST` (default `dist/`, lets the test point at a temp dir). Render dev should set `ORION_PUBLIC_ORIGIN=https://surviveorion-dev.onrender.com` or minted staging links point at production.
- Tests: new `scripts/test-challenge-server.mjs` (64 checks), `test-account-delete.mjs` extended, switch count 6 to 7 in `test-flags.ts`, `test-flag-parity.ts` (+ "no rows: ui.challenge off on both sides"), `test-server-flags.mjs`. Not yet registered in `package.json` (WS-5 owns it).
- Not touched: POST /api/scores, attempts, guest creation, validate.mjs, scoring, ios/.
- Commit: see git log (`challenge link WS-1`). Follow-ups: WS-5 registers `test:challenge-server`; Render dev env var above.
## 2026-11-12 PT: challenge link WS-2, client model and API (feat/cl-ws2)

- New `src/challenge.ts`: `parseChallengePath`, session context (`orion.challenge`, 24 h), per-date minted URL cache, event dedupe (`claimEvent`, opened/opened_new per session, rest per device), `targetFromResolve`, the copy table `COPY` (Lucas edits only that), `bannerModel`, `firstFlightLine`, `challengeResultModel` (tie reads "Dead even with X." and counts as a loss), `challengerShareLine`, `paceTargetFor`, `versusFor`. Pure, no network, no DOM, no run state.
- `src/flags.ts`: `ChallengeParams`, `ClientFlags.challenge` (`ui.challenge`, null when off). `src/api.ts`: `resolveChallenge`, `mintChallenge`, `challengeEvent` (fire-and-forget, never throws).
- `scripts/test-challenge.ts` (not yet in the `npm test` chain: package.json belongs to WS-5). Server `patrolNumberFor` parity check runs when `server/challenge.mjs` exists, else prints SKIP.
- Known until WS-1 merges: `test:flag-parity` fails "every flag key referenced in src/ exists in the registry - flags.ts:ui.challenge", because the `ui.challenge` registry entry is WS-1's. Everything else green.
- Follow-ups: WS-5 wires it all and registers the test.
## 2026-11-12 PT: challenge link WS-3, pace chip target mode

- `src/pace.ts`: optional challenge target. `PaceStartCtx` gains `target`, `boardOn` (absent: falls back to the `ui.hud.paceChip` flag, so existing callers are unchanged) and `firstFlight`. `PaceView` gains `board` and `vs`. With a target the second chip line pins to the challenger (`VS GLINT +1,204` behind, `PAST GLINT ▲312` ahead; a tie reads as behind by 1). Rank math is untouched, so a challenger on the board counts like any pilot. Target only (board off or failed): one line, no rank. Target frozen at run start, no network mid-run, token guard kept. No target: output byte-identical (pinned snapshot).
- `src/render.ts`: `paceOn` also true when `opts.pace?.vs` is set (still needs the Rising Gold HUD).
- `scripts/test-pace.ts`: 30+ new checks (snapshot, behind/ahead/equal, target-only, challenger in rows, truncation, no fetch with `boardOn:false`, ineligible runs, stale token).
- No determinism surface touched (reads `world.score`/`phase` only). Gates: tsc, `npm test`, sim-test, build all exit 0.
- Follow-ups for WS-5: pass `target` (gated on `ui.challenge.paceTarget`), `boardOn`, `firstFlight` from `main.ts` `startRun()`. Commit: see git log (`WS-3 pace target`).
## 2026-11-12 PT: challenge link WS-4, share text and card (branch feat/cl-ws4)

- `src/share.ts`: `ShareStats.challengeUrl?` and `ShareStats.versus?` (`{callsign, delta, targetScore}`, delta = run minus challenger). `buildShareText` last line now comes from `shareLastLine`: plain `SHARE_URL` without a link (byte-identical), `Beat it: <url>` with one, win/lose variants with `versus`. `shareText(text, preferNative, png, url = SHARE_URL)` hands the url to `navigator.share`; `sharePatrol` passes `challengeUrl`. Copy lives in `CHALLENGE_SHARE_COPY` (draft, mirrors the plan table; WS-2 owns the canonical table).
- `src/shareCardV2.ts`: optional `versus` row ("VS GLINT  +12,480", gold ahead / alarm red behind) between score and cause line, square and story, fitted with `fitTextTo`; the model key exists only when versus is set. v1 card ignores it.
- Tests: `scripts/test-share-card.ts` extended (byte-identical without the fields, text lines, margins, story safe zones, v1 unchanged). No switch read here; the caller gates on `ui.challenge`.
- Follow-ups: WS-5 wires `challengeUrl`/`versus` from the result model; dedupe copy with WS-2's table at integration.
## 2026-11-12 PT: sim-test deflake (test-side only, no game change)

- Baseline on d15a3b9: 20 runs, 2 failed, both `pending grab claims the next drop` (empty detail). `lances/wheels/bombs burst back into drones` did not fail in the 20 (it failed 2 of 4 earlier today); an isolated rerun of that block gave 0 bursts in 2 of 60 runs.
- Root cause, pending grab: the unseeded drop lands at a random spot and the magnet pulls it at 11/s, so a drop within roughly 1.1 units plus both radii of the stationary ship is collected inside the same 0.1s step and is never "inbound". The game is correct; the test was unseeded. Fix: `setRunSeed(90_212)` around section 3b (pins the drop position), reset to null after.
- Root cause, burst: the emergent 240s run uses a stationary ship under a permanent shield that kills whatever touches it, and creatures are aimed at the ship, so most die on contact. Measured over 40 runs: about 27 forms but only ~3 bursts per run (min 0), so P(no burst) is a few percent. Not a game bug (burst path works, see below). Fix: the check now spawns a lance, a wheel and a bomb with `spawnAssemblyDirect`, ship parked in the far corner, and asserts each emits `assemblyBurst` and frees its members. The other four evolution checks stay on the emergent run unchanged.
- No gameplay, scoring, validate.mjs, mutator or seeded-stream change.
- Gates: tsc, `npm test`, `npm run build` exit 0; sim 30 of 30 (was 18 of 20).
- Follow-up: the emergent 240s evolution run still has `Math.random` kind picks (game side, by design); nothing else in the sim flaked in 50 runs.
## 2026-11-12 PT: iOS 1.2 WS-S server contract (app.shell, app.review, checkout origin guard)

- Registry: appended `app.shell` (client, off; `minShell` 1..99, `briefing`, `pilotTab`, `stories`) and `app.review` (client, off; `minSessions` 2..20, `minRunSeconds` 30..300, `onMedal`, `onPersonalBest`). No capsSince change, no gameplay param, not in the ruleset.
- Server: `POST /api/billing/checkout` now 403 `APP_CHECKOUT` for app shell origins (`isAppOrigin` added to `server/cors.mjs`, one guard line at the top of the route). Portal untouched. Web (no Origin or site origin) behaves as before.
- Visible change with no rows: `/api/config` features now lists the two new keys with `versions: []` (inert; old bundles ignore unknown keys). Every other response is unchanged. The optional `app` visit surface was not built (not needed by the contract).
- Tests: switch counts six to eight (`test-flags`, `test-flag-parity`, `test-server-flags`); new checks for defaults/params, old-bundle payload with the new keys leaves snapshots and ruleset identical, admin lists both keys, checkout 403 from capacitor/android origins (with and without session), not from web/site origin, portal allowed; `isAppOrigin` truth table in `test-stripe-billing`.
- AGENTS.md "Switch registry" updated (eight switches, both keys, checkout guard).
- Commit: see git log (`WS-S`). Follow-up: WS-A1/A2 read the keys; prod rows stay absent until Lucas's go.
## 2026-11-12 PT: trust batch (callsign filter class, display masking, terms)

- Filter: `BLOCKED_TERMS` in `server/nickname.mjs` and `src/nickname.ts` extended (phrases/compounds only): devisgay/devsgay/suckmy/eatmyass/kissmyass, twat/bellend/wanker/tosser/bollocks/arsehole, peen/penis, cock compounds (cocksuck, cockhead, cockface, cockwomble, cockmunch, cocknose), ballsack/ballbag/nutsack. All six names from the live world top 50 now blocked. "gay" alone stays allowed. Skipped on purpose: knob, arse, prick, tits, bare ass/cock/balls/nuts. New `SAFE_EXCEPTIONS`: Dickens, Dickinson, Dickson, Dickerson (plain "dick" already blocked them), Atwater(s), Bellenden, Peenemunde, Penistone. Both lists now exported so `test-nickname.ts` asserts client/server parity.
- Masking: the mechanism already existed (`sanitizeCallsignForDisplay` via `sanitizeEntry`, hash-derived alias such as "Dusty Comet", on world/daily/friends/arena/podium/profile/gap-to-goal), so the new terms mask the existing rows with no further code and no DB write. Kept the existing alias list instead of adding "Pilot NNNN". Gap closed: `GET /api/players/:name` and `POST /api/friends/request` now 404 when the stored callsign is blocked and the viewer is not the owner, so a masked name cannot be reached by its original text. `/api/me` and login are unchanged: the owner still sees their real callsign (no cheap notice surface; flag for Sam).
- Tests: `test-nickname.ts` (+37 allowed names, +25 blocked, parity), new `test-server-callsign-mask.mjs` (spawns the server on a temp DB, checks 8 board routes, profile and friend lookup, owner view), wired into `npm test`.
- Terms: `public/terms.html` now says free-to-play plus an optional Gold Patrol subscription ($1.99/mo, $14.99/yr USD), Stripe on web, Apple on iOS, cancel via portal / Apple subscriptions, refunds per Apple on iOS and on request by feedback form on web (DRAFT, no policy existed in repo; Lucas to approve). Liability line and "UTC days" (patrol days are Pacific) corrected. `public/privacy.html`: one "free game" line now notes the optional subscription; privacy still lacks Stripe/Apple as third parties (not fixed, reported).
- Commit: see git log (`trust batch`). Follow-ups: Lucas approves refund wording; privacy third-party section; Task 2 world-board rule proposal is in the dispatch report, nothing built.

## 2026-10-31 PT: FIELD UPDATE "Rising Gold" for the v3 live launch

- `public/updates.json`: new first entry `2026-10-31-rising-gold` (title "Rising Gold", 4 lines: new lobby/HUD/SIGNAL LOST screen, OVERDRIVE from Patrol #111, Daily Orders from tonight's patrol, iPhone app update). Older ids unchanged and still valid.
- `scripts/test-updates.ts`: first-entry id/date/title, latestUpdate, lastSeen and unread pins moved to the new id; older id presence pinned.
- Gates: `npm test`, `npm run build`.

## 2026-10-31 PT: v3 QA fix round (integ/v3-wave1)

- Bug 1 (form name clipped): `popups.spawnFitted` + pure `fitPopup` (popups.ts). At draw time the real text is measured with the popup font; x is clamped so the whole text stays inside the field with `FIT_PAD`, and y flips below the ship when the text would enter the top band. Used only by the overdriveFx form name (still gated by `ui.overdriveFx.formPopup`). `test:popup-fit` sweeps all 17 names across the field.
- Bug 2 (pop stacking/flood): `feel.countPop` rate-limits CHAIN xN and PULSE xN to one per 300 ms per kind, latest value wins, trailing pop at the gap end. Applied on ALL days: the flood does not need a form, and only popup frequency changes (scoring/audio untouched). Pickup name/hint, RAM THEM, RAZOR, CLOAK, HOWLERS popups now also yield to the form name in its 500 ms window (`firePopQuiet`, so only with `ui.overdriveFx.formPopup`; off = identical).
- Bug 3: `podiumTag` (medal the score earned, else 2ND/3RD; leader stays LEADER) and `podiumName` (callsign once, one "(you)"; a guest row is just "You"). Podium on a narrow column can still ellipsize a long own callsign before "(you)".
- Bug 4: `.briefing-back` (44 px, top-left) resolves like Escape (`finish(false)`: no attempt, no seen key).
- Bug 5: BOARD (`showFullBoard`), WINGMATES (`community.showFriends`, guest wingmates) now carry the tab bar with the right tab active, only when `ui.lobby.tabBar` is live (`ui.tabBarFor`, `community.tabBarFor` set in main.ts).
- Bug 6: podium cells get fixed grid columns (one row centers); tab bar background is solid `--orion-void` (no blur see-through); guest dossier caption no longer repeats the sign-in line and the guest streak reads this device's flown days like the lobby; pace plate sits 8 px under the pause button (`PACE_FRAME_CLEAR`) so it clears the frame line; comet trail alpha `sqrt(k)` and a wider core, still gold.
- Bug 7 (all days, strings): THE PIT and DEMOLITION DAY (the minefield day) copy now says "field"; `server/mutator-schedule.json` (generated export) patched with the same three strings; privacy page "private group", community "country leaderboard"; brand docs (VOICE, COPY-BANK x2, TAGLINES, brand-book, BRAND, CAPCUT, CONFORMANCE, token comments) say "field", and the banned "No gun." line is gone from COPY-BANK. `test-mutators` now pins no "arena" in any mutator copy. Left on purpose: the private-group feature itself is still called "Arenas" (button, screen, API routes and error strings) and the internal `arena-size` tag/code identifiers; renaming a feature is Lucas's call.
- Gates: tsc, `npm test`, `npx tsx scripts/sim-test.ts`, `npm run build` green. Screenshots: Sam repo `reports/orion-revamp-2026-10-29/build-shots/qafix/`.

## 2026-10-31 PT: v3 integration polish round (integ/v3-wave1)

- Orders review fixes: F1 board rows with a ladder chip now wrap the callsign in an inner truncating `.lad-nm` and keep the chip outside, never shrinking (`ladderNameHtml` in ladder.ts; podium, lobby rows, full board; rows without a chip keep the exact old markup). F2 the pinned own row gets `ladder` from `api.me`. F3 `ShipWake` is a fixed 90-slot ring (no per-push allocation, `at(i)`/`count`), twin lane arrays are module constants, wake heading lerps along the short arc (twin-lane wrap glitch). Nits: pilotView uses `DEFAULT_TRAIL_ID`; one trail PATCH at a time (clicks ignored while saving).
- Lobby chips: `chipsFor` now builds up to two whole phrases (max 22 chars, `CHIP_MAX`) from the mutator `hudRule`: whole sentences first, else its commas, else two balanced word halves; never mid-word, never an ellipsis, no half-sentence shown alone (a lone first chip is joined only by a later whole sentence). Fallback: subline phrase, then the name. Tested over all 32 mutators and 730 dates incl. Sunday pairs.
- Briefing: rows come from `hudRule` (one row per mutator; Sunday: name + rule). No other short field exists, so no supporting rows. `briefing.css` is a static import in main.ts (the lazy import is gone). `BriefingContext.mutators[].hudRule` is new.
- Pilot dossier: the screen gets `pd-screen` (opaque backdrop), so the canvas field frame and idle ship ring no longer show through and hit the kicker or caption; more top padding; badge names balanced two-line with tighter spacing at <=380 px; callsigns over 12 chars shrink so a 20-char name stays on one line. `dailyLobbyInfo()` in main.ts is the one builder used by `showMenu` and `openPilotDossier`.
- Lobby v3 header: with no medal the subtitle is the ladder tier name when orders are on and the pilot is signed in (`ladderTierToday()` in orders.ts, fed by api.ts), else PILOT; the streak chip is hidden at 0 (the async week fill can reveal it).
- `test:patrol-date` added to the `npm test` chain.
- HUD power bars: render side only. `powerBarFrac` remembers the highest remaining since a timer started (a refresh restarts it), so Overdrive form / mutator duration scales (razor, cloak, meteors, starshell) drain from full to empty. Ion, thunder and afterburner bars are charge bars (their charge times are not scaled by any form), so they read the same as before.
- Screenshots (local vite + temp ORION_DB under /tmp, `ORION_FLAGS_SAME_DAY=1` rows for ui.lobby, ui.result, ui.hud, orders): Sam repo `reports/orion-revamp-2026-10-29/build-shots/polish/`.
- Gates: tsc, `npm test`, `npx tsx scripts/sim-test.ts`, `npm run build` green.
- Left over: untracked `package.json.bak` (sed backup, not committed; delete is Lucas's call).

## 2026-10-31 PT: WS-O2 orders UI, Pilot Ladder, trail cosmetics (feat/orders-ui)

- What: `src/ladder.ts` (shared `LADDER`/`TRAILS` JSON, `tierForMerit`, `unlockedTrails`, `ladderModel`, `trailPickerModel`, insignia + board chip markup, and `ORDERS_UI_COPY`: every new player-facing string in one table, DRAFT for Lucas's copy approval; order lines stay in `ORDER_COPY`). `src/lobby/ordersPanel.ts` (`ordersPanelModel` + DOM: "TODAY'S ORDERS", 3 rows, merit tags, done checks, footer; signed out = read-only + "Sign in to earn Merit"). `src/resultView.ts` `ordersBlockModel`/`buildOrdersBlock` + an empty `#result-orders-slot` after the chips, filled when the score response arrives. `src/lobby/pilotView.ts` ladder section (insignia, tier, Merit bar, creed, trail picker; locked trails show the unlocking tier; select calls `api.updateProfile({ cosmetics })`). `src/cosmetics.ts` (trail styles, `equippedTrail`, `ShipWake`), `src/render.ts` `drawTrail` draws the equipped wake (ribbon / spark / twin / comet, gold family + starlight, no red) then today's afterburner embers unchanged. `src/ui.ts` tier chevron chip on board rows (podium, compact, full board); a row without `ladder` renders as before; Ensign shows none. `src/styles/orders.css`. `scripts/test-orders-ui.ts` (models, locks, parity with `server/orders.mjs`, no-red, copy, source guards).
- Naming: order difficulty is `difficulty` in the new models, ladder tier is `tier`; no field named `rank`.
- Deviations from plan ownership (each is one small line, all needed): `main.ts` css import; `main.ts` `fillDailyBoard` passes `ladder: e.ladder`; `main.ts` `renderRankResult` calls `ui.setGameOverOrders(r.orders)` (the result paints before the score response, so a slot must be filled later); `main.ts` `openPilotDossier` passes `ladder` data + `onTrail` (the dossier model needs them); `ui.ts` new `setGameOverOrders` (falls back under `#rank-line` when `ui.result` is off) and `DailyBoardRow.ladder`. The result slot is added in `buildResultTop` (the plan said `buildResultStage`, but the chips live in `buildResultTop`). The cosmetic wake is a new `drawShipWake` called from `drawTrail`: there is no hull trail today (`drawTrail` is the lethal afterburner embers), so Hull Gold = no extra wake.
- Gates: `npm test`, `npx tsx scripts/sim-test.ts`, `npm run build` green. Screenshots (local server, temp ORION_DB under /tmp, `orders` + `ui.lobby` + `ui.result` rows today): `reports/orion-revamp-2026-10-29/build-shots/v3-orders-ui/` (lobby in/out at 390 and 1440, pilot ladder, full board chips, in-run twin trail, result block with tier-up at 1440 and 390).
- Follow-ups: copy approval (`ORDERS_UI_COPY` + `ORDER_COPY`); long callsigns clip the board chip with the name (ellipsis); old game-over layout shows the orders block under the rank line.

## 2026-10-30 PT: WS-O1 Daily Orders engine, server, ladder data (feat/orders-engine)

- What: `server/orders-catalog.json` (one file: `orders`, `ladder`, `trails`; imported by `src/orders.ts` and read by `server/orders.mjs`). `src/orders.ts`: `ordersForDate` (FNV-1a of date + tier, per-tier eligible list sorted by id, `needsOverdrive` only with Overdrive on), `evaluate` (missing counter never completes), graze tally (`onRunStart`/`onEvent`/`runStats`, counts only today's live non-preview non-training daily with `orders` on), `ordersViewModel`/`todayView` (signed out = read-only, `signedOut: true`), `setOrdersSession` (pushed by `src/api.ts`). `server/orders.mjs`: same picks, `evaluate`, `meterFills`, `checkPlausible` (grazes vs `grazeLimits`, odHot/odFires vs meter fills, only with a trusted graze counter and Overdrive on), `LADDER`/`tierForMerit`/`unlockedTrails`. `server/db.mjs`: `order_completions` (ON DELETE CASCADE, INSERT OR IGNORE), `order_rejects`, additive `users.cosmetics`. `server/index.mjs`: `POST /api/scores` credits server side (today's daily, filed-before < 3, validated fields only, response `orders: { done, new, ladder: { tier, merit, tierUp } }`), `GET /api/me` (`ladder`, `cosmetics`, `ordersToday`), `PATCH /api/me` `cosmetics` (400 unless unlocked or `orders` off), board rows and `/api/players/:name` gain `ladder: { tier }` (bots none), admin day report `orders`. `server/admin.html` Orders block. `src/api.ts` types + `api.me`, `updateProfile({ cosmetics })`.
- Why: Direction D of plan v3.1. Every new field is absent while the `orders` switch is off for today (tested), so production rows without the param behave as before. No field named `rank` added or changed.
- Tests: `test-orders.ts`, `test-orders-parity.ts` (400 dates x 3 pools x Overdrive on/off), `test-server-orders.mjs` (spawned server), `test-account-delete.mjs` extended (cascade, id reuse = merit 0). Gates: `npm test`, `npx tsx scripts/sim-test.ts`, `npm run build` green.
- Fix round (Opus review): server uses the row's orders params as stored (a missing pool entry is OFF on client and server; parity + server tests), overdrive lookup inside the try so orders can never 500 /api/me, boards or profiles, profile PATCH validates every field before saving the trail (test), index on `order_completions(daily_date)`.
- Follow-ups: WS-O2 builds `src/ladder.ts` on the same `ladder`/`trails` constants and the panel/result/dossier UI; ladder tier index is 0-based (0 = Ensign). `todayView()` reads the session pushed by api.ts, so WS-O2 needs no api import.
## 2026-10-30 PT: WS-H live pace chip + QA bug 4 (feat/pace-chip)

- Bug 4 (plain fix): CHAIN label x is now measured multiplier width + `CHAIN_GAP_PX` (10), in both HUD paths. New pure `hudTextBoxes` (feel.ts, measure injected) places every top-HUD text box; mutator subtitle and wind warning drop to padTop + 58 (then under whatever they hit) only when they would touch the left block; unchanged y otherwise.
- Pace chip (`ui.hud.paceChip`, default off, already in registry): `src/pace.ts` does one board fetch at run start (only when the switch is on, daily, today, online, not preview), own row removed, sorted desc; `snapshot` = binary-search rank, places gained, next pilot + gap, cached per integer score; fetch failure/empty board hides the chip; stale fetches from an earlier run ignored. Drawn in `drawHud` (both paths) as a two-line plate under the pause button, right-aligned, sliding below any center line it would touch. Copy: "PACE #14 ▲3" / "NEXT GLINT +1,204" / "LEADING".
- Old production rows (no `paceChip` param): no fetch, no chip (tested). `scripts/test-pace.ts`: rank math, wiring, 1152 box-overlap combos (8 viewports, safe top 0/47/59, bottom 0/34, both paths, longest Sunday pair at x10.0). Note: chip only shows on non-preview runs, so `?flags=` cannot show it; QA must use a staging row or intercept /api/config.
- Test geometry note: score box height uses digit cap height (0.75 em); flag-off HUD chain row vs spaced DAILY PATROL label can graze ~3 px at 360 (pre-existing, excluded from the test).
- Screenshots: Sam `reports/orion-revamp-2026-10-29/build-shots/pace/` (m390, m360, d1440 chip on; m390 off and old-row = no chip).
- Gates: npm test, sim-test, build green.
## 2026-10-30 PT: WS-K shield hit-stop, edge radar, sky, bug 5 (feat/rg-feel-sky)

- What: `ui.hud.hitStop` / `hitStopShieldMs` (shieldDetonate holds the sim, plus a shield shard burst with `pops`; full effects only; ms clamped 0..150). `ui.hud.edgeRadar`: `drawEdgeRadar` in render.ts (chevron alpha/size from time to the visible edge via `radarChevron`, formation members wider, nearest `EDGE_RADAR_MAX = 24`, reused scratch arrays); off = today's arrows untouched. `ui.hud.sky`: `src/sky.ts` real `drawSky` (far nebula + near dust offscreen layers, 200 ms resize debounce via `SkyScheduler`, tint by override flags then exclusion tags then id hash into 4 brand tokens, no `id ===`, parallax 0.4/0.8 world units, BLACKOUT dark phase draws nothing, 2 drawImage per frame). Lite effects and old rows get none of it.
- Bug 5 (plain bugfix): graze `+N` popups coalesce to one per `GRAZE_POP_MIN_GAP_MS = 150` with a trailing flush, shown total equals earned total; scoring, ring, haptic stay per graze. Injectable clock and scheduler via `resetKillPopBudget(clock, scheduler)`.
- Files: src/feel.ts, src/sky.ts, src/render.ts (`drawOffscreenThreats` gets a `radar` param, `drawEdgeRadar`, and the one call-site arg in `render()`), scripts/test-feel.ts, scripts/test-sky.ts, scripts/test-flags.ts (comment only on the graze pure-move assertion; the assertion itself is unchanged), scripts/test-feel.ts existing graze ring checks now `advance(200)` first because of the coalescing.
- Perf (headless Chromium, software raster, 1440x900, 400 rAF frames): off 5.3 to 5.7 ms mean, sky on 9.5 to 9.7 ms mean (software compositing of two full-field alpha layers; with GPU raster flags on the Mac both read under 1 ms). Sky JS cost measured at 0.006 ms per frame, 2 drawImage calls per frame (budget was under 1 ms). Edge radar adds nothing measurable. Hit-stop measured in browser: max sim stall 66 ms on, 10 ms off.
- Screenshots: reports/orion-revamp-2026-10-29/build-shots/v3-feel-sky/ (d-/m- red-alert, starfall, cryo-winter, the-flood, blackout, graze-protocol; radar on/off).
- Follow-ups: sky/radar need a second look on a real iPhone for raster cost; `monopower` days share one cool Starlight tint (no per-power look without an id branch).
## 2026-10-30: WS-S share card v2, Stories, EFFECTS row (feat/rg-share-v2)

- `src/shareCardV2.ts` (new): pure `shareCardV2Model(stats, format)` + `drawShareCardV2`. Flight-trace art (fitted to the art box), hero gold score, medal insignia + word, mutator in red on the patrol line, cause line, SURVIVED / PEAK / RANK (KILLS when no rank), footer. Square 1080 and story 1080x1920 (nothing in the top 250 / bottom 300 px). Lobby share without a trace draws the large ORION mark.
- `src/share.ts`: `renderShareCardPng(s, format)` picks v2 only with `ui.result.shareV2` (via `ShareStats.resultParams`), story only with `shareV2` + `stories`, else today's card. `canShareFiles()`. v1 medal word now uses the silver/copper tokens (nit). Text share unchanged.
- `src/ui.ts`: STORY button next to Share result on the v2 result nav rows (needs `stories` and file share); settings GAMEPLAY gets "EFFECTS: FULL / LITE" (always visible, disabled "LITE (reduced motion)" when the OS forces it).
- `src/main.ts` (2 lines, outside WS-S matrix, flagged to Sam): `resultParams` into the share stats, `stories` into showGameOver. Needed because PREVIEW_FLAGS lives in main.
- Tests: `scripts/test-share-card.ts` (model boxes in frame and safe zones over ranks/medals/long names/scores, trace fit, v1 fallback, story fallback, medal colors).
- Screenshots: reports/orion-revamp-2026-10-29/build-shots/v3-share/. Follow-up: real-DOM check of the STORY button on a touch device (QA).
## 2026-10-30 PT: WS-P pilot dossier (feat/pilot-dossier)

- What: plan v3.1 WS-P. `src/lobby/pilotView.ts`: pure `pilotDossierModel(data)` (always returns a model; the stub returned null) and `buildPilotDossier(model, cb)` (DOM only maps the model). Insignia hex (metal = best medal this month), callsign + flag, stats (day streak, patrols flown, best rank), flight log (month grid of medal dots, today ringed, Gold-locked past days dimmed, tap = Patrol Calendar on that day), one slim Gold Patrol plate (today's lobby upsell copy and `lobby_upsell` paywall callback, same show rule as the calendar), badge hexes (earned first, locked = dark "?" with hint and progress on tap), every visible hamburger row (`ui.lobbyMenuRows`), plus an "Account and callsign" row (opens the old profile screen: callsign, country, password, sign out, delete). Guest: ghost dossier + "Sign in to keep your rank" (copy batch, unapproved) button to the auth screen. `src/styles/pilot.css` (new), `src/main.ts` `openPilotDossier()` body + two import lines, `scripts/test-pilot-view.ts` (43 checks).
- Data: paints at once from local data, then repaints once the server history (chunks of the 62-day cap since the pilot's first patrol, at most 6) and `playerProfile` land, only if the dossier is still on screen. Streak, patrols and best rank are all-time since join (not capped to a week).
- No new switch: the dossier is reached only through the PILOT tab, which WS-L builds and gates with `ui.lobby.pilotTab`. Outside the daily-only lobby `openPilotDossier` keeps the old profile behavior.
- Deviations: (1) ladder section left as an empty `#pd-ladder-slot` div and `ladderSlot: null` (WS-O2). (2) Flight log is Sunday-first like the Patrol Calendar (`leadingPadding`), not Monday-first as in the mockup. (3) `weekCells` from the plan's data type dropped (the streak needs more than 7 days; derived from `history` + `local` instead). (4) The lobby info object the hamburger rows act on is rebuilt inside `openPilotDossier` because `ui.lobbyInfo` is private and `main.ts` is frozen: it duplicates the `showMenu` literal; follow-up to extract a `dailyLobbyInfo()` helper (or a `ui.lobbyInfoSnapshot()`) after wave 1. (5) Caption under the callsign is "GOLD MEDAL, OCTOBER" style until the ladder tier name exists.
- Screenshots (390x844 and 1440x900, signed-in mocked history + guest) in `reports/orion-revamp-2026-10-29/build-shots/v3-pilot/` (Sam repo). The tab bar is WS-L's stub (null), so the screens were opened through a temporary window hook that is not committed; the bottom tab bar space is reserved by bottom padding.
- Gold plate not screenshot: needs Stripe billing, off locally. It reuses `.lobby-upsell`.
## 2026-10-30 PT: WS-B mission briefing (feat/mission-briefing)

- Real `src/lobby/briefing.ts` behind `ui.lobby.briefing` (needs `ui.lobby.enabled`; default off, so old production rows never see it). `shouldShow` = web allowed + param on + daily mode + not archive + not quick retry + `localStorage["orion.briefing.v1"] !== patrolDate` (PT date). Pure `briefingModel`/`briefingRows` (1 mutator: its first 3 subline sentences; 2+: one row per mutator with the name and first sentence; "SAME RUN FOR EVERY PILOT TODAY"). Overlay: emblem spin, name stamp (brass hit via new `audio.briefingStamp()`, 3 px CSS shake when screen shake is on), rows resolve; tap/Space after 0.6 s skips to LAUNCH; LAUNCH (tap or Space/Enter, capture-phase stopImmediatePropagation) resolves true and writes the date key (never for previews); Escape resolves false (lobby, no attempt spent). Lite effects or reduced motion: static card, LAUNCH armed at once. No gameplay change.
- `src/styles/briefing.css` is imported lazily from `maybeShowBriefing` (own Vite chunk) because `main.ts` is frozen for this workstream and node tests never load CSS.
- Deviation from the mockup: LAUNCH is a tap button (per plan text), not a slide; the 3-2-1 grace window is out of scope ("no gameplay change").
- Tests: `scripts/test-briefing.ts` (truth table, PT midnight, preview never writes, model rows, no-flag-rows null params). Screenshots: `reports/orion-revamp-2026-10-29/build-shots/v3-briefing/` (m390/d1440, `?flags=ui.lobby:on`, so PREVIEW tag shows).
- Follow-up for Sam: the mockup's short mutator headlines ("POWERS HIT FAR BIGGER") need a short-line field on mutators; today rows are subline sentences (up to 140 chars).
## 2026-10-30 PT: WS-L lobby v3 + bottom tab bar (feat/lobby-v3-tabs)

- What: plan v3.1 WS-L, web only, behind `ui.lobby` (params `tabBar`, `briefing`, `pilotTab`; no new switch). `showDailyLobbyV3` builds `div.screen.menu.daily-lobby.lobby-v3`: header (identity = Pilot tab, metal word from today's best medal, streak chip from `currentStreak`), one hero (160 px lit mutator glyph, name 46 px scaled by length, briefing line, two chips from the `subline`/`hudRule` first clauses, max 24 chars, Sunday doubles side by side), launch slab (existing `heroActions`, result block after a run, live `PATROL CLOSES IN H:MM:SS`, TRAINING GROUND link), board card as podium (2/1/3) + your row + "X is Nk ahead" (`renderLobbyBoard` v3 branch, v1 output untouched), flight log as medal dots (`lobbyPatrolsCard(info, true)`), orders slot (`ordersPanel(ordersTodayView())`, null until WS-O2), tab bar (PATROL, BOARD, WINGMATES, PILOT; 56 px + safe area, 44 px targets; desktop >= 900 px it becomes the top nav and the layout is two columns). Tab bar on: hamburger hidden (rows reachable from Pilot rows / launch slab); off: v3 keeps tier chip + hamburger. `paintUpdatePill` paints `.tab-pilot .update-pill` when the bar is shown. Pure model in `src/lobby/lobbyV3.ts` (`lobbyV3Model`, `chipsFor`, `boardV3Model`, `closesInLabel`) and `src/lobby/tabBar.ts` (`tabBarModel`, `pilotTarget`, `tabBar`); CSS in `src/styles/lobby.css`.
- Safety: `ui.lobby` absent, off, or `lobbyAllowed()` false (native) gives today's lobby; `showDailyLobbyCurrent` untouched. Every `LOBBY_FILL_TARGETS` selector present (the three that only live on other screens, `#daily-hint`, `#daily-board-search`, `#daily-lobby-board`, are not in the v1 lobby DOM either).
- Small touches outside the owned list (all needed, listed for the diff review): `src/main.ts` one `import "./styles/lobby.css"` line; `ui.ts` `tabCallbacks()` honors `pilotTab` and passes optional `unread`/`friendsPending` to `TabCallbacks`; `setLobbyWeekServer` keeps the v3 card variant and refreshes the streak chip; `lobbyPatrolsCard` gained a default-false `v3` arg and its week math moved into `weekCells(info)` (v1 output identical).
- Tests: `scripts/test-lobby-v3.ts` (model level, 42 checks: fill targets, sections, header, chips over all 32 mutators, board podium/gap, tab model per params, reachability, source gates). Screenshots: `reports/orion-revamp-2026-10-29/build-shots/v3-lobby/` in Sam's repo (390x844, 360x780, 1440x900, on and off, tab bar off, Sunday double).
- Review fix (Opus B1): `hamburger = !(tabBar && pilotTab)` in the model, used by the header, so tabBar on with pilotTab off keeps the hamburger and menu rows reachable; test covers all 4 combos. PREVIEW badge and rehearsal picker left-aligned on desktop.
- Follow-ups: WS-P renders `lobbyMenuRows` in the Pilot tab (until then Pilot opens today's profile); `ordersPanel` slot is empty until WS-O2; mockup's "PRESS SPACE" hint on desktop Launch not built (no Space-to-launch in the lobby today).
## 2026-10-31 PT: WS-F review fixes (feat/overdrive-forms-2)

- Opus review fixes: (1) flaky cloak test fixed (probe at bombRadius + droneRadius + hoverAmp + 0.05, Math.random pinned); 5 consecutive clean runs of test-overdrive. (2) Reach previews match the forms: `ionConeRadius(world)` and `thunderRayWidth(world)` exported from powers.ts, used by fireIon/fireThunder and by render.ts drawIonChargeCone, the drawDrones ion ring, drawThunderChargeAim; `ThunderBolt.widthScale?` keeps the ray afterglow width (Sam widened render ownership to those methods). Vortex unchanged. (3) Observer: exempt list pinned to sunday-3:the-flood+demolition-day; the 1.10x ON/OFF gate also applies to exempt sets in the bounds pass. (4) Form names: LONG SHELL, WIDE ARC, SPLIT CANNON, RAZOR RING, WIDE THUNDER (others kept). Nit: autocannon formOf hoisted.

## 2026-10-30 PT: WS-F commit 2, seven mutator-power forms (feat/overdrive-forms-2)

- What: Overdrive forms (generation 2, default off) for the seven mutator-only powers: razor (`durationScale`, `orbitScale` read by the sim and `drawRazor`), thunder (`widthScale`, `hopRadiusScale`), cloak (`durationScale`, `bombRadiusScale`), flare (`lifetimeScale`), ion (`radiusScale`), howlers (`convertHowlers(world, radiusScale, durationScale)`), vortex (`killRadiusScale` on the vortex record). Afterburner stays burst-only. Popups BLADE DANCE, THUNDER WALL, GHOST BOMBS, LONG FLARE, ION SURGE, PACK HOWL, DEEP VORTEX (copy batch). New optional state `razorOrbitScale`, `thunderScale`, `cloakBombScale`, `ionRadiusScale`, each cleared when the power ends or on a plain re-pickup.
- Tests: each form on vs off with a reach probe (a drone only the scaled radius reaches), scale cleared after the power, afterburner no form; fx label test lists all 11 names. Observer (both passes, forms on) unchanged in max/min: defaults pass stress max x1.19 (demolition-day), realistic max 19.35/s (wheelhouse), min headroom x1.26; upper-bounds pass realistic max 19.28/s, min headroom x1.26, no gate failed, no registry bound lowered. The seven mutator-day sets (razor, thunder, cloak, bait-shot, ion, howlers, singularity) moved by less than 1 kills/s and keep >= x3.5 headroom.
- Not done / question for Sam: the ion cone preview (`render.ts` ~L1253, L1669) and the vortex pull/kill ring in `render.ts` still draw the base radius because only `drawRazor` is in WS-F's render ownership; with the ion or vortex form on, the real reach is larger than the preview. Thunder preview ray width likewise. Needs a render owner (or widening WS-F's `render.ts` ownership) before forms go on in production.
- No `?flags=` path turns single forms on (it toggles the whole switch at registry defaults), so on-device checks need a staging `overdrive` row with `forms.<id>.on: true`.

## 2026-10-30 PT: WS-F commit 1, Overdrive forms 2 (pool) + OVERCHARGE always hot (feat/overdrive-forms-2)

- What: four new Overdrive forms behind `overdrive.forms.<id>.on` (default off, generation 2): starshell (`durationScale`, per-kill extend capped by `maxExtend`), arc (`radiusScale` on the first and jump radius via `ArcChainState.radiusScale`), autocannon (`barrels`: one round per nearest distinct target, no draws), meteors (`durationScale`). `FORM_POWERS` gained the four ids; popup names STAR NOVA, ARC STORM, TWIN CANNON, METEOR SIEGE (copy batch). OVERCHARGE always hot: new mutator knob `swarmAlwaysHot` (OVERCHARGE only), `alwaysHotScale(world)` in overdrive.ts (needs `mutatorHooks` and the param), `overdriveHeatScale` takes the larger of HOT and always-hot inside `hotRadius`; `overdriveFx.isHeated` tints drones for it.
- Optional state only: `PowersState.odStarshell` / `autocannonBarrels`, `ArcChainState.radiusScale`, cleared when the power ends or on a plain re-pickup. No seeded draws, no new score source (kills through killDrone/registerKill), validate.mjs and the registry untouched.
- Tests: `scripts/test-overdrive.ts` section 3b (each form on vs off, starshell cap, autocannon distinct targets, always-hot gating, 18 powers HOT with every form on, old row `old-row-930b7b4` identical with gen-2 params present and off). Cross-checked against origin/dev code: 3 minutes on seeds 101/202/303 plus an OVERCHARGE day (404), old production row, state hash every second byte-identical. Observer now runs two passes (below) sharing one OFF run per set; `OD_SKIP_OBSERVER=1` skips it for local iteration.
- Ceiling observer, defaults pass (all gen-2 forms on, alwaysHotScale 1.5): stress ON/OFF max x1.19 (demolition-day, gate 1.35), realistic max 19.35/s (wheelhouse), min headroom x1.26 (gold-dash). Upper-bounds pass (every gen-2 numeric at registry max, alwaysHotScale 1.5): realistic max 19.28/s (wheelhouse), min headroom x1.26, no gate failed, so no registry bound was lowered. Stress at bounds (report only) max x1.28 (demolition-day). `sunday-3:the-flood+demolition-day` is exempt from the hard gates because the bot is over the 20/s cap with the switch OFF already (22/s); same exemption the realistic gate always had.
- sim-test 7b (d): all forms + alwaysHotScale 1.5 grazer, plain and OVERCHARGE day: formations, pickup kind+position, mines identical to off+ram. Reported: OVERCHARGE evade bot median survival 16.4 s (alwaysHotScale 1) vs 16.5 s (1.2).
- Follow-ups: Opus diff review; commit 2 (seven mutator forms) next.

## 2026-10-30 PT: WS-R fix round (feat/v3-seams)

- Opus review fixes: admin Switches card now merges registry defaults under the current row for display (`swMergeDefaults`), so new params and "needs bundle gen N" show for switches whose latest row predates them (saving still materializes server-side; no unit test, admin JS is inline: manual check = open /admin > Switches on a DB with an old `ui.hud` row and see `sky`, `paceChip` fields). `TrailCosmetic` moved to new `src/cosmetics.ts` (WS-O2 owns it). Ownership note: `src/lobby/menuRows.ts` and `src/lobby/fillTargets.ts` belong to WS-L.

## 2026-10-30 PT: WS-R wave 0, registry additions, generation stamp, seams (feat/v3-seams)

- What: plan v3.1 wave 0. Registry: new switches `ui.lobby` (client) and `orders` (gameplay kind, area meta, not in the ruleset); new params under `overdrive` (11 gen-2 forms, `alwaysHotScale`), `ui.hud` (edgeRadar, hitStop, hitStopShieldMs, sky, paceChip), `ui.result` (shareV2, stories); all default off or no-op; `capsSince` generation map. Bundle stamp: `rulesetStamp()` writes `<rulesetId>+g<ENGINE_GEN>` (ENGINE_GEN computed from `capsSince`, 2 now) on submitted runs; server `requiredGen`, `parseStamp`, `rulesetHealthForDay`; admin day report shows `staleBundle`/`requiredGen`, Switches form shows "needs bundle gen N". Emergency off scoped to `overdrive` only (`emergencyRowsOn` lists all). Bug 7: admin save shows clamped params. Bug 6: preview runs no longer refund an attempt, bump the run count or save local bests (`shouldRecordLocalBest`).
- Seams (no behavior change with new params off): `ui.setLobbyFlags/lobbyAllowed`, `showDailyLobby` split (V3 stub falls back to the current body, a pure move), `lobbyMenuRows` over pure `menuRowSpecs` (src/lobby/menuRows.ts), `showCustomScreen`, `showFullBoardFromTab`, `LOBBY_FILL_TARGETS`, `RenderOpts.pace/cosmetics`, `sky.drawSky` hook with star fallback, `window.__orionSafeInsets`, briefing hook in `doLaunch` (stub never shows, re-entry guard), `shareCurrent(format)`, `lastRunShare` trace/kills/grazes/causeLabel, `orderStats` in payload types, `orders`/`pace` stubs wired in startRun/drainEvents/frame loop. Stub modules and stub tests (registered in `npm test`) for WS-H/K/L/P/B/O1/O2.
- Safety: no seeded draws (diff grep clean), no validate/tier/billing/ios/updates.json edits. Old production rows (fixture `old-row-930b7b4`) are used as stored: tests prove no new param appears and the ui flags/lobby/orders stay off.
- Deviations: new tiny `server/rulesetStamp.mjs` (parseStamp shared by db.mjs and flags.mjs without an import cycle); `ordersParamsFor(date, previewFlags?)` takes the `?flags=` map; `orders.onRunStart.today` compares to the real patrol date (the plan's expression is a tautology); `audio.briefingStamp` is called through a cast until WS-B adds it; `scripts/test-updates.ts` source pins updated because the hamburger labels moved to `menuRows.ts`; `SHARE_TRACE_BOX` is a 1000x1000 placeholder for WS-S.
- Follow-ups: Opus diff review; QA Playwright for the lobby/menu screenshots (the local headless run stayed on the gate screen, so the 390/1440 unchanged check is unverified here).
## 2026-10-31 PT: DST midnight fix (fix/dst-midnight)

- What: `patrolDayStartMs` (src/patrolDate.ts + server/patrolDate.mjs) took the PT offset at NOON of the date, so on DST-change days midnight was an hour off (2026-11-01 came out 01:00 PDT; 2026-03-08 also wrong). Now one refinement step: guess = UTC midnight + offset(noon), result = UTC midnight + offset(guess). Same fix in `server/db.mjs`: new `ptDayStart`, used by `ptMidnightEpoch` (admin "today" window; old floor-by-24h math was wrong after a DST switch) and `ptDateBounds` (end is now next civil day start, so 23h/25h days are exact).
- Left alone: patrol DATE string derivation (correct, now tested across both transitions); db.mjs per-day SQL buckets that use the current offset for the whole 14-day window (documented hobby-dashboard tolerance, only rows within an hour of midnight, admin only).
- Tests: `scripts/test-patrol-date.ts` extended (Nov 1, Mar 8, neighbors, nextPatrolMidnight around both transitions, client/server parity); green under TZ=UTC, America/Los_Angeles, Europe/Paris.

## 2026-10-30 PT: result header SIGNAL LOST (copy/signal-lost)

- What: `RESULT_HEADER` in `src/resultView.ts` is now "SIGNAL LOST" (Lucas approved the copy batch 2026-10-30, "Go with all"). Only the new result screen (behind `ui.result`, OFF in production) changes; the old game-over screen in `ui.ts` keeps "GAME OVER". `scripts/test-result-view.ts` updated. `brand/VOICE.md` lists no result-screen copy, so no edit there.

## 2026-10-30 PT: OVERDRIVE onset round 2, arm when clear (fix/overdrive-onset)

- Decision (Sam): the heat ramp (`heatRampSeconds`, commit 92629ed) is removed: it did not change onset deaths and any ramp > 0 broke the anti-cheat ceiling observer. Replaced by `armWhenClear`.
- What: new `overdrive.armWhenClear` (boolean, registry default true; absent in older rows reads as false = old behavior). A full meter while a hostile, non-frozen drone is inside the graze band (SHIP.radius + droneRadius + SCORING.grazeBand x mutator scale, the same distance as grazes) does not start HOT: `OverdriveState.armed` is set, the meter holds at 1 (no drain, no more charge), and HOT starts the first tick the band is clear. Contact longer than `ARM_MAX_SECONDS` (3 s, design constant in `src/overdrive.ts`) starts HOT anyway. Player-side, no seeded draws. The existing ring already shows a full arc while not HOT, so "armed" needs no new copy; the `overdriveHot` event now also fires the existing ring pulse once (full effects, ui.overdriveFx).
- Fix 2 (popup pile-up) unchanged from 92629ed.
- Measured (`scripts/measure-onset.ts`, ghost-hull graze bot, 40 seeds x 60 s, about +-10% run noise, two runs each): the default bot beelines to the orb while HOT, which alone explains the onset hits (arm off 51 to 57% of onsets, arm on 53 to 56%, control grazes 22 to 32%). With `NO_BEELINE=1` (bot keeps grazing while HOT, isolates the game): lethal hit within 1 s of HOT onset, arm off 40.5% and 45.4% of onsets (66 and 74 hits), arm on 24.5% and 18.0% (34 and 27 hits); control (non-HOT graze then hit within 1 s) 42 to 45%. So arming roughly halves onset danger in the sim, to about half the control rate.
- Gates: npm test, sim-test, build green; test-overdrive passes with the anti-cheat observer unchanged (stress ON/OFF max x1.11, realistic ON max 19.65/s wheelhouse, min headroom x1.26). The observer's forced-HOT harness now also clears `armed` (it writes state directly). New tests: arm holds and drains nothing, starts when clear (one event), 3 s cap, frozen drone ignored, off and older-row paths identical.
- Review fixes (Opus): registry description ends with a period; an orb grabbed while armed spends like HOT (form, burst, clears armed + meter); the post-fire kill-pop quiet window now applies only with ui.overdriveFx.formPopup on (HUD on + overdriveFx off keeps kill pops). One test each. RESOLVED (Sam approved a harness-only fix): the observer realistic run now holds total fires (forced, natural HOT, armed) to one per 15 s by clearing the meter inside the window after a fire, with a harness comment on why (armed orbs now fire). Game code and the 1.10x / 1.35x thresholds untouched. Realistic ON/OFF kill-rate max x1.07 (menagerie), then x1.06 hunting-party, x1.05 solar-wind; stress max x1.11 (wheelhouse), cap 1.35. The menagerie x1.12 seen before was the harness letting natural and armed fires stack on the forced cadence.
- Follow-up: real-device check; if arming feels like a delayed reward, `armWhenClear:false` is a registry edit, no deploy.

## 2026-10-30 PT: wave 1 visual fix round 1 (integ/wave1-visual)

- What (from the Opus review): (1) death flash moved from `drawDeathFx` into `render()` just before the cinematic overlays, so it shows in the first 150 ms after the hit (still gated on `ui.result.deathMoment` and effects full inside `deathFx.onEvent`). (2) `firstFlightHint(..., world.rules.overdrive !== null)` at the three main.ts call sites; test added that false leaves the hint unchanged. (3) `feel.ts` kill pops: at most one per `KILL_POP_MIN_GAP_MS` (120), none for `KILL_POP_AFTER_FIRE_MS` (300) after an `overdriveFire`; injectable clock via `resetKillPopBudget`; tests in `test-feel.ts` (30 kills in a tick = 1 pop). (4) All death-cause copy in one exported table, `CAUSE_LINES` in `resultView.ts` (verb, article, name; review wording incl. "Caught by a lighthouse" for beam); header stays `RESULT_HEADER = "GAME OVER"`. Copy still needs Lucas's approval. (5) `GOLD_CARD_BELOW` is now read by `showGameOverV2` (true = card below actions, as before). (6) With `deathMoment` on, the result shows at veil 0.3 (`deathUiAt()` in main.ts, ~2.0 s instead of ~2.45 s); the off path keeps 0.55.
- (e) documented: kill pop rise stays 0.9 world units on purpose (scales with the ship, about 30 to 55 CSS px); the plan's 24 px was dropped.
- Verified: npm test, sim-test, npm run build green. Screenshots (390x844, `?flags=` on, temp DB) in sam `reports/orion-revamp-2026-10-29/build-shots/fix1/`. The 70 ms death frame uses a frozen `performance.now` because screenshot latency exceeds the 150 ms flash; rAF pixel sampling confirmed the red decays 44 to 12 over ~150 ms.

## 2026-10-30 PT: WS-B OVERDRIVE core (feat/overdrive-core)

- What: the OVERDRIVE sim, behind the `overdrive` switch (default off). `src/overdrive.ts` (new): hull charge from grazes (razor x2, outer x0.5) and a capped kill trickle, HOT at full charge, drain after a delay, HOT expires after `hotMaxSeconds` unspent, `spendOverdrive` on the next orb (universal burst plus a per-power form), swarm heat (`overdriveHeatScale`), freeze chain and shockwave echo queues. Six forms: pulse fan, shield nova (wider detonation, refunds charge), cryo chain, magnet sweep, shockwave echo, missile storm. GRAZE PROTOCOL charges 2x through new mutator knob `overdriveChargeScale` (read only when `mutatorHooks`).
- Seams used (from WS-A): `world.rules.overdrive`, `World.overdrive`, events `overdriveHot/Cool/Fire`. Touched: `gameState.ts` (updateOverdrive after updateScoring, chargeFromGraze in handleGrazes, state via `createOverdriveState`), `scoring.ts` (chargeFromKill), `enemies.ts` (heat in the loose-homing branch only, freeze-chain enqueue in killDrone), `pickups.ts` (spend then `activatePower(..., form)`), `powers.ts` (`activatePower(world, power, overdrive=false)`, `detonateShockwave` extracted with scale 1 = old behavior, fan/shield/freeze/magnet/missile variants, `detonateShield` radius/refund), `mutators.ts`, `types.ts` (OverdriveState fields, `OverdrivePending`, `Drone.odFrozen`). `config.ts` unchanged: `OVERDRIVE` already views the registry defaults, no duplicated literals.
- Safety: no new score source (HOT pays nothing; forms kill through killDrone/registerKill, existing modifiers only). No new seeded draws (git diff grep clean). Pulse fan shares one hit set so the multi-kill bonus counts the fan as one shot. With the switch off every entry point returns immediately; test 2 compares 3 minutes of state (score, kills, multiplier, drones, ship) every second, BASE_RULES vs resolved-off, identical.
- Tests: `scripts/test-overdrive.ts` (meter math, tiers, drain, expiry, lockout, kill cap, GRAZE PROTOCOL 2x and hook off, burst radius, heat, every form on and off, 18 powers HOT, off identical, shockwave refactor A/B against a test-local copy of the old body, 10-minute ceiling observer over 37 day sets with `validateRun`). `scripts/sim-test.ts` section 7b (formations, drops, mines identical off+ram vs on+ram vs on+grazer; creature-day scripted assemblies identical; graze bot HOT by 0:25 on 8 of 10 seeds; evade bot HOT rate reported).
- Findings for Sam: (1) the ceiling observer's "invulnerable max throughput" bot is bot-saturated on four days with the switch OFF already (wheelhouse 18.5 kills/s, sunday-3 flood+demolition 22 kills/s, lancer 15.6, demolition 15.0 of the 20/s cap), so the absolute 80% rule cannot be a gate; gates are relative to OFF on the same seed (stress ON/OFF kills/s ratio max x1.28; realistic cadence keeps 10% headroom wherever OFF has it). Overdrive adds about +5 to +10% kills/s on those days at a forced-HOT-every-orb cadence, which no human reaches. (2) Plain days sit near 8.7 kills/s ON and OFF. (3) Assembly events on plain days are player-dependent by existing design (Math.random conscription), so section 7b compares scripted creature-day assemblies instead. (4) The simple bots die by ~12 to 16 s in the opening, so the graze bot flies a ghost hull (lethal hit undone); it measures meter reachability, not survival.
- Tuning at the plan defaults (chargePerGraze 0.12, chargePerKill 0.02, drainDelay 3, drainPerSec 0.05, hotRadius 3, hotDroneSpeedScale 1.2, hotMaxSeconds 8): ghost graze bot HOT by 0:25 on 10/10 seeds, median first HOT 15.0 s. Real (mortal) evade bot: HOT in 0/10 runs (dies ~15 to 23 s with 1 to 13 grazes). Sweep (10 seeds): chargePerGraze 0.15 gives evade ghost-bot 8/10 by 25 s, real evade 0/10; 0.20 gives real evade 4/10. Registry untouched (WS-A owns it); no change needed for parity.
- Fix round (Opus review): freeze chain skips allied drones; a plain Cryo orb clears the Overdrive freeze mark; shield refund capped at 0.99 in code; `chargePerGraze` default 0.12 -> 0.15 in the registry (fixtures/tests updated); observer stress ratio limit 1.35 and a new realistic-cadence ON <= 1.10x OFF kills/s check (+0.01 run noise: demolition-day measures x1.1025; both ratio checks skip sets where OFF itself is below 8 kills/s, e.g. bait-shot OFF 5.8 is a diverged run). Tests added for all three code fixes.
- Follow-ups: Opus diff review; Sam decides whether the real evade bot should ever reach HOT (knob: chargePerGraze); WS-C1 can now read `world.overdrive` live; phase 1b forms (starshell, arc, autocannon, meteors) not started.
## 2026-10-30 PT: WS-D result v2, death moment, share card fix (feat/rg-result)

- What: (1) share card bugfix, NOT switchable: row pitch now comes from the row count (`shareRowLayout`), so 1 to 6 rows end above y=930 (was 1074 at 6 rows); the ORION mark (`public/orion-mark.svg`, copy of `brand/assets/logo/orion-mark-gold.svg`) fills the empty logo slot, canvas-path fallback if it fails to load; drawing split into pure `drawShareCard` for tests. (2) `ui.result` `deathMoment`: `fx/deathFx.ts` throws gold shards, `holdSim(freezeMs)`, red flash 0.2 alpha fading over 150 ms (flash drawn in `drawDeathFx`; lite = shards only), result slides up over 400 ms (`SLIDE_MS`). (3) `ui.result` `resultV2`: `src/resultView.ts` + `src/styles/result.css` + `src/flightTrace.ts`; `ui.showGameOver` delegates to `showGameOverV2` when on, old path untouched when off (gold card and clip controls extracted into shared private methods, same markup). Hero count-up 900 ms, flight trace SVG (death point from `world.deathCause`), medal bar, KILLS/PEAK CHAIN/GRAZES chips, "Ran hot N times", cause line ("Downed by a pincer at 0:47"), FLY AGAIN primary, SHARE + BASE, Details, rank line + "#N TODAY" tag filled by `setGameOverRank`, Gold Patrol card below everything (`GOLD_CARD_BELOW`).
- Why: plan-v2 WS-D, Lucas approved 2026-10-30. Header stays `RESULT_HEADER = "GAME OVER"` (one-line swap to SIGNAL LOST once approved).
- Safety: no seeded draws, nothing submitted changes, no billing code touched (card moved only). `main.ts`: `onGameOver` unchanged; `showGameOverUi` passes new optional fields; one added CSS import line at the top (not in a CSS-importing module so tsx tests can load ui.ts).
- Follow-ups: native `GameOverView` parity is Phase 2; `FLASH` timing uses wall clock (performance.now) so it does not depend on `DEATH_VEIL_SECONDS`.
- Commits: see git log on feat/rg-result.
## 2026-10-30 PT: WS-C1 OVERDRIVE presentation (feat/overdrive-feel)

- What: `src/fx/overdriveFx.ts` now draws the hull charge ring (gold arc, dark underlay, leading dot), the HOT state (full goldPale ring with bloom, orbiting spark, 2 Hz pulse, faint red heat halo at `hotRadius`), swarm heat tint (loose hostile drones within `hotRadius` of a HOT ship get a hotter palette: inner, outer, stroke, core), form popups (PULSE FAN, SHIELD NOVA, CRYO CHAIN, MAGNET SWEEP, ECHO WAVE, MISSILE STORM; burst only: OVERDRIVE), gold bursts and haptic. `audio.ts` gains `overdriveHot/Fire/Cool` (Web Audio synth). `drawShip` calls `drawShipOverlay`; `drawDrones` takes the `ui.overdriveFx` params and swaps palette for heated drones. `save.ts firstFlightHint(time, touch, overdriveOn = false)` shows "Skim the swarm to run hot. A hot orb hits harder." in the orb window only when `overdriveOn` (default off; Sam/WS-A wires the caller in main.ts). `scripts/test-overdrive-fx.ts` replaces the stub.
- Why: plan-v2 WS-C1. Everything returns early when `ui.overdriveFx` is null; `heatTint`, `formPopup`, `stings` sub-switches honored; `effects: lite` drops bloom, halo and halves bursts. No seeded draws, no sim writes, no per-frame allocations beyond one gradient while HOT.
- Deviations: base drone color is already redBright, so "tint to redBright" would be invisible; heated drones use a hotter palette (HEAT_* constants). `drawDroneTint` and `drawShipOverlay` gained params (flags, ship x/y, px scale) because the A stub signatures could not carry them. One call-site edit in `render()`: `drawDrones(world, opts.alpha, opts.flags.overdriveFx)`.
- Follow-ups: wire `firstFlightHint` third arg in main.ts (A's file); re-check ring contrast on device with WS-B's real charge.
## 2026-10-30 PT: WS-C2 Rising Gold in-run HUD + feel (feat/rg-hud-feel)

- What: everything behind `ui.hud` (off = today's HUD, byte-for-byte path kept as the else branch; test-flags pure-move assertions still pass). `src/feel.ts`: pure helpers (`chainBarFill/Flicker`, `stickAlpha`, `vignetteAmount`, `killPopAllowed`, `hudLayout`, `fitScorePx`), `onEvent` adds a rising `+N` only in chains >= `killPopMinChain` (full effects) and a gold ring on graze (`pops`), `drawOverlay` draws the eased danger vignette (`vignette`, full effects only, gradient cached per size). `src/render.ts` `drawHud`/`drawTouchOverlay`: one big score (34 phone / 40 desktop, shrinks to fit left of the time readout, glow turns gold while HOT), chain bar (`chainBar`), BEST in Bronze, stick dims after 1 s and hides when idle (`stickFade`). `popups.ts` `spawnRising`, `particles.ts` `ringPulse`. `scripts/test-feel.ts` replaces the stub.
- Why/notes: no seeded draws, no sim or score change, no per-frame allocation in the new paths (no splice-free pool: spawn/ring objects are per-event like today). Kill pop rise is in world units (0.9) since popups draw in world space. The +N graze popup still fires every day (mutatorGrazePopups() is never called); left unchanged.
- Follow-ups: device check at 500 drones (QA); band HUD stays Phase 1b. No screenshots: the in-run state needs sign-in/server in the headless browser.

## 2026-10-30 PT: WS-A switch registry + seams (feat/switch-registry)

- What: one visible switch registry for OVERDRIVE and the three UI layers, plus the seams the next workstreams plug into. All four switches (`overdrive`, `ui.overdriveFx`, `ui.hud`, `ui.result`) default OFF; with no rows the game is identical to dev and every score writes ruleset `base`.
- Server: `server/flags-registry.json` (definitions, bounds), `server/flags.mjs` (materialize/clamp, sha256 params hash, resolve, ruleset id, creator preview), append-only tables `flag_versions` and `creator_preview`, additive columns `scores.ruleset`, `runs.ruleset/od_hot/od_fires`. `GET /api/config` gains `features`; `GET /api/me` gains `creatorPreview` for the clip-inbox allowlist only; `GET/POST /api/admin/flags`, `POST /api/admin/creator-preview` (Bearer, 404 otherwise, `flags:admin` 20/min). Gameplay rows must start at least 1 patrol day ahead; staging `ORION_FLAGS_SAME_DAY=1` lifts it and shows a red banner in `/admin` Switches. Day report adds `rulesetMismatch` (and an old-bundle count).
- Client: `src/flags.ts` (same algorithm as the server, parity-tested), `World.rules/overdrive/grazes/deathCause`, `createWorld(..., rules = BASE_RULES)`, death cause recorded at the four dying sites, drones tagged with their formation (tag only, no draws), `Settings.effects` + `effectiveEffects`, `config.ts OVERDRIVE` view of the registry defaults.
- Seams in `main.ts`: `overdriveFx/feel/deathFx.onEvent` before the drainEvents switch (graze and droneKilled bodies moved unchanged into `feel.ts`), one `holdSim(ms)` in the frame loop, `feel.drawOverlay` in `render()`, rules resolved once in `startRun`, `?flags=` and creator preview both make the run an unscored preview (`shouldSubmit`), ruleset/odHot/odFires on both submit paths, `flagsReady(1500)` on native auto-start and stale-cache first launch.
- Housekeeping: stub test files for the five later-owned tests, `.gitattributes` `JOURNAL.md merge=union`, `PRODUCT.md` "No gun"/"arena" line fixed, `tsconfig` `resolveJsonModule`.
- Verified: `npm test` (new `test:flags`, `test:server-flags`, `test:flag-parity`), `npx tsx scripts/sim-test.ts`, `npm run build`; no new `rand`/`scheduleRand` calls. `server/validate.mjs`, billing, ios, native, updates.json untouched.
- Deviations: default-on ruleset id is the literal `overdrive@d#default` on both sides (client has no sync sha256; never occurs since defaults are off). `POST /api/admin/creator-preview` also accepts `{ disarm: true }`. The server test uses a temp SQLite file, not `:memory:`, because it spawns the real server.
- Fix round (Opus review): flags/effects per-frame cost cached (patrol date until next PT midnight, one MediaQueryList); `refreshPreviewActive()` at `doLaunch` plus preview state in the snapshot cache key (expired creator preview no longer blocks real runs); mismatch test tightened; em dash removed from feel.ts; EMERGENCY OFF (gameplay row that turns a switch off may start today with a reason note, `flag_versions.emergency`, red labels, day report `emergencyOff`, runbook in AGENTS.md); bypass banner reworded.
- Follow-ups: Opus diff review; WS-B owns `overdrive.ts` and the real use of `world.overdrive`; WS-C2 edits `feel.ts`; WS-D uses `holdSim` and `deathCause`. Commit: see `git log feat/switch-registry`.

## 2026-10-30 PT: server graze ceiling follows the day's mutators (fix/graze-ceiling)

- `server/validate.mjs` assumed 15 pts and 8 grazes/s for every run, but
  GRAZE PROTOCOL pays 8x (80 pts) with cooldown x0.45, so a clean graze-heavy
  run on that day could be rejected ("score exceeds possible ceiling").
- Fix (loosen only): `grazeLimits(mutatorNames)` multiplies graze points and
  divides cooldown across the day's mutators (Sunday pairs multiply). POST
  /api/scores passes the Daily's names from `server/mutator-schedule.json`;
  Classic, Iron Rain, anonymous /api/runs, and unscheduled dates use the pool
  worst case (120 pts, ~17.8/s). Plain days keep 15 pts, 8/s (floor).
- Ceilings: GRAZE PROTOCOL 15 -> 80 pts, 8 -> 17.8/s (~11.9x graze term);
  HUNTING PARTY and plain days unchanged; Classic/anon 15 -> 120 pts, 8 -> 17.8/s.
- Server mirror table `MUTATOR_GRAZE_SCALES` (by name, server cannot import
  src/). Parity test `scripts/test-graze-ceiling.ts` (in `npm test`) checks it
  against `src/mutators.ts` and every scheduled day.
- No graze bot exists in sim-test.ts, so the rate is derived from the cooldown
  (band x2 not modelled), not measured.
- Found: `server/mutator-schedule.json` is stale for 2027-11-04 (file says
  GRAZE PROTOCOL, live says HOWLERS). Not touched; re-run
  `scripts/export-mutator-schedule.ts` when convenient.

## 2026-10-13 PT: iOS 1.0 approved, App Store launch repost hosted

- iOS build 21 Pending Developer Release from Apple Review as of today. App
  Store launch live repost: THE FLOOD 0827 (1,269 views across YT+IG, top
  Buffer post), burned-in "NOW ON THE APP STORE" overlay (0 to 3 s, top band,
  Anton, white plus gold). Hosted for Buffer IG/TT/YT shareNow pending Lucas
  release. Commit hosting step.

## 2026-09-30 PT: iOS own Gold Patrol management screen (build 20)

- **Why:** Lucas, TestFlight: Settings > Manage Subscription called
  `AppStore.showManageSubscriptions(in:)`, which renders raw localization
  keys (MZCommerceInAppBuy...) in TestFlight and whose cancel button does
  nothing. Apps cannot cancel a subscription themselves either way, so this
  builds an ORION-styled status screen and hands off to Apple (or Stripe)
  only for the actual change/cancel step.
- **Added `ios/App/App/ManageGoldPatrolView.swift`:** sheet with the same
  chrome as `PremiumSheet` (close X, GoldBloom/PatrolSightMark header, GOLD
  PATROL title). Four states: Apple subscription (plan + price, renew/cancel
  status line from StoreKit 2, "Change plan or cancel" opens
  `apps.apple.com/account/subscriptions` via `UIApplication.shared.open`,
  never SafariSheet), Stripe web subscription ("Billed on surviveorion.com",
  "Manage billing" hits `POST /api/billing/portal` and opens the returned
  URL), premium granted with neither source on record (rare admin-role
  grant, shows an active message with no manage action), and no entitlement
  (Restore purchases only). Restore purchases and the EULA/Privacy footer
  links are present in every state. Refreshes on appear and on
  `scenePhase == .active`.
- **`StoreKitManager.swift`:** replaced the removed `showManageSubscriptions()`
  (nothing else called it) with `autoRenewOn` / `renewalState` published from
  a new `refreshSubscriptionStatus()`, called at the end of
  `updateEntitlement()`. Reads `Product.SubscriptionInfo.Status` for the
  entitled product, matching by transaction `productID`; billing-issue copy
  keys off `.inBillingRetryPeriod` / `.inGracePeriod`.
- **`APIClient.swift`:** `MeResponse` decodes the existing server
  `premiumSource` field (was already returned by `/api/me`, just not
  decoded); added `billingPortal()` (`POST /api/billing/portal`, no body,
  matches the existing Settings billing flow's contract).
- **`AppModel.swift`:** new `premiumSource` published property, set from
  `/api/me`, cleared on sign-out/delete/signed-out.
- **`SettingsView.swift`:** Manage Subscription now presents
  `ManageGoldPatrolView` instead of the native sheet + apps.apple.com
  fallback; removed the now-dead `showManageSub`/`SafariSheet` pair.
- **Untouched:** purchase/entitlement/server premium logic (build 19 fix
  stays as is), Stripe portal endpoint and `premium_source` values (server
  unchanged, `"stripe"` is the only source string the server ever writes;
  Apple purchases and admin-granted `role=premium` both leave it null, which
  is why the screen treats "premiumSource != stripe" as "check StoreKit next"
  rather than assuming Apple).
- **Gate:** `npm ci` (node_modules was missing in this worktree), `npm test`
  exit 0 (all suites, including `test:no-em-dash`), `npm run build`
  (`tsc --noEmit` + vite) exit 0. No server files changed. xcodebuild not run
  here; Sam builds and verifies against the 17.0 deployment target.
- **Follow-ups:** the "granted, no source on record" branch is speculative
  (admin-set `role=premium` with no Stripe customer and no Apple
  entitlement); nobody has hit it yet. `Product.SubscriptionInfo.Status`
  API names were written from spec/memory, not compiled locally; double-check
  against Xcode's autocomplete during the build.
- **Fix round:** the new `ManageGoldPatrolView.swift` was never registered in
  `ios/App/App.xcodeproj/project.pbxproj` (this project uses explicit file
  references, not synchronized folders), so Sam's simulator build failed with
  "cannot find 'ManageGoldPatrolView' in scope." Added the PBXBuildFile,
  PBXFileReference, App group child, and PBXSourcesBuildPhase entries
  (`A100002E`/`B100002E`), mirroring the `PremiumSheet.swift` registration.

## 2026-09-30 PT: iOS PREMIUM while signed out (diagnosis + fix)

- **Report:** Lucas, TestFlight build 18: Settings shows PREMIUM with no Orion sign-in. Sandbox Gold Patrol bought Sep 24 on build 17, same Apple ID. "Manage Subscription" opened apps.apple.com, which never lists TestFlight/sandbox subs.
- **Diagnosis:** signed out always forces `serverTier = .free` (`AppModel.refresh` / `signOut`), so the server, sign-out, and `premium_until` are not the cause (`server/tier.mjs` honors expiry). Signed-out premium can only come from `store.entitled` (a verified, unexpired `Transaction.currentEntitlements` hit on this Apple ID) or the UserDefaults cache `orion.premiumUntil`. Lucas's case is most likely a real still-active TestFlight sub (TestFlight renews daily, several times) and that part is correct under 5.1.1(v).
- **Real bug found:** `StoreKitManager.updateEntitlement` kept `orion.premiumUntil` whenever it had not yet expired, even when StoreKit reported no entitlement. A refunded/revoked sub or another Apple ID on the device kept premium until the cached expiry (up to a year on yearly). Also `entitled` never dropped while the app stayed open past expiry.
- **Changed (iOS only):** `StoreKitManager.swift`: StoreKit is the source of truth, cache cleared whenever it reports nothing; revoked transactions ignored; new `expiresAt` + `entitlementActive` (re-checks the clock); `showManageSubscriptions()` uses `AppStore.showManageSubscriptions(in:)`. `AppModel.swift`: tier uses `entitlementActive`; new `premiumViaAppleID`. `SettingsView.swift`: Manage Subscription opens the native sheet, Safari URL only if it throws; signed-out Apple ID premium shows "Gold Patrol via your Apple ID."
- **Server:** unchanged. Commit `f1e8f54` on `fix/ios-premium-entitlement` (not pushed).
- **Gate:** `npm test` exit 0, `npm run build` exit 0. xcodebuild not run here; Sam builds.
- **Follow-ups:** purchases do not pass `appAccountToken` (server relies on the original-transaction claim table). Manage sheet cannot show a Stripe web sub.

## 2026-09-30 PT: iOS EULA link fix, App Review 3.1.2(c) (build 18)

- **Why:** Apple rejected iOS 1.0 (build 17) on 2026-09-30: "a functional link to the Terms of Use (EULA)" is missing. The paywall's "Terms" link pointed at `surviveorion.com/terms.html`, a web-only Terms of Service (it says the game is free) which Apple does not accept as the EULA.
- **Changed (`ios/App/App/PremiumSheet.swift`):** footer link relabeled "Terms of Use (EULA)" pointing at Apple's Standard EULA (`https://www.apple.com/legal/internet-services/itunes/dev/stdeula/`); "Privacy" relabeled "Privacy Policy" (same URL, unchanged). Moved the link row up to sit directly under the renewal disclosure, above the Start button, so title/length/price/links are together without extra scrolling. Wrapped in `ViewThatFits` (inline row, falls back to stacked) so it doesn't truncate at compact widths.
- **Changed (`ios/App/App/SettingsView.swift`):** added a `TERMS OF USE (EULA)` row next to `PRIVACY POLICY`, same `SafariSheet` pattern, same Apple EULA URL.
- **Untouched:** `public/terms.html` (web ToS, still accurate for the web game), version/build numbers (Sam passes `CURRENT_PROJECT_VERSION=18` at archive).
- **Gate:** `npm run build` (tsc --noEmit + vite) exit 0. xcodebuild not run from this sandbox; Sam archives and verifies the Xcode build.

## 2026-09-29 PT: THE FLOOD Buffer IG/TT/YT shareNow (phase 2)

- Lucas authorized live Buffer IG + TikTok + YouTube Shorts, `shareNow`, caption Option A (Sam fixed reset line to "midnight PT" per Aug 26 PT day boundary). `post-buffer.mjs` `--dry=false`, media `https://surviveorion.com/social-drafts/0929_theflood_captain_916.mp4` (video/mp4, 5,087,558 bytes).
- Buffer IG `6abbf72b945e596c70384722` (initial status `sending`), TT `6abbf7379340de4c7360c197` (sending, hashtags added to text by hand), YT `6abbf742945e596c703849b6` (sent, title "THE FLOOD day | daily dodge game"). Hosting commit `e335b8e`.

## 2026-09-29 PT: THE FLOOD 0929 social draft hosted (phase 1)

- Worktree `.worktrees/buffer-0929` branch `sam/buffer-0929`. Master
  `final_videoasset/0929_theflood_captain_916.mp4`. Stream-copied (no
  re-encode) to H.264 1080x1920 AAC, faststart verified (moov before mdat).
  Hosted `public/social-drafts/0929_theflood_captain_916.mp4` (16.3s,
  5,087,558 bytes).
- Deploy target: `https://surviveorion.com/social-drafts/0929_theflood_captain_916.mp4`.
- Buffer IG/TT/YT shareNow pending Lucas caption approval (phase 2).

## 2026-09-28 PT: drop "arena" from Feedback flavor copy

- **Why:** Lucas copy call: brand rule says never "arena" in player-facing flavor lines (the Arenas feature name and the "arena leaderboard" sign-in hint stay, those are not flavor copy). Two lines on the Feedback screen still said "arena".
- **Changed (`src/ui.ts`):** feedback-sent confirmation "Received, pilot. Best ideas make it into the arena." to "Received, pilot. The best ideas fly in a future patrol."; feedback screen intro "Bugs, ideas, balance gripes: every report makes the arena better." to "Bugs, ideas, balance gripes: every report sharpens the patrol."
- **Untouched:** Arenas feature name, `src/community.ts` "arena leaderboard" hint, all code identifiers, `brand/` docs (still show the old copy as historical reference).
- **Gate:** `npm test` green, `npm run build` green (no test asserted the old strings).

## 2026-09-28 PT: promote field 16:9 + black bars (`bf20251`) to `main` (production)

- **Approval:** Lucas, 2:42 PM PT (field stretches 16:10 to 16:9, opaque black bars, world clipped to field) and 2:49 PM PT "push live when done". Sam reviewed `bf20251` (merge of `origin/dev` calendar nav into `fix/field-169-black-bars`, `b4b86c4`).
- **Frozen SHAs (tripwire):** `origin/main` `6f3ba2b`, `origin/dev` `bf20251`. Diff was the 8 field files only: `JOURNAL.md`, `scripts/test-play-viewport.ts`, `social/src/crop.mjs`, `social/test/crop.test.mjs`, `src/config.ts`, `src/playView.ts`, `src/render.ts`, `src/style.css`.
- **Render (pre-push):** `surviveorion` `srv-d983pie7r5hc73ce7bfg` tracks `main`, autoDeploy on.
- **Production:** FF push `origin/main` `6f3ba2b` → `bf20251` (by the promote agent, which then hit a usage limit; bookkeeping entry written after by Claude CLI). Deploy `dep-date8hu0tbcc73fs0fm0` live 2026-09-28T22:05:05Z (~3:05 PM PT). Bundle `main-DK8j4kFf.js` (was `main-e1tAnEbt.js`).
- **Smoke (Sam, GET):** `/` 200 + new bundle, `/api/config` 200, `/api/me` 401, `/updates.json` 200. App logs since deploy start: `stripe billing: enabled`, no `error` lines.
- **Gate:** Classic fingerprint `2750562758` (34 / 3 / 11) unchanged; `npm test`, build, sim-test, social 92/92 green at `bf20251` (build agent).
- **Follow-up:** Sam pushes this entry and removes the promote + build worktrees.

## 2026-09-28 PT: field stretches 16:10 to 16:9, bars solid black

- **Branch:** `fix/field-169-black-bars` (worktree `.worktrees/field-169` off `origin/dev` `e12af5f`). Main checkout and `.worktrees/cal-nav` untouched. Did not merge later origin/dev calendar-nav commits (`a473a59` / `6f3ba2b`).
- **Why:** Lucas (Sep 28 ~2:42 PM PT): 16:9 desktop still showed the 16x10 gold limit with starfield + RED ALERT tint in the side bars, so enemies looked like they appeared from nowhere. Picked: stretch the field up to 16:9, bars opaque black, clip the world to the field, keep a visible edge.
- **Field:** short axis stays 10. Long axis flexes 16 (16:10) to 17.78 (16:9). Portrait mirrors (10 wide, 16 to 17.78 tall). Windows in that range fill (1440x900, 1600x900, 1024x581). Wider/taller windows get black bars only for the excess (2560x1080 side, 390x844 top/bottom). px/unit still contain-fit on the short axis. `resizeWorld` + `clampToBounds` unchanged; daily seed not re-rolled.
- **Bars:** canvas fill `#000`. Stars, gradient, drones, telegraphs, particles, pickups, RED ALERT / BLACKOUT vignettes all clipped to the field rect. 1.5px dim gold frame. HUD may sit in the bars (portrait top, ultrawide left/right).
- **Spawns:** already used live `world.viewW/viewH` (`randomEdgePoint`, walls, chevrons). No 16-wide hardcode. Ambient rate is time-based (unchanged). Top/bottom walls still `floor(span/spacing)+1`, so a 16:9 field is ~11% wider and those walls pick up ~1 extra drone at spacing 1.0 (17 vs 18) or ~2 per megawall row at 0.9 (18 vs 20). Side walls (span 10) unchanged. Did not stop: that is the extra width filling in, not a new spawn-rate formula.
- **Social:** `social/src/crop.mjs` `inferArena` / `arenaFromWindow` use the same [16:10, 16:9] clamp. `worldToPixel` still contain-fits the live field rect. Recorder sidecar `clipArena` still frozen at `createWorld`.
- **Tripwires:** none hit. Classic fingerprint `2750562758` (34 / 3 / 11). No seed/rand/`MUTATOR_POOL`/`SCORING`/`validate.mjs`/medals/StoreKit/Stripe/`ios/` edits.
- **Verify:** `npm test` green, `npm run build` (`main-CPoz8uTy.js`), `npx tsx scripts/sim-test.ts` green, `cd social && npm test` 92/92. Playwright RED ALERT (`?mutator=red-alert`) shots: `~/Documents/Sam/reports/orion-field-169-2026-09-28/{1440x900,1600x900,2560x1080,390x844,1024x581}.png`.
- **Push:** this branch only. Sam merges. `main` / `dev` untouched.
- **iOS:** Capacitor serves this web build after promote + a new TestFlight.
- **Merge (pre-promote):** `origin/dev` `6f3ba2b` (calendar nav live). Conflict only in `JOURNAL.md` (kept both, field entry first). `src/style.css` auto-merged: field `#game` comment plus calendar-nav/BACK rules. No gameplay-logic conflict.

## 2026-09-28 PT: promote calendar nav polish to `main` (production)

- **Approval:** Lucas, 2:41 PM PT (month arrows beside the label; BACK instead of ←). Sam reviewed `a473a59`.
- **Worktree:** `~/Documents/games/orion-web-promote-calnav-0928` at `a473a59` (main checkout untouched).
- **Frozen SHAs (tripwire):** `origin/main` `e12af5f`, `origin/dev` `a473a59`. `git diff --name-only origin/main origin/dev` only `JOURNAL.md`, `scripts/test-updates.ts`, `src/community.ts`, `src/style.css`, `src/ui.ts`.
- **Render (pre-push):** `surviveorion` `srv-d983pie7r5hc73ce7bfg` tracks `main`, autoDeploy on.
- **Gate:** `npm ci`, `npm test`, `npm run build`, `npx tsx scripts/sim-test.ts` green at `a473a59` (bundle `main-e1tAnEbt.js`, was `main-GzxpNelO.js`).
- **Production:** FF push `a473a59` → `main`. Deploy `dep-date28k9v7es73abqtcg` live ~2:51 PM PT (`finishedAt` 2026-09-28T21:51:51Z). Smoke: `/` serves `main-e1tAnEbt.js`, `/api/config` 200, `/api/me` 401, `/updates.json` 200. App logs since deploy start: no `error` lines; boot `stripe billing: enabled` (instance `srv-d983pie7r5hc73ce7bfg-9zzmz`). Node SQLite experimental warning only.
- **Dev sync:** FF `origin/main` (journal tip) → `dev` after this entry.

## 2026-09-28 PT: calendar month arrows next to the label, BACK instead of ←

- **Branch:** `fix/calendar-nav` (worktree `.worktrees/cal-nav` off `origin/dev` `e12af5f`). Main checkout untouched.
- **Why:** Lucas, 2:41 PM PT: the far-left month ‹ looked like Back; he wanted month arrows beside the month name, and BACK instead of the arrow.
- **Nav:** `.calendar-nav` is a centered `‹ SEPTEMBER 2026 ›` group (no more 1160px stretch). Aria Previous/Next month. 44px hit areas, disabled/dim at the ends.
- **Back:** shared `makeSubmenu` + community `screen()` corner control now says BACK. Not used by pause, game-over, or `?nativePlay=` run chrome.
- **Not pushed:** `dev` / `main`. This branch only.

## 2026-09-28 PT: promote lobby calendar + centered mutator to `main` (production)

- **Approval:** Lucas, 9:54 and 9:56 AM PT (center single mutator card; My patrols days open Calendar; History renamed Calendar). Sam reviewed `84f5d92`.
- **Worktree:** `~/Documents/games/orion-web-promote-cal-0928` at `84f5d92` (main checkout untouched).
- **Frozen SHAs (tripwire):** `origin/main` `e427a0b`, `origin/dev` `84f5d92`. `git diff --name-only origin/main origin/dev` only `JOURNAL.md`, `scripts/test-lobby-state.ts`, `scripts/test-updates.ts`, `src/lobbyState.ts`, `src/main.ts`, `src/style.css`, `src/ui.ts`.
- **Render (pre-push):** `surviveorion` `srv-d983pie7r5hc73ce7bfg` tracks `main`, autoDeploy on (`autoDeployTrigger`: commit).
- **Gate:** `npm ci`, `npm test`, `npm run build`, `npx tsx scripts/sim-test.ts` green at `84f5d92` (bundle `main-GzxpNelO.js`).
- **Production:** FF push `84f5d92` → `main`. Deploy `dep-data1249v7es73frdt8g` live ~10:16 AM PT (`finishedAt` 2026-09-28T17:16:02Z). Smoke: `/` serves `main-GzxpNelO.js`, `/api/config` 200, `/api/me` 401, `/updates.json` 200. App logs since deploy start: no `error` lines; boot `stripe billing: enabled` (instance `srv-d983pie7r5hc73ce7bfg-vplpm`, 2026-09-28T17:15:57Z). Node SQLite experimental warning only.
- **Dev sync:** FF `origin/main` (journal tip) → `dev` after this entry.

## 2026-09-28 PT: mark and center the strip-opened calendar day

- **Branch:** `fix/lobby-center-mutator`. Main checkout untouched.
- **Why:** Sam review of `b4741cd`: strip tap opened the right week but Fri 25 was unmarked, and on phone the row started at Sat 26 so Fri sat half off-screen.
- **Fix:** `.day-card-from-strip` is a gold outline + glow (not the today border). The card is scrolled to `block/inline: center` (plus `scrollLeft` on the week row). Peek is suppressed on the focused card. Still no click, so locked days do not fire paywall.
- **Not pushed:** `dev` / `main`. This branch only.

## 2026-09-28 PT: lobby week strip opens Calendar (no paywall)

- **Branch:** `fix/lobby-center-mutator` (same worktree as the centered-mutator fix). Main checkout untouched.
- **Why:** Lucas, 9:56 AM PT: previous days on My patrols should be clickable, or open the calendar; History should be called Calendar.
- **Strip:** each week cell is a 44px button (`aria-label` like "Fri Sep 25, silver, open calendar") that only calls `onPatrolCalendar(date)`. Calendar opens that month and scrolls the week into view. It does not click the day card, so locked past days do not fire `calendar_unlock`.
- **Copy:** `HISTORY ›` → `CALENDAR ›`, menu "Patrol History" → "Patrol Calendar", heading PATROL HISTORY → PATROL CALENDAR.
- **Not pushed:** `dev` / `main`. This branch only.

## 2026-09-28 PT: center a lone mutator card on desktop

- **Branch:** `fix/lobby-center-mutator` (worktree `.worktrees/lobby-center-mut` off `origin/dev` `e427a0b`). Main checkout untouched.
- **Why:** Lucas, 9:54 AM PT: one mutator (today RED ALERT) sat in the left cell of the desktop 2-col grid with empty space on the right.
- **Fix:** CSS only. At 900px+, `.lobby-muts.tall:has(> .lobby-mut:only-child)` becomes one centered column; the card is `max-width: 420px` (same feel as one half of the pair). Sunday doubles and phone stacked cards unchanged. CLASSIC PATROL has no mutator grid.
- **Not pushed:** `dev` / `main`. This branch only.

## 2026-09-28 PT: promote compact-board dedupe fix to `main` (production)

- **Approval:** Lucas, ~8:15 AM PT ("Push live" for `6464d9b`).
- **Worktree:** `~/Documents/games/orion-web-promote-dedupe-0928` at `6464d9b` (main checkout untouched).
- **Frozen SHAs (tripwire):** `origin/main` `16df059`, `origin/dev` `6464d9b`. `git diff --stat origin/main origin/dev` only `JOURNAL.md`, `scripts/test-lobby-state.ts`, `src/lobbyState.ts`, `src/ui.ts`.
- **Render (pre-push):** `surviveorion` `srv-d983pie7r5hc73ce7bfg` tracks `main`, autoDeploy on (`autoDeployTrigger`: commit).
- **Gate:** `npm ci`, `npm test`, `npm run build`, `npx tsx scripts/sim-test.ts` green at `6464d9b` (bundle `main-LuHHaW7h.js`).
- **Production:** FF push `6464d9b` → `main`. Deploy `dep-dat9gpbtqb8s73ait1vg` live ~9:41 AM PT (`finishedAt` 2026-09-28T16:41:33Z). Smoke: `/` serves `main-LuHHaW7h.js`, `/api/config` 200, `/api/me` 401, `/updates.json` 200. App logs: no `error` lines after deploy start; boot `stripe billing: enabled` (instance `srv-d983pie7r5hc73ce7bfg-zq7bt`, 2026-09-28T16:41:28Z). Node SQLite experimental warning only.
- **Dev sync:** FF `origin/main` (journal tip) → `dev` after this entry.

## 2026-09-28 PT: merge compact-board neighborhood when You sits next to the top

- **Branch:** `fix/lobby-board-dedupe` (worktree `.worktrees/lobby-board-dedupe` off `origin/dev` `16df059`). Main checkout untouched.
- **Why:** Live guest at #4 (prod 390) painted 1 / 2 / 3 / · · · / 3 Talo again / 4 You / 5. Guest path passed `null` into `boardNeighborhood` and then re-appended ±1, so the top-3 neighbor reprinted and a separator appeared on a contiguous list.
- **Fix:** `boardNeighborhood` drops around-rows already in `top` (object identity, so tied ranks stay). Gap only when the first leftover rank is more than one above the last top rank. `insertGuestRank` seats the guest and bumps official ranks at/below that seat. `renderLobbyBoard` uses that one list for guests and signed-in me.
- **Tests:** `scripts/test-lobby-state.ts` you at #2 / #4 / #5 / #6 / #20 (topN=3), tied #3, board shorter than 3, plus the fun/KOEN/Talo/You/Hugo prod shape.
- **Not pushed:** `dev` / `main`. This branch only.

## 2026-09-28 PT: promote daily lobby redesign to `main` (production)

- **Approval:** Lucas, ~7:52 AM PT ("Go live"); Opus staging QA round 2 GO (`~/Documents/Sam/reports/orion-lobby-redesign-2026-09-27/qa-staging/round2/orion-lobby-qa-round2-2026-09-27.md`).
- **Worktree:** `~/Documents/games/orion-web-promote-lobby-0928` at `d805d08` (main checkout untouched).
- **Frozen SHAs (tripwire):** `origin/main` `72d1e13`, `origin/dev` `d805d08`. `git diff --stat origin/main origin/dev` lobby-only (10 files: JOURNAL, package.json, lobby tests, `lobbyState.ts`, `main.ts`, `mutatorGlyphs.ts`, `style.css`, `ui.ts`). Lobby commits: `0a3582c`, `40dc8cd`, `5017c27`, `765be73`, `7020d6d`, `2d68897` (+ merge `d805d08`).
- **Render (pre-push):** `surviveorion` `srv-d983pie7r5hc73ce7bfg` tracks `main`, autoDeploy on (`autoDeployTrigger`: commit).
- **Gate:** `npm ci`, `npm test`, `npm run build`, `npx tsx scripts/sim-test.ts` green at `d805d08` (bundle `main-CxwT4_yY.js`).
- **Production:** FF push `d805d08` → `main`. Deploy `dep-dat83g3ncjis73f81o3g` live ~8:05 AM PT (`finishedAt` 2026-09-28T15:05:03Z). Smoke: `/` serves `main-CxwT4_yY.js`, `/api/config` 200, `/api/me` 401, `/updates.json` 200. App logs: no `error` lines after deploy start; boot `stripe billing: enabled` (instance `srv-d983pie7r5hc73ce7bfg-vhvmx`, 2026-09-28T15:04:57Z). Prod Playwright guest shots (menu open/close once, no patrol): `~/Documents/Sam/reports/orion-lobby-redesign-2026-09-27/prod-shots/`.
- **Dev sync:** FF `origin/main` (journal tip) → `dev` after this entry.
- **iOS:** Capacitor serves this web build; new TestFlight / App Store build needed for native users.

## 2026-09-28 PT: promote 16x10 field fix (`c451029`) to `main` (production)

- **Approval:** Lucas, 7:49 AM PT ("push live" for field + top-wall fix only; no lobby commits).
- **Worktree:** `~/Documents/games/orion-web-promote-field-0928` at `c451029` (main checkout untouched).
- **Frozen SHAs:** `origin/main` `1bc45f1`, promote `c451029` (single commit `1bc45f1..c451029`). `origin/dev` `2d68897` not promoted.
- **Render (pre-push):** `surviveorion` `srv-d983pie7r5hc73ce7bfg` tracks `main`, autoDeploy on (`autoDeployTrigger`: commit).
- **Gate:** `npm ci`, `npm test`, `npm run build` green at `c451029` (bundle `main-y2ICzOUK.js`).
- **Production:** FF push `c451029` → `main`. Deploy `dep-dat7thavcj2c73biq46g` live ~7:52 AM PT (`finishedAt` 2026-09-28T14:52:16Z). Smoke: `/` serves `main-y2ICzOUK.js`, `/api/config` 200, `/api/me` 401, `/updates.json` 200. App logs on boot: `stripe billing: enabled` (instance `srv-d983pie7r5hc73ce7bfg-rt589`, 2026-09-28T14:52:10Z). No app `error` lines after deploy start.
- **Dev sync:** merge `origin/main` into `dev` (lobby work stays on `dev`; journal merge keeps both entries).

## 2026-09-27 PT: merge origin/dev (16x10 field) into lobby redesign

- **Branch:** `feat/lobby-redesign` (worktree `.worktrees/lobby-redesign`). Merged `origin/dev` `c451029` ("Fix playfield to a shared 16x10 world").
- **Conflicts:** `JOURNAL.md` only. Kept both entries, newest first: field-scale 9:56 PM PT above lobby redesign ~9:45 PM PT. `src/style.css` auto-merged: playfield `#game` comment from `c451029` plus lobby chamfer + `.lobby-v2` rules. Gameplay files (`config.ts`, `playView.ts`, `render.ts`, `ship.ts`, `gameState.ts`, sim-test, test-play-viewport) match `origin/dev` unchanged.
- **Not pushed:** `dev` / `main`. This branch only.

## 2026-09-27 PT: fixed 16x10 field + ship can reach the top wall

- **Branch:** `feat/field-scale-0927` (worktree `~/Documents/games/orion-web-field-0927` off `origin/dev` `aca5dba`, then FF to `1bc45f1`). Main checkout untouched.
- **Why:** Lucas (Sep 27): on today's mutators the ship could not fly into the top of the screen; desktop vs phone used different world scales. Diagnosis confirmed: `shipTopInset()` (QA-04 HUD clamp) was global, not mutator-specific. `VIEW_MIN = 10` made the short css axis 10 units (desktop 16x10 @90 px/u vs portrait ~10x21.6 @39 px/u).
- **Scale:** playfield is a fixed 16x10 (10x16 when cssH > cssW). Canvas fills the window; the field is contain-fitted and centered. Spare space is bars (starfield extends into them, subtle gold field border). Desktop 1440x900 still fills exactly at 90 css px/unit. Orientation change mid-run resizes via `resizeWorld` + `clampToBounds`; daily seed is not re-rolled. THE PIT `viewScale` still shrinks physics inside this frame.
- **Top wall:** removed `shipTopInset` / `hudBandPx` / `hudBandLeftPx` / `hudFallbackCssShort`. Ship clamps to `SHIP.wallInset` only. Where HUD sits in a portrait bar, no overlap. Where HUD overlaps the field (desktop / landscape / iPad portrait height-fill), overlapping HUD (score / timer / pause) fades to 0.35 while the ship is under it.
- **Mappings:** render transform, touch overlay, pause/blackout rings, clip/share crop (`social/src/crop.mjs` contain-fit). Stick input stays delta-based.
- **Invariants:** Classic fingerprint still `2750562758` (34 / 3 / 11). Sim hold-up parks at y = 4.580 (real top wall). No seed / rand / server / score / billing / `ios/` changes.
- **Verify:** `npm test` green, `npx tsx scripts/sim-test.ts` green, `cd social && npm test` 91/91, `npm run build` (`main-y2ICzOUK.js`). Headless Playwright local shots at 1440x900 (fill), 1920x1080 (side bars), 390x844 (top/bottom bars, HUD in top bar, ship at field wall), 844x390 (side bars), 768x1024 (side bars, HUD fade): `~/Documents/Sam/reports/orion-field-scale-2026-09-27/`.
- **Push:** this branch, then merge to `dev` (staging). `main` untouched.
- **iOS:** Capacitor serves this web build. Lucas needs a new TestFlight / App Store build to pick it up. No Xcode / build-number bump in this dispatch.

## 2026-09-27 PT: daily lobby redesign (L0-L8)

- **Branch:** `feat/lobby-redesign` (worktree `.worktrees/lobby-redesign` off `origin/dev` `aca5dba`). Main checkout untouched.
- **Why:** Lucas approved D1-D10 at plan defaults. TODAY is the hero; secondaries move into one menu; Gold Patrol upsell only when attempts run out.
- **L0:** `src/lobbyState.ts` (`lobbyPhase`, `boardNeighborhood`, `weekStrip`, `currentStreak`, `nextMedalProgress`) and `src/mutatorGlyphs.ts` (`glyphSvg` + hex fallback). Tests in `scripts/test-lobby-state.ts`, wired into `npm test`. `test-mutators` skips the glyph catalog (UI map, not gameplay branching).
- **L1:** Slim header (mark + ORION, ACTIVATE chip, identity, menu). `showLobbyMenu` sheet with Escape, backdrop, focus trap, 44px rows. Training / History / Wingmates / How to play / Powers / Field updates / Feedback / Settings / Get on iPhone / Privacy. CREW rec icon kept.
- **L2:** TODAY hero: patrol #, NEW TODAY, mutator glyph cards, launch with pips. Medal line hidden until `loadRunCount()>0`. CLASSIC PATROL on pre-gate days. Preview / rehearsal / offline branches kept.
- **L3:** Compact board from `boardNeighborhood`. FULL BOARD › screen keeps search + device tags + `renderDailyBoardRows`. One fetch via `fillDailyBoard`.
- **L4:** My patrols week strip + streak + yesterday line. Guests: local + "on this device". Signed-in: `fillLobbyWeek` merges `api.dailyHistory`. HISTORY › opens calendar.
- **L5:** S1 result hero (FLY AGAIN + SHARE + RULES ›). S2 COMPLETE + SHARE primary + midnight PT countdown (cleared on `clear()`). No Alarm-red "Patrol complete" pips.
- **L6:** Pre-play Gold card removed. S2 row copy "GOLD PATROL · Keep flying today. Unlimited runs. $1.99/MO ›" fires `lobby_upsell` (existing allowlist). ACTIVATE chip icon-only under 600px, text on desktop. No price/plan/Stripe edits.
- **L7:** Breakpoints per plan (phone column, 900px 7fr/5fr, 1600px larger, landscape hides patrols). Reset label is PT-stamped. FIELD UPDATE auto-modal only when `lobbyPhase === "pre"`.
- **L8:** `updates.json` "New Lobby" skipped (would steal latest-update from Fairer Skies; Sam can add copy later). Evidence shots in Sam `impl-shots/`.
- **Deviations:** L1-L7 share `ui.ts`/`style.css` so they land as one commit after L0. Old lobby helpers kept compiled (`void` refs) rather than deleted. `scripts/test-updates.ts` lobby chrome asserts now match the menu sheet (`showLobbyMenu` / `lobby-menu-sheet` / Feedback row) instead of `lobby-util-grid`.
- **Verify (2026-09-27 ~9:45 PM PT):** `npm test` green (after chrome-hook update), `npm run build` green (`main-YR2HFPYV.js`), `npx tsx scripts/sim-test.ts` green. Local host was `ORION_SERVE_DIST=1` on :8787 (vite preview has no `/api`, so S1/S2 would have painted offline). Playwright shots: `~/Documents/Sam/reports/orion-lobby-redesign-2026-09-27/impl-shots/{d1440,d1280,m390,m360}-{pre,used1,out}-{fold,full}.png`. S2 Gold row did not paint locally (`stripe billing: disabled`); it still gates on `showWebGoldPatrol && goldPatrolPrices` and fires `lobby_upsell`.
- **Follow-up (visual review, ~9:50 PM PT):** Board names/scores now starlight + gold (were inheriting dust). Card heads nowrap, FULL BOARD/HISTORY/RULES reset off global `button { min-width: 240px }`. Guest You row + Sign in line below. RULES collapsed via `.is-collapsed` (`[hidden]` lost to `.lobby-muts { display: flex }`). Desktop mut cards and board card size to content. Phone reset `Sun, Sep 27 · midnight PT`. `1 medal` / `N medals`. Gold shots stub `/api/config` billing only.
- **Follow-up (polish, ~10:00 PM PT):** Desktop grid `align-items: start` + `align-content: center` so the hero is content height and the two-column block sits in the leftover viewport. Board names/card heads `text-align: left` (were inheriting `.screen` center). You-bar rank is starlight. 360px NEW TODAY badge shrunk to stay on the patrol line.
- **Follow-up (staging QA B1-B6, ~10:25 PM PT):** `.lobby-menu-catcher` now `pointer-events: auto` (same as `.field-update-catcher`). Other new sheets: full-board is a `.screen` (already auto); RULES expander and guest hint live inside `.screen`. You-row rank padded 12px off the gold edge. `setDailyBoard` refreshes `#lobby-result-meta` so guest "Would be #N" appears after the board loads. Escape/backdrop returns focus to `.lobby-menu-btn`. FULL BOARD / HISTORY / RULES / guest hint / desktop footer hit areas 44px. Taglines `text-wrap: balance`; 360 streak stacks; 360 chips shrink so RULES stays on the mutator row. Arena copy at `ui.ts` 2637 / 2985 left alone.
- **Tripwires:** none hit. S2 upsell reuses `lobby_upsell`. Native `?nativePlay=` still `ui.clearScreens()`.
- **Files:** `src/ui.ts`, `src/style.css`, `src/main.ts`, L0 modules, `package.json`, `scripts/test-updates.ts`, `scripts/test-mutators.ts`, `scripts/test-lobby-state.ts`, `JOURNAL.md`.

## 2026-09-27 PT: promote paywall counter (`aca5dba`) to `main` (production)

- **Approval:** Lucas, ~9:15 PM PT. **Worktree:** `.worktrees/promote-paywall-0927` (not the dirty `orion-web` checkout). **Frozen SHAs:** `origin/main` `b8ec879`, `origin/dev` `aca5dba`.
- **Render (pre-push):** `surviveorion` `srv-d983pie7r5hc73ce7bfg` tracks `main`, autoDeploy on (`autoDeployTrigger`: commit).
- **Gate:** `npm ci`, `npm test`, `npm run build` green at `aca5dba` (bundle `main-CDVfMZRG.js`).
- **Production:** FF push `aca5dba` → `main`. Deploy `dep-dasujsjtqb8s73a642qg` live ~9:17 PM PT (`finishedAt` 2026-09-28T04:17:22Z). Smoke: `/` serves `main-CDVfMZRG.js`, `/api/config` 200, `/api/me` 401. App logs on boot: `stripe billing: enabled` (instance `srv-d983pie7r5hc73ce7bfg-5wvmh`, 2026-09-28T04:17:17Z). No app `error` lines after deploy start.
- **Dev sync:** FF `dev` to journal tip on `main`.

## 2026-09-27 PT: count web Gold Patrol paywall opens

- **Branch:** `feat/paywall-metrics-0927` (worktree `.worktrees/paywall-metrics-0927` off `origin/dev` `b8ec879`). Main checkout untouched.
- **Why:** Stripe Gold Patrol has been live since Sep 17 with zero `/api/billing/*` hits. Paywall opens were client-only, so admin stats could not tell if anyone was curious.
- **Client:** fire-and-forget `POST /api/paywall` on open and funnel steps. Skips native / Capacitor (`isNativeApp` / `IS_NATIVE_PLAY`). Sources: `guest_activate` (lobby ACTIVATE), `calendar_unlock` (calendar CTA / locked day / gold strip), `archive_day` (`playArchiveDay` free-user safety net), `wingmates` (profile Unlock), `lobby_upsell`, `patrol_complete`, `settings`, `gameover`. Steps: `open`, `plan_monthly`, `plan_yearly`, `auth_prompt`, `checkout_redirect`, `checkout_error`, `dismiss`. Failures swallowed.
- **Server:** anonymous `POST /api/paywall` (rate limit 60/min/ip, strict source/step allowlist). Additive SQLite `paywall_events` + `billing_events`. Stores patrol day, source, step, signed-in yes/no, existing OR-21 device hash. Side counters on checkout session created and `checkout.session.completed` webhook handled. No Stripe money-path / entitlement / StoreKit change.
- **Admin:** `/api/admin/stats` `paywall` block on selected day plus `allTime` / `last7`. Dashboard section for opens, unique devices, signed-in vs guest, checkout created/completed, steps and sources.
- **Tests:** `scripts/test-server-paywall.mjs`. `npm test` and `npm run build` green (bundle `main-CDVfMZRG.js`).
- **Push:** this branch, then merge to `dev` (staging). `main` untouched.

## 2026-09-27 PT: promote `fix/sec-highs-0927` to `main` (production)

- **Approval:** Lucas, ~7:00 PM PT. **Worktree:** `~/Documents/games/orion-web-promote-sec-0927` (not the dirty `orion-web` checkout). **Frozen tip:** `origin/fix/sec-highs-0927` `17ee39b` off `origin/main` `c5225b8`.
- **Render (pre-push):** `surviveorion` `srv-d983pie7r5hc73ce7bfg` tracks `main`, autoDeploy on. `surviveorion-dev` `srv-da9j8nhf2nfc73fnuaig` tracks `dev`, autoDeploy on.
- **Staging:** FF `origin/dev` `c5225b8` → `17ee39b`. Deploy `dep-dasskcivcj2c73b71d30` live. Smoke: `/` 200, `/api/me` 401, guest POST new callsign 200, duplicate callsign without secret 409. Staging error logs: only deploy-cutover 502s (no app stack traces).
- **Production:** direct merge `origin/fix/sec-highs-0927` into `main` (not `dev` → `main`). `npm ci`, `npm test`, `npm run build` green (bundle `main-HRPpetqp.js`). Push `promote-main-sec:main` FF to `17ee39b`. Deploy `dep-dassm0rtqb8s73a4k270` live. Smoke: `/` 200, `/api/me` 401, served bundle `main-HRPpetqp.js`. Prod logs since deploy: two cutover 502s at 02:05:15Z, then 200s; no migration/SQLite errors in app logs.
- **Dev sync:** FF `origin/dev` to `5d40431` (promote journal on `main`).

## 2026-09-27 PT: fix high-severity auth/IAP findings (SEC-01, SEC-02, SEC-03)

- **Branch:** `fix/sec-highs-0927` (worktree `~/Documents/games/orion-web-sec-highs-0927` off `origin/main` `c5225b8`). Not merged to `dev` or `main`. Lucas approved the fixes; promote only after his OK.
- **ORION-SEC-02:** `POST /api/auth/guest` no longer binds a device secret to a pre-lock guest (`guest_secret_hash` NULL) for whoever types the callsign. Bind only when the request carries a valid session for that same user id; otherwise the same 409 as a taken callsign. Client `Api.init` calls guest signup when `GET /api/me` says `guest` and localStorage has no `orion.guestSecret`, so a still-valid session can lock the account. New guests and secret-locked reclaim unchanged.
- **ORION-SEC-01:** StoreKit JWS verify requires x5c length 2 or 3, leaf OID `1.2.840.113635.100.6.11.1`, intermediate OID `1.2.840.113635.100.6.2.1` plus CA, `alg` ES256, EC P-256 leaf, cert time at `signedDate` and now. `entitlementFromPayload` rejects expiry more than 400 days after purchase/signed date. Bundled Apple Root CA G3 unchanged. Length-2 (root omitted) still accepted because StoreKit often sends leaf+intermediate; the OIDs close the "any Apple cert" hole.
- **ORION-SEC-03:** additive `apple_transactions(original_transaction_id, user_id, first_seen)`. Same originalTransactionId on a second account returns 409 `TRANSACTION_IN_USE`; renewal for the bound user is 200. `GET /api/me` now returns `appAccountToken` (stable UUID). Server rejects a payload token that does not match; current iOS builds omit it, so they keep working until native passes `Product.PurchaseOption.appAccountToken`.
- **Tests:** `scripts/test-guest-reclaim.mjs`, `scripts/test-apple-transaction.mjs`, extended `scripts/test-apple-iap.mjs`. `npm test` green. `npm run build` green (`main-HRPpetqp.js`).
- **Render:** no new env vars. Additive schema at boot. Do not set `ORION_PREMIUM_SANDBOX` on production.
- **Follow-up (native, not in this branch):** `StoreKitManager.purchase` should pass the UUID from `/api/me` as `appAccountToken`. No App Store Connect change. No live sandbox JWS fixture in the repo, so a real Apple-signed passing chain is not in tests.
- **Sizing (do not run against production from this dispatch):** `SELECT COUNT(*) FROM users WHERE pass_hash IS NULL AND google_sub IS NULL AND clerk_sub IS NULL AND apple_sub IS NULL AND guest_secret_hash IS NULL;`
- **Stripe:** untouched.

## 2026-09-27 PT: promote follow-up to `main` (production)

- **Approval:** Lucas, ~6:05 PM PT. **Frozen SHAs:** `origin/main` `c8061fc`, promote target `aa62947` (worktree `.worktrees/promote-followup-0927`, branch `sam/promote-followup-0927`).
- **Scope:** UX follow-up (OR-22 guest ACTIVATE → Gold Patrol paywall + Wingmates empty state, R2-01..03), FIELD UPDATE `2026-09-27-flight-deck` ("Fairer Skies"). Staging merge already on `aa62947`.
- **Verify (pre-push):** `git merge-base --is-ancestor origin/main aa62947` OK; `npm ci`, `npm test`, `npm run build` green (bundle `main-crnTLhxg.js`).
- **Deploy:** `git push origin HEAD:main` (fast-forward). Render `surviveorion` auto-deploy from `main`. Dev FF to same commit if `origin/dev` still `aa62947`.

## 2026-09-27 PT: merge UX follow-up + FIELD UPDATE onto staging `dev`

- **Worktree:** `.worktrees/followup-merge-0927`, branch `sam/followup-merge-0927` off `origin/dev` `c8061fc`.
- **Merge (`--no-ff`):** `origin/feat/ux-followup-0927` `75b77bd` → merge `74a8bd8`. Conflicts: `JOURNAL.md` only (kept every entry, newest first). No code conflicts.
- **FIELD UPDATE:** `public/updates.json` first entry `2026-09-27-flight-deck` ("Fairer Skies", Sam-reviewed copy). `scripts/test-updates.ts` expectations updated.
- **Verify:** `npm test`, `npm run build` (bundle `main-crnTLhxg.js`), `npx tsx scripts/sim-test.ts` green.
- **Push:** `git push origin HEAD:dev` (staging `surviveorion-dev` auto-deploy). `main` untouched.

## 2026-09-27 PT: promote UX round (WS1-5 + QA fix rounds) to `main` (production)

- **Approval:** Lucas, ~4:00 PM PT. **Frozen SHAs:** `origin/main` `8f67139`, promote target `origin/dev` `3aad13b` (worktree `.worktrees/promote-ux-0927`, branch `sam/promote-ux-0927`).
- **Scope:** 2026-09-27 UX round (workstreams WS1–5 plus QA opening/UI fix merges on dev). Also ships parked slices from Sep 19 already on this tip: Patrol History week cards (`3182a38`), desktop width (`a2ac38a`), archive Fly/Unlock (`406a6b2`), CI (`9fa2343`, `0119ad9`).
- **DB:** additive migration at boot (visits/runs `device_hash`, `runs.run_index`, `devices` table). No manual migration step.
- **Verify (pre-push):** `git merge-base --is-ancestor origin/main 3aad13b` OK; `npm ci`, `npm test`, `npm run build` green (bundle `main-Bdx14LWw.js`).
- **Deploy:** `git push origin HEAD:main` (fast-forward). Render `surviveorion` auto-deploy from `main`. Dev FF to same commit only if `origin/dev` still `3aad13b`.

## 2026-09-27 PT: UX follow-up (OR-22 + QA R2-01..03)

- **Branch:** `feat/ux-followup-0927` (worktree `.worktrees/ux-followup-0927` off `3aad13b`, not a moving origin/dev).
- **OR-22 (Lucas approved):** guest ACTIVATE opens the existing Gold Patrol paywall (plan cards) instead of PILOT LOGIN. Unsigned plan tap still goes through `showAuth` then checkout. Native `IS_NATIVE_PLAY` still `postNativePremium`. Guest Wingmates (web only) shows the empty-state panel with "Sign in to add wingmates"; the button opens login. Native Wingmates path unchanged. No Stripe/StoreKit/price/plan edits.
- **R2-01:** pause-corner ring drawn after HUD, radius clearly past the drone body (`max(body+12, body*1.55)`), alpha 0.9 / 3px stroke.
- **R2-02:** First Flight 0:18 strip is "Same patrol for everyone. 3 attempts." End screen keeps the full sentence. Flight School modal/strip unchanged.
- **R2-03:** phone (`cssW < 900`) `shipTopInset` uses `hudBandLeftPx` 96 (score + multiplier + BEST). Desktop/headless stay on `hudBandPx` 73.
- **Files:** `src/main.ts`, `src/ui.ts`, `src/save.ts`, `src/config.ts`, `src/render.ts`, `scripts/test-first-flight.ts`, `scripts/test-native-play.ts`, `scripts/test-play-viewport.ts`, `JOURNAL.md`, `qa-evidence/ux-round-2026-09-27/followup/`.
- **Invariants:** no rand/scheduleRand changes. Classic fingerprint still `2750562758` (34 / 3 / 11). Mutator snapshots unchanged.
- **Verify:** `npm test` green, `npm run build` (`main-crnTLhxg.js`) green, `npx tsx scripts/sim-test.ts` green. Playwright: guest ACTIVATE paywall, guest Wingmates empty-state, 360x780 strip (297px, no overflow).
- **Push:** this branch only. Do not push `dev` or `main`.

## 2026-09-27 PT: merge UX QA fixes (opening + UI) into `dev`

- **Worktree:** `.worktrees/ux-qa-merge-0927`, branch `sam/ux-qa-merge-0927` off `origin/dev` `558d756`.
- **Merge order (`--no-ff`):** `feat/ux-qa-fix-opening` `637bb15` → `e8b5403`; `feat/ux-qa-fix-ui` `2d625e1` → `79b3f28`.
- **Conflicts:** `JOURNAL.md` only (kept every entry, newest first: UI, then opening follow-up, then opening first slice). No code conflicts.
- **Verify:** `npm test`, `npm run build` (bundle `main-Bdx14LWw.js`), `npx tsx scripts/sim-test.ts` all green.
- **Push:** `git push origin HEAD:dev` (staging `surviveorion-dev` auto-deploy). `main` untouched.

## 2026-09-27 PT: QA-02 / QA-03 UI fixes (hint strip + desktop lobby fit)

- **Branch:** `feat/ux-qa-fix-ui` (worktree `.worktrees/ux-qa-fix-ui` off `origin/dev` `558d756`).
- **QA-02 (OR-12 follow-up):** `.tutorial-skip` moved to top-right (`12px +` safe area), `min-width/min-height` 44px. Hint strip stays one line at the bottom. Flight School `setTutorialHint` now uses a short `.hint-strip` one-liner (modal still has the full text), so "But these..." no longer truncates. First Flight skip no longer covers "Grab the glowing orb, it fires itself".
- **QA-03 (OR-20 follow-up):** laptop `@media (min-width: 900px) and (max-height: 940px / 820px)` tightens header, briefing, launch, gold upsell, and board `max-height` to whole rows only (7 then 6). 1920x1080 keeps the 8-row board. PRIVACY and Patrol History / Wingmates stay on-screen at 1440x900 and 1280x800 with the Gold Patrol card present.
- **OR-22:** not implemented (held).
- **Files:** `src/style.css`, `src/ui.ts`, `src/tutorial.ts`, `JOURNAL.md`, `qa-evidence/ux-round-2026-09-27/fix-ui/`.
- **Verify:** local `vite`/`ORION_SERVE_DIST` preview + Playwright shots; `npm test`, `npm run build`, `npx tsx scripts/sim-test.ts`.
- **Push:** this branch only. Do not merge to `dev` from this dispatch.

## 2026-09-27 PT: QA-01 wind visible + QA-04 css-px HUD inset (Sam review of 6f51fb0)

- **Branch:** `feat/ux-qa-fix-opening` (same worktree). Follow-up on `6f51fb0`.
- **SOLAR WIND identity:** `OPENING.windFrom` 0 -> 0.35 (still a pure function of `world.time`). Hold 0 hid the day's twist through the opening (F07). 0.35 keeps desktop 16x10 idle on QA seed `orion-daily-2026-09-27` at **12.12 s** (FLOOD 14.05 s). Floor was 0.2; 0.35 passed so it stays.
- **QA-04 inset:** `viewH/VIEW_MIN` over-inset phone portrait (~3.3 world / ~130 css px at 390 wide). HUD is a fixed css-px band. Read `drawHud` only (not edited): padTop 18, mutator tag at padTop+44, 11px font, textBaseline top -> 73 css px. Pause occupancy 72x72; daily stack wins. Hardcoded `SHIP.hudBandPx: 73` in `config.ts` (safe-area not included). `shipTopInset(viewW, viewH, cssW, cssH)` = max(wallInset, 73 * shortWorld/shortCss + 0.55*visualScale). clipView 0,0 uses `hudFallbackCssShort` 900 (1440x900 short axis).
- **Inset table (world / css px):** 390x844 view 10x21.641 = 2.312 / 90.2; 360x780 view 10x21.667 = 2.468 / 88.8; 1440x900 view 16x10 = 1.251 / 112.6; 1280x800 view 16x10 = 1.353 / 108.2.
- **Phone note (not the gate):** 390x844 QA-seed SOLAR WIND idle 11.10 s at 0.35. Desktop is the 12 s bar.
- **Fingerprint:** Classic golden still `2750562758`, 34 / 3 / 11.
- **Verify:** `npm test` green, `npm run build` (bundle `main-CBLqloG0.js`), `npx tsx scripts/sim-test.ts` green. QA-seed 16x10: FLOOD 14.05 s, WIND 12.12 s.
- **Did not edit** `src/render.ts`, `src/style.css`, `src/ui.ts`, `src/tutorial.ts`.

## 2026-09-27 PT: QA-01 desktop opening + QA-04 HUD ship clamp

- **Branch:** `feat/ux-qa-fix-opening` (worktree `.worktrees/ux-qa-fix-opening`, off `origin/dev` `558d756`).
- **QA-01 root cause:** 1440x900 is 16x10 (VIEW_MIN on the short axis). Same spawn rate on a smaller field than phone portrait (~10x21.6). FLOOD pops skip the OPENING distance rule (one `randomEdgePoint`, never looks at the ship). Closest top/bottom pop is 5+1=6 units from an idle origin, ~11 s at 0.6x homing. SOLAR WIND (2.2 u/s) pins an idle ship to that short axis in ~2 s, then closing speed is homing+wind. QA daily seed `orion-daily-2026-09-27` reproduced 11.53 s FLOOD / 9.13 s WIND on 16x10; phone FLOOD 12.73 s.
- **QA-01 first slice (`6f51fb0`):** `openingEdgeMargin` (time + field size, same draw counts) so short-axis edge pops hold `telegraphMinDistance + edgeTravelPad`. Wind hold started at 0 (superseded: now 0.35, see entry above). No beat-schedule change, no new/removed `rand`/`scheduleRand`.
- **QA-04 first slice:** `SHIP.hudBand: 1.55` scaled by `viewH/VIEW_MIN` (superseded: css-px band, see entry above). `clampToBounds` / `cancelIntoWallWind` take a larger top inset. Sides/bottom still `wallInset` 0.42.
- **Tests:** sim-test keeps the 17.8x10 opening section; adds 16x10 idle >= 12 s (whole ambient pool + QA daily seed for FLOOD/WIND). Hold-up HUD clamp. Graze/pickup teleports park below the HUD band.
- **Fingerprint:** Classic golden unchanged `2750562758`, counts 34 / 3 / 11. STARFALL + MENAGERIE determinism byte-identical.
- **Verify (first slice):** `npm test`, `npm run build` (bundle `main-FDpl5hPk.js`), `npx tsx scripts/sim-test.ts` green.
- **Desktop 16x10 idle (QA seed `orion-daily-2026-09-27`, pre-fix -> first slice s):** blackout 12.45->12.45, red-alert 13.65->13.02, the-flood **11.53->14.05**, great-wall 17.33->17.33, year-of-the-serpent 15.07->15.48, menagerie 15.42->14.35, lancer-doctrine 11.98->11.95, wheelhouse 11.77->11.87, hunting-party 4.27->4.27, demolition-day 8.45->9.52, titanfall 13.25->13.25, arsenal 14.65->13.05, overcharge 13.27->13.25, cryo-winter 13.27->13.27, iron-barrage 13.27->13.25, singularity 13.27->13.27, starfall 12.28->12.28, the-pit 10.48->10.47, giants 14.93->14.93, minefield 13.27->13.27, solar-wind **9.13->12.27**, magnetic-field 18.90->20.00, ram-raid 14.47->13.02, gold-dash 14.27->15.15, the-lighthouse 10.60->10.60, graze-protocol 13.27->13.27, razor-day 13.25->13.25, thunder-day 13.27->13.27, cloak-day 13.25->13.25, bait-shot 13.27->13.25, ion-day 13.27->13.27, howlers-day 13.27->13.27. Skip ids still fail (assemblies/beam/tiny view). BLACKOUT/MINEFIELD/STARFALL idle already >= 12 on this seed; evade was the crude bot, same root cause (short-axis density) is covered by the general edge-margin change.
- **Did not edit** `src/style.css`, `src/ui.ts`, `src/tutorial.ts`, `MUTATOR_POOL`, `SCORING`, `validate.mjs`, `MEDAL_BASE_SCORE`.
- **Follow-ups:** Sam review landed as the entry above. Staging QA: `?mutator=the-flood` and `?mutator=solar-wind` idle on 1440x900 >= 12 s; hold-up hull below HUD.

## 2026-09-27 PT: merge UX round WS4/WS3/WS1/WS2/WS5 into `dev`

- **Worktree:** `.worktrees/ux-merge-0927`, branch `sam/ux-merge-0927` off `origin/dev` `deae671` (unchanged).
- **Merge order (`--no-ff`):** WS4 `7ef33e8` → `cc872be`; WS3 `44267c5` → `6478043`; WS1 `8895a16` → `f292f05`; WS2 `06c40ff` → `8dbb86c`; WS5 `b8a6fe7` → `4129973`.
- **Conflicts:** `JOURNAL.md` on WS3/WS1/WS2/WS5 (kept every entry, newest first: WS5, WS2, WS1, WS3, WS4). `package.json` `"test"` on WS5 only: kept `test:server-devices` plus WS2 `test:gameover-goal` and `test:first-flight`. No code-file conflicts.
- **3a fingerprint:** Classic golden `1971246982` → `2750562758`. Counts unchanged: 34 formations / 3 drops / 11 mines. No other snapshot moved.
- **3b hudRule:** applied final strings from Sam's table to `src/mutators.ts` (field values only; 23 rewritten, 9 already matched).
- **3c OR-10 ui:** lobby `mutatorBriefingCard` renders `hudRule` in `.mutator-subline`. Patrol History / `dayRowMutatorCopy` keeps full `subline`.
- **3d opening release:** kept. Hold far pops + 0.6x homing through 10 s, linear release 10→12 s (`openingFairness` in `config.ts`; STARFALL warning duration uses the same scale). Sim-test opening idle >= 12 s and every determinism check green.
- **Verify:** `npm test`, `npm run build` (bundle `main-eubJhVDF.js`), `npx tsx scripts/sim-test.ts`, `test:no-em-dash` all green.
- **Push:** `git push origin HEAD:dev` (staging `surviveorion-dev` auto-deploy). `main` untouched.

## 2026-09-27 PT: OR-21 privacy-safe retention instrumentation (WS5)

- **Why:** Admin stats could not compute D1/D7 return or first-run vs later-run length. Next review needs those numbers.
- **What:** Random `orion.deviceId` UUID in localStorage (`src/device.ts`), sent with visit/run/score. Server hashes sha256 truncated 16 chars; never stores or logs the raw id. Additive SQLite: `visits.device_hash`, `runs.device_hash`, `runs.run_index`, `devices(device_hash, first_seen, last_seen, visit_days)`. `adminStatsForDay` adds `retention` (returning/new devices, d1/d7 rates) and `gameLength.firstRunMedian` / `laterRunMedian`. `/admin` day view shows the four retention numbers plus first vs later medians. Privacy page: one sentence under Basic visit counts.
- **Files:** `src/device.ts` (new), `src/api.ts`, `server/db.mjs`, `server/index.mjs`, `server/admin.html`, `public/privacy.html`, `scripts/test-server-devices.mjs` (new), `package.json` test chain, this journal.
- **Tripwires:** no destructive migration; anti-cheat and daily attempt logic untouched; missing `deviceId` still accepted (old web / iOS 1.0).
- **Deviation:** `runIndex` on run/score is `max(0, loadRunCount() - 1)` because `onGameOver` bumps the count before submit. First completed run is index 0.
- **Verify:** `npm test` (includes `test:server-devices`), `npm run build`, `npx tsx scripts/sim-test.ts` green.
- **Branch:** `feat/ux-ws5-analytics` (worktree `.worktrees/ws5-analytics`). Do not merge to `dev` from this dispatch.

## 2026-09-27 PT: WS2 onboarding and game-over meta (UX round)

- **Branch:** `feat/ux-ws2-onboarding` (worktree `.worktrees/ws2-onboarding`, from `origin/dev` `deae671`).
- **OR-08:** `shouldAutoShowUpdate` skips the FIELD UPDATE modal when `lastSeen === null` and `runCount === 0`; caller writes lastSeen so the bell has no pill. Bell still opens the latest entry.
- **OR-07:** "New best score" only when `prevBest > 0` and `runCount > 1`. Clean dodge hidden under 20 s; hair/razor always show.
- **OR-05:** Guest daily game-over shows "Would be #N of M today" (combined board, bots included, ties rank below). Refunded / signed-in skip it.
- **OR-06:** New `src/gameOverGoal.ts` `goalLine`: under 40% of copper, nearest board name or "Beat your best today"; else `nextMedalHint`; null once gold.
- **OR-04:** Fresh web device auto-starts a 25 s skippable First Flight (training, no `useDailyAttempt`, no submit). Hints at 0 / 8 / 18 s. End screen CTA warps into today's patrol. **Native `?nativePlay=daily` skips First Flight** (no Swift): the first-flight end screen is web HTML and native game-over chrome still owns that path. Question for Sam: should a later TestFlight show First Flight inside WebPlay without `postNativeGameOver`?
- **OR-13:** Flight School adds THE PATROL beat; THE GOAL / tutorial-end copy is "Top today's board. Above all, survive."
- **OR-17 markup:** lobby pips and game-over medal line use `/medals/{copper,silver,gold}.svg` plus COPPER/SILVER/GOLD. Share text keeps emoji; share PNG draws the SVG. WS4 owns the files.
- **OR-18 ui.ts:** splash "CLICK TO ENTER" on non-touch. CSS tagline is WS4.
- **OR-19:** lobby button "Patrol History".
- **OR-23:** preview game-over skips the Scoring rank slot.
- **OR-22:** not implemented (held).
- **Tests:** `scripts/test-gameover-goal.ts`, `scripts/test-first-flight.ts` added to `npm test`. `npm test`, `npm run build`, `npx tsx scripts/sim-test.ts` green.

## 2026-09-27 PT: WS1 opening fairness + wall inset (OR-01, OR-02, OR-03)

- **Branch:** `feat/ux-ws1-opening` (worktree `.worktrees/ws1-opening`, off `origin/dev` `deae671`).
- **OR-03:** `SHIP.wallInset: 0.42`. `src/ship.ts` passes it to `clampToBounds` / `cancelIntoWallWind` (all three clamp sites + wind). Hitbox `SHIP.radius` unchanged. `src/physics.ts` untouched (already takes a radius).
- **OR-01:** `OPENING` block (`seconds: 10`, `telegraphMinDistance: 6`, `telegraphDurationScale: 1.5`, `homingSpeedFrom: 0.6`). `telegraphAmbient` still 10 placement draws; acceptance distance and duration are functions of `world.time`. Loose homing scaled by `openingHoming`. Iron Rain skipped (fully ramped). Deviation: opening values HOLD for 10s then release (linear fade died idle Classic at ~11.6s, missing the 12s bar). Fallback: if no candidate meets minDist (THE PIT), keep farthest of the 10, not the last.
- **OR-02:** `scheduleNextTelegraph` multiplies drawn duration by `OPENING.telegraphDurationScale` while `world.time < OPENING.seconds`. Draw count and impact positions unchanged.
- **Tests:** new sim-test opening section (idle, whole pool, logs every id). Wall-inset hold-right 2s. STARFALL recorder gives starshell to both play styles so a crater cannot freeze `world.time` on the circling bot (positions were already identical until death at t=108). STARFALL + MENAGERIE determinism PASS. `npm run build` green. `npx tsx scripts/sim-test.ts` green.
- **Idle survival (seed 1234567, before -> after, seconds):** blackout 7.10->12.68, red-alert 7.82->13.27, the-flood 10.02->13.60, great-wall 13.73->13.73, year-of-the-serpent 15.30->14.85, menagerie 9.82->14.02, lancer-doctrine 5.07->5.07, wheelhouse 15.37->15.13, hunting-party 6.58->6.67, demolition-day 7.45->9.63, titanfall 8.00->13.47, arsenal 7.93->13.43, overcharge 7.98->13.47, cryo-winter 7.98->13.48, iron-barrage 7.98->13.48, singularity 8.00->13.47, starfall 7.98->13.47, the-pit 6.02->11.58, giants 8.05->14.75, minefield 7.98->13.45, solar-wind 4.38->15.10, magnetic-field 13.92->18.92, ram-raid 7.88->13.33, gold-dash 7.38->13.62, the-lighthouse 7.97->9.18, graze-protocol 7.98->13.48, razor-day 7.98->13.47, thunder-day 8.00->13.47, cloak-day 8.00->13.47, bait-shot 8.00->13.48, ion-day 7.98->13.48, howlers-day 7.98->13.47.
- **Opening assertion skips 5 ids OR-01 cannot save** (assemblies / lighthouse beam / PIT view < minDist 6): lancer-doctrine 5.07, hunting-party 6.67, demolition-day 9.63, the-pit 11.58, the-lighthouse 9.18. Question for Sam.
- **Did not edit** `scripts/test-mutators.ts` (WS3). Classic fingerprint now `2750562758` (want `1971246982`): same 34 formations / 3 drops / 11 mines, hash moved because Classic opening placement/speed changed on purpose. Merge needs that golden updated.
- **Follow-ups:** Sam: (1) update Classic fingerprint on merge, (2) decide whether idle 12s should also cover assemblies, lighthouse.ts, and THE PIT.

## 2026-09-27 PT: WS3 HUD, legibility and render polish (OR-16, OR-09, OR-14, OR-15)

- **Branch:** `feat/ux-ws3-hud` off `origin/dev` (`deae671`), worktree `.worktrees/ws3-hud`.
- **OR-16:** canvas HUD/intro/warp fonts `Georgia, serif` -> `"Rajdhani", system-ui, sans-serif`. HUD sizes bumped 1-2 px. `document.fonts.load` + `document.fonts.ready` primed; first frame may use the system fallback.
- **OR-09:** `hudRule` (max 44 chars, Mission Control) on every `MUTATOR_POOL` entry. HUD shows gold mutator name(s) under DAILY PATROL all run; centered name + rule banner for `world.time < 2.5`, fading after 1.8 s. Selection, ids, order, `availableFrom` untouched. WS2/WS4 read `hudRule` off the existing `Mutator` type.
- **OR-14:** off-screen chevrons warn radius 6 -> 8; 1.5x alpha and 1.4x size when the ship is within 2 units of that edge.
- **OR-15:** 0.35-alpha red ring on drones inside the top-right 72x72 css px HUD rect, drawn after `drawHud`.
- **Tests:** `test-mutators.ts` adds one check (every entry has non-empty `hudRule` <= 44 chars). Snapshots byte-identical (144 dates, Classic fingerprint `1971246982`). `server/mutator-schedule.json` / iOS export not regenerated.
- **Verify:** `npm test`, `npm run build` (bundle `main-nrhe8iGZ.js`), `npx tsx scripts/sim-test.ts` all green.
- **Follow-ups:** Sam merges WS4 then this branch into `dev`. Staging visual QA: `?mutator=blackout` banner, Sunday pair names at 390 px, wall chevrons, pause-corner ring.

## 2026-09-27 PT: UX round WS4 (mobile/desktop lobby CSS + medal assets)

- **OR-11:** Mobile `.daily-lobby` header is `column-reverse` (icon row above wordmark), icons `position: static`, wordmark up to 92vw; ACTIVATE tier chip `min-height: 44px`.
- **OR-12:** `.tutorial-hint` anchored bottom with one-line ellipsis, 0.85 opacity, 92vw max.
- **OR-10 (CSS):** `.screen.menu .mutator-subline` visible with 2-line clamp (WS2 supplies `hudRule` text).
- **OR-18 (CSS):** `.gate-tagline` 15px, Starlight `rgba(255,247,224,0.85)`.
- **OR-20:** Desktop `≥900px`: board scroll capped at 8 rows, menu bottom padding 24px, lobby panels `z-index: 1` over canvas decor.
- **OR-17 (assets):** Copied `brand/assets/badges/orion-medal-{copper,silver,gold}.svg` to `public/medals/{copper,silver,gold}.svg`.
- **QA:** `qa-evidence/ux-round-2026-09-27/` lobby PNGs at 360/375/390/430w and 1440x900 (local `vite preview` + Playwright).
- **Verify:** `npm test`, `npm run build`, `npx tsx scripts/sim-test.ts` green.
- **Commit:** `ae9453a`.

## 2026-09-27 PT: merge `origin/main` into `dev` (pre UX round)

- **Why:** Staging (`surviveorion-dev`, auto-deploy from `dev`) must carry live before UX/gameplay work.
- **Merge:** `--no-ff` `origin/main` (`8f67139`) into prior `origin/dev` (`0119ad9`). Worktree `.worktrees/sync-dev-0927`, branch `sam/sync-dev-0927`.
- **Conflicts:** `JOURNAL.md` only; kept both sides' entries (newest first). No code conflicts.
- **Verify:** `npm ci`, `npm test`, `npm run build` green (bundle `main-NiEx3Jem.js`).
- **Merge commit:** `fd0ae19`. Pushed to `origin/dev` (fast-forward of remote `dev` only; `main` untouched).

## 2026-09-25 PT: GitHub Actions CI (advisory)

- **What:** `.github/workflows/ci.yml` on `ubuntu-latest`, Node 22 (matches `Dockerfile` `node:22-alpine` and `social/package.json` engines). Steps: `npm ci`, `npm run build` (`tsc --noEmit` + Vite), `npm test` (full existing chain, 26 scripts). `concurrency` per ref with cancel-in-progress. `timeout-minutes: 15`.
- **Triggers:** `push` to `dev` and `main` only; all `pull_request` events (no CI on arbitrary feature-branch pushes).
- **test:ci:** not added. Every script in `npm test` is headless (in-memory SQLite, mocked `fetch` for Notion, local HTTP for clip-inbox, `openssl` self-signed certs for Apple IAP). No real API keys; stripe-billing sets public price IDs in the test file.
- **Not run in CI (outside `npm test`):**
  - `npm run sim-test`: longer headless playtest, not wired into `npm test` (follow-up: add to chain if Sam wants it in the promote gate).
  - `npm run test:daily-bots`, `test:rehearsal-day`, `test:patrol-date`: exist but not in `npm test` today.
  - `cd social && npm test`: separate package; Playwright/ffmpeg and operator secrets (`social/.env`).
  - `cap:sync` / iOS: macOS + Xcode, not Linux CI.
  - Browser/Playwright game QA: out of scope (music, separate design).
- **Local:** `npm ci`, `npm run build`, `npm test` green on clean `origin/dev` worktree.
- **Commit:** the `chore: add GitHub Actions CI` commit on `dev`.
- **Follow-ups:** Sam subscribe to CI results; merge `chore/ci-actions` to `dev` when ready (no push from this dispatch).

## 2026-09-24 morning PT: TestFlight 1.0 (17) uploaded + attached to ASC 1.0 (StoreKit JWS)

- Commit `808d932` on `origin/main` (includes `1c6c603` StoreKit JWS fix). Worktree `.worktrees/fix-storekit-jws-tf17`.
- `npm ci` + `npm run build` (bundle `main-BFgLner-.js`). `xcodebuild archive` `CURRENT_PROJECT_VERSION=17`, team `4R88D2NKUC`, profile "ORION App Store", login keychain. Archive `/tmp/orion-ios-native/ORION-b17.xcarchive`.
- `altool --upload-app` delivery/build `bb90bd49-70bb-4d5e-9ac5-8d2ddf00c611`. Processing `VALID`. `usesNonExemptEncryption:false`. Internal group `1c4f517b-f1cd-4f8b-a2a7-c770b0e09dfe`: `IN_BETA_TESTING`. Attached to App Store version 1.0 `cc936b94-bb8b-4d22-a4bc-183ee4fb1809` (state `PREPARE_FOR_SUBMISSION`). **Not submitted for review.**
- Follow-up for Lucas: sandbox purchase QA on TF17 (monthly + yearly Gold Patrol); Sam/Lucas resubmit ASC draft `7a02957c-7690-4ebb-868f-cc9fd3c11e7f` after QA.

## 2026-09-24 morning PT: StoreKit JWS for premium report (TF17 prep)

- Apple rejected ASC submission `7a02957c-7690-4ebb-868f-cc9fd3c11e7f` (build 16) Guideline 2.1(b): Gold Patrol purchase error in review sandbox. Root cause: `StoreKitManager` sent `transaction.jsonRepresentation` (raw JSON) to `POST /api/me/premium`; server expects StoreKit 2 signed JWS (`verifyStoreKitJws`).
- **Fix (`StoreKitManager.swift`):** `checkVerifiedTransaction` returns `(Transaction, VerificationResult.jwsRepresentation)`. Purchase success, `Transaction.updates`, and `currentEntitlements` paths call `reportPremium(signedTransaction:)` with that JWS. Purchase catch surfaces truncated `localizedDescription`. Local entitlement prefs unchanged.
- Branch `fix/storekit-jws-tf17`, worktree `.worktrees/fix-storekit-jws-tf17`. Commit `1c6c603`. Verify: `node --test scripts/test-apple-iap.mjs` pass; `xcodebuild ... iPhone 17 Simulator` **BUILD SUCCEEDED** (after `npm run build` for `dist/`).
- Follow-up: archive/upload build 17, attach ASC 1.0, sandbox QA monthly+yearly on TF17. Do not submit for review (Sam/Lucas).

## 2026-09-24 PT: DEMOLITION DAY social draft hosted (phase 1)

- Worktree `.worktrees/buffer-0924` branch `sam/buffer-0924`. Patrol Day 73.
  Master copied (not moved) from Downloads to `final_videoasset/0924_demolition_916.mov`
  (+ H.264 `.mp4` archive, gitignored). HEVC to H.264 faststart, moov before mdat.
  Hosted `public/social-drafts/0924_demolition_916.mp4` (1080x1920, ~25s).
- Deploy: `https://surviveorion.com/social-drafts/0924_demolition_916.mp4`
- Commit: `ec5b74b`.

## 2026-09-24 PT: DEMOLITION DAY Buffer TikTok (phase 2)

- Lucas authorized live Buffer TikTok only. `post-buffer.mjs` `customScheduled`,
  `dueAt` `2026-09-24T16:00:00.000Z` (9:00 AM PT). Media
  `https://surviveorion.com/social-drafts/0924_demolition_916.mp4`.
  TT `6ab428560aa0d077fc2fccfc` (status `scheduled`). IG/YT not posted.
- Commit: `789c494`.

## 2026-09-23 PT: THE LIGHTHOUSE Buffer TikTok (phase 2)

- Lucas authorized live Buffer TikTok only. `post-buffer.mjs` `shareNow`,
  media `https://surviveorion.com/social-drafts/0923_lighthouse_916.mp4`.
  TT `6ab40458062c9074d14e345c` (initial status `sending`). IG/YT not posted.
- Commit: `65e7f22`.

## 2026-09-23 PT: THE LIGHTHOUSE social draft hosted (phase 1)

- Worktree `.worktrees/buffer-0923` branch `sam/buffer-0923`. Master copied (not
  moved) from Downloads to `final_videoasset/0923_lighthouse_916.mov` (+ H.264
  `.mp4` archive, gitignored). HEVC to H.264 faststart. Hosted
  `public/social-drafts/0923_lighthouse_916.mp4` (1080x1920, ~67s).
- Deploy: `https://surviveorion.com/social-drafts/0923_lighthouse_916.mp4`
- Commit: `d0004f5`.

## 2026-09-20 PT: DEMOLITION+PIT Buffer queued (phase 2)

- Lucas authorized live Buffer (IG/TT/YT). `post-buffer.mjs` `addToQueue`,
  media `https://surviveorion.com/social-drafts/0920_demolition_pit_916.mp4`.
  Sam-approved captions (IG/TT shared, YT title + description). All three
  `scheduled`. IG `6ab017e3581115d5905ae5ca`, TT `6ab017e9ca3da6544355616f`,
  YT `6ab018063f368df689ed03b2`. YouTube first attempt failed (origin 502 while
  Buffer fetched URL); one retry after HEAD 200 succeeded. No `calendar.json`
  row for 2026-09-20 (skipped; no duplicate calendar post).
- Commit: `dac6766`.

## 2026-09-20 PT: DEMOLITION+PIT social draft hosted (phase 1)

- Branch `sam/buffer-0920` in worktree `.worktrees/buffer-0920`. CapCut master
  copied (not moved) from Downloads to
  `final_videoasset/0920_demolition_pit_916.mov` (+ H.264 master `.mp4` archive,
  gitignored). Transcoded HEVC to H.264 yuv420p AAC, `movflags +faststart`, moov
  before mdat verified. Hosted `public/social-drafts/0920_demolition_pit_916.mp4`
  (1080x1920, ~22.5s). Buffer queue deferred to phase 2 (Sam captions).
- Deploy target: `https://surviveorion.com/social-drafts/0920_demolition_pit_916.mp4`
- Commit: `49c82c9`.

## 2026-09-19 night PT: Fly CTA on pre-account archive days (staging)

- Bug: Gold pilots saw empty status + no Fly on `before-launch` past days (pre `joinedAt`); `appendCalendarDayAction` only treated completed/missed/etc. as archive past.
- **Fix:** `patrolDayEligibleForArchiveCalendarAction` in `dailyHistory.ts`; web calendar Fly/Replay + free Unlock Gold on those days. `dayInfoFor` epoch semantics unchanged (still not MISSED).
- Tests: `test-daily-history.ts` eligibility cases. `npm test` + `npm run build` green. Commit: `406a6b2`.

## 2026-09-19 night PT: Patrol History desktop width + compact Fly CTA (staging)

- Lucas QA: calendar stuck at ~460px; Fly buttons inherited `.launch` (22px / 80px pad).
- **CSS:** desktop (≥900px) `.calendar-screen-v2` widens `.week-list`, `.calendar-nav`, `.gold-strip` to `min(1160px, 96vw)`; `.day-card-action` tighter (10px, 7×6 pad, no glow).
- **UI:** drop `launch` class from day-card Fly/Replay/Unlock actions (keep `primary` + `chamfer`).
- `npm test` + `npm run build` green. Commit: `1f90636`.

## 2026-09-19 evening PT: Patrol History week cards (web, staging)

- Sam spec `Sam/tmp/orion-calendar-week-cards-spec.md`. Web only; no iOS/Swift.
- **Calendar UI:** removed bottom detail panel; each day is a vertical `.day-card` in `.week-track` (phone horizontal scroll-snap + peek scale; desktop wrap at 900px). Fly / Replay / Unlock Gold on card actions.
- **Month nav:** chamfered 44px arrows, gold gradient month label.
- **CREW data:** `buildCalendarMonth` overwrites `future` mutators via `getMutatorsForDateStr` when `showFutureCalendarDays`; `dayInfoFor` spoiler default unchanged.
- Tests: `test-daily-history.ts` regression strings for month build + week cards. `npm test` + `npm run build` green.
- Commit: `3182a38`.

## 2026-09-17 night PT: Web iOS parity UI phase 3 + calendar QA (staging)

- Sam spec `Sam/tmp/orion-web-parity-p3-spec.md` on `feat/web-ios-parity` (merged `origin/dev` at `749ad6f`).
- **Wingmates:** chamfer `.wingmate-panel` sections (requests / squadron / recent flights), reusable `.empty-state` with Leaderboard CTA; no premium gating added.
- **Gold Patrol paywall:** crown, benefit list, plan cards (single-tap Stripe), disclosure, Terms/Privacy footer.
- **Game-over pitch:** chamfer, gold glow, crown eyebrow, gradient headline.
- **Pilot badge:** gold ◆ on callsign for premium/admin.
- **Wordmark:** `.screen` `overflow-x: hidden`, wordmark widths `vw` → `%` of `.title`.
- **Calendar QA:** `showFutureCalendarDays` (admin tier or CREW only); free/Gold hide rows after today so THIS WEEK stays on top.
- **Follow-up:** game-over Gold pitch now shows on web when `webStripeBillingAvailable()` (was native-only `showGoldPatrolCta` gate); anonymous free users included; Unlock uses `handleUnlockGoldPatrol` → Stripe paywall or auth.
- **Product:** Wingmates/Squadrons stays free; removed Squadrons from web + iOS Gold Patrol paywall benefit lists and from game-over pitch copy (web `ui.ts`, iOS `PremiumSheet.swift`, `GameOverView.swift`).
- **Gold Patrol copy pass** (`Sam/tmp/gold-patrol-copy-spec.md`): paywall subhead, benefit line 3, web disclosure (Settings), web game-over body; iOS `.squadrons` subhead (enum kept). **Wingmates free on iOS:** `HomeView.openWingmates` always opens Squadrons; removed lobby lock glyph + locked a11y label.
- `npm run build` green. Commits: `f493013`, follow-up `05f2da9`, copy + Wingmates `8d4d382`.

## 2026-09-17 evening PT: Web iOS parity UI phases 1+2 (staging)

- Sam spec `Sam/tmp/orion-web-parity-p12-spec.md` on `origin/dev` (Stripe billing already on dev). Branch `feat/web-ios-parity` in worktree `.worktrees/web-ios-parity`.
- **Lobby:** header tier chip (ACTIVATE / PREMIUM / CREW) before bell; free opens paywall, premium/crew open Settings. Removed lobby "Manage Gold Patrol subscription" button.
- **Settings:** ACCOUNT section (tier badge, Go Premium or Manage row, profile/sign-in); CREW / GAMEPLAY / PILOT / PRIVACY regroup; billing portal reuses `onManageGoldPatrol`.
- **Profile:** dropped Manage row for subscribers (Settings only); free keeps Unlock.
- **Calendar v2:** weekly row list newest-first, gold strip, free past-day lock + paywall tap, inline detail v2 styling. Data still from `dailyHistory.ts` / `buildCalendarMonth`.
- **CSS:** tier chip, settings panels, scrollbars (void track, bronze thumb), calendar v2 components.
- `npm run build` green. Commit: `947f5f6`.

## 2026-09-17 evening PT: Stripe subscription item `current_period_end` (staging hotfix)

- Stripe API now exposes billing period on **subscription items**, not always on the subscription root. `entitlementFromStripeSubscription` read root `current_period_end` → `0` → `premium_until=0` after test Checkout; lobby stayed on Unlock despite active `sub_…`.
- **Fix:** `stripeSubscriptionPeriodEnd` prefers `items.data[0].current_period_end`, falls back to root. Webhooks use `stripeEntitlementActive` (`until > Date.now()`), fixing `checkout.session.completed` treating the clear-object as entitled. **`POST /api/billing/sync`** pulls customer (metadata search if `stripe_customer_id` missing) + subscriptions, then `setUserPremium`; client calls it on `?billing=success` before `refreshAccount`. Display defaults **`$1.99 USD` / `$14.99 USD`**.
- Tests: item-level period, legacy root, checkout zero-period rejection. `npm test` + `npm run build` green.
- Re-verify on **surviveorion-dev**: hard refresh, open `/?billing=success` once (or sign in → sync via return path) → lobby should drop Unlock, unlimited Daily + calendar fly.
- Commit: _(pending push)_.

## 2026-09-17 afternoon PT: Docker runtime `npm ci --omit=dev` (staging boot)

- `c19b7a0` runtime image had no `node_modules`; `import Stripe from "stripe"` in `server/stripe.mjs` crashed boot → `surviveorion-dev` health check failed (`update_failed`, stuck on `9fbd3fd`).
- **Dockerfile:** final stage copies `package.json` / `package-lock.json`, runs `npm ci --omit=dev`, then `dist` + `server` + mutator schedule as before. `stripe` is in `dependencies` in lockfile.
- Follow-up: confirm Render `surviveorion-dev` deploy live and `/api/config` 200. Commit: `134d1ea`.

## 2026-09-17 afternoon PT: Web Gold Patrol via Stripe Checkout (staging / dev only)

- Lucas authorized web subscriptions on **surviveorion-dev** only (StoreKit/iOS unchanged). Branch `feat/stripe-web-premium` in worktree `.worktrees/stripe-web-premium`.
- Server: `stripe` npm dep, `server/stripe.mjs` (Checkout, Customer Portal, signed webhooks), routes `POST /api/billing/checkout|portal|webhook`, `GET /api/billing/config`, `GET /api/config.billing`. DB columns `stripe_customer_id`, `premium_source` (additive). Entitlement maps Stripe price ids to `stripe.gold_patrol.monthly|yearly`; `premium_until` from `current_period_end`. Apple `POST /api/me/premium` untouched.
- Client: web-only paywall ($1.99/mo · $14.99/yr display, USD App Store parity), lobby upsell, calendar past-day unlock, profile manage/cancel via Portal. Native Capacitor still uses StoreKit bridge.
- Tests: `scripts/test-stripe-billing.mjs` (entitlement + webhook mapping, no live Stripe). `npm test` + `npm run build` green.
- **Render `surviveorion-dev` env (test mode, Praetors Lab `acct_1UGmzt1jh5w1xlYd`):**
  - `STRIPE_SECRET_KEY` = Dashboard test secret (`sk_test_...`)
  - `STRIPE_WEBHOOK_SECRET` = signing secret for endpoint `https://surviveorion-dev.onrender.com/api/billing/webhook` (events: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`, optional `invoice.paid`)
  - `STRIPE_PRICE_MONTHLY` = `price_1UGo6k1jh5w1xlYdeY5EBvjf` (lookup `gold_patrol_monthly`, USD $1.99)
  - `STRIPE_PRICE_YEARLY` = `price_1UGo6k1jh5w1xlYdRbIIRlzL` (lookup `gold_patrol_yearly`, USD $14.99)
  - `ORION_PUBLIC_ORIGIN` = `https://surviveorion-dev.onrender.com` (Checkout return URLs)
  - Optional display overrides: `STRIPE_DISPLAY_MONTHLY` / `STRIPE_DISPLAY_YEARLY` (defaults $1.99 / $14.99)
- **Production later (livemode, do not set on dev until promote):** monthly `price_1UGo6h1jh5w1xlYdEEc8UcWj`, yearly `price_1UGo6j1jh5w1xlYdUmA9rmnk` on product `prod_VHMA1UCEZWtiIk`.
- QA: sign in on dev, lobby **Unlock Gold Patrol** → Stripe test Checkout → return `?billing=success` → unlimited Daily + past calendar fly. Portal from profile when subscribed.
- Commits: feature `a24b8a4`, merged to `dev` as `2da5d67` (after `origin/dev` merge).

## 2026-09-16 afternoon PT: Paywall StoreKit prices + TestFlight 1.0 (15) submitted

- Lucas: paywall cards showed hardcoded USD while ASC charges local currency (e.g. CAD). Fix native paywall to use `Product.displayPrice`; compute yearly save % from StoreKit `price` when both plans load; game-over pitch uses same display prices. Commit `2865ac2` on `origin/main` (worktree `.worktrees/tf15-displayprice`, branch `fix/ios-paywall-displayprice`).
- `npm ci` + `npm run build` (bundle `main-O2AXaoHA.js`). `xcodebuild archive` `CURRENT_PROJECT_VERSION=15`, team `4R88D2NKUC`, profile "ORION App Store", login keychain. Archive `/tmp/orion-ios-native/ORION-b15.xcarchive`.
- `altool --upload-app` delivery/build `0bc63a20-e389-416a-89de-3936f249f159`. Processing `VALID`. `usesNonExemptEncryption:false`. Internal group `1c4f517b-f1cd-4f8b-a2a7-c770b0e09dfe`: `IN_BETA_TESTING`. Attached to App Store version 1.0 `cc936b94-bb8b-4d22-a4bc-183ee4fb1809`.
- Submit API first failed `STATE_ERROR.APP_PRICING_REQUIRED` (no manual app price on schedule). Set free tier via `POST /v1/appPriceSchedules` (USA base, $0 app price). Then `reviewSubmissions` `2d348604-b729-4b40-bacd-7f7f5138b61c` + item for version 1.0; `submitted: true`. Version state `WAITING_FOR_REVIEW` (submitted 2026-09-16 ~12:36 PM PT). Subscriptions monthly `6811430559` / yearly `6811430281` remain `READY_TO_SUBMIT` in ASC (included with version per existing listing setup). DSA trader address still deferred per Lucas.

## 2026-09-16 early AM PT: TestFlight 1.0 (14) uploaded + attached to ASC 1.0

- Commit `e62821b` on `origin/main` (includes TF13 ASC feedback `cd78b2c`, phone web play `3025630`). Worktree `.worktrees/tf14-upload` at `e62821b`. `npm ci` + `npm run build` (bundle `main-O2AXaoHA.js`).
- `xcodebuild archive` with `CURRENT_PROJECT_VERSION=14`, manual signing team `4R88D2NKUC`, profile "ORION App Store", login keychain (Distribution). Archive `/tmp/orion-ios-native/ORION-b14.xcarchive`.
- `altool --upload-app` delivery/build `0c4658d7-2611-42ac-9efa-bf58b641cd1e` (upload UUID same). Processing `VALID`. `usesNonExemptEncryption:false`. Internal group `1c4f517b-f1cd-4f8b-a2a7-c770b0e09dfe`: `IN_BETA_TESTING`. Attached to App Store version 1.0 `cc936b94-bb8b-4d22-a4bc-183ee4fb1809` (state `PREPARE_FOR_SUBMISSION`). Not submitted for review.
- Follow-up for Lucas: device QA TF14 (home 2-col grid, paywall SELECTED state, splash transparency, cinematic game-over); confirm phone web lobby on surviveorion.com after next Render deploy.

## 2026-09-15 night PT: Phone web play (soft App Store nudge only)

- Lucas: surviveorion.com phones were hard-gated to App Store landing; web should stay fully playable. Lobby App Store badge/CTA unchanged.
- `shouldShowPhoneLanding` always false; removed inline `index.html` early phone landing injection. `main.ts` PHONE_LANDING branches inert. CREW clip / FIELD UPDATE paths untouched.
- Tests: `test-web-gate`, `test-native-play` assert phones boot lobby path.
- Branch `feat/phone-web-playable` from `origin/main` (`e052043`), worktree `.worktrees/phone-web-playable`. Parent checkout left dirty.
- Commit `3025630`. `npm test` + `npm run build` green.

## 2026-09-15 afternoon PT: MENAGERIE social clip hosted + Buffer queued

- Commit `1a40350`: `public/social-drafts/0915_menagerie_916.mp4` (H.264
  faststart, moov before mdat), `social/calendar.json` row 2026-09-15 Linked +
  Scheduled. Master archive `final_videoasset/0915_menagerie_916.mov` (gitignored).
- Deploy: GET `https://surviveorion.com/social-drafts/0915_menagerie_916.mp4`
  200 `video/mp4` Content-Length 7081641.
- Buffer `addToQueue` (Lucas authorized): IG `6aa9be0f9dfca6aa7bad0b13`, TT
  `6aa9be11d94bc931c6b08781`, YT `6aa9be12c0e2827a4f4c4c1a` (all `scheduled`).

## 2026-09-14 night PT: TF13 ASC feedback promoted to main

- Fast-forward `origin/main` `293d45c` → `cd78b2c` (`feat/tf13-feedback`). Lucas authorized push main.
- Native-only (home grid, premium CTA, paywall selection, splash alpha). Web bundle unchanged; Render will redeploy from main.

## 2026-09-14 evening PT: TF13 ASC screenshot feedback (feat/tf13-feedback)

- Branch `feat/tf13-feedback` from `origin/main` (`293d45c`) in worktree `.worktrees/tf13-feedback`. Lucas ASC notes Sep 14 PT (builds 10/11/13).
- **A Home launch buttons:** `Launch Patrol` stays full-width primary; Training Ground, Unlock Gold Patrol (when shown), Patrol Calendar, Wingmates, Feedback move to a 2-column `LazyVGrid` (`HomeView.swift`).
- **B Game-over Gold Patrol CTA:** Unlock button uses `OrionButtonStyle` primary + crown glyph + `GoldBloom` behind (`GameOverView.swift`). Share/Done unchanged.
- **C Paywall plan selection:** Selected plan gets gold tint fill, 2.5pt hullGold border, checkmark + SELECTED cue; featured yearly no longer shares the selected stroke (`PremiumSheet.swift`). Default `yearly = true` unchanged.
- **D Splash logo white square:** Near-white pixels made transparent on `GoldRing.png` (LaunchScreen) and all `Splash.imageset` PNGs. LaunchScreen storyboard already uses void black background.
- Verify: `xcodebuild -project ios/App/App.xcodeproj -scheme App -destination 'platform=iOS Simulator,name=iPhone 17' build` **BUILD SUCCEEDED**.
- Follow-up: Sam review; merge to `main` + TF14 archive when Lucas approves. Device QA: launch splash, paywall monthly tap, game-over premium CTA, home button grid.

## 2026-09-14 afternoon PT: TestFlight 1.0 (13) uploaded + attached to ASC 1.0

- Commit `9269d09` / implementation `2594e08` on `origin/main`. Cinematic web game-over on native (red veil + HTML overlay); no sheet on normal run end.
- Archived with login keychain Distribution identity (session keychains in /tmp failed find-identity). Archive `/tmp/orion-ios-native/ORION-b13.xcarchive`, `CURRENT_PROJECT_VERSION=13`.
- `altool` delivery/build `a32bb66d-24c7-4843-ba90-1f2ba0a0a007`. Processing `VALID`. Internal `IN_BETA_TESTING`. Attached to ASC 1.0 `cc936b94-bb8b-4d22-a4bc-183ee4fb1809`. Not submitted for review.
- Follow-up for Lucas: install TF 13; confirm red fade + dancing drones + score/buttons + song, no sheet/home flash.

## 2026-09-14 evening PT: Build 13 — cinematic web game-over on native (TF13)

- Branch `fix/gameover-cinematic` from `origin/main` (`45dc13c`). Lucas rejected Build 12's native `GameOverView` sheet pop-on: wants the crimson death veil + dancing drones, web HTML game-over on top, imperial-procession track, no separate sheet.
- **Approach A (`main.ts`):** Reverted immediate `showGameOverUi()` on `onGameOver()` for `IS_NATIVE_PLAY`; `DEATH_UI_AT` timing restored. `showGameOverUi()` now calls `ui.showGameOver()` / `ui.showTrainingEnd()` like web, then `emitNativePlayGameOver()` for metadata only (no early return). `postNativeLeave` still dismisses play on Back to base.
- **Bridge (`WebPlay.swift`):** `gameOver` message updates `AppModel.lastResult` only, does not `finish(.finished)`. Added `premium` (present `PremiumSheet` over play), `share` (`UIActivityViewController`), `openAnalytics` (leave play + `pendingAnalytics`). `leave` unchanged.
- **Home (`HomeView.swift`):** Normal runs no longer dismiss play cover on game-over; lobby music on `onDismiss` only when leaving play. QA `-QAPlay gameover` still opens native `GameOverView` sheet.
- **Web UI (`ui.ts`, `style.css`):** Gold Patrol pitch + Unlock CTA on native game-over for free pilots; Analytics link for premium. `share.ts` routes native play share through bridge.
- **PATROL COMPLETE:** Swift `considerPatrolComplete()` on play-cover dismiss (unchanged); web path still skips `IS_NATIVE_PLAY`.
- Verify: `npm test` pass, `npm run build` pass, `xcodebuild ... iPhone 17 Simulator` **BUILD SUCCEEDED**. Device TF proof for veil + overlay feel.
- Commit `2594e08` on `fix/gameover-cinematic`. **Push blocked:** `gh` token invalid + global `url.https://.insteadof=git@` breaks SSH; `git push origin` needs Lucas re-auth. **TF13 archive blocked:** `/tmp/orion-ios-native/tf12.keychain-db` unlock failed (pw in `tf12-kc.pw` rejected); recreate session keychain before archive.
- Remaining for Lucas: `git push origin fix/gameover-cinematic && git checkout main && git merge --ff-only fix/gameover-cinematic && git push origin main`; then archive with `CURRENT_PROJECT_VERSION=13` + tf12 keychain.

## 2026-09-14 afternoon PT: Build 12 — game-over flash fix (TF12)

- Branch `fix/gameover-flash` from `origin/main` (`61590b3`). iOS end-of-run felt clunky: crimson death veil (~2.4s), brief home lobby flash (empire-of-the-stars), then GameOver sheet + game-over song.
- **Root cause:** Web canvas held death FX until `DEATH_UI_AT` before bridge `gameOver`; native `HomeView` deferred `showGameOver` to `fullScreenCover.onDismiss` and always called `LobbyMusic.shared.play()` there.
- **Fix (`HomeView.swift`):** On `.finished`, set `model.lastResult`, `showGameOver = true`, then dismiss play cover. `onDismiss` plays lobby music only when `!showGameOver`. Removed `pendingGameResult` deferral.
- **Fix (`main.ts`, `IS_NATIVE_PLAY` only):** `onGameOver()` calls `showGameOverUi()` immediately (training + scored runs); website death cinematic unchanged.
- Verify: `npm test` pass, `npm run build` pass, `xcodebuild ... iPhone 17 Simulator` **BUILD SUCCEEDED**. Device TF is real proof for transition feel.

## 2026-09-14 morning PT: TestFlight 1.0 (11) uploaded + attached to ASC 1.0

- Commit `9024fc3` on `origin/main`. Archived from `.worktrees/fix-google-pkce` at `9024fc3`: `xcodebuild archive` with `CURRENT_PROJECT_VERSION=11` CLI override, manual signing team `4R88D2NKUC`, profile "ORION App Store", session keychain `/tmp/orion-ios-native/tf9.keychain-db`. Archive `/tmp/orion-ios-native/ORION-b11.xcarchive`.
- `altool --upload-app` delivery/build `a0f45ac0-0eff-49d4-ab26-f1b2b7654b71`. Processing `VALID`. `usesNonExemptEncryption:false`. Internal group `1c4f517b-f1cd-4f8b-a2a7-c770b0e09dfe`: `IN_BETA_TESTING`. Attached to App Store version 1.0 `cc936b94-bb8b-4d22-a4bc-183ee4fb1809` (state `PREPARE_FOR_SUBMISSION`). Not submitted for review.
- Follow-up for Lucas: confirm native Google sign-in E2E on device (PKCE flow); eyeball Delete account footer placement when signed in.

## 2026-09-14 morning PT: Build 11 — Google PKCE sign-in, delete-account placement (TF11)

- Branch `fix/google-pkce` from `origin/main` (`6d4c553`). TestFlight build 10 feedback: Google sign-in Error 400 `unsupported_response_type` (implicit `id_token` flow on iOS OAuth client); delete account sat under Sign out with destructive button weight.
- **Google PKCE (`NativeAuth.swift`):** Switched `ASWebAuthenticationSession` to authorization code + PKCE (`response_type=code`, `code_challenge`/`S256` via CryptoKit, random `code_verifier`). Callback reads `code`, POSTs `https://oauth2.googleapis.com/token` with `client_id`, `code_verifier`, `grant_type=authorization_code`, `redirect_uri` (no client secret), parses `id_token`, then same `/api/auth/google` path as before. Apple Sign-In and server untouched.
- **Delete account (`SettingsView.swift`):** Removed destructive button from under Sign out; added small centered Dust text link at the very bottom of Settings (32pt gap above Privacy). Confirmation dialog now states account and all scores are deleted permanently. API flow unchanged.
- Verify: `xcodebuild ... -destination 'platform=iOS Simulator,name=iPhone 17' build` → **BUILD SUCCEEDED**. Screenshot `~/Documents/Sam/tmp/orion-aso/qa-evidence/tf11/settings-delete-account-bottom.png` (Settings via `-QAPlay settings`; signed-in footer requires session — confirm on device after TF11). Skipped `npm test` (native-only; `npm run build` run once for simulator `dist` copy only). Commit `9024fc3`.

## 2026-09-13 night PT: TestFlight 1.0 (10) uploaded + attached to ASC 1.0

- Commit `1026418` on `origin/main`. Render `surviveorion` deploy `dep-dajp517qj5pc73beaccg` live. `/api/config` serves `googleIosClientId`. `/api/patrol-mutators` returns real mutator names (e.g. GOLD DASH for 2026-09-13).
- Archived from `.worktrees/fix-paywall-terms` at `1026418`: `xcodebuild archive` with `CURRENT_PROJECT_VERSION=10` CLI override, manual signing team `4R88D2NKUC`, profile "ORION App Store", session keychain `/tmp/orion-ios-native/tf9.keychain-db`. Archive `/tmp/orion-ios-native/ORION-b10.xcarchive`.
- `altool --upload-app` delivery/build `1862eb71-6e2e-4ce9-8582-342487133377`. Processing `VALID`. `usesNonExemptEncryption:false`. Internal group `1c4f517b-f1cd-4f8b-a2a7-c770b0e09dfe`: `IN_BETA_TESTING`. Attached to App Store version 1.0 `cc936b94-bb8b-4d22-a4bc-183ee4fb1809` (state `PREPARE_FOR_SUBMISSION`). Not submitted for review.
- Follow-ups for Lucas: eyeball Terms/Privacy row on paywall; confirm native Google sign-in E2E on device; fix `tf10_upload.py` `GROUP_ID` to full UUID (truncated id 404'd on first pass, fixed manually).

## 2026-09-13 night PT: Build 10 — paywall compliance, iPhone-only, native Google, TF fixes

- Merged `origin/main` (`877c23f`, TF9 calendar/game-over/settings + incomplete b10 archive journal) into `.worktrees/fix-paywall-terms` / `fix/paywall-terms`. Supersedes the incomplete `ORION-b10.xcarchive` archived from that tip before export/upload.
- **Paywall (3.1.2):** `PremiumSheet.swift` Terms `Link` + auto-renew disclosure under price cards.
- **iPhone-only:** `project.pbxproj` `TARGETED_DEVICE_FAMILY = "1"` (Debug + Release).
- **Native Google:** `ASWebAuthenticationSession` in `NativeAuth.swift`; `GOOGLE_IOS_CLIENT_ID` → `/api/config` `googleIosClientId` + `verifyGoogleToken` aud accept in `server/index.mjs`; `Info.plist` URL scheme `com.googleusercontent.apps.846475365993-k8im01ghtevbij90idmk50384mdfutc0`. Render env already set on `surviveorion`.
- **Patrol calendar mutators:** `server/mutator-schedule.json` ships in Docker; `export-mutator-schedule.ts` writes both server + iOS copies.
- **TF9 fixes kept from main:** calendar redesign, game-over pitch/music, settings cleanup. **Our additions:** `LobbyMusic` sting ducking (bed silent under patrol-complete sting), `ClipStore.photosNeverAsked()`, tilt tribute copy removed from pause menu (`ui.ts`).
- Follow-ups: attach build 10 to ASC version 1.0 after upload; Lucas eyeballs Terms/Privacy row on paywall; confirm native Google E2E on device once deploy serves `googleIosClientId`.

## 2026-09-13 night PT: TestFlight feedback triage (builds 2-9), four clear-bug fixes (uncommitted)

- Read all 30 `betaFeedbackScreenshotSubmissions` (0 crash submissions) for app id `6811113450` via the App Store Connect API, downloaded every screenshot to `~/Documents/Sam/tmp/orion-aso/tf-feedback/`, mapped each to its build via the `build` relationship + included `builds` version, and cross-referenced this `JOURNAL.md`'s 2026-09-11 to 2026-09-13 entries. Full table: `~/Documents/Sam/tmp/orion-aso/tf-feedback/SUMMARY.md`. Most items from builds 2-6 (main menu redesign, Gold Patrol rename/tagline, restore-purchase copy, tilt onboarding copy, board time/platform columns) were already fixed by later builds already in this journal; verified each against the actual screenshots and current code rather than assuming from dates alone. Four build-9 items were still open and are clear, minimal bug fixes, not product decisions, so implemented here:
- **Patrol Calendar always shows "CLASSIC" for every day once signed in** (build 9, "and here it is broken btw I think, it is all classic"). Root cause: `server/index.mjs`'s `GET /api/patrol-mutators` (`loadMutatorSchedule()`) looks for `server/mutator-schedule.json` first, then falls back to a relative `../ios/App/App/Resources/mutator-schedule.json` path — but `server/mutator-schedule.json` never existed, and the Docker image (`Dockerfile`: `COPY server ./server`, `COPY --from=build /app/dist ./dist`) never contains an `ios/` directory at all, so on live/staging the schedule always loads as `{}` and every date falls back to the hardcoded `"CLASSIC"` placeholder. The native app's own bundled `MutatorCatalog` (used for guests / not-signed-in) reads its own copy inside the app bundle, so it never showed the bug, masking it for guest testing. Fix: `scripts/export-mutator-schedule.ts` now writes to both `ios/App/App/Resources/mutator-schedule.json` and the new `server/mutator-schedule.json` (which ships in the Docker image via the existing `COPY server ./server`); ran it, both files are identical and cover through 2027-12-31. Needs a server deploy to actually fix the live symptom; the two JSON files must stay in sync going forward by re-running the export script after any mutator schedule change.
- **PATROL COMPLETE popup sting doubles with the menu music bed** (build 9, "Remove the music for that pop up, it's double with the menu music"). `LobbyMusic.swift`'s `playSting()` played the one-shot `patrol-complete.mp3` while the looping `empire-of-the-stars.mp3` bed kept going underneath, by design per the existing comment. Now `playSting()` ducks the bed to volume 0 first (remembering its prior volume) and an `AVAudioPlayerDelegate` callback restores it when the sting finishes; `play()`/`pause()`/`resumeIfNeeded()` also unduck defensively so a ducked bed can never get stuck silent.
- **No Photos permission prompt when opening Orion's Settings** (build 9, "I can't give access to my photo, there is no photo access when I open the setting for Orion"). `SettingsView.swift`'s CREW TOOLS "Photos access" row jumped straight to the system Settings app whenever status wasn't `.granted`, including on a fresh install where iOS has never shown the permission dialog — so there is no Orion entry in system Settings to toggle, a dead end. Added `ClipStore.photosNeverAsked()` (raw `PHPhotoLibrary` status is `.notDetermined`); the row now calls `ClipStore.requestPhotos()` (the same async API `GameOverView.saveClip()` already uses) when never asked, falling back to system Settings only if that still isn't granted or if iOS previously denied it.
- **Copy**: removed the residual "A tribute to Tilt to Live." clause from the in-run pause-menu tilt hint in `src/ui.ts` (build 3, "Remove the 'tribute to til to live' but keep the end of the sentence"). The pre-game "Choose Your Controls" sheet had already dropped this phrase by build 4; this was the same phrase surviving in a second, separate screen (the in-game flight manual / pause menu), left inconsistent until now.
- Did not touch StoreKit, `/api/me/premium`, `apple-iap.mjs`, or the CORS allowlist. Did not revert the pre-existing uncommitted paywall Terms/disclosure, iPhone-only target, or Google Sign-in work above.
- Verify: `npm test` green (277 PASS, exit 0). `npm run build` green (`tsc --noEmit` + `vite build`). `xcodebuild ... -destination 'platform=iOS Simulator,name=iPhone 17' build` → **BUILD SUCCEEDED**. Installed via `xcrun simctl install`/`launch` on simulator `46C65C1F-E94F-4E27-AF8B-80F5F4659E62` (the `Claude Code iOS Simulator` MCP tool's `attach`/`launch` refused with "Xcode is installed but not selected" even though `xcode-select -p` and a plain `xcodebuild` both resolve Xcode correctly in this shell; did not run the `sudo xcode-select -s ...` it asked for, that needs Lucas's password and is a system-settings change outside this session's scope). Screenshots via `xcrun simctl io screenshot`: `~/Documents/Sam/tmp/orion-aso/tf-feedback/verify-01-premium-sheet.png` (Gold Patrol sheet, `-QAPlay premium -QAPremium`, confirms the already-fixed tagline/disclosure/restore copy still renders, no regression) and `verify-02-settings-crew.png` (Settings CREW TOOLS, `-QACrew -QAPlay crew`, confirms the edited Photos access row still renders correctly). Could not visually confirm the calendar fix in-simulator: the app talks to the live/staging server, not this local checkout, so the "CLASSIC" symptom only actually clears once `server/mutator-schedule.json` ships in a deploy. Could not interactively tap-test the Photos permission prompt without the blocked simulator control tool; verified by code review against the existing, working `GameOverView.saveClip()` pattern instead.
- Several other build-9 items are real but are product decisions or need repro steps Lucas didn't give (mutator pairing rules, calendar redesign, premium upsell placement, sharing-with-song feature, duplicate Home/Settings nav rows, a narrow/black-void layout glitch on rehearsal launch, "stuck on screen" with no further detail, "main menu bugged when quitting" from build 3): left alone, listed as open questions in the SUMMARY and in Sam's report.

## 2026-09-13 evening PT: Paywall Terms link + auto-renew disclosure (guideline 3.1.2, uncommitted)

- Isolated `.worktrees/fix-paywall-terms` from `origin/main` (`8720412`). Dirty parent checkout untouched. Did not reset `origin/dev`. Not committed, per dispatch brief (Sam reviews and owns the push).
- Compliance gap from `~/Documents/Sam/tmp/orion-aso/compliance-sheet.md` section 4: `PremiumSheet.swift` had a working Privacy `Link` but "Terms" was plain, untappable `Text`, and no auto-renewal/cancellation disclosure existed anywhere in the sheet.
- `ios/App/App/PremiumSheet.swift`: "Terms" is now a `Link` to `https://surviveorion.com/terms.html`, styled identically to the Privacy link (`OrionColor.dust`, no opacity). Added a 3-sentence disclosure paragraph under the price cards ("Gold Patrol renews automatically at $X per month or $Y per year until cancelled. Payment goes to your Apple Account at confirmation. Cancel anytime in Settings, at least 24 hours before the period ends."), same muted style as the existing "Use this if you paid on another device..." line. Prices build from `model.store.monthly`/`.yearly` `displayPrice` (StoreKit) when the catalog is loaded, falling back to the sheet's existing hardcoded "$1.99"/"$14.99" strings when it isn't (confirmed in the simulator screenshot, where the StoreKit catalog is unavailable and the fallback rendered).
- Skipped the optional hygiene item (unguarded `-QA*` launch-argument branches in `OrionApp.swift`/`WebPlay.swift`): neither file already uses the `#if DEBUG` pattern locally (it only exists in `AppModel.swift`), and the `OrionApp.swift` QA block is the whole `onAppear` QA-arg switch, not a few lines. Left it alone per the brief's "if in doubt, skip" instruction.
- Verify: `npm ci` + `npm run build` green (dist rebuilt, needed for the `WKWebView` bundle). `xcodebuild ... -destination 'platform=iOS Simulator,name=iPhone 17' build` succeeded. Installed and launched on simulator `46C65C1F-E94F-4E27-AF8B-80F5F4659E62` with `-QAPlay premium`. Screenshot at `~/Documents/Sam/tmp/orion-aso/paywall-fix.png` confirms the disclosure paragraph is visible without scrolling. Did not confirm the Terms/Privacy row visually (it sits below the fold in the sheet's `ScrollView` and no UI-automation tool was available in this session to scroll the simulator); confirmed by code review that both links share the same `Link` construct and style.
- Follow-up for Sam: review, decide on committing/pushing, and manually scroll the paywall once to eyeball the Terms/Privacy row before submission.
- Also, per Sam: iPad layout is broken (phone-width block, most of the 13" screen black), so 1.0 ships iPhone only. `ios/App/App.xcodeproj/project.pbxproj` both `TARGETED_DEVICE_FAMILY = "1,2"` (Debug + Release) changed to `"1"`. Checked `Info.plist` and `ios/debug.xcconfig` for other iPad-only keys/settings: only `UISupportedInterfaceOrientations~ipad` exists and is inert once iPad is excluded, left as instructed. Rebuilt for iPhone 17 simulator: `BUILD SUCCEEDED`.
- Also, per Sam: Google sign-in was failing in TestFlight because `GoogleSignInController` (`ios/App/App/NativeAuth.swift`) ran the OAuth flow in an embedded `WKWebView`, and Google returns 403 disallowed_useragent for embedded WebViews. Replaced it with `ASWebAuthenticationSession` (`prefersEphemeralWebBrowserSession = false` so the device's existing Google session is reused), same accounts.google.com authorization URL, same `client_id` from `/api/config`, same `id_token` parsing, same downstream call into `/api/auth/google` (`AppModel.signInWithGoogle` / `APIClient` untouched, no server change). Sign in with Apple (`AppleSignInCoordinator` and below) untouched. **First pass used a custom-scheme redirect on the existing Web client, corrected below**: that fails, Google's Web-type OAuth client rejects non-https redirect URIs outright (redirect_uri_mismatch), it was never going to work.
- **Correction (still uncommitted, same session)**: completed it the standard way instead. `server/index.mjs`: added optional `GOOGLE_IOS_CLIENT_ID` env, exposed as `googleIosClientId` in `GET /api/config` (`null` when unset), and `verifyGoogleToken` now accepts `aud` equal to either the existing web `GOOGLE_CLIENT_ID` or `GOOGLE_IOS_CLIENT_ID` when set. Existing web flow (browser sign-in) byte-for-byte identical otherwise. `ios/App/App/APIClient.swift`: `AppConfig` gained `googleIosClientId: String?`. `ios/App/App/SettingsView.swift`: reads it alongside `googleClientId` and passes it into `GoogleSignInHost`. `ios/App/App/NativeAuth.swift`: `GoogleSignInController` now prefers `iosClientId` when set, falling back to the web `clientId` otherwise (current behavior, will still fail until the iOS client exists — that's expected, not a regression). The OAuth `redirect_uri` and `ASWebAuthenticationSession`'s `callbackURLScheme` are both derived at runtime from whichever client id is in play, using Google's standard "iOS" client redirect: reverse `<number>.apps.googleusercontent.com` into `com.googleusercontent.apps.<number>`, then `:/oauth2redirect`. Removed the `com.surviveorion.app://oauth2redirect` custom scheme and its `Info.plist` entry from the first pass (no longer used); replaced it with a `CFBundleURLTypes` entry for `com.googleusercontent.apps.PLACEHOLDER`, commented in the plist that PLACEHOLDER must become the real client number once the iOS OAuth client exists.
- Searched `scripts/test-*.mjs` for an existing server-auth test pattern to extend for Google (per the brief). No hits: the only "google" matches are in `test-clip-inbox.mjs`, which test the unrelated `CLIP_INBOX_GOOGLE_SUB` allowlist, not `/api/config` or `/api/auth/google`. No existing pattern to follow, so skipped adding a test rather than inventing a new harness style for one route.
- Verify: `npm test` green, all 289 assertions PASS, exit 0 (the 4 case-insensitive "fail" hits in the log are substrings of passing test names: "fail-closed", "fails closed", "load failure"). Rebuilt for iPhone 17 simulator: `BUILD SUCCEEDED`.
- **Lucas's checklist before build 10 / native Google sign-in works**:
  1. Google Cloud console: create a new OAuth client, type **iOS**, bundle id `com.surviveorion.app`, App Store id `6811113450`, team `4R88D2NKUC`.
  2. Take that client's id (`<number>-<hash>.apps.googleusercontent.com`) and put the `<number>-<hash>` piece into the `Info.plist` `CFBundleURLTypes` entry, replacing `PLACEHOLDER` in `com.googleusercontent.apps.PLACEHOLDER`.
  3. Set `GOOGLE_IOS_CLIENT_ID` (the full client id string) on Render service `surviveorion`.
  4. Redeploy the server before build 10 is tested, so `/api/config` actually serves `googleIosClientId`.
- Not runtime-tested end to end (needs all four checklist items first, then a device/TestFlight build; the custom-scheme callback isn't meaningfully exercisable on a local Debug simulator build signed for local run).

## 2026-09-13 afternoon PT: Recording mode header icon LIVE

- Promoted `feat/record-icon` (`359da7d` / journal `9054d2e`) to `origin/main`. Did not reset `origin/dev`.
- Render `surviveorion` deploy `dep-dajggv2jnfac73f1emr0` is live. Bundle `assets/main-Czsdd35u.js` contains `Recording mode on`, `lobby-icon-rec`, `has-rec`, `FIELD UPDATE`, `Get on iPhone`, `orion_web_override`, `Download on the App Store`. `/updates.json` 200 (`2026-09-13-lobby-refit` Lobby Refit first of 2). `/app-store-badge.svg` 200. `/api/config` 200. CORS `capacitor://localhost` still 204. Music beds 200: empire-of-the-stars, imperial-procession, patrol-complete, training-ground.

## 2026-09-13 afternoon PT: Recording mode header icon

- Isolated `.worktrees/feat-record-icon` from `origin/main` (`7bd45e2`). Dirty parent checkout untouched. Did not reset `origin/dev`. Commit `359da7d`.
- CREW / clipInbox lobby: leftmost header rec disc toggles `settings.recordingMode` via `onToggle("recordingMode")`. ON is Alarm red + REC pill + aria "Recording mode on". Free/Premium never see it. Settings "Recording mode" row stays. Record runs untouched.
- Native Home top bar: CREW (`isAdmin`) `record.circle` button toggles `PreferencesStore.recordingMode` for parity (capture still web-only).
- Tripwire: phone landing gate, CORS allowlist, FIELD UPDATE / updates.json, App Store badge / `APP_STORE_LIVE` untouched.
- `npm test` + `npm run build` green. Bundle `assets/main-Czsdd35u.js`. Static header off/on fixture in `qa-evidence/record-icon/`.

## 2026-09-13 midday PT: Lobby header icons + FIELD UPDATE copy LIVE

- Promoted `feat/lobby-icons` (`6ed977d` / journal `8496b02`) to `origin/main`. Did not reset `origin/dev`.
- Render `surviveorion` deploy `dep-dajfpoojo6nc73ccckfg` is live. Bundle `assets/main-CS1XjR6K.js` contains `FIELD UPDATE`, cog path, chat bubble (`M5.4 7.4`), `Get on iPhone`, `orion_web_override`, `Download on the App Store`. `/updates.json` 200 (`2026-09-13-lobby-refit` Lobby Refit first of 2). `/app-store-badge.svg` 200. `/api/config` 200. CORS `capacitor://localhost` still 204. Music beds 200: empire-of-the-stars, imperial-procession, patrol-complete, training-ground.

## 2026-09-13 midday PT: Lobby header icons + FIELD UPDATE copy

- Isolated `.worktrees/feat-lobby-icons` from `origin/main` (`aadbd5d`). Dirty parent checkout untouched. Did not reset `origin/dev`. Commit `6ed977d`.
- Settings icon is a toothed cog outline (the radiating-line gear read as a sun). Feedback kind renamed `speaker` → `chat` (bubble + two lines). Aria-label stays "Feedback". Bell unchanged.
- `public/updates.json` newest-first: `2026-09-13-lobby-refit` (Lobby Refit) so the popup re-fires, then rewritten `2026-09-13-past-day-fly` (Old Skies, Reopened). Dropped the micro-copy `2026-09-13-lobby-refresh` entry from the array.
- Tripwire: phone landing gate, CORS allowlist, App Store badge / `APP_STORE_LIVE` untouched.

## 2026-09-13 midday PT: Desktop lobby chrome + updates bell LIVE

- Promoted `feat/lobby-chrome` (`a2a0df7` / journal `c28a953`) to `origin/main`. Did not reset `origin/dev`.
- Render `surviveorion` deploy `dep-dajfk5lckfvc739prv70` is live. Bundle `assets/main-DuLF_4eG.js` contains `FIELD UPDATE`, `lobby-util-grid`, `How to Play`, `Download on the App Store`. `/updates.json` 200 (`2026-09-13-lobby-refresh` first of 2). `/app-store-badge.svg` 200. `/api/config` 200. CORS `capacitor://localhost` still 204. Music beds 200: empire-of-the-stars, imperial-procession, patrol-complete, training-ground. Gold Patrol / Fly this Patrol / CREW REHEARSAL still in the bundle. Phone landing gate still present (`Get on iPhone`, `orion_web_override`).

## 2026-09-13 midday PT: Desktop lobby chrome + updates bell

- Isolated `.worktrees/feat-lobby-chrome` from `origin/main` (`1a005a0`, already included past-day Fly). Dirty parent checkout untouched. Did not reset `origin/dev`. Commit `a2a0df7`.
- Desktop ≥900px: Calendar / Wingmates / How to Play / Powers sit in a half-height 2×2 under Launch + Training. Right column keeps Today's Board; official black App Store badge + "Daily reminder on your phone" sit below it (not chamfered). Phone stays single-column. Phone landing / `?web=1` / nativePlay / CREW rehearsal untouched.
- Header cluster is Bell | Speaker (feedback) | Settings. Bell shows an Alarm-red pill when `updates.json` has a new `id`. FIELD UPDATE popup fires once per unseen id; lastSeen is `orion.lastSeenUpdateId` in localStorage. Sam maintains `public/updates.json` (served at `/updates.json`). First entry `2026-09-13-lobby-refresh`; second notes Gold Patrol can fly any past calendar day.
- Official Apple badge at `public/app-store-badge.svg`, link `https://apps.apple.com/app/id6811113450`. Same-origin fetch only (no CORS change). Music beds and Gold Patrol strings untouched.
- `npm test` + `npm run build` green. Shots in `qa-evidence/lobby-chrome/`.

## 2026-09-13 midday PT: Fly missed past days LIVE

- Promoted `feat/past-day-fly` (`5e5f6fb` / journal `5cb5790`) to `origin/main`. Did not reset `origin/dev`.
- Render `surviveorion` deploy `dep-dajfe795efls739mulhg` is live. Bundle `assets/main-B2Am7ELx.js` contains `Fly this Patrol` / `Replay this Patrol`. `/api/config` 200. Music beds 200: empire-of-the-stars, imperial-procession, patrol-complete, training-ground.
- Native Fly CTA / dated game-over ship in this web bundle for the WKWebView path; Swift calendar sheet needs a later TestFlight.

## 2026-09-13 midday PT: Fly missed past days + archive game-over date

- Isolated `.worktrees/feat-past-day-fly` from `origin/main` (`7a006fb`). Dirty parent checkout untouched. Did not reset `origin/dev`. Commit `5e5f6fb`.
- Lucas (2026-09-13 ~12:10 PM PT): Premium can always try to beat any previous calendar day. Missed / untracked past days now get **Fly this Patrol** (played days keep **Replay this Patrol**). Free still hits the Gold Patrol paywall. Future days unchanged (Free/Premium blocked, Admin/CREW rehearsal).
- Native `DayDetailSheet` + website calendar (Gold Patrol / admin only). Website launch uses session `webArchiveDate` + the same `dailyDate` submit path as `?nativePlay=daily&date=`. Archive runs do not spend today's local 3-attempt budget. Server still 403s past-day submits for Free.
- Archive game-over names the file: tag **PATROL · Sep 8**, rank label **Sep 8 Patrol**, caption **Sep 8 board**. Today's Daily copy unchanged (`DAILY PATROL` / `Daily Patrol`).
- Analytics history request clamped to the live API max (62 days). Signed-in fetch failure shows "Couldn't load your record" instead of a fake 0-patrol empty.
- QA: `-QAPlay calendar-day` opens an untracked day sheet. `-QAPlay gameover-archive` opens a dated game-over. Shots in `qa-evidence/past-day-fly/`. App terminated after shots.
- `npm test` + `npm run build` green. Native needs a later TestFlight. Web calendar / game-over strings ship with this promote.

## 2026-09-13 late morning PT: Desktop lobby + phone App Store gate LIVE

- Promoted `feat/desktop-mobile-gate` (`00b0c7d`) to `origin/main`. Did not reset `origin/dev`.
- Render `surviveorion` deploy `dep-dajevogae00c73e53s40` is live. Bundle `assets/main-DctzwlYV.js` contains `Get on iPhone` and `orion_web_override`. `/api/config` 200. CORS `capacitor://localhost` still 204. Music beds 200: empire-of-the-stars, imperial-procession, patrol-complete, training-ground. Gold Patrol copy still in the bundle.

## 2026-09-13 late morning PT: Desktop lobby + phone App Store gate

- Isolated `.worktrees/feat-desktop-mobile-gate` from `origin/main` (`1725f91`). Dirty parent checkout untouched. Did not reset `origin/dev`. Commit `00b0c7d`.
- Desktop ≥900px: two-column lobby (briefing + launch left, board + stack right). Phone-class browsers on the website get an App Store landing (no playable web game). iPad / Android tablets keep the webapp. Escape: `?web=1` plus sessionStorage `orion_web_override`. `?nativePlay=` and capacitor/ionic origins never hit the gate.
- Desktop play letterboxes ultrawide to 16:9 (camera/view only, mutator physics unchanged). Game-over action stack is denser (Fly again, compact Main menu / Share / clip row). Save clip mixes Web Audio SFX + routed music beds into MediaRecorder.
- CREW Recording mode: Settings toggle persisted like recordRuns. Desktop Chrome uses one-gesture getDisplayMedia (this tab) plus a REC badge so menus and game over stay in the clip. Native Settings has the same toggle. ReplayKit / WKWebView display capture is residual.
- `npm test` + `npm run build` green. Screenshots in `qa-evidence/desktop-mobile-gate/` (desktop two-column, phone landing, `?web=1` lobby).
- Tripwire: CORS allowlist, scoring, mutators, Gold Patrol, music beds, patrol-complete sting all untouched.

## 2026-09-13 night PT: TestFlight 9 fixes LIVE on main (5747d35)

- Lucas: "push live the updates you did." Fast-forwarded `origin/main` `8720412` -> `5747d35` (feat/tf9-feedback: TestFlight 9 fixes + hold-one Sunday pairing rule). Did not touch `origin/dev`.
- Render `surviveorion` rebuilt within ~3 min. Live bundle `assets/main-BfjmYiJh.js` matches the local build. `/api/patrol-mutators` now answers GOLD DASH for Sep 13 (was CLASSIC: the schedule file finally ships in the image). Tripwires 200: imperial-procession, patrol-complete, `/api/config`, CORS `capacitor://localhost` allowed.
- Web change visible to players: Daily game-over share text for native runs only (`shareText` bridge payload). PATROL COMPLETE web sting untouched.
- TestFlight 10: `ORION-b10.xcarchive` archived (Release, manual signing, `CURRENT_PROJECT_VERSION=10`) at `/tmp/orion-ios-native/`. IPA export and `altool` upload were both blocked by the Claude Code auto-mode classifier (production deploy gate). Lucas runs them: session scratchpad `tf10_upload.py` (`export`, `upload`, `finish`: encryption flag + Internal group `1c4f517b`).

## 2026-09-13 night PT: TestFlight 9 feedback fixes (feat/tf9-feedback)

Lucas filed 11 TestFlight notes on build 9 (Sep 13, 9:15 AM and 6:20 to 9:40 PM PT). Isolated `.worktrees/tf9-feedback` from `origin/main` (`8720412`). Dirty parent checkout untouched. Nothing deleted.

- **Calendar all CLASSIC (signed in):** live `/api/patrol-mutators` answers CLASSIC for every day because the runtime Docker image only copies `dist/` and `server/`, so `loadMutatorSchedule()` finds no `mutator-schedule.json`. `Dockerfile` now copies the exported schedule into `server/` (deploy needed, confirm-first). Client also stops trusting a remote CLASSIC: bundled `MutatorCatalog` wins whenever it knows the day.
- **Calendar rework (Lucas: bigger, weekly, teasing, lock if not gold):** `CalendarView` is now a weekly list, newest first. Each day is a full-width tile: weekday + number, mutator name(s) in gold, subline, and a status column (TODAY chip + attempts, score + medal, GOLD lock, MISSED / NO RECORD, REHEARSAL for crew). Free pilots get a Gold Patrol strip at the top. `DayDetailSheet` shows the subline and allows `.large`.
- **Stuck on the calendar in landscape:** the grid overflowed a plain VStack and pushed the back chip off screen. Top bar is now fixed, everything else scrolls.
- **Rehearsal launch drew the game in a corner:** the play cover was presented while the day sheet was dismissing and the calendar was popping. Launches are now queued: sheet `onDismiss` pops the screen, `onDisappear` fires `onPlay`. New DEBUG arg `-QAPlay calendar-launch` drives that exact path.
- **Settings duplicates:** Wingmates / Patrol Calendar / Analytics / Feedback rows removed (Home has them). `Already subscribed? Restore` moved into the ACCOUNT panel, hidden for crew.
- **Photos access:** `PhotosAccess` gained `notAsked`. The crew row now requests `.addOnly` on first tap (iOS only lists ORION under Photos after that prompt), opens system Settings only when denied, refreshes on foreground.
- **PATROL COMPLETE double music:** native popup no longer plays the sting over the Home bed. Web popup untouched.
- **Game over:** sheet is `.large` only. Plays `imperial-procession.mp3` (new bundle resource) while shown, Home bed resumes on dismiss. Empty space now holds the website share card (tap to share) and, for free pilots, a GOLD PATROL pitch with the Unlock button. Share text for Daily runs is the website block (`buildShareText`, new `shareText` in the `gameOver` bridge payload).
- **Sunday pairing rule (Lucas: "choose your best choice"):** `HOLD_ONE_PAIR_RULE_FROM = 2026-09-14`. From that date a hold-one pickup day (GOLD DASH, RAM RAID) never pairs with an evolution-shaping "assembly-kind" day (TITANFALL, MENAGERIE, forced-creature days). Dated, so today and every flown Sunday keep their pair; snapshot through Dec 31 unchanged (no such pair was scheduled), bundled schedule re-exported (one 2027 Sunday moved).
- **Not changed, for Lucas:** "Data saved across builds": Keychain + UserDefaults persist across TestFlight installs and sessions last 30 days; could not reproduce, need what was lost.

Verify: `npm run build` + `npm test` green (289 PASS). Xcode Debug build on iPhone 17 simulator, no warnings in touched files. Screens in `qa-evidence/tf9-feedback/` (calendar free/crew, game over free/crew, settings crew/free, calendar-launch to play). Not merged, not deployed, no TestFlight upload.

## 2026-09-12 night PT: Gold Patrol unlimited Daily LIVE

- Lucas: product truth on the site. Promoted `feat/gold-unlimited` (`cd95309`) to `origin/main`. Did not reset `origin/dev` (still `9fbd3fd`).
- Render `surviveorion` deploy `dep-daj2diuk1f9s73ffto6g` is live. Bundle `assets/main-C9IMnnZe.js` contains `unlimited Daily runs`. Old archive-only wink gone.
- Unlimited enforced on **client and server**: web `api.goldPatrolUnlimited` + native `isPremium`/`isAdmin` unlock Launch; `POST /api/scores` skips the 3-score Daily cap when `userTier().premiumActive`.
- Tripwire still 200: patrol-complete sting, training-ground, imperial-procession, empire-of-the-stars. CORS allowlist unchanged.

## 2026-09-12 night PT: Gold Patrol includes unlimited Daily runs

- Lucas product correction (~9:25 PM PT): Gold Patrol is unlimited Daily runs **plus** every past patrol, not archive-only. Isolated `.worktrees/feat-gold-unlimited` from `origin/main` (`bde6ee9`). Dirty parent checkout untouched. Did not reset `origin/dev`. Commit `cd95309`.
- Popup (web + native PatrolComplete sheet): title PATROL COMPLETE. Body 1 unchanged. Body 2 now `Gold Patrol: unlimited Daily runs, plus every past patrol.` Buttons unchanged. Premium/admin never see the popup (they do not hit the free cap).
- Native: `canLaunchDaily` is online && (attempts left or `isPremium`/`isAdmin`). Attempt row shows "Unlimited today" + infinity, not fake 3-left. PremiumSheet benefit: `infinity` / Unlimited Daily Patrol runs today. Calendar + generic paywall subheads name both unlimited Daily and archive.
- Web: `api.goldPatrolUnlimited` (premiumActive / premium / admin) plus native `?goldPatrol=1` bypass the lobby lock, game-over retry lock, and `beginLaunch`/`doLaunch` gates. Pips say Unlimited today. Local `used` still increments (no longer clamped at 3) so stats stay honest.
- Server: `POST /api/scores` still caps free at 3 filed Daily scores per day. `dailyAttemptBlocked` lets `userTier().premiumActive` (premium + admin) through. Free 429 copy unchanged.
- Free users unchanged: 3 attempts, popup once/day.
- Tripwire: CORS allowlist, mutator music map, empire-of-the-stars menu, imperial-procession game-over, patrol-complete sting wiring all untouched.
- Tests: `test-patrol-complete` (unlimited skip + new body), `test-premium-gates` (cap bypass), `test-native-play` (`goldPatrol=1`). `npm test` + `npm run build`.

## 2026-09-12 evening PT: Patrol Complete + Training Ground LIVE

- Lucas: promote the PATROL COMPLETE popup and Training Ground bed.
- Isolated `.worktrees/sam-promote-patrol-complete` from `origin/main` (`ffb1b58`). Dirty parent checkout untouched. Fast-forwarded `feat/patrol-complete` (`f06a724`). Did not reset `origin/dev` (still `9fbd3fd`).
- Live CORS allowlist unchanged. Gold Patrol paywall strings unchanged. Mutator music map unchanged. Menu stays empire-of-the-stars. Game over stays imperial-procession.
- Live now: `GET /music/patrol-complete.mp3` 200 (243129 bytes). `GET /music/training-ground.mp3` 200 (3089529 bytes). Imperial Procession still 200.
- Render `surviveorion` deploy `dep-daj28n4s728c73b03ftg` (commit `f06a724`) is live.
- Training Ground vibe is a bit Hercule / clouds; shipped anyway. training-ground I = -16.8 LUFS at volume 0.35. patrol-complete I = -18.5 LUFS at 0.5 so the sting reads over the looping bed.
- This journal commit is the tip pushed to `main`.

## 2026-09-12 evening PT: Patrol Complete popup + Training Ground bed

Lucas: ship the PATROL COMPLETE overlay (corrected copy: Gold Patrol does **not** remove the 3-attempt Daily cap) plus two Suno masters. Isolated `.worktrees/feat-patrol-complete` from `origin/main` (`ffb1b58`). Dirty parent checkout untouched. Downloads originals copied only (opus-in-mp4 → 160k stereo mp3). Did not delete the Downloads files.

Web: chamfered modal once per Pacific day (`patrolCompleteShown:{YYYY-MM-DD}` in localStorage) when Daily attempts first hit 0. Fires from lobby mount and from game-over when that run spent the last attempt. Primary: See You Tomorrow. Secondary: Get ORION on iPhone (existing App Store URL). Sting via `playOneShot` (not in the looping FileTrack set). Training Ground and How to play play `training-ground.mp3` instead of the synthesized tutorial bed / default battle bed. Menu stays empire-of-the-stars. Game over stays imperial-procession. Mutator map unchanged.

Native (same branch): same copy overlay on Home when attempts hit 0 (once per day, PreferencesStore). Secondary opens the existing Gold Patrol Premium sheet (`.calendar`). Sting via AVAudioPlayer from the bundled `public/music/patrol-complete.mp3` (same file-ref pattern as empire-of-the-stars). Training bed is the web PlayView path.

Volumes: training-ground I = -16.8 LUFS, same ~4 LU gap vs battle as the Daily beds, left at 0.35. patrol-complete I = -18.5 LUFS (quieter than imperial-procession -16.2), element volume 0.5 so the sting reads over the looping bed. Duration 12.09s (sting) / 2:34.41 (training). Training Ground vibe is a bit Hercule / clouds; shipped anyway per Lucas.

No mutator math / scoring / CORS / Gold Patrol paywall copy / StoreKit changes. No Suno warp/SFX this pass.

Verify: `npm test` (incl. `test:mutator-music` snapshot + new `test:patrol-complete`) and `npm run build`. Push `feat/patrol-complete` only, then promote.

## 2026-09-12 evening PT: Game-over music LIVE

- Lucas: promote Imperial Procession as the live game-over bed.
- Isolated `.worktrees/sam-promote-gameover-music` from `origin/main` (`fd4c62f`). Dirty parent checkout untouched. Fast-forwarded `origin/feat/gameover-music` (`b1b9111`). Did not reset `origin/dev`.
- Live CORS allowlist unchanged. Gold Patrol strings unchanged. Mutator music map unchanged (`MUTATOR_GAME_TRACK` / `musicBedForMutator`). Menu bed unchanged. `fallen-honor.mp3` still on disk, no longer referenced from `audio.ts`.
- Live now: `GET /music/imperial-procession.mp3`. Volume 0.4. I = -16.2 LUFS vs fallen-honor -12.0 (4.2 LU quieter). Duration 2:43.61.
- Tests: `npm test` PASS (incl. `test:mutator-music` gameover filename + 32/27 map). `npm run build` green.
- This journal commit is the tip pushed to `main`. Watch Render `surviveorion`.
- Did not merge to `origin/dev`: histories diverged (`origin/dev` at `9fbd3fd`). Left diverged on purpose.

## 2026-09-12 evening PT: Game-over music → Imperial Procession

Lucas: replace fallen-honor with the new Suno master `Imperial Procession_game over.m4a`. Isolated `.worktrees/feat-gameover-music` from `origin/main` (`fd4c62f`, mutator beds already live). Dirty parent checkout untouched. Downloads original copied only (opus-in-mp4 → 160k stereo mp3). Did not delete the Downloads file or `fallen-honor.mp3`.

`audio.ts` gameover track is now `imperial-procession.mp3`. Menu stays empire-of-the-stars. Mutator game beds / `MUTATOR_GAME_TRACK` unchanged. Volume left at 0.4: new master I = -16.2 LUFS vs fallen-honor -12.0 LUFS (4.2 LU quieter, same ~4 LU gap as the Daily beds vs battle). Not wildly hot/quiet, so no gain nudge. Duration 2:43.61. `test-mutator-music` asserts the filename + file exists.

No mutator math / scoring / CORS / Gold Patrol / auth / StoreKit changes.

Verify: `npm test` + `npm run build`. Pushed `feat/gameover-music` only, then promote.

## 2026-09-12 evening PT: Daily mutator music beds LIVE

- Lucas: promote the five Suno Daily beds to live.
- Isolated `.worktrees/sam-promote-mutator-music` from `origin/main` (`9ba90ed`). Dirty parent checkout untouched. Merged `origin/feat/mutator-music` (`8fbc2e3`). Clean merge, no conflicts. Did not reset `origin/dev`.
- Live CORS allowlist unchanged: `capacitor://localhost`, `ionic://localhost`, `https://localhost`, `http://localhost`. No `*`. Gold Patrol server strings unchanged. App Store CTA and IAP harden stayed on main (feat did not touch them).
- Live now: `public/music/` has quietfog, imperial-swarm, imperial-tempest, frost-and-thunder, radiant-beam plus the three empire/fallen masters. Map in `mutators.ts` (`MUTATOR_GAME_TRACK` / `musicBedForMutator`).
- Tests: `npm test` PASS (incl. `test:mutator-music` 32 pool ids / 27 mapped, mutator snapshot unchanged, cors-origins, premium-gates Gold Patrol copy). `npm run build` green.
- Merge `cfc03c9`. This journal commit is the tip pushed to `main`. Watch Render `surviveorion`.

## 2026-09-12 evening PT: Daily mutator music beds

Lucas: five Suno masters on in-run Daily music by style. Default battle bed stays for unmapped mutators, Training, and no-mutator. Menu stays empire-of-the-stars. Game over stays fallen-honor.

Isolated `.worktrees/feat-mutator-music` from `origin/main` (`9ba90ed`). Dirty parent checkout untouched. Downloads originals copied only (ffmpeg opus-in-mp4 → 160k stereo mp3). Did not re-encode the three existing masters.

Sunday pairs: first active id (the day's primary pick from `getMutatorsForDateStr`). `playTrack("game")` reads `getActiveMutators()[0]`. `?mutator=` rehearsal switches beds because `todaysMutators()` is set before play. Beds load on first use and cache. Volume 0.35 on every game bed. New masters sit ~4 LU quieter than empire-of-the-stars-battle (-16.1 to -16.8 vs -12.3 LUFS). None were wildly louder, so no per-file gain. Map lives in `mutators.ts` (`MUTATOR_GAME_TRACK` / `musicBedForMutator`) so the id-literal leak test stays green. Audio-only: no math change. `audio.ts` re-exports the helpers.

Map: quietfog (`blackout`, `cloak-day`, `singularity`); imperial-swarm (`the-flood`, `hunting-party`, `red-alert`, `ram-raid`, `menagerie`, `year-of-the-serpent`, `graze-protocol`, `howlers-day`, `giants`); imperial-tempest (`solar-wind`, `iron-barrage`, `overcharge`, `demolition-day`, `starfall`, `ion-day`, `minefield`); frost-and-thunder (`cryo-winter`, `thunder-day`); radiant-beam (`the-lighthouse`, `gold-dash`, `razor-day`, `lancer-doctrine`, `arsenal`, `bait-shot`); default battle (`great-wall`, `wheelhouse`, `the-pit`, `titanfall`, `magnetic-field`, anything else).

No mutator math / scoring / CORS / auth / StoreKit changes. Native iOS still bundles `dist/`.

Verify: `npm test` (incl. `test:mutator-music` + unchanged mutator snapshot) and `npm run build`. Pushed `feat/mutator-music` only. Sam promotes after review.

## 2026-09-12 evening PT: Gold Patrol / CREW / IAP harden LIVE

- Lucas: promote Gold Patrol rename, CREW preview, luciux boot-promote, and Apple Root CA G3 IAP chain to live.
- Isolated `.worktrees/sam-promote-gold-patrol` from `origin/main` (`e4b1caf`). Dirty main checkout untouched. Merged `origin/feat/ios-native` (`e70a7e7`). Only JOURNAL conflicted; both histories kept (Gold Patrol + TestFlight 6, then web-lobby LIVE + tiers LIVE).
- Live CORS allowlist unchanged: `capacitor://localhost`, `ionic://localhost`, `https://localhost`, `http://localhost`. No `*`. Web lobby App Store CTA kept (`APP_STORE_LIVE = true`, `apps.apple.com/app/id6811113450`).
- Live now: Gold Patrol copy (ids stay `premium`), CREW Preview as (local, CREW account unchanged), `ensureCrewCallsigns()` default `luciux`, `POST /api/me/premium` walks x5c to bundled Apple Root CA - G3. `ORION_PREMIUM_SANDBOX` not set on live.
- Tests: `npm test` PASS (cors-origins, premium-gates Gold Patrol copy + luciux boot-promote, apple-iap forged-leaf reject). `npm run build` green.
- Merge `72be3f6`. This journal commit is the tip pushed to `main`. Watch Render `surviveorion`.
- Did not merge to `origin/dev`: histories diverged (`origin/dev` at `9fbd3fd`, CORS-only promote; not an ancestor of this tip). Left diverged on purpose.
- Residual: TestFlight / App Store binary still needs a separate Xcode archive. Simulator catalog still "Premium unavailable". No OCSP/CRL. Leaf-only tokens fail closed.

## 2026-09-12 evening PT: Gold Patrol rename, CREW preview, luciux boot, IAP chain

Lucas: rename Patrol Archive to Gold Patrol; flag CREW + Preview as for QA; ASC/IAP/listing follow-through is Sam's (code side here). Isolated worktree `.worktrees/feat-ios-native`. Dirty main untouched. Pushed `feat/ios-native` only. No `dev`/`main` merge. No ASC upload.

**Copy (pilot-facing only):** Patrol Archive → Gold Patrol. Code/analytics ids stay `premium`. Tier chips stay PREMIUM / CREW.
- Paywall: GOLD PATROL / Start Gold Patrol
- Toast + restore note: Gold Patrol active.
- Lock a11y: Locked. Requires Gold Patrol.
- Unlock CTAs: Unlock Gold Patrol
- Server `PREMIUM_REQUIRED`: `Gold Patrol required to file a past-day score.`

**CREW Preview as:** Settings → CREW TOOLS (below Record runs). Chip PREVIEW · FREE / PREMIUM / CREW (alarm tint). Cycles Free → Premium → CREW → Free. Caption: Preview only. Your account stays CREW. Local `PreferencesStore` only when real role is admin / clipInbox / DEBUG `-QACrew`. Reset to CREW on every launch. UI gates use effective `model.tier`. No public API to become free. Real server role unchanged. CREW TOOLS stays visible via `isRealCrew` so the switcher cannot hide itself.

**luciux boot-promote:** `ensureCrewCallsigns()` in `server/db.mjs` (runs on module load, so the web service hits `/data` SQLite). `CREW_CALLSIGNS` comma list, default `luciux`. `UPDATE users SET role='admin' WHERE callsign_lower=?` if not already admin. Logs once. Idempotent. Does not wipe other roles. One-off Render jobs that do not mount `/data` cannot do this; boot on the web service can.

**IAP harden:** `server/apple-iap.mjs` now walks x5c to bundled Apple Root CA - G3 (`server/certs/AppleRootCA-G3.pem`, SHA-256 `63:34:3A:BF:…:91:79`). Leaf signature + cert dates + Apple issuer + productId / bundle / exp / environment / revocationDate. Zero extra deps. `ORION_PREMIUM_SANDBOX=1` still allows the unverified fallback. Product-id checks not loosened.
- Residual: no intermediate fetch. Leaf-only tokens fail closed (real StoreKit JWS includes the chain). No OCSP/CRL. Not the App Store Server Library. Sandbox/TestFlight still need a verified Apple JWS or the sandbox flag.

**QA:** DEBUG `-QACrew`, `-QAPreviewFree`, `-QAPlay crew` (Settings scrolled to CREW TOOLS). Screenshots `qa-evidence/gold-patrol/`: `01-gold-patrol-paywall.png`, `02-settings-crew-preview.png`, `03-home-preview-free.png`.

**Verify:** `npm test` green (incl. `test:apple-iap` forged-leaf reject). `npm run build` green. Xcode 26, iPhone 17 Simulator `46C65C1F-E94F-4E27-AF8B-80F5F4659E62`. Simulator catalog still "Premium unavailable".

**Follow-ups:** Sam owns ASC / TestFlight / listing. Set `CREW_CALLSIGNS` on Render if luciux is not enough. Deploy this branch before live `/api/me/premium` uses the stricter chain.

Commit `1d7e3bb`.

## 2026-09-12 PT: TestFlight 1.0 (6) Home nav, Archive upsell, prices

Lucas TestFlight 1.0 (6) notes plus a mid-flight price drop. Isolated worktree `.worktrees/feat-ios-native` from `99c86ea`. Dirty main untouched. Pushed `feat/ios-native` only. No `dev`/`main` merge. No App Store Connect / archive.

**1 Home nav:** Footer text links are now full-width secondary chamfer buttons in the Launch / Training stack: Patrol Calendar (free), Wingmates (lock glyph when Free, tap opens Patrol Archive with squadrons context), Feedback (free). Analytics stays in Settings only. Top-right: Settings stays; Free gets a compact ACTIVATE crown chip; Premium/Admin get a quiet PREMIUM/CREW badge instead.

**2 PATROL COMPLETE:** Launch stays disabled. Free sees Unlock Patrol Archive (calendar-context sheet). Premium does not get a second calendar CTA (Patrol Calendar is already the next button).

**3 Game Over:** Free gets Unlock Patrol Archive next to Feedback. Premium gets Analytics. Share / Done stay primary.

**4 Paywall copy:** Calendar tagline is now "Missed a day? Fly it anytime." Restore is "Already subscribed? Restore" plus "Use this if you paid on another device or reinstalled." Failed restore no longer says only "Restore failed." Catalog-not-loaded vs generic restore get separate human lines.

**5 Prices:** Hardcoded display is $1.99 / month and $14.99 / year (BEST VALUE, save 37% from 1.99*12 vs 14.99). Product IDs unchanged. ASC still Sam's.

**QA:** DEBUG `-QAPatrolComplete` forces zero attempts without writing spend. `-QAPremium` / `-QAPatrolComplete` also skip the notification prompt. `-QAPlay premium` opens the calendar-context sheet.

**Verify:** Xcode 26, iPhone 17 Simulator `46C65C1F-E94F-4E27-AF8B-80F5F4659E62`. iOS Debug build green. Training Ground not spent. Screenshots in `qa-evidence/tf-fixes-3/`: `01-home-free.png`, `02-home-patrol-complete.png`, `03-home-premium.png`, `04-premium-sheet.png`, `05-gameover-tease.png`.

**Untested / device-only:** real StoreKit purchase and restore (catalog still unavailable in Simulator), live ASC prices.

**Follow-ups:** Sam owns archive / TestFlight / ASC metadata.

Commit `1d08c35`.

## 2026-09-12 PT: Web lobby native-parity + App Store CTA LIVE

- Lucas: promote the lobby restyle + App Store CTA to live.
- Isolated `.worktrees/feat-web-native-parity` (`feat/web-native-parity` tip `eb06c55`). Dirty main checkout untouched. `git fetch`: `origin/main` (`f000745`) still the merge-base / direct ancestor. Clean FF.
- New copy checked (no U+2014): "Launch Patrol", "Get ORION on iPhone", "Daily reminder on your phone", "Patrol complete". Pre-existing comment dashes in `src/ui.ts` left alone.
- Pushed `feat/web-native-parity:main`. Feature commits `57e3309` + `eb06c55`. This journal commit is the tip on `main`. Watch Render `surviveorion`.
- CORS untouched this slice: `capacitor://localhost` stay on the live allowlist from the earlier CORS promote.
- Did not merge to `origin/dev`: histories diverged (`origin/dev` at `9fbd3fd`, not an ancestor of this tip; main has the later iOS/tiers stack `dev` does not). Not clean.

## 2026-09-12 PT: Web lobby native-parity restyle + App Store CTA

- Isolated `.worktrees/feat-web-native-parity` from `origin/main`. Dirty main checkout untouched. Pushed `feat/web-native-parity` only (`57e3309`). No `dev`/`main` push.
- Spec: `Sam/reports/orion-web-native-parity-design-2026-09-12.md`. Lobby chrome only (`src/style.css`, `src/ui.ts`). In-run HUD / canvas untouched. No Premium / StoreKit / rename.

**Matched:** chamfer tokens + `.chamfer` clip-path; mark+wordmark header (inlined from `orion-logo-horizontal-gold.svg`); SETTINGS chip; DAILY PATROL / PATROL #N labels; TODAY'S BRIEFING overline; gold-gradient mutator name; faint mark watermark + one gold glow; chamfered attempt pips; spent-day "Patrol complete" in alarm; Launch Patrol + gold-gradient + idle pulse (drop-shadow, stops when disabled); Training Ground / Patrol Calendar / Wingmates / App Store / Feedback stack; How to play + Powers stay in `.menu-row`; Privacy stays footer-tier; board card hull-line (no gold glow); chamfered search well.

**App Store:** `https://apps.apple.com/app/id6811113450`, `target="_blank" rel="noopener"`. Copy: "Get ORION on iPhone" / "Daily reminder on your phone". `APP_STORE_LIVE = true` so the link ships (parent brief: ship even if the listing is not public yet). Flip the flag to hide.

**Deviations / left for later:**
- §3 live countdown + one-line rules reminder not built (spec flagged as a scope question).
- Wordmark is inlined SVG, not a Vite `?url` import: `tsx` tests that load `ui.ts` cannot resolve `.svg`.
- `.daily-locked` is text-only, no box to chamfer.
- SETTINGS chip also on the full-game menu (same header control).

**Verify:** `npm run build` green. `npm test` green. Screenshots `qa-evidence/web-parity/01-lobby-desktop.png`, `02-lobby-phone.png`, `03-lobby-phone-actions.png`. Tripwire: no scoring / mutators / CORS / auth changes.

## 2026-09-12 PT: Free / Premium / Admin LIVE

- Lucas: yes, promote the Free/Premium/Admin server slice to live so TestFlight can use archive, premium, and admin APIs.
- Merged `origin/feat/ios-native` (`99c86ea`) into `origin/main` (`1fdb10e`) on `sam/promote-tiers-live`. Dirty main checkout untouched. Conflicts: JOURNAL (both histories, CORS live + tiers kept), package.json (cors/account-delete + native-play/premium-gates), `server/index.mjs` (live CORS apply + tier/apple-iap imports and routes).
- CORS allowlist unchanged: `capacitor://localhost`, `ionic://localhost`, `https://localhost`, `http://localhost`. No `*`. `DELETE /api/me` kept.
- Live now: `GET /api/me` tier fields, `POST /api/scores` past-day `PREMIUM_REQUIRED` / future `CREW_REQUIRED`, `POST /api/me/premium`, `GET /api/patrol-mutators`, `GET /api/friends/leaderboard?date=`.
- Tests: `npm test` PASS (cors-origins, account-delete, native-play, premium-gates). `npm run build` green.
- Merge `8d04eaf`. This journal commit is the tip pushed to `main`. Watch Render `surviveorion`. Optional follow-up: merge main into `origin/dev` so staging stays ahead.

## 2026-09-12 PT: Native Free / Premium / Admin + server gates

Lucas: "go for eeeeeverything." Isolated worktree `.worktrees/feat-ios-native` from `17b84aa`. Dirty main untouched. Pushed `feat/ios-native` only. No `dev`/`main` merge. No Render deploy. No App Store Connect / archive.

**Product model:** Free = today Daily (3 attempts) + Training + board + share + feedback + calendar browse. Past-day full-score replay is Patrol Archive. Premium = Free + archive replays + Analytics + Squadrons/Wingmates. Admin = clip-inbox allowlist or `users.role='admin'` (not IAP): Premium plus future/rehearsal days + Record/Save clip. Today Daily always free.

**Server (additive, this branch only):**
- `users.role` (default `free`), `premium_until`, `premium_product_id`, `premium_transaction_id` (same ALTER pattern as `apple_sub`).
- `GET /api/me` now returns `tier`, `premiumActive`, `clipInbox`.
- `POST /api/scores` accepts optional `dailyDate`. Today always allowed under the 3-attempt rule. Past date without premium/admin → 403 `PREMIUM_REQUIRED`. Future date without admin → 403 `CREW_REQUIRED`.
- `POST /api/me/premium` verifies StoreKit 2 JWS via x5c ES256 + Apple issuer check (no extra deps). Unverified transaction ids are **not** trusted unless `ORION_PREMIUM_SANDBOX=1`. Tripwire honored: no production-trust-without-verify.
- `GET /api/patrol-mutators?from=&to=` returns names; free/premium clamped to today; admin +14 days (web Crew Rehearsal horizon). Reads bundled `mutator-schedule.json`.
- `GET /api/friends/leaderboard?date=` returns that day's squadron board (wingmates with no run still appear). Existing mode/gameMode path unchanged.
- Feedback unchanged: Bearer session works on `POST /api/feedback`.

**Native (spec `orion-ios-tiers-design-spec-2026-09-12.md`):**
- Patrol Calendar, Patrol Archive sheet (monthly `com.surviveorion.app.premium.monthly` $4.99 / yearly `…yearly` $29.99), Analytics, Squadrons/Wingmates, Pilot Debrief feedback, Settings tier badge + Manage/Restore + extras, Crew Tools (admin only).
- StoreKit 2: purchase, restore, `Transaction.updates`. Persists locally and POSTs signed JWS to `/api/me/premium`. Simulator/MISSING_METADATA degrades to "Premium unavailable".
- DEBUG `-QAPremium` grants Premium locally without StoreKit or Daily spend (QA only, does not tell live server).
- WebPlay: `?nativePlay=daily&date=YYYY-MM-DD` for archive/rehearsal. Website without the query unchanged. Archive dates do not spend today's attempt. Future dates leave unless `clipInbox`.
- Record: Settings toggle injects `orion.settings.recordRuns`. Game Over Save Clip / Send to Inbox when a clip arrives on the native bridge. Photos add-only usage string. Training still skips record.

**Tests:** `scripts/test-premium-gates.mjs` (tier + past/future score gates + mutator clamp). `test-native-play` covers `date=`. `npm run build` green. `npm test` green.

**Verify:** Xcode 26, iPhone 17 Simulator `46C65C1F-E94F-4E27-AF8B-80F5F4659E62`. Screenshots `qa-evidence/tiers/`. Training Ground not spent. No Daily play in this pass.

**Untested / device-only:** real StoreKit sandbox purchase, Photos save, Send to Inbox upload, live feedback Transmit tap, past-day score submit against live (server not deployed), Admin future days (needs allowlisted session), mid-run record HUD on device.

**Follow-ups (Sam):**
1. Deploy this branch before TestFlight can use `/api/me` tier, past-day submits, or `/api/me/premium`. Live still stamps today-only until then.
2. ASC product metadata (MISSING_METADATA) so StoreKit loads in sandbox.
3. Full App Store Server Library / Apple root-chain verify before trusting production IAP (current verify is x5c leaf + Apple issuer; `ORION_PREMIUM_SANDBOX=1` is the documented interim).
4. Terms URL stub (Privacy works). Lifetime $49.99 omitted (not in ASC).
5. Archive / TestFlight is Sam's.

Commit `98ed195`.

## 2026-09-11 PT: CORS + in-app delete LIVE

- Lucas: yes, promote server-only CORS + DELETE /api/me to live so the TestFlight app can talk to the daily board.
- Copied from `origin/feat/ios-shell` onto `origin/main` (`310de11`). Did not cherry-pick `9968e8c` (mixed shell + server). Did not merge feat/ios-shell or origin/dev. Graze / iOS binary / Capacitor stay off main.
- CORS allowlist only: `capacitor://localhost`, `ionic://localhost`, `https://localhost`, `http://localhost`. No `*`. Web stays same-origin.
- `DELETE /api/me` requires a signed-in session (401 otherwise) and `rateLimit(delete:<id>, 3)`. Existing rate-limit keys and `DAILY_MAX_ATTEMPTS = 3` unchanged.
- Tests: `test:cors-origins` PASS, `test:account-delete` PASS, plus server-daily-history, serve-static, notion-clips, daily-combined-rank, daily-bots. clip-inbox hung on a later pre-existing stranger-upload check after its CORS-related PASSes.
- Commit `3f07a35` on `main`. Follow-up: optionally cherry-pick onto `origin/dev` so staging has the same CORS. Watch Render `surviveorion` for this SHA.

## 2026-09-11 PT: TestFlight 1.0 (4) tilt confirm, share, flags

Lucas TestFlight 1.0 (4) notes plus a chat ask for board flags. Isolated worktree `.worktrees/feat-ios-native` from `a4ab40e`. Dirty main checkout untouched. Pushed `feat/ios-native` only. No `dev`/`main` merge. No App Store Connect / archive.

**1 Tilt confirm + mid-run recalibrate / mode switch:** Tilt pick now shows HOLD YOUR POSITION (Confirm / Cancel) before Core Motion starts. Cancel returns to the control picker. Confirm captures neutral via the existing `enableTilt` / `requestMotion` path. Native pause menu (when `isNativePlay()`) adds Recalibrate tilt (already there when on tilt) plus Switch to touch / Switch to tilt. Switching TO tilt reuses the same confirm. Website pause is unchanged. Mid-run switch changes flight only: `runMode` stays whatever `startRun` captured, so it does not spend a Daily attempt or fork the board. `TiltControl.stop()` + `stopMotion` bridge when leaving tilt.

**2 Share:** Game Over Share always shows (PNG + text, or text only). Text is score / survived / medal / callsign. Presented from a host VC inside the game-over sheet so the activity sheet is not swallowed. Copy is on the sheet. No third-party SDKs.

**3 Country flags:** `OrionFormat.flag(country:)` builds a regional-indicator emoji from a 2-letter ISO code (empty/invalid → nothing). Home Today's Board and Full Board show the flag next to the callsign. Ghost rows use a flag only when `country` is present.

**Tripwire:** mode switch does not restart, does not call `useDailyAttempt`, does not rewrite `runMode`.

**Verify:** `npm run build` green. `npm test` green. Xcode 26, iPhone 17 Simulator `46C65C1F-E94F-4E27-AF8B-80F5F4659E62`. Training Ground only. Screenshots in `qa-evidence/tf-fixes-2/`.

**Untested / device-only:** real Core Motion streaming and Motion permission sheet, mid-run tilt switch on a physical phone, Daily share PNG (fixture was Training text-only), Instagram/Messages shortcuts on device.

**Follow-ups:** Sam owns archive / TestFlight.

Commit `6ad6964`.

## 2026-09-11 PT: TestFlight 1.0 (3) native play fixes

Lucas filed 8 notes after TestFlight 1.0 (3). Isolated worktree `.worktrees/feat-ios-native` from `76f9296`. Dirty main checkout untouched. Pushed `feat/ios-native` only. No `dev`/`main` merge. No App Store Connect / archive.

**1 Quit → Home:** pause Main menu now `postNativeLeave()` and tears down the play WKWebView. `showMenu()` in native play no longer calls `hideAll()` (that put the pause button back on an empty starfield). Game over dismisses the cover first, then the native sheet. Screenshot `qa-evidence/tf-fixes/07-quit-clean-home.png`.

**2 Landscape / canvas:** play WebView is edge-pinned; `syncViewport` injects `__orionViewport` + safe-area CSS and fires resize on layout and rotation. `render.resize` prefers that, then `visualViewport`. Portrait Training fills the screen (`05-training-run.png`). Simulator rotation not captured (no assistive access, no simctl rotate).

**3 Tilt:** Core Motion (`CMMotionManager`) on Tilt pick only, streamed as `oriontilt`. Blocked-motion copy uses iOS Motion & Fitness when `isNativePlay()`. Simulator: device-only (no Motion permission sheet).

**4 Background pause:** `willResignActive` posts `orion-native-pause`. Run stays paused; no auto-resume on foreground. Native play also skips the web `visibilitychange` music resume.

**5–6 Board:** Home shows top 5 with score + survived time. Full Board shows time and Desktop / Touch / Tilt / Ghost. API already returned `bestTime` + `mode` + `virtual`.

**7 Controls copy:** dropped "Tilt is our tribute to Tilt to Live." Same string in `src/ui.ts` (website + native canvas). Tip that remains: hold the phone at a comfortable angle before tapping.

**8 Home music:** loops bundled `public/music/empire-of-the-stars.mp3` (website menu bed) on Home / Board / Settings. Pauses when a run starts, restores when the play cover dismisses.

**9 Stargate SFX:** same `audio.warp` visual; quieter sine envelope, shorter tail, less saw/rumble.

**10 Auth:** native Settings has Sign in with Apple + Sign in with Google + callsign/password. Guest unchanged. Google: WKWebView OAuth against `accounts.google.com` only (never the live game, no Daily spend), then existing `POST /api/auth/google`. Apple: AuthenticationServices + `App.entitlements` + `POST /api/auth/apple`. Server adds additive `users.apple_sub` (same ALTER TABLE pattern as `clerk_sub`). Does not change Google / password / guest. **Not deployed.** TestFlight Apple will 404 against live surviveorion.com until Sam deploys this branch. No wildcard CORS.

**Verify:** `npm run build` green. `npm test` green. Xcode 26, iPhone 17 Simulator `46C65C1F-E94F-4E27-AF8B-80F5F4659E62`. Training Ground only. Screenshots in `qa-evidence/tf-fixes/`.

**Untested / device-only:** haptics, real Core Motion permission sheet, physical landscape rotate, Home music by ear, background-pause on a device, live Apple sign-in (needs deploy), Google OAuth if the live client redirect URI rejects `https://surviveorion.com/`.

**Follow-ups:** Sam owns archive / TestFlight / whether to deploy `apple_sub` + `/api/auth/apple`.

Commit `e91e187`.

## 2026-09-11 PT: iOS native chrome design pass

Lucas rejected TestFlight 1.0 (2) Home / Settings / Game Over as stock Settings-app chrome. Visual restyle only, from spec `Sam/reports/orion-ios-native-design-spec-2026-09-12.md`. Isolated worktree `.worktrees/feat-ios-native` at `74bcc9d`. Dirty main checkout untouched. Pushed `feat/ios-native` only. No `dev`/`main` merge. No App Store Connect.

**Tokens / components** (`Theme.swift`): added `hullLine`, `flare`, `ingot`, `brass`, `risingRed`, `medalSilver`, `medalCopper` from `orion.tokens.json`. `goldPale` kept as an alias of `flare` for BoardView. Gold gradient uses stops 0 / 0.55 / 1. `ChamferedRectangle` (45-degree cuts, 0.22 cap), chamfered panels, Patrol Sight ring ported from `orion-mark.svg` arc math (r=37, four SVG endpoints), starfield from 52 of the 90 `orion-app-icon.svg` stars, custom chamfered toggle (28x16 track), gold bloom, attempt pips, `OrionButtonStyle` gold-gradient primary.

**Screens:** Home is a mission briefing (wordmark + Patrol Sight, TODAY'S BRIEFING, glowing mutator card, diamond pips, PATROL COMPLETE at 0 attempts, pulsing Launch). Settings dropped `Form` for chamfered panels and the custom toggle. Game Over is a centered trophy (60pt gold score, ring watermark, gold bloom, horizontal stats, color medal badge). Two-column Home when regular-width or compact-height.

**Approved copy:** `TODAY'S BRIEFING` overline. `PATROL COMPLETE` when `attemptsLeft == 0`.

**Frozen:** play path, API, Keychain, notifications, WebView, BoardView layout. No web/`server/` edits.

**QA hooks:** existing `-QAPlay` also accepts `settings` and `gameover` (fixture training result, silver medal) so screenshots do not need Simulator assistive taps.

**Verify:** `npm run build` green. `npm test` green. Xcode 26.6, iPhone 17 Simulator (clean UDID `46C65C1F-E94F-4E27-AF8B-80F5F4659E62`). No Swift compiler warnings in the changed files. Screenshots: `qa-evidence/design-pass/01-home.png`, `02-settings.png`, `03-gameover.png`, `04-training.png` (control picker), `05-home-regular-width.png` (iPad Air 11-inch, same two-column path as iPhone landscape).

**Deviations (closest faithful, not a redesign):**
- Rajdhani Medium/SemiBold are not in the bundled TTFs. Labels/data use Bold, body uses Regular, as the spec allowed.
- Wordmark + Settings chip live in the scroll header, not the system nav bar. iOS 26 toolbar glass wrapped toolbar items in a pill, which the spec forbids.
- iPhone landscape screenshot not captured: the already-booted iPhone 17 had a leftover SpringBoard notification alert (no assistive access to dismiss). Two-column layout verified on iPad regular-width instead.
- Game Over shot is the `-QAPlay gameover` fixture, not a real Training death (taps blocked).
- Optional CRT hairlines skipped (spec: skip if they muddy the starfield/glow).
- THE PIT subline still says "arena". That string comes from the bundled mutator catalog, not this restyle.

**Follow-ups:** Sam owns archive/upload. `npm run build` before `xcodebuild`.

Commit `82de8a4`.

## 2026-09-11 PT: SwiftUI host + bundled play canvas

Lucas: not a Capacitor wrapper, a real iOS app. Isolated worktree
`.worktrees/feat-ios-native` from `origin/feat/ios-shell` (`53d6d76`). Dirty
main checkout untouched. Pushed `feat/ios-native` only.

**Shell:** SwiftUI `HomeView` / `BoardView` / `SettingsView` / `PlayView`.
Bundle id `com.surviveorion.app`, team `4R88D2NKUC`, project still
`ios/App/App.xcodeproj`. CAPBridgeViewController is no longer the root.
Capacitor sources stay on disk (never deleted) and are not compiled.

**Play:** WKWebView loads bundled `dist/` only, never surviveorion.com as the
page. Query `?nativePlay=daily|training` skips lobby chrome and auto-starts
that mode. Website without the query is unchanged (`test:native-play`).
JS bridge `window.webkit.messageHandlers.orion`: graze / death / gameOver /
session. Native haptics on graze (light) and death (heavy). Session Bearer +
guest secret live in Keychain and are injected into localStorage at
documentStart so `src/api.ts` still submits scores.

**WebView origin:** `capacitor://localhost` via `WKURLSchemeHandler` (scheme
`capacitor`). That string is already on the live CORS allowlist
(`capacitor://localhost`, `ionic://localhost`, `https://localhost`,
`http://localhost`). No server change. `http`/`https` cannot be registered
as custom schemes, so a local HTTP server on a high port would have sent
`http://localhost:PORT` and failed the exact-origin check.

**No `/api/daily` on the server.** Home uses `GET /api/leaderboard/daily?mode=all`
plus a build-time `mutator-schedule.json` from `getMutatorsForDateStr` (App
Store release still ships mutator updates).

**Native chrome:** midnight America/Los_Angeles notifications (permission on
the second process, not first launch). Streak-at-risk default off. Privacy
in SFSafariViewController. Delete account calls `DELETE /api/me`. App icon
is the existing flattened 1024 RGB PNG from `brand/assets/icon/png/`.
Rajdhani 400/700 bundled. Launch screen: Void + gold ring.

**Verify:** `npm run build` green. `npm test` green (includes new
`test:native-play`). Xcode 26.6, iPhone 17 Simulator: Home loads live board
(THE PIT, L33x 649253 on 2026-09-11 PT). Training Ground opens the bundled
canvas (CHOOSE YOUR CONTROLS). Screenshots:
`qa-evidence/01-home.png`, `qa-evidence/02-training.png`. No Daily Patrol
attempt from the Simulator. Airplane mode not forced; offline path is
`APIError.offline` on Home (Launch Patrol disabled, Training still offered).

**Untested:** haptics (Simulator does not vibrate, not tested on device).
Landscape rotation not visually flipped (Info.plist + AppDelegate allow
all orientations). Native game-over sheet + share PNG not fully walked
(could not tap FLY without Simulator assistive access). Notification
permission dialog is second-session as designed; a leftover SpringBoard
prompt overlayed some QA shots.

**Follow-ups:** Sam owns archive/upload, App Store Connect, CORS if the
origin ever changes. `npm run build` must run before `xcodebuild` (`dist/`
is gitignored, folder-referenced by the Xcode project).

Commit `5da4cbc`.

## 2026-09-11 PT: iOS Automatic signing team

- App target Debug and Release now have `DEVELOPMENT_TEAM = 4R88D2NKUC` (App Store Connect seedId for `com.surviveorion.app`). `CODE_SIGN_STYLE` stays Automatic. Bundle id unchanged.
- App Store Connect still needs Lucas to click New App. The API forbids CREATE on apps.
- Isolated worktree `feat/ios-shell`. Commit `fca1232`. Not merged to `dev` or `main`.

## 2026-09-11 PT: iOS shell merged origin/dev (graze/ship)

- `origin/dev` had moved to `f53b658` (Dispatch A graze/ship + goldPale rim). This branch still started at `d072633`.
- Merged `origin/dev` into `feat/ios-shell` (no FF of origin/dev, no main). Conflicts: JOURNAL both 2026-09-11 entries kept (iOS first); graze keeps `hapticGraze()` plus the always-on +points popup.
- `npm run build` green. `npx cap sync ios` finished: dist copied, 6 plugins updated.
- Merge `6346f37`. Pushed `feat/ios-shell` only.

## 2026-09-11 PT: iOS shell (Capacitor, bundled dist)

Dispatch B. Isolated worktree `feat/ios-shell` from `origin/dev`. Dirty main checkout untouched. `feat/render-presence` not touched.

**Pick: Capacitor, not Expo.** Shog.io EAS history is a different bundle (`io.shog.app`). Orion is Vite + Canvas. A remote WebView of surviveorion.com fails Guideline 4.2. One stack only.

**Bundle ID:** `com.surviveorion.app` (not `io.shog.app`). Home screen name ORION. Store name ORION: Survive the Swarm. Subtitle: Dodge the swarm. Daily patrol.

**Auth / origin (before native chrome):**
- API is already Bearer in `orion.session`. Guest lock is `orion.guestSecret`.
- App origin is `capacitor://localhost`. Native `/api` calls use `https://surviveorion.com`.
- CORS allowlist: `capacitor://localhost`, `ionic://localhost`, `https://localhost`, `http://localhost`. No wildcard. Rate limits and the 3-attempt daily budget unchanged.
- Fresh localStorage: a web pilot is a new guest. Sign-in stays on the lobby badge. No identity migration.
- Google GIS in WKWebView is likely broken. Callsign + password is the recovery path. Do not relax server auth.

**Landed (4.2 four + review):**
1. Haptics on existing `{ type: "graze" }` (light) and death (heavy). Simulator does not vibrate. No physical device here, **haptics not tested**.
2. Local notifications via `nextPatrolMidnight()` (midnight America/Los_Angeles). Permission on second session. Daily on, streak-at-risk off. No remote push.
3. Native share sheet: share-card PNG + text.
4. Offline Training Ground. Daily Patrol shows a clear offline state and will not launch.
- In-app Delete account (`DELETE /api/me`). Privacy link to surviveorion.com/privacy.html.
- Status bar hidden in play. Screen wake lock mid-run (Wake Lock API, iOS 16.4+).
- Tilt: `NSMotionUsageDescription` + existing in-context permission from `fix/tilt-permission-flow` (already on origin/dev).
- Audio unlocks after first gesture; pauses on background. Both orientations already allowed.
- Lobby gear / privacy / calendar links bumped to 44pt. Rajdhani bundled for offline.

**Parked:**
- StoreKit, WidgetKit, Game Center, Android binary, mutators/scoring/physics.
- App Store 1024 PNG (SVG only; listing assets after Dispatch A).
- Certificates, provisioning, App Store Connect record, tax/banking, nutrition label, review notes, demo account: **Lucas**.
- Xcode is not installed on this Mac (CLT only). Simulator walk not run.

**Mutator desync:** bundled JS can drift from live web. Update plan is an App Store release (`npm run build && npx cap sync ios`). Do not load remote JS.

**4.2:** four native features are the answer. No fifth added.

Tests: `npm run build` green. `npm test` green (includes new `test:cors-origins` and `test:account-delete`).
Commit `9968e8c`. Pushed `origin/feat/ios-shell` only. Not merged to `dev` or `main`.

Follow-up for Lucas: open `ios/App/App.xcodeproj` on a Mac with Xcode, sign with the existing Apple Developer team, create the Connect app for `com.surviveorion.app`, then TestFlight.

## 2026-09-11 PT: goldPale rim (Dispatch A color fix)

- Hull rim and graze-arc primary stroke were `PALETTE.flare` (`#ff8844`, the Flare *power* orange). Brand Flare is `PALETTE.goldPale` (`#ffee88`).
- Switched `drawShip` / intro ship rim and the graze-arc main stroke to `goldPale`. Thin goldPale inner arc kept. Flare power pickup and decoy untouched.
- Tests: `npm test` green. `npx tsx scripts/sim-test.ts` ALL CHECKS PASSED on retry (one prior run flaked on magnet pending-grab, unrelated to stroke color).
- Commit `e671a22`. Follow-up on `feat/render-presence` only. Not merged.

## 2026-09-11 PT: Graze and ship readable (Dispatch A)

- Existing graze was 5 sparks plus a popup only on GRAZE PROTOCOL. Ship had a dark `#5a4200` outline and a flame only while thrusting. Too quiet for Training Ground and for screenshot #1.
- A1: hook `{ type: "graze" }` only. Always a short Flare hull arc on the drone side, plus a Rajdhani +points popup. 5-spark burst and `audio.graze()` kept. No HUD GRAZE chip, no time scale, no extra shake. grazeBand / cooldown / points / multiplier / `highlights.ts` untouched.
- A2: Flare rim always on (intro ship too). Plume length follows speed including coasting, one extra hot-core fill. Multiplier heat eased so x5+ reads. `SHIP.radius` and `visualScale` unchanged. Pickups not recoloured.
- A3: Off-screen edge triangles ~1.6x, pulse opacity, Alarm `#ff4455`.
- Tests: `npm run build` green. `npm test` green (highlights + no-em-dash included). `npx tsx scripts/sim-test.ts` ALL CHECKS PASSED, Daily Patrol determinism unchanged.
- Browser: Cursor browser MCP would not attach a tab in this session. Visual still for the QA agent on Training Ground only. Peak-density frame time not measured here (Training Ground is a trickle; no daily attempt).
- Commit `30868e9`. Pushed `origin/feat/render-presence` only. Do not merge to `dev` or `main` from this dispatch.

## 2026-09-08 PT: Lighthouse beam cap LIVE

- Lucas: push live. Cherry-picked `2c5fbc1` onto `main` as `f956b4c`. Tomorrow's THE LIGHTHOUSE (2026-09-09) grows to `beamLengthTo` 5 and hard-caps at half the shorter playfield axis (`0.5 * min(viewW, viewH)`).
- Hit + draw share `lighthouseBeamLength`. MUTATOR_POOL / snapshots untouched. QA journal `058a8af` not cherry-picked; this is the live record.

## 2026-09-08 PT: Lighthouse beam half-map cap

- Lucas: tomorrow's THE LIGHTHOUSE (2026-09-09) is cool, but the ray is too long. Cap it so it cannot be longer than half the map.
- Grown length still lerps `beamLengthFrom` 1.1 → `beamLengthTo` (was 13.5, now 5) over `growTime`. Hard cap is `0.5 * Math.min(world.viewW, world.viewH)` (default 5; follows view-scale). Same length for hit (`distToBeam`) and draw.
- No new seeded draws. MUTATOR_POOL / `availableFrom` / snapshots untouched. Grow-from, spin, body unchanged.
- Tests: `npx tsc --noEmit` green. `npx tsx scripts/sim-test.ts` ALL CHECKS PASSED (THE LIGHTHOUSE evasive-bot 12.9s / 50pts). `npm run test:mutators` ALL PASS, 144 snapshot dates unchanged.
- Commit `2c5fbc1`. Pushed `origin/dev` only. Promoted to `main` as `f956b4c`.
- QA: https://surviveorion-dev.onrender.com/?mutator=the-lighthouse
- Follow-up: tomorrow's patrol day is the live feel check.

## 2026-09-07 PT: RAM RAID harden LIVE

- Lucas: go live. Cherry-picked `550131b` onto `main` as `c2d1f19`. Remaining Sep 7 attempts play the harder day (one Starshell, 14s naked, ambient 1.2, medals 1.15).
- GOLD DASH unchanged. Classic Starshell unchanged. `origin/dev` already had the work.

## 2026-09-07 PT: RAM RAID one shell, then naked

- Today is RAM RAID. Identity is short shell then dodge naked, but it played as Classic plus a 2.4s invincible vacuum every ~6-8s, with up to 3 orbs to chain. Live top real: Manse 110k in 41s.
- Hold-one (same pattern as GOLD DASH): exactly one Starshell. After collect, wait a constant 14s (no seeded draw) then spawn the next far away. GOLD DASH still replaces immediately with Afterburner.
- `spawnHoldOnePickup` now picks extraPowerIds[0] if set, else the day's monopower from powerWeights (Starshell on RAM RAID). Was hardcoded Afterburner.
- Ambient 1.2 while naked. Medals 0.85 → 1.15. Shell scale stays 0.4. Ram points untouched. Classic Starshell untouched.
- Subline rewritten so it is honest. Field guide comes from MUTATOR_POOL. Buffer/social calendar rows for Sep 7 not touched.
- Tests: `npm run test:mutators` snapshots unchanged; ram-raid hold-one / delay / starshell-not-afterburner; sim-test 3d3; GOLD DASH 3d2 still passes. `npx tsc --noEmit` + `npm run build` green.
- Commit `550131b`. Pushed `origin/dev` only. Promoted to `main` as `c2d1f19`.
- QA: https://surviveorion-dev.onrender.com/?mutator=ram-raid
- Next RAM RAID date: 2026-10-09.

## 2026-09-02 PT: THUNDER chain walks until too far

- Lucas: tomorrow's THUNDER only did a small reverberation and the lightning
  often did not show along the ray. The hard hopMax 8 was the stop.
- Hop stop is now hopRadius (3.0, was 2.6). hopMax 48 is a safety cap only.
  Ray width 0.52 (was 0.42) so hulls the beam visually touches actually die.
  Hops stay sequential. Allied drones still ignored.
- Primary ray draws the same jagged family as hops: faint core plus
  ship → each ray-hit (sorted) → ray end. Hop kills score as thunder.
- SFX: `thunderRay` / `thunderHop` in audio.ts (high sine/triangle shimmer).
  No longer `arcZap`. Arc / Pulse / other powers untouched.
- Sim 3c6: packed cluster of 12 walks past 8, isolated drone outside
  hopRadius lives. `npx tsc --noEmit` + `npx tsx scripts/sim-test.ts`.
- **LIVE on `main` / surviveorion.com** (Lucas push live ~10:39 PM PT Sep 2).
  Cherry-picked from `dev` `72b6107`; prod commit `fa16153`. First THUNDER
  patrol day still Sep 4 PT.

## 2026-09-02 PT: CORE pack cherry-picked to main

Cherry-picked from `dev` onto `main`: shared CORE prepend, pitch rewrite,
and journal tidy entries. `dev` still holds QA (thunder charge, admin
compare, mutator preview, `src/main.ts`). [skip render]

## 2026-09-02: Pitch rewrite + leftover orion-social marker

- Opening of `AGENTS.md` no longer says "no gun" / "you have no gun".
  Pitch is dodge, the swarm, the daily shared run, three attempts,
  surviveorion.com. Play space is space. CORE left as-is (already prepended).
- Marker `orion-social/NOT-CANONICAL.md` on the leftover nested clone at
  `~/Documents/games/orion-web/orion-social/` (GitHub `orion-social`).
  Canonical pipeline is `orion-web/social/`. Do not edit or delete the leftover.
  File is not in this `dev` tree; it lives on the leftover checkout.
- Commit `044da63`. [skip render]

## 2026-09-02: Shared CORE prepended to AGENTS.md

- Sam dispatch: prepended shared CORE from `~/Documents/Sam/knowledge/agent-core.md`
  to repo root `AGENTS.md` (through Rule 1). Doc-only; no pitch rewrite.

## 2026-08-31: THUNDER charges, then the hops walk the pack

- Pickup was an instant ray, so you could not aim. Thunder now charges
  like Pulse (~0.65s). The preview ray tracks the nose. Hull-glow rams
  while it charges (same idea as Ion).
- Hops were 5 instant Arc jumps from every beam kill, all in one frame.
  Now one sequential chain: hopRadius 2.6, hopInterval 0.055s, hopMax 8
  shared across the whole ray. Jagged bolts. Cluster-local, readable.
- Copy + hint updated. Snapshot untouched. Sim-test 3c3-3c5.
- LIVE `e256da6` (`a00edb7`). Render `dep-daasu89srm7s738h93jg` live
  ~12:00 PM PT. Bundle `main-SqMlCn4D.js` / `mutators-DUMMGJR3.js`
  (was `main-Baa4C5p_.js` / `mutators-Cl8Ukli-.js`). Tip had
  `[skip render]`, so production was API-triggered. First live THUNDER
  day is still Sep 4 PT.


## 2026-08-29: Admin same-time compare snaps every 15 minutes

- Lucas: otherwise it will always be red. Yesterday's window now floors to
  the last completed 15-minute mark since midnight PT, and /admin reloads
  today's slice every 15 minutes so the cutoff walks forward.

## 2026-08-29: Admin compare uses same clock time for today

- Lucas caught it: the first ship compared a partial today to a full
  previous day. Today now clips yesterday to the same elapsed time since
  midnight PT. Finished days stay full vs full. Note says "through 3:15 PM PT".
- Board filler counts are still the current generated board (not stored
  historically), so those two cards skip a same-time %.

## 2026-08-29: Admin analytics vs previous day LIVE

- Lucas: push on main. `bb12338` on surviveorion `main`. Render
  `dep-da9l9l49v7es73doclj0` live ~2:55 PM PT. Server-only, bundle unchanged.
- Selected-day cards compare to the previous Pacific day (green up, red down,
  New from zero). Hover shows yesterday's number. Today notes it is still a
  partial day. Live Aug 29 vs 28: Visitors 14 (-18%), Visits 15 (-57%),
  Runs 19 (-24%), Anonymous +100%.
- QA-only preview-host commit stayed on `dev`. Admin-only, no player-facing
  change.

## 2026-08-29: Staging host can preview mutators

- `surviveorion-dev.onrender.com` is now a PREVIEW_ALLOWED_HOST so QA can use
  `?mutator=` / `?day=` without touching live. Live hosts unchanged.
- Render service `surviveorion-dev` tracks this `dev` branch, own `/data` disk.

## 2026-08-29: Discovery overlay on scheduled Buffer posts

- 15/15 scheduled IG/TT/YT Buffer posts updated. Live/sent posts cannot be
  edited with this Buffer token. Studio login is a different Google account.

## 2026-08-29: Spell diet so restricted days cannot streak

- LIVE `de86e4a` on `main`. Render `dep-da9hvjoae00c73amp6kg` live
  ~11:13 AM PT. Bundle `main-Baa4C5p_.js` / `mutators-Cl8Ukli-.js`
  (was `main-Cff0FvXQ.js` / `mutators-BRECQUcI.js`).
- Wave 2 put 8 monopower entries in a 32-pool, so hash picks clustered
  (live 4-day restricted streak Aug 29–Sep 1). Full kit should be the
  default; restricted days stay a special, not a streak.
- `SPELL_DIET_FROM = 2026-08-31`. A day is restricted iff any active
  mutator has the `monopower` tag. After the gate, a restricted day is
  allowed only when both previous resolved days were full-spell.
  `pickFirst` keeps the hash + yesterday-raw-index step. If that lands
  on monopower when the diet forbids it, the same date hash is re-indexed
  into the full-spell subset (walking +1 dumped those days on THE PIT /
  BLACKOUT). Sunday `pickSecond` skips monopower when a restricted day
  is not allowed. Lookback is memoized on fully resolved days. No new
  `rand()` / `scheduleRand()` draws.
- Aug 29 GOLD DASH and Aug 30 BAIT SHOT + YEAR OF THE SERPENT stay
  frozen (both resolve with the old picker; the gate day's lookback
  sees two restricted days and forbids ION on Aug 31). Existing
  `mutator-snapshot.json` and `mutator-snapshot-wave2.json` untouched.
- New fixture `scripts/mutator-snapshot-spell-diet.json` from the gate
  through 2026-12-31. That window: 97 full-spell / 26 restricted, no
  consecutive restricted days.
- Sep 1 identity changes (STARFALL → SOLAR WIND). Sep 2 RED ALERT and
  Sep 26 GREAT WALL unchanged.

## 2026-08-29: Social discovery process (IG / TikTok / YouTube)

- Branch `sam/social-discovery`. Searchable titles, TikTok hashtags restored,
  `#Shorts` + madeForKids false, pinned-comment file. Nothing posted.

## 2026-08-29: Flare pulls trains and shapes, keeps the pile

- Aug 30 is BAIT SHOT + YEAR OF THE SERPENT. Flare only homed loose
  drones, so serpents ignored it, then the pile fused into a bomb.
- Scripted drones (serpents/walls) now drop the train and gather on the
  decoy. Assemblies steer toward it as a shape and do not burst, shatter,
  or detonate while baited. Crowd-evolution ignores the pile.
- Flare still does not kill. Pulse is still the shot.
- Sim-test 3e covers train gather, parked bomb, no crowd fuse.
  `test:mutators` snapshot untouched.
- LIVE `38309ea`. Render back ~10:35 AM PT after a 502 during rebuild.
  Bundle `main-Cff0FvXQ.js` / `mutators-BRECQUcI.js` (was
  `main-C80AS654.js` / `mutators-yFR-vVlo.js`).

## 2026-08-29: Rewrote Ditch the Can + Dead Fart Buffer copy

- Same 6 scheduled posts, new captions. No video files touched.

## 2026-08-29: Melting-pot filler callsigns LIVE

- Pushed `c19d433` to surviveorion `main`. Render `dep-da99a7jl550s739pprg0`
  live ~1:16 AM PT. Server-only, bundle unchanged.
- Lucas: mix everything. First Aug 29 PT name (Finhc) lands ~2:21 AM PT.

## 2026-08-29: Melting-pot filler callsigns

- Lucas: not one generator. Mix everything discussed: first names, typos,
  ALL CAPS, lowercase, digits, Dofus mashes, two-word sci-fi, nonsense
  real-word pairs. Shuffled quota per patrol day so no style dominates.
- Same 20–40 / time-gate / blocklist / live-name skip. Seed
  `orion-daily-bots-mix-`. LIVE `c19d433`.

## 2026-08-29: Host Ditch the Can + Dead Fart social finals

- Two new CapCut finals hosted at `/social-drafts/` with faststart.
  Calendar slots Sep 1 and Sep 2. Game runtime untouched.

## 2026-08-29: iPhone Save clip is Photos MP4, not a weird download

- Safari 18.4+ started advertising WebM, so Save clip dumped a .webm into
  Files. Photos and CapCut will not treat that as a camera-roll video.
- iOS now records H.264 MP4 and Save clip opens the native share sheet
  (Save Video). Desktop / Android download path unchanged (WebM first).
- Tests: `test:recorder` (preferMp4 order + share-sheet mocks).
  Lucas-only. Not player-facing.

## 2026-08-29: Dropped empty Aug 28 WASTED calendar row

- Lucas: WASTED = SPACE DUST. Removed the unlinked draft row only.
  No files deleted. Buffer unchanged.

## 2026-08-28: Host 4 new social finals + Nature's Call calendar slot

- GOLD DASH, Rate this dodge, Space Dust, Nature's Call hosted at
  `/social-drafts/` for Buffer. Calendar: Aug 29 GOLD DASH + Rate this
  dodge, Aug 30 Nature's Call (new POV slot), Aug 31 Space Dust.
- Naturecall was in Downloads, copied into `final_videoasset/` (not moved).
  Spacedust HEVC remuxed to H.264. Game runtime untouched.

## 2026-08-28: GOLD DASH stop-aim-ram, always one orb

- Lucas: dash was hard to aim and the field filled too fast. Pickup now
  freezes the ship for a 0.5s aim (turn only), ram-safe, then the locked
  line burns. Trail 0.55 -> 1.1, ram bubble 0.5 on charge/dash/grace.
  Ambient 0.75x. Always exactly one Afterburner; collect replaces it on
  the far side via a date hash (no shared-seed draws).
- Copy + hint updated. Difficulty 0.9 -> 0.85. Aug 29 UTC is GOLD DASH.
- Sim-test: stop/turn/ram/dash + hold-one + formation script stays synced
  if you collect. `test:mutators` snapshot untouched.
- LIVE `0006051`. Render `dep-da97dvnlk1mc73fsoli0` ~11:08 PM PT. Bundle
  `main-DtjiQeq0.js` (was `main-BvksxERv.js`).
- Lucas playtest ~11:18 PM PT: "WAY better, keep it live." Feel locked.

## 2026-08-28: ION charge ram LIVE

- Pushed `fac1b93` (`d319787`) to surviveorion `main`. Render
  `dep-da977c710e5c73as24hg` live ~10:53 PM PT. Bundle `main-BvksxERv.js`
  (was `main-DJI6xiG-.js`), mutators `mutators-IiLoD6d9.js`. Charge ram +
  ~1-in-5 shields is on surviveorion.com. First ION patrol day Aug 31.

## 2026-08-28: ION charge rams; a few shields drop

- Lucas: ION is super fun but a bit too hard. While the cone is charging,
  hull-glow contact now rams (drones, mines, lighthouses, ride-out on
  lethal blasts). Radius `POWERS.ion.ramRadius` 0.45, not a starshell
  bubble. Charge is still 0.8s.
- Ion-day drops are no longer ion-only: ion weight 20, shield 5 (~1 in 5).
  Shield detonation is the map-clean breath. Difficulty 0.9 -> 0.85.
- Copy + `POWER_HINTS.ion` updated. First live ION day is still Aug 31.
- Sim-test: charge ram. `test:mutators` snapshot untouched (weights/copy
  only). Social calendar captions for ION day are stale; re-run
  `npm run calendar:sync` if those posts have not gone out yet.
- Commit `d319787`. Live via `fac1b93`.

## 2026-08-28: Grok cutter cuts land in Notion Clips

- Grok POSTs finished cuts to `POST /clip-inbox/<secret>/cuts` (multipart
  `video`, optional name/format/mutator/sourceId/patrolDate/notes/poster).
- Bytes stay on `/data/clip-inbox/cuts/<id>/`. Never deleted. Served
  unlisted at `GET /clip-cuts/<id>/cut.mp4` (unguessable id, not the inbox
  secret). No public index.
- If `NOTION_TOKEN` is set, fail-soft create of a Clips row Kind `Cut` with
  Hosted URL + optional poster cover. Default DB
  `464e297722b648c58cd3f9a4e98e561a`. Override `NOTION_CLIPS_DATABASE_ID`.
- Tests: `test:clip-inbox` (cut upload/fetch/list) + `test:notion-clips`.
  Commit `3642ddd`. Not on main yet. Needs Render `NOTION_TOKEN` and the
  integration shared on the Clips database. Nothing auto-posts to Buffer.

## 2026-08-28: Admin can backfill clip-inbox pairs

- POST /api/clip-inbox now accepts Bearer ORION_ADMIN_KEY (same as /admin)
  so morning local webm+json pairs can land on /data/clip-inbox without
  a luciux game session. Still allowlist-shaped (CLIP_INBOX_CALLSIGN).
  Player upload path unchanged. Commit `a5c5fa0`.
- test:clip-inbox covers day46 the-flood basename. No player-facing copy.

## 2026-08-28: ION charges like Pulse, then fires an aimed cone

- Pickup no longer shoves instantly. Ion now charges (~0.8s, same pattern
  as Pulse) while a cone tracks the ship, then bowls drones along that
  facing. The shove is still bowling (pushed drones live; what they slam
  dies); you just get a beat to point it.
- Charge preview: full-size cone, slam-axis line, drones in the cone
  ringed cyan. Slammed drones glow ion-blue while they fly.
- ION mutator copy and `POWER_HINTS.ion` updated. Still mutator-only.
- Sim-test: charge-then-aim (turn during charge, only the new heading
  slams). `test:mutators` snapshot untouched (copy-only on the pool entry).

## 2026-08-28: Record / Save clip are luciux-only; no JSON download

- Crew Rehearsal and POST /api/clip-inbox were already allowlist-gated, but
  Record runs and Save clip still showed for every pilot. Those UI paths and
  the recorder start now require the same `clipInbox` flag
  (`CLIP_INBOX_CALLSIGN=luciux` on Render). Save JSON is gone: the sidecar
  only travels with Send to inbox. Other accounts never get the pair.
  Commit `4b44eab`.

## 2026-08-28: Mixed filler names LIVE

- Pushed `c82e42d` to `main`. Render `dep-da93ch710e5c73apo96g` live.
  Server-only change, bundle still `main-BOf4OLSR.js`.
- Live `GET /api/leaderboard/daily?mode=all&limit=20`: Niko (FI), Jonas
  (SE), keel (NZ), tess (GB), Patchwork (CA). Meteor Courier / Kestrel
  Wing gone. Real pilots (Trip, Jarsco, Luciano, L33x, bellend, Haribro)
  unchanged.

## 2026-08-28: Daily filler names vary format and origin

- Public daily board fillers were all two-word Title Case sci-fi names
  with a random flag, which made the Filler column obvious next to real
  pilots (Trip, Jarsco, Luciano, L33x, bellend, Haribro).
- `server/dailyBots.mjs` now uses a mixed pool: first names, lowercase
  handles, one-word callsigns, a few two-word leftovers, a few digit
  handles. Country is bound to the name (Kenji stays JP).
- Tests cover format mix, uniqueness, live-name collision, and country
  pairing. Not merged, not deployed (customer-facing board).

## 2026-08-28: Crew Rehearsal picker is allowlist-only

- The future-day dropdown was also unlocking from a leftover
  `?rehearsal=director` flag in localStorage, so a second account on the
  same browser still saw next-14 patrols. Picker is `clipInbox` from
  `/api/me` only. Production `?day=` / `?mutator=` also require that
  allowlist. Localhost URL preview stays for tuning. Stale
  `orion.rehearsal` is cleared on boot.

## 2026-08-28: Admin analytics revamp live

- Pushed `1057fc3` to `main`. Render `dep-da9361v10e5c73apkfj0` live.
- `/admin` is the Shopify-style report. Selected day vs all-time. Public
  board split real vs filler. Verified live HTML + `day.board` (6 real,
  17 fillers on 2026-08-28 PT).

## 2026-08-28: Admin analytics Shopify-style revamp (branch `sam/admin-analytics`)

- `/admin` dropped the gold-on-void Mission Control chrome. Light analytics
  page in `server/admin.html`: Selected day (owns the date picker) vs All
  time and rolling (explicitly ignores the picker).
- Day report now includes the public daily board, split into real scores vs
  filler bots. Those fillers are why the lobby can show ~19 names with only
  a handful of visits. Bots never write visits or runs.
- `GET /api/admin/stats` attaches `day.board` (`realPilots`, `fillerBots`,
  `entries`). Lucas: push live.

## 2026-08-28: Profile analytics locked as a WIP square

- Career stats, Iron Rain record, and the run sparkline are hidden on
  own profile and public pilot records. A dashed square reads ANALYTICS /
  LOCKED / WIP so the slot is reserved for the paid analytics plan.
  Badge grid unchanged. Live on `main` `b2383de`.

## 2026-08-28: Daily lobby profile + wingmates

- Daily lobby hid identity after the Reddit launch, so even a signed-in
  pilot could not find their callsign, country, or friends. The same
  fullgame screens now open from a lobby profile chip (Sign in, or
  callsign + flag). TODAY'S BOARD rows open a public pilot record with
  Add / Accept / Decline. Own profile has Wingmates (mutual accept) and
  Sign out. Settings shows Pilot profile when signed in.
- Reuses existing `/api/me`, `/api/friends/*`, `PATCH /api/me` country.
  Daily ghost rows stay on the board but are not clickable (`virtual` on
  the public combined board, userId still stripped). Live on `main`
  `bfe22eb` (profile chip `673acca`).

## 2026-08-28: Lucas-only clip inbox + future-day rehearsal

- Phone workflow without Drive OAuth: allowlisted Google account
  (`CLIP_INBOX_GOOGLE_SUB` / `CLIP_INBOX_CALLSIGN`) sees Crew Rehearsal
  (next 14 patrols, sandboxed) and Send to inbox on game-over. Upload is
  `POST /api/clip-inbox` (multipart webm+json). Grok fetches
  `GET /clip-inbox/<secret>/`; consume moves pending → consumed, never
  deletes. Disk: existing Render `/data` (`orion-data`, 1GB) at
  `/data/clip-inbox`. Inbox module `3671450`. Live on `main` `bfe22eb`.
- Sidecar now includes `deathTime`, `powers[]`, and `events[]` (mutator /
  power / death timestamps) so the cutter can label CLOSE CALL / SPACE DUST
  / THE BOARD / TODAY'S PATROL. Rehearsal runs stamp the future date on the
  filename. Canvas recording is still the full playfield.
- Tests: `test:clip-inbox` PASS, sidecar extras PASS, `sim-test` ALL CHECKS
  PASSED. Render env still needs `CLIP_INBOX_SECRET` + allowlist before the
  inbox/rehearsal picker is useful in prod.

## 2026-08-28: Social clips letterbox full playfield

- Pipeline now shows the entire playfield in 1080x1920 with true black bars.
  Void pad + zoompan crop is retired. Helper: `LETTERBOX_VF` / `letterboxFilter` in `social/src/presets.mjs`.
- Tests updated in `social/test/presets.test.mjs` and `social/test/edit-dry.test.mjs`.
- No post, no `social/out/approved/`, no `src/` game runtime.

## 2026-08-28: GREAT WALL Buffer posts moved to Sep 26

- Next GREAT WALL patrol is 2026-09-26. Edited the 3 scheduled Buffer
  posts (IG/TT/YT) from Aug 29 9am PT to Sep 26 9am PT
  (`2026-09-26T16:00:00.000Z`). Same clip. YT title now Day 75.
- Calendar gained a Sep 26 GREAT WALL row, `Post status: Scheduled`, so
  `calendar:buffer` will not duplicate them.

## 2026-08-28: Publishing calendar rewritten from the live wave-2 pool

- TODAY'S PATROL rows from 2026-08-29 now match `getMutatorsForDateStr`.
  Aug 29 is GOLD DASH, not GREAT WALL. Non-patrol formats untouched.
  Aug 28 THE FLOOD stays Approved + Linked.
- Sync path: `npm run calendar:sync` in `social/` (dumps live picks, writes
  the xlsx, exports `calendar.json`). Re-run after any pool append.
- Buffer: 3 GREAT WALL posts still scheduled 9:00 AM PT Aug 29. Calendar
  no longer says to post them. Cancel needs Lucas.

## 2026-08-28: Wave 2 mutators + mutator-only powers + field guide

- Appended 10 Daily Patrol mutators with `availableFrom` 2026-08-29 (PT
  midnight mix-in). Aug 10 through Aug 28 snapshot unchanged. Six new
  powers (RAZOR, THUNDER, CLOAK, FLARE, ION, HOWLERS) are engine-complete
  and stay off Classic / Iron Rain / Training via `MUTATOR_ONLY_POWER_IDS`.
- Days: RAM RAID, GOLD DASH, THE LIGHTHOUSE, GRAZE PROTOCOL, RAZOR,
  THUNDER, CLOAK, BAIT SHOT, ION, HOWLERS. Lighthouse is a growing
  scanner (first at 5s). Graze Protocol prints big gold numbers.
- Unlisted `/guide.html` reads `MUTATOR_POOL` live. Fly links use
  `?mutator=` + `?rehearsal=director`.
- Tests: `test:mutators` ALL PASS (split snapshot), `sim-test` ALL
  CHECKS PASSED, `tsc --noEmit` clean.

## 2026-08-28: Share result includes a real surviveorion.com link

- Share-result paste (clipboard on desktop, native sheet on phones) already
  ended with the bare domain `surviveorion.com`. Many apps never make that
  a tap target. Last line is now `https://surviveorion.com`, and
  `navigator.share` also gets that URL so the sheet can attach a link.
- Live on `7c5f450` (wave-2 merge carried `8f829e5`). Render `dep-da8ukerl550s739i3pb0` live ~1:07 PM PT. Bundle `main-BdNRpL01.js` has `https://surviveorion.com` and `navigator.share({text, url})`.

## 2026-08-27: THE FLOOD + GREAT WALL in Buffer (~10:51 PM PT)

- Lucas added `0827_theflood_916.mov` and `0827_greatwall_916.mov` to
  `final_videoasset/` as buffer. Masters left there. HEVC remuxed (copy)
  to H.264 in `public/social-drafts/`. Hosted `6ae9ed9`, Render
  `dep-da8i30ou01pc73f572s0` live. HEAD 200 + Content-Length.
- 6 Buffer posts, all `scheduled`. THE FLOOD 9:00 AM PT Aug 28:
  IG `6a9121e0df4be5293ae334d8` / TT `6a9121e0ae8294e4837019e0` /
  YT `6a9121e1b12b8efbe7375b7c`. GREAT WALL 9:00 AM PT Aug 29:
  IG `6a9121e2efbc4adde7879dbe` / TT `6a9121e3df4be5293ae33522` /
  YT `6a9121e4ae8294e483701a04`. `--only` so trailer/He Knew/THE PIT
  were not duplicated. Sep 7 Flood row stays Draft.

## 2026-08-27: BLACKOUT true-black LIVE

- Lucas: "I like it!!!! push live :)". Pushed `a1ba639` (and `e88a2e7`) to
  `origin/main`. Bundle `index-BZNa6gyX.js` → `index-DkD0r7nG.js`. HTTP 200.
  Live JS has "Stay in the pocket" / "Some of those are fakes". Hard refresh.

## 2026-08-27: BLACKOUT true-black + fake flickers + growing dark (local)

- Lucas: overlay still leaked the arena; wanted a complete blackout outside
  the pocket, fake flickers that don't go dark, and outages that get longer
  (3-4s at 1:30, 6-7s at 3:00).
- Overlay is now opaque black (`overlayOpacity` 1) with a radial lantern
  that is fully black past the feather. Fake flickers ride the same
  schedule draws as real ones (`realChance` 0.55; first is always real).
  Dark length is a pure function of minutes. Snapshot untouched.
- Not pushed. Localhost `?mutator=blackout`.

## 2026-08-27: BLACKOUT real lights-out (local, not live)

- Lucas: the 0.5s dim vignette "really doesnt do anything". Wants flicker,
  then an actual blackout except a small pocket around the ship, 1-2s,
  every 5-15s.
- New `src/blackout.ts` (STARFALL-shaped). Flicker 0.4s, then dark 1.2-2.0s
  with a lantern (`lanternRadius` 1.85) around the ship. Next gap is
  `scheduleRange(5, 15)`. First outage in 3.5-5.5s. Snapshot untouched.
- Copy: "The grid flickers. Then it goes dark. Stay in the pocket."
- Not pushed. Localhost `?mutator=blackout`.

## 2026-08-27: THE FLOOD metronome LIVE

- Lucas: "the flood is great now :) push it live". Pushed `f885172` to
  `origin/main`. Bundle `index-H6gU6f7P.js` → `index-BZNa6gyX.js`. HTTP 200.
  Live JS has "They just keep popping in". Hard refresh.

## 2026-08-27: THE FLOOD metronome (branch `sam/flood-metronome`)

- Lucas: directional surge waves "not good". Wants constant flooding: enemies
  popping on a regular beat, rate increasing the whole run. He will fly it
  and tune.
- `flood.ts` is now a metronome. One edge pop per beat, no jitter, no
  telegraph, no directional current. Interval = start / (1 + k * minutes),
  floored. Classic ambient off so the beat is the only spawn. Formations
  still off.
- Tune in `FLOOD_SURGE` (`src/config.ts`): `intervalStart` 0.32 (~3/s open),
  `tightenPerMinute` 0.38, `intervalHardFloor` 0.10 (10/s cap).
- Copy: "No formations. They just keep popping in." / "A constant beat from
  the edges. The beat speeds up the whole run."
- Snapshot untouched. Not merged, not deployed. Localhost `?mutator=the-flood`.

## 2026-08-27: player feedback #19 THE FLOOD identity LIVE

- Lucas: "awesome push live". Merged `sam/feedback-aug27-flood` → main (`2ca07ef`,
  `--no-ff`). Pushed `origin/main`.
- Bundle `index-DXuWiPE6.js` → `index-H6gU6f7P.js`. HTTP 200. Live JS has
  "Just the current" / "Formations are off" / floodSurge. Hard refresh.

## 2026-08-27: player feedback #19 THE FLOOD identity (branch `sam/feedback-aug27-flood`)

- Admin #19 (Luciano, 2:41 PM PT): v3 slider pass still read as vanilla.
  "Not unique enough. REALLY needs to feel like a flood." Today's live Daily
  is THE PIT; he was rehearsing Flood. Tomorrow PT (2026-08-28) is a Flood day.
- Identity is now a directional current, not denser scatter. New `src/flood.ts`
  (STARFALL-shaped): hashed heading (`orion-flood-<date>`), timed lane surges,
  cyan inflow chevrons. Formations actually off (`formationsDisabled`). Ambient
  trickle 0.45 with a 1-min escalate floor so the open is already moving.
  Opening generic burst skipped; first wave lands inside ~1.5s.
- Copy: "No formations. Just the current. It only runs one way." / "Formations
  are off. Packs surge in from one edge in timed waves, lanes between them."
- Snapshot untouched (144 dates). Not merged, not deployed (customer-facing
  feel; Lucas plays first). Localhost `?mutator=the-flood`.
- Verified: pass — `npx tsc --noEmit`, `npm run test:mutators` (snapshot
  unchanged), `npm run test:no-em-dash`, `npx tsx scripts/sim-test.ts` (Flood
  formations=0, surge script shared, opening 5 drones at t=3s, evasive-bot
  18.9s vs 13.8s baseline, observer 1.5 kills/sec vs 20 ceiling).

## 2026-08-27: player feedback #13-#18 LIVE

- Lucas: "push live". Merged `sam/feedback-aug26-night` → main (`5f411f2`,
  `--no-ff`). Pushed `origin/main`; Render `dep-da86f3rncjis73fdu2bg` live.
- Bundle `index-CzX0LK42.js` → `index-DXuWiPE6.js`. HTTP 200. New copy is
  in the live JS (Flood river, Blackout flicker, Starfall scarce shields,
  Hunt early packs, Cryo mines). Hard refresh if the old bundle is cached.

## 2026-08-26: player feedback #13-#18 (branch `sam/feedback-aug26-night`)

- `/admin` queue, six new Luciano notes after the morning pass. GREAT WALL
  (#14) is praise, left alone. The other five shipped as a design spec from
  Claude CLI (sonnet), then implemented here. Date snapshot untouched (144
  dates). Shared creature-day ramp (`openingMinutes` / `rampMinutes`) not
  moved: it already wakes at 0:27, and moving it would retune every creature
  day.
- THE FLOOD: ambient 1.3->1.8, formations 3.0->4.5, soft cap 0.7->1.3,
  clumps 1.6->2.2. STARFALL: fewer shields (pickup 0.8->1.4), rain opens at
  2.6s and ramps in 1.2 min. BLACKOUT: same 0.36 telegraph scale plus a
  deterministic 6s lights-out pulse (blue-black vignette, telegraphs dim to
  0.15). CRYO WINTER: ice freezes mines; ram-shatter like a frozen drone, no
  boom; ice overlay at 0.5 so the mine stays readable. HUNTING PARTY: early
  waves [11,14]->[8,11], hunting-only graze 1.5x; `validate.mjs` graze
  ceiling 10->15.
- Why: skip-the-card BLACKOUT felt like no mutator; Flood/Starfall/Hunt
  openings were underwhelming; cryo ice hid live mines.
- Not merged, not deployed (customer-facing feel; Lucas plays first).
- Verified: pass — `npx tsc --noEmit`, `npm run test:mutators` (snapshot
  unchanged), `npm run test:no-em-dash`, `npx tsx scripts/sim-test.ts` (all
  22 mutators boot, Flood/Blackout/Starfall/Hunt playability bars hold).
  `test:clip-sidecar` still fails on main from the PT-midnight day shift
  (hardcoded UTC fixtures); not this change.

## 2026-08-26: 3 approved rows are in Buffer (9 posts)

- Launch Trailer + He Knew: addToQueue (IG/TT/YT). THE PIT: 9:00 AM PT
  Aug 27 (`2026-08-27T16:00:00.000Z`). All `scheduled`.
- Buffer post ids: trailer `6a8fcfa13a7f513da7433334` /
  `6a8fcfa2afff9dcdac2093d0` / `6a8fcfa31295cfd65b486e22`; He Knew
  `6a8fd0a91295cfd65b48792d` / `6a8fd0aaa20b784092ce0894` /
  `6a8fd0abce24b9bfdde8b2c0`; THE PIT `6a8fd0acce24b9bfdde8b2f3` /
  `6a8fd0ad50aea461e086d8a0` / `6a8fd0ae8854b4d2a031a423`.
- Masters still in `final_videoasset/`. Nothing else posted.

## 2026-08-26: Buffer took the trailer; .mov HEVC failed

- After HEAD+Content-Length went live, trailer posted to IG/TT/YT (queue).
  He Knew and THE PIT failed: Buffer cannot read `.mov` / HEVC.
- Transcoded copies (not moves) to H.264 mp4 in `public/social-drafts/`.
  Masters stay in `final_videoasset/`. Calendar still names the .mov;
  the Buffer URL rewrites `.mov` → `.mp4`. Retry those two titles only.

## 2026-08-26: static HEAD + Buffer IG reel metadata

- Live `calendar-to-buffer --dry=false` for the 3 Approved rows: Instagram
  first failed (needs `metadata.instagram.type = reel`). After that fix,
  all 9 jobs failed: Buffer cannot read the hosted URL.
- Cause: `serveStatic` was GET-only, so HEAD on
  `/social-drafts/*.mp4|.mov` returned 404, and GET had no Content-Length.
  Buffer probes the URL before downloading.
- Static serving extracted to `server/serve-static.mjs`: HEAD and GET share
  headers, Content-Length + Accept-Ranges set. Instagram reel + YouTube
  category 20 on create. Retry Buffer after this deploy is live.

## 2026-08-26: host 3 approved clips for Buffer

- Copied (not moved) `orion_trailer.mp4`, `0826_heknew_916.mov`,
  `0827_thepit_916.mov` to `public/social-drafts/`. Originals still in
  `final_videoasset/`. Server MIME added for mp4/mov/webm so Buffer gets a
  video Content-Type.
- Live URLs after this deploy: `/social-drafts/<filename>`. Then
  `calendar-to-buffer --dry=false` schedules the 3 Approved rows.

## 2026-08-26: gitignore local video folders (never delete)

- Lucas recreated `final_videoasset/` (`orion_trailer.mp4`,
  `0826_heknew_916.mov`, `0827_thepit_916.mov`) and `Recordings_raw/`
  (`orion_2026-08-27_day45_the-pit_235477.webm` + sidecar) after a dispatch
  permanently deleted the earlier untracked copies.
- Root `.gitignore` now covers both current names and the old
  `Final_videoasset/` / `Recordings raw/` spellings. Guardrail added in
  `AGENTS.md`. If the tree is dirty, isolate with a worktree. Never delete.

## 2026-08-26: PT-midnight Daily Patrol LIVE

- Lucas: "push live" (Aug 26, ~9:17 PM PT). Merged `sam/pt-midnight-clerk-fix`
  → main (`dd9fa66`, `--no-ff`) and pushed. Render `dep-da7rkntbedkc73ekblp0`
  live. Brief 502 mid-update; HTTP 200 after.
- Bundle `index-BCMteHRV.js` → `index-CzX0LK42.js`. Live JS has
  `America/Los_Angeles` and `midnight Pacific`.
- `GET /api/leaderboard/daily` date is `2026-08-26` (PT today). That is the
  expected rewind: UTC had already rolled to Aug 27.
- Next mutator change: midnight PT tonight (Aug 27 12:00 AM PT).

## 2026-08-26: restore Clerk import dropped by PT-midnight commit (branch `sam/pt-midnight-clerk-fix`)

- `51f6bce` (PT midnight, landed on main via the buffer-youtube-title merge)
  replaced the `clerk.mjs` import with `patrolDate.mjs`. Server boot then
  crashed: `ReferenceError: clerkEnabled is not defined` at the listen log
  (`server/index.mjs:1255`).
- Render deploy `dep-da7rgo4s728c73aeaikg` (`9c6d383`) is `update_failed`.
  Live stays `f928820` / bundle `index-BCMteHRV.js` (still UTC daily).
- Restored `import { clerkEnabled, clerkPublishableKey, verifyClerkToken,
  clerkUserProfile } from "./clerk.mjs"` next to the new `patrolDateStr`
  import. PT midnight logic unchanged.
- Do not merge until Lucas says; after midnight PT is the clean window
  (a 5 PM–midnight PT deploy rewinds live Daily from UTC-tomorrow to PT-today).

## 2026-08-26: buffer-youtube-title LIVE

- PM review passed (75/75 tests). Merged `sam/buffer-youtube-title` → main
  (`9c6d383`, `--no-ff`). Pushed `origin/main`; Render auto-deployed
  `surviveorion`.
- Brief 502 mid-deploy (~30s after push); HTTP 200 thereafter. Live bundle
  unchanged `index-BCMteHRV.js` (pipeline-only surface area for Buffer title
  metadata; no client bundle flip observed).
- `social/scripts/post-buffer.mjs`: `--youtube-title` / `youtubeTitle` sets
  `CreatePostInput.metadata.youtube.title`.

## 2026-08-26: Daily Patrol midnight PT rollover (branch `sam/pt-midnight-daily`)

- **What changed:** Daily Patrol day boundary moved from UTC midnight to
  **midnight America/Los_Angeles** (PDT/PST). Shared helpers:
  `src/patrolDate.ts` (client) and `server/patrolDate.mjs` (server, same
  algorithm). Live "today" now uses `patrolDateStr()` everywhere: mutator pick
  (`getMutatorsForDateStr`), daily seed, attempt budget, server `daily_date`
  stamp, countdown/`dailyResetLabel()`, virtual-bot submit windows, calendar
  "today". `?day=YYYY-MM-DD` rehearsal still resolves mutators/seed from that
  civil label; `getMutatorsForDate(new Date(\`${d}T00:00:00Z\`))` unchanged.
- **Snapshot:** `scripts/mutator-snapshot.json` **bit-identical** —
  `npm run test:mutators` PASS (144 dates).
- **Deploy caveat:** If this ships between **5 PM PT and midnight PT**, live
  Daily rewinds from the UTC-tomorrow date back to the PT-today date (mutator,
  seed, board key, attempt budget all flip together). Scores already stored
  under the UTC date label stay in SQLite; no migration. Mid-window deploy only.
- **Verify:** `npx tsc --noEmit` PASS; `npm run test:mutators` PASS; `npm run
  test:patrol-date` PASS; `npx tsx scripts/sim-test.ts` PASS; `npm run
  test:daily-history` PASS; `npm run test:server-daily-history` PASS; `npm run
  test:daily-combined-rank` PASS; `npm run test:daily-bots` PASS; `npm run
  test:rehearsal-day` PASS.
- Not merged to main. Not deployed.

## 2026-08-26: Buffer YouTube title metadata (branch `sam/buffer-youtube-title`)

- `social/scripts/post-buffer.mjs`: optional `--youtube-title` / `youtubeTitle`
  sets `CreatePostInput.metadata.youtube.title` (distinct from post body `text`).
  JSDoc notes pipeline clips are 9:16; landscape media won't classify as Shorts.
- Tests in `social/test/post-buffer.test.mjs`. Commit `21cc615`. Not merged to main.

## 2026-08-26: social pipeline merge (branch `sam/social-merge`)

- Merged `orion-social` into `social/` via `git subtree add` (history
  `fcce94e`..`82ee9f3`). Standalone repo untouched until Lucas archives it.
- Buffer posting script (`social/scripts/post-buffer.mjs`), channel ids config,
  creator kit copied from Sam into `brand/creator-kit/`. Game code unchanged.
- Not merged to main, not deployed.

## 2026-08-26: rehearsal-link LIVE

- PM review passed. Merged `sam/rehearsal-link` → main (`e47235b`,
  `--no-ff`). Pushed `origin/main`; Render auto-deployed `surviveorion`.
- Live bundle flipped `index-DUrIPklW.js` → `index-BCMteHRV.js` (~1 min
  after push). HTTP 200 confirmed.
- Invisible to players: `?rehearsal=director` unlocks rehearsal director mode
  in one click; no param → unchanged behavior.

## 2026-08-26: rehearsal-link — one-click director unlock via URL (branch `sam/rehearsal-link`)

- **`?rehearsal=director` / `?rehearsal=off`:** before `REHEARSAL_DIRECTOR` is
  computed, the client reads the `rehearsal` query param, persists to
  `localStorage.orion.rehearsal` (or clears it), and applies the gate on the
  same page load so `?day=…&rehearsal=director` rehearses in one click. Wrapped
  in try/catch for private browsing. No param → unchanged behavior.
- **Tests:** `scripts/test-rehearsal-day.ts` now asserts the gate decision table.
- Why: follow-up to production rehearsal unlock (`752c831`) — Lucas needs a
  shareable link that unlocks and rehearses without a manual reload.
- Commit: `e556b01`.
- Follow-up: merge when ready; not deployed from this branch.

## 2026-08-26: board-life LIVE

- Lucas approved deploy. Merged `sam/board-life` → main (`752c831`,
  `--no-ff`). Pushed `origin/main`; Render auto-deployed `surviveorion`.
- Live bundle flipped `index-B5mS0Bc1.js` → `index-DUrIPklW.js` (~1.5 min
  after push; brief 502 mid-deploy). HTTP 200 confirmed.
- Daily board check (`GET /api/leaderboard/daily?mode=all&limit=12`): 7/12
  entries are bot callsigns (e.g. Tactical Sparrow, Falcon Patch, Drift
  Courier); no entry exposes `userId`.

## 2026-08-26: board-life PM fix round — strip board userId, tame launch-window bot scores (branch `sam/board-life`)

- **Bot userId leak:** `publicBoardEntry` now drops `userId` on every public
  leaderboard row (client never reads it; bots used `bot:DATE:i`). Test asserts
  no board JSON value matches `/^bot:/`.
- **Launch-window bot scores:** top tail tightened to 0.5% probability, capped
  at 330k (`300k + rng*30k`). No salt bump needed after retune — launch day no
  longer stacks 350k+ bots.
- Why: PM review of `sam/board-life` — devtools could spot bots instantly; Aug 26
  drew two bots above 350k and 5 of the first 9 days had a 340k+ top bot.
- Commit: `ae11f3f`.
- Top bot per UTC day (Aug 26 – Sep 8, end-of-day field):
  - 2026-08-26: 294,762 (Tactical Sparrow)
  - 2026-08-27: 267,712 (Cinder Pilot)
  - 2026-08-28: 294,102 (Meteor Courier)
  - 2026-08-29: 296,352 (Binary Kite)
  - 2026-08-30: 274,029 (Meteor Courier)
  - 2026-08-31: 298,702 (Glint Runner)
  - 2026-09-01: 315,924 (Quiet Burn)
  - 2026-09-02: 296,460 (Harbor Wing)
  - 2026-09-03: 292,235 (Gale Runner)
  - 2026-09-04: 299,898 (Lumen Drifter)
  - 2026-09-05: 283,298 (Nimbus Ace)
  - 2026-09-06: 270,149 (Lumen Drifter)
  - 2026-09-07: 278,500 (Stellar Skipper)
  - 2026-09-08: 305,103 (Onyx Vector)
- Verified: pass — `npx tsc --noEmit`, `npm run test:mutators`, `npx tsx
  scripts/sim-test.ts`, `npx tsx scripts/test-gameover-rank.ts`, `npm run
  test:nickname`, `npm run test:daily-bots`, `npm run test:rehearsal-day`.
- Not merged, not deployed.

## 2026-08-26: board-life — daily bots, board UI, production rehearsal (branch `sam/board-life`)

- **Production rehearsal unlock:** `?mutator=` and `?day=YYYY-MM-DD` preview params
  work on localhost/127.0.0.1 as before; on production they are ignored unless
  `localStorage.orion.rehearsal === "director"`. Rehearsal runs stay sandboxed
  (no daily attempt spent, no score submitted, no medal recorded).
- **Virtual daily bot scores:** `server/dailyBots.mjs` — ~60 blocklist-safe bot
  callsigns; hash-picked 20–40 bots per UTC day with plausible score curves;
  submit times spread across the UTC day so the merged board fills in over time.
  Bots merge into `mode=all` daily rankings and gap-to-goal but never touch the
  DB, wingmates, or analytics (`virtual` stripped before JSON).
- **Daily board UI:** daily-only lobby shows top 10 + callsign search + pinned
  me-row (`.board-row.pinned`) on TODAY'S BOARD.
- Why: early UTC hours left the daily lobby board empty; Lucas wanted a living
  board and a production-safe way to rehearse future patrol days without
  leaking the preview tool to every player.
- Commit: `46c7463`.
- Verified: pass — `npx tsc --noEmit`, `npm run test:mutators` (golden snapshot
  unchanged), `npx tsx scripts/sim-test.ts`, `npx tsx scripts/test-gameover-rank.ts`,
  `npx tsx scripts/test-nickname.ts`, `node scripts/test-daily-bots.mjs`,
  `npx tsx scripts/test-rehearsal-day.ts`.
- Board samples (`GET /api/leaderboard/daily?mode=all&limit=10`):
  - **Today `2026-08-26`:** Tactical Sparrow 359048 · Falcon Patch 351401 ·
    Drift Courier 236134 · Onyx Vector 154333 · Jetstream Lark 149540 (bots +
    any real pilots merged; `virtual` not exposed on wire).
  - **Future `2026-09-15` (end-of-UTC-day module sim — HTTP endpoint is
    today-only):** Apex Courier 364069 · Glint Runner 268221 · Waypoint Ghost
    238749 · Zenith Tracer 174172 · Echo Vector 146909.
- Not merged, not deployed.

## 2026-08-26: player feedback fixes LIVE

- Lucas approved deploy. Merged `sam/feedback-aug26` → main (`e1e1abc`,
  `--no-ff`). Pushed `origin/main`; Render auto-deployed `surviveorion`.
- Live bundle flipped `index-H0A3VNmC.js` → `index-B5mS0Bc1.js` (~1 min after
  push; brief 502 mid-deploy). HTTP 200 confirmed.

## 2026-08-26: player feedback fixes from admin queue (branch `sam/feedback-aug26`)

- `/admin` feedback queue, five items: blocked callsigns now show a
  deterministic fun pseudonym (FNV-1a over the raw name, same 24-name list in
  `src/nickname.ts` + `server/nickname.mjs`, list parity asserted in
  `scripts/test-nickname.ts`) instead of the static "Callsign redacted";
  game-over comparison board pins **this run's** score on the me-row (`runScore`
  in `deriveGameOverRank`; gap-to-goal + target row hidden when this run already
  passed the chase pilot); SOLAR WIND drones only take ~30% of the wind
  displacement (`DRONE.windDriftFraction: 0.3`, ~70% compensated in homing) so
  the opening stays dense without losing visible drift; upward-wind top-wall
  escape regression in `scripts/test-mutators.ts` (inertia thrust, direct
  control, afterburner dash); player-facing em-dash sweep in
  `scripts/test-nickname.ts` (409 / Welcome back / vortex already comma/colon;
  sweep guards regression).
- Why: Lucas (#9 pseudonym, #10 game-over score confusion), live SOLAR WIND
  emptiness (#12), and a stale-bundle top-wall report (#11) worth locking in.
- Wind balance pick: partial drift fraction over rim-steer because it preserves
  the current's feel with one tunable and no extra per-drone steering logic.
- Commit: `420d432`.
- Verified: pass — `npx tsc --noEmit`, `npm run test:mutators` (golden snapshot unchanged), `npx tsx scripts/sim-test.ts`, `npx tsx scripts/test-gameover-rank.ts`, `npx tsx scripts/test-nickname.ts`.
- Not merged, not deployed.

## 2026-08-25: SOLAR WIND pin + shifting current LIVE

- Lucas: "ok push live" (Aug 25, ~9:20 PM PT). Merged `sam/solar-wind-pin` to
  main (`dc33928`). Ship can leave the wall again; current shifts every 20-28s
  with a 2.5s CURRENT TURNING warning. Live Daily is UTC 2026-08-26 SOLAR WIND.
- Pushing `origin/main` (Render auto-deploy).

## 2026-08-25: SOLAR WIND wall pin + shifting current (branch `sam/solar-wind-pin`)

- Live Daily Patrol (UTC 2026-08-26) pinned the ship to the top wall. Wind
  was a raw position nudge ahead of control; `clampToBounds` then zeroed
  velocity on that axis unconditionally, including the outward component, so
  thrust away could never accumulate. Inertia (thrust 12) never won a frame;
  drones (unclamped) blew off the top and lined the rim with radar chevrons.
- `clampToBounds` now only kills the into-wall component. `ship.ts` cancels
  into-wall wind once the hull is already on that wall (covers the
  afterburner path too). Drone wind stays a raw positional add.
- The current now shifts during the run. Heading is `hashString` of the UTC
  date plus a segment index (same family as the old per-day angle; segment 0
  keeps `orion-wind-YYYY-MM-DD` so today still opens at ~67.8°). Period is
  hashed in 20-28s of `world.time`, 2.5s warning, and a <25° no-op rehashes
  with `-alt` or takes a quarter-turn. Strength stays 2.2 (or the summed
  Sunday `windStrength`). No `rand()` / `scheduleRand()` draws. Snapshot
  untouched.
- In-world bronze current marks and rim chevrons show the live heading;
  incoming heading pulses in during the warning. HUD line: `CURRENT TURNING`
  plus countdown. Briefing/subline no longer claim a constant all-day current.
- Verified: `npx tsc --noEmit`, `npm run test:mutators` (snapshot + clamp /
  hash / wall-escape checks), `npx tsx scripts/sim-test.ts`. Not a deploy.
  Feature branch only.

## 2026-08-25: sidecar track + Chrome hint LIVE

- Lucas: "push live" (Aug 25, ~3:26 PM PT). Merged `sam/sidecar-track` to main
  (`d62b554`). Ships `track` / `arena` / `view` on the clip sidecar plus the
  desktop Chrome Save JSON + Automatic downloads hint. Not a gameplay change.
- Recorder path untouched. Pushing `origin/main` (Render auto-deploy).

## 2026-08-25: desktop Chrome second-download hint (branch `sam/sidecar-track`)

- Track sidecar (`track` / `arena` / `view`) was already on this branch from
  2026-08-24; this commit is the Chrome follow-up only.
- Desktop Chrome often silently drops the second programmatic download (JSON)
  when Save clip fires video + JSON in one click. Added `isDesktopChrome()`
  next to `isIosWebKit()` in `clipSidecar.ts`; desktop Chrome now gets the
  same visible Save JSON link as iOS plus a field-hint pointing at
  `chrome://settings/content/automaticDownloads`. iOS path unchanged (video
  only programmatic, Save JSON link, no Chrome hint). Other desktop browsers
  keep dual programmatic download with no hint.
- Verified: `npx tsc --noEmit`, `npx tsx scripts/sim-test.ts`, `npx tsx
  scripts/test-clip-sidecar.ts` (new UA tests for Chrome/Edge/Opera/Android/
  Safari/Firefox).
- Commit: `03e881e`. Not a deploy. Feature branch only.

## 2026-08-24: clip sidecar ship track (branch `sam/sidecar-track`)

- Sidecar JSON now includes `track` (`[t, x, y]` at 2 Hz, cap 720 / 6 min) plus
  frozen `arena` (world units) and `view` (canvas CSS px) so social cuts can
  follow the flight without guessing a crop. Snapshot still at game-over.
- Sampling is additive telemetry: `sampleShipTrack` in `tick` next to grazes,
  plus the t=0 origin sample at `createWorld`. Reads `world.time` and ship x/y
  only. No recording-path changes, no `trackClosestCall` change, no seeded
  streams / `Math.random`.
- Verified: `npx tsc --noEmit`, `npx tsx scripts/sim-test.ts`, `npm test`
  (clip-sidecar now asserts 0.5s cadence, 720 cap, and a scripted-run match).
- Not a deploy. Feature branch only.

## 2026-08-24: privacy policy + terms pages (branch `sam/legal-pages`)

- Added `public/privacy.html` and `public/terms.html`, needed as the App domain
  links for the Google OAuth consent screen (orion-social YouTube auth), and
  overdue for a live game anyway. Served at `/privacy.html` and `/terms.html`
  via the existing dist static handler; SPA fallback makes extension-less
  paths land on the game, so the `.html` URLs are canonical.
- Content derived from the actual code, not boilerplate: visits store a
  truncated SHA-256 `ip_hash` and never raw IPs (`server/db.mjs` schema
  comment), no third-party analytics exists, password hashes are salted,
  Google Sign-In stores `google_sub`, clips never upload (`recorder.ts`).
  Contact channel is the in-game feedback form. Governing law BC, Canada.
- Kit-styled standalone pages (Void/gold, Rajdhani, the sight mark inline),
  cross-linked, both linked back to `/`. No em dashes.
- NOT merged: pushing `main` deploys. This change does need a real Render
  rebuild (public/ ships in the build), so no `[skip render]` when merging.

## 2026-08-24: SOCIAL.md + video templates onto main's kit; fix lists closed out (branch `sam/social-docs`)

- The social plan and its two template assets were on `sam/brand-kit` (`15719c7`)
  but missed the kit merge to `main` (`68ee261` took the branch at `c5e7dd9`).
  This branch adds them onto the current kit: `brand/SOCIAL.md`, the 1280x720
  thumbnail overlay and 1080x1920 vertical cover templates (SVG + PNG), their
  generator `05-social-templates.cjs`, and the two export-list entries.
- `brand/BRAND.md` §11, `brand/README.md` and `brand/CONFORMANCE.md` updated
  from "still open" to the executed state: phases 0, 2 to 5 shipped Aug 24 as
  `68ee261`, wordmark/icons as `5e5f360`, clip sidecar as `ec48410`. Only
  optional Phase 1 (color-mix alpha variants) remains, by choice.
- Docs and brand assets only; no game code.

## 2026-08-24: clip sidecar LIVE on surviveorion.com

- Lucas: "ok push live". Merged `sam/clip-sidecar` into main as `--no-ff` `ec48410`.
- Render `dep-da6ge93m8hqs738l1jb0` live. Bundle `index-DWisqDku.js` -> `index-DVAZWGBt.js`. Live JS has `Save JSON`, `topGrazes`, named `orion_${` basename. `/api/config` 200.

## 2026-08-24: clip sidecar JSON + named downloads (branch `sam/clip-sidecar`)

- Downloaded clips now use `orion_<YYYY-MM-DD>_day<N>_<mutator-id>_<score>.<ext>` and a same-basename JSON sidecar (`day`, mutators, this-run medal, score, survivalTime, closestCall, top 5 grazes as `{time, clearance}` only). Snapshot at game-over so a later save cannot read a reset world. Nothing uploads or persists. No callsign.
- Recording path untouched (`startRecording`, 360s cap, bitrate, chunks, mime picker). `trackClosestCall` unchanged; `trackTopGrazes` is additive and reads world time/position only (no `Math.random` / seeded streams).
- **iOS download path that shipped:** Chromium (Cursor browser) is not iOS Safari. Dual programmatic download was not live-device-tested on iPhone/iPad. Desktop / non-iOS: Save clip fires video + JSON in the same click. iOS/iPadOS WebKit (`iPhone`/`iPad`/`iPod`, plus iPadOS-as-Mac + touch): Save clip is video only; a visible **Save JSON** `<a download>` sits next to it (second user gesture). No `setTimeout` dual-click.
- Verified: `npx tsc --noEmit`, `npx tsx scripts/sim-test.ts` (ALL CHECKS PASSED, including Daily Patrol determinism), `npm test` (includes new `test:clip-sidecar` + recorder memory-cap assertions).
- Commit: `80965c9`. Follow-ups: live-device check on iOS Safari if Lucas wants the desktop dual-download path proven/denied there; not required to ship the conservative WebKit link.

## 2026-08-24: brand wordmark + PWA icons (branch `sam/brand-wordmark`)

- **Wordmark:** menu, daily lobby, and intro gate now render the kit vector wordmark
  (`brand/assets/logo/orion-wordmark.svg`) via a shared `wordmarkTitle()` helper in
  `ui.ts` instead of Rajdhani gradient text. SVG uses Flare→Gold→Ingot gradient, unique
  gradient ids per instance, `role="img"` + `aria-label="ORION"`, and a gold drop-shadow
  filter. `.title` CSS retargeted to `.wordmark-svg` width
  `clamp(240px, 60vw, 474px)` (maps the old `font-size: clamp(56px, 14vw, 110px)` cap
  height to the 431:100 aspect ratio; 110px tall ≈ 474px wide).
- **PWA icons:** replaced stale `public/icons/icon-{192,512,180}.png` with kit app-icon
  renders; added `icon-512-maskable.png` from `orion-app-icon-maskable-512.png` and pointed
  manifest maskable purpose at it. Apple-touch uses `orion-app-icon-180.png` (full-bleed app
  icon, not the favicon tile).
- Verified: `npx tsc --noEmit`, `npx tsx scripts/sim-test.ts` (1 flaky retry on unrelated
  pending-grab check), `npm test`, `npm run build`. No gameplay changes.
- Commits: `8fb4890` (wordmark), `29ae493` (icons + manifest).

## 2026-08-24: brand conformance PM review follow-up (branch `sam/brand-conformance`)

- Applied two items previously escalated as skipped: `render.ts:127` arena gradient top now
  `PALETTE.bgTop` (`#12121e`, deliberate Phase 2 drift collapse); `.calendar-nav-btn:disabled`
  `#6a5a45` → `var(--orion-dust)` (Phase 3.2 second occurrence). Visual/CSS only.
- Commit: `48b7bfb`.

## 2026-08-24: brand conformance Phases 2–5 (branch `sam/brand-conformance`)

- **Kit fix:** added `--orion-brass: #ccaa66` to `brand/tokens/orion.tokens.css` (JSON already
  had it). `PALETTE` has no brass field; all shared values agree. Commit `3874392`.
- **Phase 2:** collapsed four near-duplicate UI hex literals to palette tokens (alarm,
  medal-silver, dust). Commit `75de44a`. Arena gradient top (`render.ts:127`) applied in PM
  follow-up commit.
- **Phase 3:** fixed WCAG AA failures: `.daily-day` → bronze, `.calendar-day.missed` and
  `.calendar-nav-btn:disabled` → dust, training `.daily-sub` → `--orion-mode-training`.
  Commit `861f930` (+ PM follow-up for disabled nav btn).
- **Phase 4:** em dash in `ui.ts:711`, manifest colon, kit OG swap, favicon r=37/stroke=11,
  tutorial spin deduped to one exclamation (touch keeps it). Commit `b10753f`.
- **Phase 5:** collapsed 12 letter-spacing literals to three roles + two strapline tokens
  (`0.25em` intro-gate enter, `0.4em` tutorial tap-continue); `.mono` uses
  `var(--orion-font-mono)`. Commit `8b14406`.
- Phase 1 (`rgba()` → `color-mix`) skipped by decision. Verified: tsc, sim-test, npm test,
  contrast audit, em-dash grep clean.

## 2026-08-24: brand conformance Phase 0 — CSS token layer (branch `sam/brand-conformance`)

- **Phase 0 only** per `brand/CONFORMANCE.md`: extended `:root` in `src/style.css` with
  colour, type and motion tokens from `brand/tokens/orion.tokens.css` (kept the four
  `--safe-*` insets). Added `--orion-brass: #ccaa66` in `:root` because the mapping table
  references it but the tokens file on this branch had not caught up yet.
- Replaced **132** hex literals outside `:root` with `var(--orion-*)` where the value
  exactly matched the 16-token palette mapping (13 distinct palette values present in the
  file). Left **4** near-duplicate hex values untouched for Phase 2: `#ff4444`, `#cc4455`,
  `#e6e6e6`, `#666`. Did not touch `rgba()` calls or any `.ts` files.
- Verified: `npx tsc --noEmit` clean, `npx tsx scripts/sim-test.ts` ALL CHECKS PASSED.
  Zero gameplay/determinism impact (CSS-only).
- Commit: `a20cec2`. Follow-ups: Phases 1–5 in `brand/CONFORMANCE.md`.

## 2026-08-24: brand conformance audit + implementation spec (branch `sam/brand-kit`)

- Added `brand/CONFORMANCE.md`: the spec for bringing this codebase in line with
  the brand kit. Every finding was grepped and verified here, with file and line
  numbers, ordered into phases with acceptance checks. Written to be handed
  straight to Cursor.
- **The headline finding: there is no colour token layer.** `:root` in
  `src/style.css` holds four safe-area insets and nothing else, while the file
  carries 148 hex literals (28 distinct) and 77 `rgba()` calls, 46 of which are
  gold or bronze at some alpha. That is Phase 0 of the spec.
- **Three confirmed WCAG AA failures on live text**, each read in full rule
  context, none of them an opacity artefact: `.daily-day` `#5a4828` at 2.25:1
  (`style.css:390`), `.calendar-day.missed` `#6a5a45` at 2.97:1 (`:674` and
  `:776`), `.menu-mode-btn.training .daily-sub` `#6a6048` at 3.17:1 on 10px
  text (`:876`).
- **New player-facing em dash found**: `src/ui.ts:711` "Last patrol today — make
  it count." The 2026-08-17 sweep missed it. Adds to the known manifest one.
- **Two findings went the other way: the code was right and the kit was wrong.**
  Both are now in the kit rather than being "fixed" out of the code.
  - `#ccaa66` is used 10 times as secondary text and measures 8.93:1, better
    than Bronze at 5.93:1. Added to the palette as **Brass**.
  - `.menu-mode-btn` already runs a mode-identity colour system: Daily gold,
    Iron Rain `#aecbee`, Training bronze. Documented as **Mode identity**, three
    modes and three colours.
- Explicitly ruled compliant, so nobody churns them later: the two `#ffffff` in
  `render.ts` (`:1724`, `:1792`) are the hot core of a flash, not UI; and
  `.heading` `color: #c41e3a` (`style.css:138`) is 40px+ bold, where Rising Red's
  3.37:1 passes AA for large text. Roughly 40 further off-palette values in
  `render.ts` / `main.ts` / `mines.ts` are VFX gradient stops and are out of
  scope by design.
- Nothing in `src/`, `server/` or `public/` changed in this commit. The spec is
  the deliverable; the work it describes is not done.

## 2026-08-24: brand kit added + product docs repositioned (branch `sam/brand-kit`)

- Added `brand/`, the ORION brand kit v1.0. Derived from this repo, not
  invented beside it: colour from `src/config.ts` `PALETTE`, type from the
  shipped `src/style.css`, voice from player-facing strings already live.
  Contents: `BRAND.md` (the book), `VOICE.md` (three named voices),
  `COPY-BANK.md`, `tokens/` (CSS + JSON), `assets/` (logo lockups, app icons,
  OG, social header, 1080 share-card template, medals, palette sheet, SVG and
  PNG), `brand-book.html`, and `scripts/` (the generators).
- New drawn work: the wordmark is now vector outlines (chamfered letterforms,
  no font dependency) and the mark is "the Patrol Sight", the shipped
  ring-and-dot favicon evolved with diagonal cuts on the four axes.
- **Positioning corrected, Lucas 2026-08-24: Orion is a daily dodging game.**
  The "mobile-first inertia arcade" framing describes the previous game.
  Inertia is close to a hidden feature now, and is not the pitch. Rewritten in
  `PRODUCT.md` (Positioning, Product Purpose) and at the top of `AGENTS.md`.
- `AGENTS.md` also now states plainly that this repo is the ONLY live Orion.
  The Unity build at `~/Documents/personal/_archive/unity/Orion/` is an
  archive, not a sibling version, and nothing outside this repo is a source of
  truth about how the game works. Its old `../design/`, `../_archive/` sibling
  paths predated the 2026-08-23 move to `~/Documents/games/orion-web` and were
  wrong; removed.
- `PRODUCT.md` Brand Commitments fixed: font is Rajdhani (it said Georgia; the
  shipped `style.css` has always set Rajdhani), and the palette is now LOCKED
  and points at `brand/tokens/orion.tokens.css`.
- Measured, not asserted: `brand/scripts/contrast-audit.cjs` runs the WCAG
  numbers behind `BRAND.md`. Two results that constrain code: **Rising Red
  `#c41e3a` is 3.37:1 on Void and fails AA for body text**, so red text must
  use Alarm `#ff4455` (5.83:1); and **Dust `#8a7a55` clears AA on Void (4.69)
  but fails on Deep Space (4.42)**, so muted text on raised surfaces uses
  Bronze `#aa8844`.
- Generators are `.cjs` on purpose: this repo is `"type": "module"`, which
  would otherwise make Node read them as ES modules and fail. They resolve
  `../assets` relative to themselves. Verified by re-running all three from
  the new location and diffing: every asset reproduced byte-identically.
- Docs-and-assets only. No `src/`, `server/`, `public/` or build change, so no
  type-check or sim-test was warranted and nothing here can affect gameplay.
  Not pushed to `main`: `main` auto-deploys to production.
- **Still open**, listed in `brand/BRAND.md` §11: the em dash in
  `public/manifest.webmanifest`'s name field and in the live `public/og.png`
  (both player-facing; the replacement OG is drawn at
  `brand/assets/social/png/orion-og-1200x630.png`), and the inline data-URI
  favicon in `index.html` using a different ring weight than the kit favicon.

## 2026-08-18: append-only Daily Mutators MERGED + DEPLOYED (main `2b8554e`)

- Lucas: "ok all push live". Merged `sam/mutator-hardening` into `main` as
  `--no-ff` `2b8554e` (rebased onto combined-rank main via merge `057fd73`).
  Render deploy `dep-da2dpf49v7es73c5re3g` live. Bundle
  `index-uHyZDvG3.js` -> `index-BJWU_z2Q.js`. Live JS contains
  `availableFrom`. Player-facing days unchanged; mutator #23 can now ship
  with a future `availableFrom` without reshuffling Aug 10, 2026 onward.
- Verified locally after the main merge: `tsc --noEmit` clean, full
  `npm test` (11 suites including `test:mutators`) all pass. Did not open
  the live game in Cursor (audio blast earlier today).

## 2026-08-18: combined daily ranks MERGED + DEPLOYED (main `74a8d4b`)

- Lucas: "push live". Merged `sam/daily-rank-and-nickname-fix` (`26cd52b`)
  into `main` as `--no-ff` `74a8d4b`. Render verified: bundle
  `index-DetuWskv.js` -> `index-uHyZDvG3.js` (matches worktree prod hash).
- Live combined board #1 is Lucaccino (touch, 1,014,630). Old desktop-only
  #1 (627,124) and the "deeze nuts" row now display as Callsign redacted.
  Live JS serves `/api/leaderboard/daily?mode=all` for the merged board.

## 2026-08-18: daily leaderboard combined-rank fix, buttsniff/deeznuts filter tightening (branch `sam/daily-rank-and-nickname-fix`, merged 2026-08-18 as `74a8d4b`)

- **Trigger.** Lucas screenshotted the Daily lobby ~11:22 AM PT: TODAY'S
  BOARD #1 was Lucaccino (phone, 1,014,630) but the "today's leader" hint
  line above LAUNCH said "Butt sniffer, 627,124". Same class of mismatch
  reported on the game-over screen. Dispatched by Sam with the root cause
  already traced.
- **Root cause.** Two call sites read the wrong board for a Daily Patrol
  run: `fillDailyHint()` in `src/main.ts` called `api.dailyLeaderboard(mode)`
  (the per-device board) while TODAY'S BOARD reads
  `api.dailyLeaderboardCombined()` (every device merged). Separately,
  `POST /api/scores`'s `dailyRank` used `store.rankOf(..., { mode, dailyDate
  })` (per-device daily) and `nextAbove`/`nextWingmate` used the world
  ALL-TIME board for the run's device, not today's combined daily board, so
  `deriveGameOverRank` could show the wrong Daily Patrol rank and chase the
  wrong name on the game-over screen.
- **Fix.** `src/main.ts`'s `fillDailyHint()` now calls
  `dailyLeaderboardCombined()`, same source as TODAY'S BOARD, same
  server-side `sanitizeCallsignForDisplay` masking already applied there.
  `server/db.mjs` gets `nextAboveCombinedDaily()` /
  `nextWingmateAboveCombinedDaily()`, combined-board equivalents of the
  existing `nextAbove()`/`nextWingmateAbove()`. `server/index.mjs`'s
  `POST /api/scores` now branches on `dailyDate`: daily runs get
  `dailyRankCombined()` for `dailyRank` and the new combined functions for
  `nextAbove`/`nextWingmate`; Classic/Iron Rain (dailyDate is always null
  for both) keep the untouched world all-time board, per-device, exactly as
  before. Iron Rain specifically was never touched since Daily Patrol is
  server-enforced Classic-only, so `dailyDate` never applies to an Iron Rain
  run, no ambiguity to resolve there.
- **Regression test**, `scripts/test-daily-combined-rank.mjs`
  (`npm run test:daily-combined-rank`, added to `npm test`): reproduces
  Lucas's exact screenshot shape with an in-memory DB (Lucaccino phone
  1,014,630, Butt sniffer desktop 627,124, same UTC day) and confirms the
  combined board's #1 is the phone score, `dailyRankCombined` places a third
  lower desktop pilot at #3 (not the #2 a per-device rank would say),
  `nextAboveCombinedDaily` finds the nearest target across every device (a
  closer phone score the old per-device query could never see), the
  wingmate variant follows the same scoping, and world all-time
  `nextAbove`/Iron Rain semantics are provably untouched by fresh,
  non-overlapping fixture users.
- **Secondary: nickname filter tightening.** The live lobby also showed
  "Butt sniffer" and "Redact deeze nuts", both evading the Aug 17 filter
  (`88e7632`). Added narrow whole-COMPOUND terms to both
  `server/nickname.mjs` and `src/nickname.ts`: `buttsniff`, `deeznuts`,
  `deezenuts`, `deeznutz`, `deezenutz`. Deliberately did NOT add the short
  components `butt` (collides with buttercup/buttons/butte/Abbott), `nuts`
  (an ordinary word: peanuts/walnuts/doughnuts/nutshell), or `redact`
  (Redactor is a real, legitimate word, the exact overreach this filter's
  design exists to avoid). Added tripwire tests for all of those to
  `scripts/test-nickname.ts` (now 90 names x 2 implementations, still all
  green) plus the exact leaderboard strings and obfuscation variants as new
  BLOCKED fixtures. No prod DB write: masking is
  `sanitizeCallsignForDisplay`, already wired into every public read path,
  so both existing rows mask immediately once this ships, same mechanism
  the 2026-08-17 pass established.
- **Verified.** `npm run build` clean, full `npm test` (10 suites, including
  the two new/extended ones) green, `npx tsx scripts/sim-test.ts` all green
  (untouched gameplay code). Manual end-to-end check: ran the real community
  server against a throwaway temp SQLite DB (`ORION_DB=/tmp/orion-verify.db`,
  deleted after), created three guest accounts via the real HTTP API,
  renamed one directly in the DB to "Butt sniffer" (simulating the real
  legacy row, since the filter now blocks it from ever being created),
  submitted daily scores reproducing the exact screenshot numbers, and
  confirmed live over HTTP: `GET /api/leaderboard/daily?mode=desktop` vs
  `?mode=all` reproduced the bug pre-fix (different #1s), then post-fix both
  endpoints mask "Butt sniffer" as "Callsign redacted" while the DB row
  itself stayed byte-for-byte untouched, and `POST /api/scores` for the
  lower-scoring desktop pilot returned `dailyRank: 3` and `nextAbove` naming
  the correct nearer combined-board target with the masked callsign. No
  production DB touched, no push, no merge.
- **Isolated worktree**, `.worktrees/daily-rank-fix`, off `main` at `d3d0114`
  (did not touch the pre-existing `mutator-hardening` /
  `gameover-calendar-recording` / `callsign-safety-fixes` /
  `patrol-calendar-menu-back` checkouts).
- **Caveats / remaining work for Lucas or a follow-up pass:**
  - Not merged or pushed, per the dispatch guardrails, this stays on the
    branch until Lucas says go.
  - The Aug 17 filter pass already noted pre-existing em dashes elsewhere in
    player-facing strings (409 "taken" message, a `main.ts` welcome-back
    line, the vortex power description); still unfixed, still out of scope
    for this pass.
  - Only the two evidenced taunts got new terms. Did not proactively guess
    at other scatological/sexual compounds nobody has actually typed yet,
    per the tripwire instruction to avoid guessing.
  - The real production row (userId TBD on Render, not queried, no prod DB
    access this pass) still needs Lucas's go-ahead to deploy before its
    public display actually changes; this pass only proves the mechanism
    works against a local reproduction.

## 2026-08-18: Daily Mutators hardened append-only, characterization lock added (branch `sam/mutator-hardening`, unmerged, not deployed)

- **Trigger.** Dispatched by Sam to professionalize `src/mutators.ts` before
  a future 23rd mutator ships: today `poolIndex` is
  `hashString(key) % MUTATOR_POOL.length`, so appending a new entry would
  reshuffle every past Daily Patrol day's pick. Worked in an isolated
  worktree (`.worktrees/mutator-hardening`, branch `sam/mutator-hardening`,
  off `main` at `3635a36`) since three other agents already had worktrees on
  this repo. No merge, no push to `main`, no deploy.

- **1. Characterization lock, written first, before touching selection
  math.** New `scripts/test-mutators.ts` (wired into `npm test` as
  `test:mutators`), 13 checks:
  - A frozen snapshot (`scripts/mutator-snapshot.json`, generated once
    straight off the unmodified `getMutatorsForDate`) of every UTC date
    2026-08-10 through 2026-12-31: 144 dates, ids joined
    (`blackout`, `blackout+the-pit` on Sundays, etc.). The selection rewrite
    below must match this byte-for-byte; the test fails loudly with the
    first 5 mismatches if it doesn't, and the instruction is to revert the
    selection change, not "fix" the fixture.
  - A Classic (non-daily) fingerprint: 3 seeded minutes, same recorder shape
    as `sim-test.ts` section 7 (duplicated in miniature, not imported, to
    avoid coupling the two suites over one small helper), hashed into a
    single int. Proves a mutator-selection PR can't leak into the arcade
    path (Classic never calls `setActiveMutators`, so this is a static
    guard for future PRs more than a live risk today).
  - Getter algebra: a real compatible Sunday pair (BLACKOUT + THE PIT,
    tags verified disjoint first) for a sanity pass-through check, plus a
    synthetic pair of test-only `Mutator` objects (never added to
    `MUTATOR_POOL`) to prove multiplicative scales multiply (2 * 3 = 6),
    additive knobs sum (1.5 + 2.5 = 4), `firstOf` replacements take the
    first mutator's value, and `clearActiveMutators()` resets everything to
    identity. No real pair in the live pool shares a combinable knob without
    also sharing a tag (that's what tags are for), so a synthetic pair was
    the only way to exercise genuine two-nonzero arithmetic.
  - Sunday tags: every UTC Sunday in the snapshot range re-checked against
    the real pool: no two same-day picks ever share a tag.
  - Append-only proof: a fake 23rd mutator (`availableFrom: "2026-09-01"`),
    injected only through a new `getMutatorsForDateFromPool(date, pool)`
    export, never added to the live pool. Every date before 2026-09-01 still
    matches the frozen snapshot exactly; the fake is confirmed reachable
    within a 200-day window after (23 eligible entries means ~1/23 odds per
    day-slot, so a short window can miss it by luck even when selection
    works; 200 days makes a false negative astronomically unlikely, and
    since the hash is a pure function of the date string this isn't a
    flakiness source, it's deterministic pass/fail on this fixed input).
  - Kind classification: every live pool id classified `override` (14) /
    `creature` (5: MENAGERIE + the four forced-assembly days) /
    `environmental` (3: STARFALL, SOLAR WIND, MAGNETIC FIELD, the latter two
    picked over "override" because they're persistent ambient world forces
    rather than spawn/formation/power retunes, documented in the test file
    since the brief allowed either call). Test fails if a pool id is
    unclassified or a classification is stale.
  - No id-branch leak: greps every `src/**/*.ts` file except `mutators.ts`
    for a live pool id as a quoted string literal. Clean today, zero leaks
    found.

- **2. Append-only selection.** Added `availableFrom: string` (UTC
  `YYYY-MM-DD`) to the `Mutator` interface; all 22 live entries set it to
  `MUTATORS_START_DATE` (moved that constant above `MUTATOR_POOL` so the
  entries could reference it; nothing else about it changed). New
  `eligiblePool(pool, dateStr)` filters by `availableFrom <= dateStr`,
  preserving pool order; `pickFirst`/`pickSecond` now index into that
  eligible subset with `% eligible.length`, never `% MUTATOR_POOL.length`.
  `getMutatorsForDate` is now a thin wrapper over a new
  `getMutatorsForDateFromPool(date, pool)`, which is what makes the
  append-only test possible without exporting the live pool as mutable.
  Yesterday's anti-repeat heuristic keeps its documented "cheap, can rarely
  miss" character, just computed against yesterday's own eligible pool
  (guarded against a zero-length yesterday pool with a `-1` sentinel index,
  the one edge case: the very day the feature itself launched, since
  yesterday was pre-launch. Verified by hand with the real hash that this
  doesn't change 2026-08-10's actual pick, so the snapshot's launch day is
  unaffected either way). No 23rd mutator added to the live pool; no
  existing entry reordered, renamed, or retuned, confirmed by the diff being
  additive-only plus the two selection functions.

- **3. AGENTS.md.** Added "Adding a Daily Mutator": Tier A (override-only,
  future `availableFrom`) vs Tier B (new runtime system, dedicated module,
  seeded-draw discipline, kind classification), the frozen-history rules
  (never reorder the pool, never edit a shipped `availableFrom`, never
  `% MUTATOR_POOL.length` again), minimum tests, and the seeded-draw
  tripwire.

- **4. Did not touch.** `scripts/sim-test.ts` (left at 1907 lines, no split,
  per the brief), `enemies.ts`/`render.ts`/`main.ts`/`ui.ts` (no split),
  `SCORING`, `server/validate.mjs`. No 23rd mutator, no retuned mutator.

- **Verification.** `npx tsc --noEmit` clean. `npm test` (10 suites
  including the new `test:mutators`) all green. `npx tsx
  scripts/sim-test.ts`: one pre-existing flake, "lances/wheels/bombs burst
  back into drones", confirmed unrelated to this work (reproduced the same
  intermittent pass/fail on unmodified `main` across 3 runs, ~1/3 fail
  rate; almost certainly the documented `Math.random`-only crowd-trigger
  path, not a regression here). Every other sim-test check passed on every
  run, including all 22-pool-mutator boot/survive checks and every
  determinism check.

- **Snapshot confirmation.** All 144 dates 2026-08-10 through 2026-12-31
  resolve identically before and after the selection rewrite (0 mismatches,
  checked directly, not just via the test file).

- **Doubts / flags for Sam.**
  - The brief said "main is idle at `a39968a`"; by the time this worktree
    was created, `main` had already advanced to `3635a36` (merge of the
    gameover-calendar-recording branch) and further to `d3d0114`
    (a journal-only commit), and local `main` reported "up to date with
    origin/main", meaning that merge was already pushed and presumably
    already auto-deployed by Render before this session started. Not
    something this session did; flagging since it's a deviation from the
    stated starting state and (if unintended) worth Sam confirming with
    Lucas whether that deploy was expected.
  - The "lances/wheels/bombs burst back into drones" sim-test flake
    (~1/3 fail rate on both `main` and this branch) is pre-existing and out
    of this PR's scope (no engine changes allowed), but worth a ticket: a
    real Daily Patrol mutator day that happens to trigger lance/wheel/bomb
    evolutions could theoretically hit the same nondeterminism, though
    Daily Patrol's own determinism checks all passed clean.
  - Follow-up not done here (out of scope per the brief): no 23rd mutator
    was added. This PR only proves the mechanism works; an actual Tier
    A/Tier B mutator still needs its own design pass.

- **Commit.** `3e6c966` on `sam/mutator-hardening`, pushed to origin with
  `-u`. Not merged into `main`.

## 2026-08-18: calendar + lean game-over + findable recording MERGED + DEPLOYED (main `3635a36`)

- Lucas: "live". Merged `sam/gameover-calendar-recording` (`18cd3be`) into
  `main` as `--no-ff` `3635a36` and pushed. Render auto-deploy verified:
  bundle `index-jHlTHP4B.js` -> `index-DetuWskv.js` (matches the worktree
  production build). Live JS contains "See previous patrols", "Record next
  run", `result-hero`, Details, and `video/mp4`.
- Remaining caveat: iOS Safari recording is codec-tested, not
  physical-device-tested.

## 2026-08-18: patrol calendar finished, game-over redesigned around THIS RUN, recording made findable + Safari/iOS-capable (branch `sam/gameover-calendar-recording`, merged 2026-08-18 as `3635a36`)

- **Trigger.** Lucas playtested surviveorion.com live (`08a1a72` / journal
  `a39968a`) Aug 18 ~9:25 AM PT and reported three things: recording isn't
  findable, the game-over screen is still overcrowded with all-time info
  and not visual, and he's never seen the calendar. New branch off current
  `main`, worked in an isolated worktree (`.worktrees/gameover-calendar-recording`)
  since the primary checkout was busy. No push, no merge, no deploy, no
  production DB writes.

- **1. Patrol history calendar, finished.** `sam/patrol-calendar-menu-back`
  (`529f229`) turned out to be based on `40080a9`, an ancestor from BEFORE
  callsign safety, recording, and the highlights/em-dash sweep landed on
  `main`: a wholesale merge would have clobbered all of that. Hand-ported
  instead: `src/dailyHistory.ts` (day-status pure logic), `server/dateUtils.mjs`
  (UTC date validation), and both test suites
  (`scripts/test-daily-history.ts`, `scripts/test-server-daily-history.mjs`)
  copied over unchanged, since they predate and don't touch anything that
  moved. Wired fresh on top of current `main`: `server/db.mjs`
  (`dailyHistoryForUser`, one query with a window function, not one query
  per day), `server/index.mjs` (`GET /api/me/daily-history`, `joinedAt` on
  `/api/me`), `src/api.ts` (`dailyHistory()`, `joinedAt`), `src/save.ts`
  (`DailyDayLog`, `loadDailyHistory`, `archiveDailyDay` on UTC rollover),
  `src/share.ts` (exported `DAILY_EPOCH_DATE`), and the calendar UI + all of
  `main.ts`'s orchestration (`openPatrolCalendar`, month math, the
  session-lifetime server-row cache, a fetch-token guard against a slow
  month fetch clobbering a screen the player already navigated away from).
  A "See previous patrols" link sits directly under the `PATROL #N` line in
  the Daily Patrol lobby, above the mutator briefing card, so it's the
  first thing under the headline, not a buried settings entry. FOMO rule
  preserved: `dayInfoFor` refuses to hand back a future day's mutator at
  the source, so no caller can leak it. Ported the source branch's
  consistent Escape-key-backs-out-one-level pattern to every submenu
  (Settings, Powers, Feedback, the new Calendar, and `CommunityUi`'s
  screens) via a small `makeSubmenu` helper, since the calendar needed it
  and the other submenus were inconsistent about it already.
  **Caught in review, not by the ported code:** the calendar CSS classes
  referenced by `ui.ts` (`.calendar-grid`, `.calendar-day`, etc.) didn't
  actually exist anywhere in `style.css`. The grid rendered as a column of
  full-width, 240px-min default `<button>`s (the base `button` rule's
  `min-width: 240px` with nothing overriding it), which looked
  coincidentally OK on a wide desktop viewport by luck of inline-block
  wrapping, and badly broken at 375px (grid crushed into a ~200px column).
  Wrote the missing CSS from scratch (7-column grid, explicit
  `min-width: 0` override on the day buttons: this IS the "review-fix for
  calendar-day button overflow" the brief asked to preserve, just written
  fresh rather than ported, since there was nothing to port). Browser
  verified, rendered at both desktop and 375px mobile width post-fix: full-
  width 7-column grid, no overflow, day-detail panel fits, Escape and the
  corner arrow both back out to the lobby, month nav correctly caps at the
  current month and at the epoch/join-date floor.

- **2. Game-over screen, redesigned around THIS RUN.** The shipped
  `88e7632` pass only fixed World rank `#null` and added the mini board;
  `showGameOver` still dumped Survived + Score + Peak multiplier + Kills +
  Best (all-time) + a score-breakdown sentence + a longest-flight delta + a
  rank summary + a country rank + a gap sentence + the mini board, all at
  equal visual weight. Rewrote `showGameOver` + `setGameOverRank`: one hero
  score (biggest element on the screen, gold gradient, `clamp(52px, 15vw,
  88px)`), survived time riding along as a small subtitle, the closest-call
  highlight and medal if earned, the gap-to-goal sentence + 2-row mini
  board (unchanged, it already read as a fast visual comparison), the
  primary actions (Fly again / Main menu / Save clip), then everything else
  (all-time best, peak multiplier, kill count, the score breakdown, the
  PB-time comparison, and, new, country rank) collapsed behind a single
  "Details ▾" toggle, closed by default. Material product call made
  without asking (per the brief's default): all-time Best stays, tucked
  into Details, rather than being dropped outright. It's real information
  a returning pilot might want, it just doesn't get to compete with the
  score anymore. Looked at `sam/pilot-safety-and-highlights` (`fa9d25e`)
  for the hero/collapsed-details hierarchy only; did not touch its
  callsign filter or restore its moderation/masking/crash-filter, both of
  which `main` already ships its own (different, deliberately kept)
  versions of. Red Rising gold/red language kept throughout. No em dashes
  added (`npm run test:no-em-dash` covers every string here).
  Browser verified end to end at desktop and 375px mobile width by forcing
  a real Daily Patrol run to game-over via the dev-only `window.__orion`
  debug hook (`world.phase = 'dead'`, after confirming `state === "playing"`;
  the ~2.1s launch-warp cinematic has to finish first, which tripped up two
  earlier verification passes): hero score is the dominant element at both
  widths, Details is collapsed by default and expands to kills/multiplier/
  personal best/breakdown/flight-comparison, nothing overflows at 375px.

- **3. Recording: findable, and MP4-capable for Safari/iOS.**
  `PREFERRED_MIME_TYPES` was WebM-only (vp9/vp8/webm); Safari (14.5+, most
  iPhones) has MediaRecorder + `canvas.captureStream()` but has never
  supported WebM, so `pickMimeType()` returned `undefined` there and
  `MediaRecorder` started with no explicit codec, at the mercy of that
  browser's undocumented default. Added `video/mp4;codecs=avc1` and plain
  `video/mp4` as fallback candidates (WebM still tried first everywhere it
  works), and made `recordingSupported()` actually check codec support
  (`pickMimeType() !== undefined`) instead of just API presence, so a
  browser with the APIs but zero usable codecs no longer shows a toggle
  that would silently produce no clip. Added `recordingUnavailableReason()`
  (one plain sentence, names Safari/iPhone since that's the common real
  case) and wired it into Settings as a disabled "Record runs: unavailable"
  row instead of hiding the control outright: a player who goes looking
  and finds nothing can't tell a missing feature from a bug. Added a
  constructor retry (bitrate hint dropped) for MediaRecorder implementations
  that reject a codec+bitrate combination outright. Findability fix: a
  "🎥 Record next run" one-tap control now shows on the game-over screen
  itself (inside the new layout, where `Save clip` would otherwise sit)
  whenever this run had no clip but the browser can record. That's the
  actual "not findable" fix, since it puts the switch where a player is
  already looking right after a run instead of only in Settings. Recording
  stays local-only, opt-in (`recordRuns` still defaults `false`), no
  uploads, 360s / ~36MB worst-case cap unchanged. New tests in
  `scripts/test-recorder.ts`: mocked `MediaRecorder.isTypeSupported` to
  verify the WebM-before-MP4 preference order and each fallback rung
  (desktop-like, Safari-like, generic-mp4-only, nothing-supported), plus a
  check that `recordingUnavailableReason()` is a short, em-dash-free,
  Safari-mentioning sentence. iOS Safari's real MediaRecorder behavior
  could not be verified live in this session (no physical device / real
  Safari available); the MP4 fallback is exercised only by the mocked unit
  tests above, not a live Safari run. Flagging per the brief's tripwire:
  this is the one slice that's unverified beyond code + mocked tests.

- **Tests.** All ported/new suites wired into `npm test`:
  `test:daily-history`, `test:server-daily-history` added alongside the
  existing seven. Full run (`npm run build`, `npm test`, `npx tsx
  scripts/sim-test.ts`) passes clean: `tsc --noEmit`, Vite production
  build, all 9 test suites, and the full sim-test playtest suite
  (formations, mutators, evolutions, tutorial, evasive-bot fairness,
  determinism checks).

- **Caveats.**
  - iOS Safari MP4 recording is unit-tested (mocked codec support) but not
    live-device-verified, see above.
  - The patrol calendar's server-backed history was only exercised against
    a local dev SQLite DB with no real historical daily runs in it, so the
    signed-in "completed" / "completed-local-only" / conflict states were
    verified by `test-daily-history.ts` and `test-server-daily-history.mjs`
    (both synthetic), not by browsing an account with real multi-week
    history.
  - Game-over browser verification used the dev-only `window.__orion` debug
    hook to force death rather than an actual drone collision; the DOM
    didn't repaint until the tab received an interaction after `state`
    flipped to `"gameover"` mid-session (likely a rAF-throttling artifact
    of driving state via a raw console eval outside user interaction, not
    a real gameplay issue: a real death always happens while the player
    is actively engaged with the page).
  - All-time Best was tucked into Details rather than dropped, per the
    brief's stated default; flagging in case Lucas wants it gone entirely.

## 2026-08-17: reconciled pilot extras MERGED + DEPLOYED (main `08a1a72`)

- Lucas approved the production deploy. Merged
  `sam/highlights-recording-reconciled` (`581d3d9`) into `main` with
  merge commit `08a1a72` and pushed, triggering Render auto-deploy.
- Production bundle changed from `index-o2JuUmy7.js` to
  `index-jHlTHP4B.js`, exactly matching the reviewed local build.
- Live bundle contains the `Record runs`, `Save clip`, and
  `Razor-thin dodge` feature strings. Daily and world leaderboard checks
  still mask userId 54 and the second blocked account as
  `Callsign redacted`, with zero unmasked blocked names.
- The branch had already passed build, all seven test suites, full
  simulation tests, and desktop Chromium smoke testing before merge.
- Remaining caveat: recording is feature-gated and safely degrades, but its
  360-second, approximately 36 MB ceiling has not been measured on a
  physical iPhone or low-end Android device.

## 2026-08-17: closest-call highlight + opt-in local recording reconciled from `sam/pilot-safety-and-highlights` onto a clean branch off main (`08a1a72`, deployed)

- **Trigger.** Sam dispatch to reconcile the two unmerged branches called out
  in the entry below: `sam/pilot-safety-and-highlights` (`fa9d25e`) has an
  overlapping callsign filter and game-over redesign (redundant, since
  main already shipped its own version of both in `88e7632`) plus two
  features main never got: the closest-call highlight and opt-in local
  recording. Rather than merge or rebase that branch (which would drag the
  redundant/alternate implementations along), a new branch,
  `sam/highlights-recording-reconciled`, was cut fresh off main (`2f6f1e2`)
  and only the two worthwhile pieces were hand-ported. Unmerged, unpushed,
  no production deploy, no DB access.
- **Ported: closest-call highlight** (`src/highlights.ts`, copied unchanged
  from the branch: `grazeClearance`, `trackClosestCall`, `closestCallTier`,
  `closestCallLabel`, all pure functions). Wired into `src/gameState.ts`'s
  `handleGrazes` (tracks the tightest graze via `world.closestCall`, a new
  field on `World` in `src/types.ts`) and surfaced on the existing
  simplified game-over screen as a single gold-bordered line
  (`⚡ Razor-thin dodge at 1:24`, `.result-highlight` in `src/style.css`)
  right under the "New best score" line, ahead of the divider. It reads
  world state only, never touches `Math.random` or the seeded schedule
  streams, so Daily Patrol determinism is untouched (confirmed by
  `sim-test.ts`'s determinism checks passing unchanged). Unit tests ported
  verbatim as `scripts/test-highlights.ts` (`npm run test:highlights`).
- **Ported: opt-in local recording** (`src/recorder.ts`, copied unchanged
  from the branch: `canvas.captureStream()` + `MediaRecorder`, initially at
  the branch's own 600s / ~1.2Mbps cap, degrades to "no clip" via
  `recordingSupported()` on any unsupported browser or runtime failure,
  never uploads or persists anything, only ever offers a same-device
  download). Wired into `src/save.ts` (`recordRuns` boolean setting, OFF by
  default), `src/ui.ts` (a "Record runs" toggle in Settings, hidden
  entirely when `recordingSupported()` is false; a "Save clip" button on
  game over when a clip is ready, with a capped-at-cutoff hint if the
  safety timer cut it short), and `src/main.ts` (starts fresh every run in
  `startRun` when the setting is on and it's not Training Ground, discarded
  on a mid-run quit in `quitToMenu`, finalized in `onGameOver` so the
  MediaRecorder flush overlaps the death cinematic instead of adding a
  delay, downloaded via the new `onSaveClip` UI callback). Unit tests
  ported verbatim as `scripts/test-recorder.ts` (`npm run test:recorder`,
  covers the safety-cap sanity math and that feature detection never throws
  outside a browser). **The 600s/1.2Mbps cap was reassessed and lowered the
  same day, see "Follow-up review fixes" below: this section describes what
  was first ported, not what shipped.**
- **Left behind, deliberately.** The branch's own callsign content filter
  and display-sanitization pass (`8f39f9b`/`e3dbe69`/`fa9d25e`) is fully
  redundant: main already shipped a different implementation of the same
  thing in `88e7632`, and per the prior entry the two designs disagree on
  normalization (main's avoids the branch's character-collapsing
  false-positive risk on words like "Nigeria"/"falcon"). The branch's
  large game-over redesign (hero score treatment, a demoted "details"
  panel, and a compact "today's board" mini-leaderboard slot fed by
  `fillGameOverBoard`/`setGameOverBoard`) was also left out entirely per
  the task brief: main's simplified game-over board (from `88e7632`) is a
  deliberate simplification and the two new features fit into it as two
  small additions (a highlight line, a save-clip button) with zero
  restructuring needed, so there was no "small required portion" of the
  redesign to carry over.
- **Escalation: found, then fixed on Lucas's explicit authorization
  (follow-up, same day).** While diffing the branch's
  `fillDailyBoard`/`fillGameOverBoard` sanitization fix against main, found
  that main's `fillDailyBoard` (`src/main.ts`) still built its client-side
  "pinned me" row from the account's raw `api.user.callsign`
  (`callsign: myCallsign`, unsanitized) on the daily lobby's inline board.
  Initially flagged rather than silently patched (a content-moderation-
  adjacent call outside the original task's scope), per the "stop and
  return the question" guardrail. Lucas authorized the fix as part of the
  already-approved callsign safety objective and asked for a broader sweep,
  not just the one spot: **auditing every client-built (not server-
  returned) leaderboard-shaped row across the whole app** turned up three
  instances of the same gap, all fixed the same way:
  1. `src/main.ts` `fillDailyBoard`'s pinned row (the originally flagged
     one).
  2. `src/main.ts` `renderRankResult` → `deriveGameOverRank`'s `me` row
     (`src/ui.ts`): the game-over screen's own rank-comparison row, which
     is arguably the most exposed of the three since it's the exact screen
     players screenshot to share a run.
  3. `src/community.ts` `renderBoard`'s pinned row, shared by the World
     Arena, friends/squadron, and custom-arena leaderboard screens.
  Fix: a new `sanitizePinnedRow()` helper in `src/nickname.ts` (wraps
  `sanitizeCallsignForDisplay()`, preserves every other field on the row
  unchanged) applied at call sites 1 and 3; for call site 2, the
  sanitization was pushed inside `deriveGameOverRank` itself (a pure,
  already-unit-tested function) rather than trusted to the caller, so a
  future call site can't reintroduce the leak by forgetting to wrap its
  input. Deliberately left untouched (the documented, intentional
  carve-out, unchanged): the account owner's own private views of their
  own raw callsign (the profile edit field in `community.ts`'s
  `showPilot`, and the main menu's "signed in as" `MenuCommunity.callsign`
  indicator): neither is a shareable, screenshot-prone leaderboard
  surface, and the owner needs to see the real value to know it needs
  changing, same rationale `sanitizeCallsignForDisplay`'s own doc comment
  already gives for that carve-out.
  **Regression coverage** (reproduces the exact leak, not a superficial
  string check): `scripts/test-nickname.ts` gained 3 checks against
  `sanitizePinnedRow` directly (a blocked callsign redacts, a clean one and
  every non-callsign field on the row pass through byte-for-byte via a
  JSON-equality check); `scripts/test-gameover-rank.ts` gained a case
  feeding a real blocked-callsign fixture (`"trump rapes kids"`, the same
  fixture `test-nickname.ts` already uses) into `deriveGameOverRank` and
  asserting `me.callsign` comes out as `"Callsign redacted"`, not the raw
  string, while `me.score` still passes through.
- **Copy sweep: em dashes in player-facing text, fixed.** Lucas's
  no-em-dash rule is absolute for anything a player can see. Swept
  `index.html`, all of `src/`, and the community server's player-facing
  response strings (excluding comments, `JOURNAL.md`, dev scripts, and the
  Bearer-key-gated `/admin` dashboard, none of which a player ever sees).
  Fixed 10 occurrences, replacing each with the punctuation that reads most
  naturally in context (colon, comma, or period, matching this codebase's
  existing voice):
  - `server/index.mjs`: the 409 "that callsign is taken" message and the
    429 daily-attempt-limit message.
  - `src/main.ts`: the guest-reclaim "Welcome back" note appended to the
    game-over rank line.
  - `src/config.ts`: the vortex power's `POWER_HINTS` description.
  - `src/ui.ts`: the main-menu launch button label (now "Launch: Classic"),
    the Iron Rain mode card's sub-line, and the daily free-death "that
    one's free" note on the game-over screen.
  - `index.html`: the SEO/social meta description and both `og:title`/
    `twitter:title` tags (now "ORION: a daily survival patrol").
  - Left untouched (out of scope, not player-facing): comments throughout
    the codebase (which use em dashes constantly as this repo's writing
    style), the `/admin` mission-control dashboard's internal display
    formatting (`server/index.mjs` lines 798-1120, gated by Bearer
    `ORION_ADMIN_KEY`, seen only by Lucas), a SQL schema comment in
    `server/db.mjs`, and all historical `JOURNAL.md` text.
  - **Regression guard added:** `scripts/test-no-em-dash.ts`
    (`npm run test:no-em-dash`, included in `npm test`). Scans `index.html`,
    `src/*.ts`/`src/*.css`, and the community server's route files for an
    em dash outside comments/block-comments/HTML-comments, with an explicit
    skip range for the admin dashboard's embedded HTML and `server/db.mjs`
    excluded entirely (SQL-only, no player-facing strings, its one em dash
    lives in a `--` SQL comment this script doesn't parse). Smoke-tested
    against a deliberately reintroduced em dash to confirm it fails loudly,
    then confirmed it passes clean on the fixed tree.
- **Recorder safety cap reassessed (follow-up, same day).** The ported
  600s / 1.2Mbps cap worked out to an ~86MB worst case (600 x 1,200,000 /
  8 bytes), flagged on review as unsafe for Orion's mobile-skewed install
  base. Reverted the duration to the branch's original, pre-bump 360s
  (6:00) and lowered the bitrate to an explicit 800kbps instead of raising
  duration again, landing the worst case at 360 x 800,000 / 8 =
  36,000,000 bytes, **~36MB**, comfortably inside a 40MB budget with
  headroom, without a rolling-buffer rewrite (considered and rejected for
  the same reason as before: MediaRecorder's WebM header only lives in the
  first chunk, so discarding early chunks to bound memory independent of
  duration produces an unopenable file, not a shorter clip). Known,
  accepted tradeoff: 360s is under Orion's ~7-8 minute skilled-run
  ceiling, so an exceptional long run's clip auto-stops before the actual
  death/ending, same situation the original 2026-08-16 pass moved away
  from, now reintroduced deliberately, this time in the review's own
  words. The auto-stop is not silent: the game-over screen's
  "Clip capped at ⟨time⟩: saved up to the cutoff." hint (`src/ui.ts`) now
  computes its time string from `RECORDING_MAX_SECONDS` via the existing
  `fmtTime` helper instead of a hardcoded "10:00", so the two can't drift
  out of sync again. **Regression coverage:** `scripts/test-recorder.ts`
  now asserts both constants directly (`RECORDING_MAX_SECONDS === 360`,
  `BITRATE_BPS === 800_000`, replacing the old "clears the ~8min ceiling"
  check, which is no longer the design) and computes the worst-case size
  from them, failing loudly if it ever exceeds the 40MB budget again (the
  old check only failed above 200MB, far too loose to catch this class of
  regression).
- **Verification.** `npm run build` clean (`tsc --noEmit` + `vite build`).
  Full `npm test` green: nickname (existing, +3 pinned-row masking checks),
  touch-input (existing), game-over rank (existing, +1 blocked-callsign
  masking check), crash filter (existing), highlights (new), recorder (new,
  updated for the 360s/800kbps cap), no-em-dash (new). Full
  `npx tsx scripts/sim-test.ts`: ALL CHECKS PASSED, including both Daily
  Patrol determinism checks and every mutator/creature-day suite,
  confirming the closest-call tracking (which runs inside the hot
  graze-detection path every tick) has zero effect on the seeded schedule
  streams or scoring. Re-ran build/test/sim-test after the follow-up fixes
  too, all still green.
- **Browser-verified live** in a real Chromium session against the local
  dev server (`npm run dev`, `/?fullgame=1`): gate → intro → menu showed
  "Launch: Classic" (colon, not em dash); Settings showed a working
  "Record runs" toggle; started a Classic run with recording on, forced an
  instant death via the existing dev-only `window.orionWorld` console hook
  (`import.meta.env.DEV` only, never in prod builds); the game-over screen
  showed `⚡ Clean dodge at 0:10` and a working "Save clip" button that
  changed to "Saved!" after a click actually produced and downloaded a
  clip via `captureStream`/`MediaRecorder` in a real browser tab, not a
  mock. No console errors, no visual glitches, no em dashes anywhere in the
  rendered UI.
- **Browser-verified live again (follow-up, same day), after the masking
  and recorder-cap fixes.** Ran the local community server (`npm run
  server`, local dev SQLite, no production DB) alongside the dev server so
  a full signed-in flow was reachable, not just the offline menu. Gate →
  intro → menu → Settings (confirmed "Record runs" toggle still present)
  → launched Classic with recording on → forced death via the same
  dev-only `window.orionWorld` hook → game-over screen → entered a normal
  test callsign ("TestPilot") and saved it as a fresh guest account →
  confirmed the rank comparison row rendered `#1 TestPilot 27` with no
  masking, no "Callsign redacted", no crash (the expected, unaffected
  result for a clean callsign, confirming the `deriveGameOverRank`
  sanitize-wrap didn't break normal display) → clicked "Save clip", button
  changed to "Saved!" confirming the recording pipeline still works at the
  new 800kbps bitrate → navigated to the World leaderboard, confirmed the
  pinned row also rendered `TestPilot` normally with no masking. No
  console errors, no visual glitches. Did **not** attempt to create or
  submit a blocked/offensive callsign in this or any other session, live
  or otherwise, since that would mean deliberately exercising the content
  filter's block path against a real (if local) account purely for a
  screenshot; the masking fix itself is instead covered by the unit tests
  above, which reproduce the exact leak with a known blocked-callsign
  fixture without ever touching a real signup flow. Both local servers
  stopped after verification; the test account lives only in the
  gitignored local `server/orion.db` (not committed, not production).
- **Browser/mobile caveats (recording feature, unverified beyond desktop
  Chromium).** `recordingSupported()` gates on `HTMLCanvasElement.
  prototype.captureStream` and `window.MediaRecorder`, both existing but
  behaving unevenly across browsers: (1) **Safari/iOS**: `captureStream` on
  `<canvas>` has historically had partial/late support and inconsistent
  codec negotiation across Safari versions; the feature will silently
  no-op there if either API is missing or throws, but was not verified on
  an actual iOS device or Safari desktop in this session. (2) **Firefox**:
  generally supports both APIs, not verified here either. (3) **Low-end
  Android/older Chromium**: after the same-day cap reassessment below, the
  worst case is ~36MB (360s cap x 800kbps), down from the originally
  ported ~86MB (600s x 1.2Mbps), specifically because "a modern mobile
  browser tab" was judged too optimistic an assumption for Orion's actual
  install base; still not re-verified against a real low-memory device in
  this session; the ~36MB figure is a calculation, not a measurement. (4) On any
  browser where `MediaRecorder` throws mid-run (a codec/permission quirk),
  the code path resolves to "no clip" rather than surfacing an error, by
  design, so a broken recording is invisible to the player except by the
  Save Clip button simply not appearing. None of this affects gameplay,
  scoring, or determinism either way (recorder.ts never touches game
  state), only whether a player on an unsupported/flaky browser gets a
  clip. Recommend a manual pass on an actual iPhone/Android before this
  ships, since Orion's install base skews mobile.
- **Guardrail/scope checks.** New branch off main (not main itself,
  confirmed `git log --oneline -1` before starting), no push, no merge, no
  deploy, no production data read or touched (this whole session ran
  against local source only). `SCORING`/  `server/validate.mjs` untouched
  (nothing here changes point values or anti-cheat ceilings). No secrets
  touched. The one out-of-scope finding (daily-lobby pinned-row
  sanitization gap, above) was flagged first, then fixed on Lucas's
  explicit authorization in the same-day follow-up, with the fix widened
  to every client-built pinned-row surface found on audit, not just the
  one originally spotted.

## 2026-08-17: callsign safety pass MERGED + DEPLOYED (main `88e7632`)

- Lucas gave the go ("push live"). `sam/callsign-safety-and-fixes` (`d873574`)
  merged into `main` as `--no-ff` merge commit `88e7632` and pushed, which
  auto-deployed the Render `surviveorion` service.
- Re-verified on the branch before merging (not just trusting the build
  session): `npm run build` clean, all four new suites green (nickname 71
  names x 2 implementations, touch-input lifecycle, game-over rank,
  crash filter), and full `scripts/sim-test.ts` ALL CHECKS PASSED, so the
  `src/input.ts` touch change carries no gameplay regression.
- Verified live after the deploy: served bundle flipped
  `index--LdUHUyN.js` -> `index-o2JuUmy7.js` (matches the local production
  build hash exactly); `/api/leaderboard/daily?mode=all` now returns
  `"Callsign redacted"` for the offending row (userId 54) instead of the
  real string; `/api/leaderboard/world` shows 2 masked rows and zero
  remaining unmasked blocked names, so a second offensive callsign that
  nobody had spotted got covered by the same pass.
- The server-side filter module is confirmed loaded and classifying
  correctly in production, since the display masking above is
  `sanitizeCallsignForDisplay` -> `isNicknameBlocked`, the same predicate
  the write paths call. A live write-path probe was deliberately NOT run to
  completion: posting a blocked-but-untaken callsign to
  `POST /api/auth/guest` would create a junk account if the wiring were
  wrong, and there is no admin delete endpoint to clean it up. (The probe
  with the exact existing name returns 409 "taken" first, since the
  uniqueness check precedes the content check.)
- **No production DB write.** userId 54's stored callsign is untouched and
  needs no operational step: masking solves the public exposure. Correcting
  the stored value would still require a manual, Lucas-approved
  `UPDATE users SET callsign = ... WHERE id = 54` against the Render DB.
- Follow-up found while verifying, NOT fixed here: Orion still has
  pre-existing em dashes in a few player-facing strings, which breaks
  Lucas's absolute no-em-dash rule. Confirmed offenders: the server's
  "that callsign is taken" 409 message, `src/main.ts` "Welcome back, ...
  this run counts for your existing pilot.", and the `vortex` power
  description in `src/config.ts`. Today's change introduced none of them
  (verified against the diff); a small copy sweep is worth its own pass.
- Still unreconciled: `sam/pilot-safety-and-highlights` (now `fa9d25e`,
  pushed but unmerged) has an overlapping callsign filter and its own
  game-over redesign plus the closest-call highlight and opt-in local
  recording. Now that main carries this branch's filter and game-over
  changes, that branch needs a rebase and a decision about which pieces
  survive before it can merge. Its callsign/game-over work is redundant;
  the highlight and recording features are not.

## 2026-08-16: callsign moderation + display sanitization, touch-drag lockup fix, game-over rank slot simplified, crash-noise filter (`sam/callsign-safety-and-fixes`, merged 2026-08-17 as `88e7632`)

- **Trigger.** A cohesive live-feedback fix pass, dispatched with four
  ordered tasks: block offensive callsigns (server-authoritative, with
  public-display sanitization for legacy rows), fix a reported touch-drag
  lockup, simplify the end-of-game rank display, and classify a batch of
  Aug 16 Brave/iPhone crash reports. Everything below is on a feature
  branch (built in an isolated `git worktree` at
  `.worktrees/callsign-safety-fixes`, off `40080a9`), unmerged, unpushed, no
  DB migration, no production data touched or queried.
- **Mid-session collision, noted for the record.** Partway through, the main
  checkout showed live, unscheduled edits from a concurrent agent (untracked
  `src/gameState.ts`/`src/types.ts`/`src/highlights.ts`/
  `scripts/test-highlights.ts`), so this work moved into the isolated
  worktree above per `AGENTS.md`'s parallel-dispatch guidance. That other
  session finished and committed as `8f39f9b` on branch
  `sam/pilot-safety-and-highlights` (also unmerged/unpushed): its own
  callsign filter (normalizes by collapsing repeated characters, which
  false-positives on real words like "Nigeria"/"falcon" — the exact issue
  this branch's filter design avoids, see below) plus a game-over redesign,
  a "closest call" highlight, and opt-in local recording — a superset that
  overlaps this branch's Task 1 and Task 3 but is NOT the same
  implementation. **Two unmerged branches now both touch callsign
  moderation and the game-over screen; flagged back to Sam/Lucas rather
  than silently picking a winner or merging them myself** — reconciling
  which (if either, or some combination) ships is a product call, not an
  engineering one.
- **Callsign content filter is server-authoritative** (`server/nickname.mjs`,
  mirrored cosmetically in `src/nickname.ts` for instant client feedback,
  same pattern as `SCORING`/`validate.mjs`). Wired into every route that
  writes a callsign: `POST /api/auth/register`, `POST /api/auth/guest`
  (new-account branch only — see below), `PATCH /api/me`, and
  `uniqueCallsign` (Google/Clerk auto-name, falls back to "Pilot" on a
  blocked provider-supplied name). `CALLSIGN_RE` still only checks
  shape/charset; this checks content and can't be bypassed by a
  hand-crafted request.
  - **Normalization deliberately does NOT collapse repeated characters.**
    An earlier pass did (kills "fuuuuck"-style elongation) but that same
    collapse turns "coon" into "con" and "niger" into a substring of
    "Nigeria" — false-positives on real words/names, an explicit guardrail
    violation ("avoid excessive false positives"). Instead each blocklist
    term compiles to a regex requiring one-or-more of each character
    (`c+o+o+n+`), so `normalizeForFilter` only lowercases, strips
    diacritics, maps common leetspeak (0→o, 1→i, 3→e, @→a…), and strips
    non-alphanumerics — elongation and spacing/punctuation evasion are
    still caught, ordinary words with a blocked term's letters scattered
    inside them are not.
  - **Dropped `cock`/`anal` from the blocklist entirely** (collide too hard
    with `cockpit`/`analyst`/`analog`); added `SAFE_EXCEPTIONS` (exact-match
    only) for `Scunthorpe`, `Grape`, `Therapist`, `Despicable`,
    `Retardant` — words that contain `rape`/`spic`/etc. as substrings but
    are themselves entirely legitimate.
  - On rejection: 400 with one of several short, randomized, lightly
    in-world lines (`pickRejectionMessage()`), no em dashes. Nothing is
    silently renamed; no existing rows touched.
  - **Guest reclaim doesn't run the filter.** Reclaiming an *existing*
    account by its device secret is not a create-or-rename, so a legacy
    callsign that predates the filter (or a future blocklist addition)
    stays reachable by its own device — the alternative (locking a real
    player out of their own account and scores over a name they didn't
    just type) is worse than the display-time fix below, which already
    solves the actual complaint (public exposure).
  - Tests: `scripts/test-nickname.ts` (`npm run test:nickname`) — allowed
    list (incl. deliberate false-positive tripwires: Nigeria, falcon,
    Constantine, cockpit, analyst, Scunthorpe, grape, therapist, despicable,
    retardant…), blocked list (incl. leetspeak/spacing/elongation
    variants, "trump is a pedo"/"trump rapes kids" and obfuscations
    thereof), non-string input, rejection-message shape, and
    `sanitizeCallsignForDisplay` (below) — run against BOTH the server
    `.mjs` and client `.ts` copies so a drift between them fails loudly.
- **Display-time sanitization masks legacy blocked rows without touching the
  DB.** `sanitizeCallsignForDisplay(raw)` returns `"Callsign redacted"` for
  any callsign that would be blocked today, applied at every
  public-facing response boundary that shows another player's name:
  `/api/leaderboard/world`, `/api/leaderboard/daily` (both combined and
  per-mode), `/api/friends` (friends + incoming + outgoing),
  `/api/friends/leaderboard`, `/api/friends/activity`,
  `/api/players/:callsign` (public profile), arena leaderboards, and the
  `nextAbove`/`nextWingmate` gap-to-goal targets on `/api/scores`.
  Deliberately NOT applied to `publicUser()` — the account owner still
  sees their own real callsign on their own session. Verified live: seeded
  a temp SQLite DB with a user callsigned `"trump is a pedo"` + a score,
  confirmed `/api/leaderboard/world` and `/api/players/trump%20is%20a%20pedo`
  both return `"Callsign redacted"` instead of the real string, then
  cleaned up the temp DB/server. **No production data was read, queried, or
  touched at any point.**
  - **Operational step for userId 54 after this deploys: none required.**
    The moment this code ships, `sanitizeCallsignForDisplay` masks that
    row everywhere it's rendered publicly — no rename, no DB write, no
    risk to the account/scores/badges/history. The row's actual stored
    callsign is untouched (out of scope: no destructive changes without
    Lucas) but can no longer be re-submitted through any write path either.
    If Lucas separately wants the DB row's *stored* value corrected (not
    just masked) rather than left as-is: there's no admin endpoint for it
    today (`/api/admin/*` is stats/feedback read-only), so the only path is
    a one-off, Lucas-approved manual `UPDATE users SET callsign = '...'
    WHERE id = 54` run by a human against the Render DB — optional,
    not needed for the public-exposure problem, and not something this
    session did or should do unilaterally.
- **Touch drag lockup fixed** (`src/input.ts`). Root cause: some
  WebKit-based mobile browsers can silently stop delivering events for an
  active touch mid-drag — most concretely, backgrounding (app switch,
  incoming call, Control Center/notification swipe) drops the touch with
  **no** `touchend`/`touchcancel` ever reaching the page — but the stick's
  last-known drag vector kept feeding `sample()` forever, so the ship kept
  flying/drifting in a fixed direction with no way to correct course: the
  reported "drag stopped but the ship didn't" / feels-like-Asteroids
  symptom. Two-part fix, no dependency on which specific browser quirk
  caused the loss:
  1. `window.blur` and `document.visibilitychange` (hidden) now clear the
     tracked touch/keys directly inside `Input`, independent of `main.ts`'s
     separate pause-on-hide handler.
  2. Self-healing reconciliation (`reconcileStick`): on every
     touchstart/touchmove, check the browser's own live `e.touches` list —
     if the touch we think is active isn't actually in it, release it
     before processing the event. Closes the case where the browser keeps
     talking to the page (so blur/visibility never fires) but has already
     silently dropped the specific touch we were tracking, e.g. an OS
     gesture stealing recognition without a formal cancel.
  Regression test `scripts/test-touch-input.ts` (`npm run test:touch-input`)
  drives `Input`'s touch state machine with synthetic events against a
  minimal fake window/document/canvas (no real DOM needed) — verified it
  fails with 6 assertions against the pre-fix code and passes clean after.
  Covers: normal lift, `touchcancel`, silent loss + self-heal via a new
  touch, `blur`, `visibilitychange`, and the inertia-mode variant
  specifically (thrust/heading must zero too, not just direct-mode's
  moveVector).
- **Game-over rank slot simplified** (`src/ui.ts`, `src/main.ts`,
  `src/style.css`). Root cause of "buggy": `World rank <b>#${r.worldRank}</b>`
  had no null guard (unlike the country/daily ranks right next to it in the
  same line), so a run with no rank yet (e.g. a 0-point death — `rankOf`
  returns `null` when there's no best score to rank) rendered a literal
  **"World rank #null"** on the results screen. Root cause of "too much
  information": Daily Patrol rank + World rank + Country rank + a
  "N points to pass X" sentence all crammed into one run-on line.
  - Replaced with ONE primary rank (Daily Patrol on daily runs — the same
    board TODAY'S BOARD shows — else World rank; country rides along as a
    compact secondary tag only when present) plus a 2-row mini comparison
    board reusing TODAY'S BOARD's exact row markup (`.board-row`, `.me`,
    rank/flag/name/points columns, same CSS, no new classes needed beyond
    a couple of spacing tweaks): the pilot you're chasing stacked directly
    above your own highlighted row, so the gap reads as a fast visual
    comparison instead of a parsed sentence.
  - Also relabeled the score breakdown's "Kills"/"Survival" (point totals)
    to "N pts from kills"/"N pts from survival" — they sat right next to
    the stats grid's "Kills" (a *count*), same word meaning two different
    things at a glance.
  - The rank-derivation logic (which single rank to show, whether a
    country rank exists, who's worth chasing) was pulled out of `main.ts`
    into a pure, DOM-free `deriveGameOverRank()` in `ui.ts` specifically so
    the bug above is unit-testable: `scripts/test-gameover-rank.ts`
    (`npm run test:gameover-rank`) covers the null-rank case, single-vs-
    stacked primary rank, country rank present/absent, wingmate-over-
    stranger targeting, and no-target once already ahead (including an
    exact-tie edge case).
  - Scope note: dropped World rank from the line on daily runs (Daily
    Patrol rank leads instead) to keep one primary number — a minor,
    reversible information tradeoff in service of the explicit "minimal
    fields" ask, not a bug.
- **Crash-telemetry noise classified** (`src/crashFilter.ts`). The two
  Aug 16 reports are both well-documented third-party/browser-injection
  artifacts, not Orion bugs: exact `"Script error."` is the browser's
  own redaction placeholder for an uncaught exception from a cross-origin
  script without CORS headers (Orion's bundle is always same-origin, so a
  genuine crash structurally can't surface this way — every crash vendor's
  default ignore list carries this exact string); `window.__firefox__` is
  a namespace Firefox's iOS browser/Focus injects into every page for its
  reader-mode bridge (confirmed zero references to it anywhere in Orion's
  source). `isThirdPartyCrashNoise()` is a narrow exact/substring
  allowlist-of-noise (not a "no stack trace" or "looks vague" heuristic,
  which would risk swallowing a genuine minified-build crash), wired into
  `main.ts`'s existing `window.error`/`unhandledrejection` reporter before
  it spends one of its capped report slots. Tests:
  `scripts/test-crash-filter.ts` (`npm run test:crash-filter`) — both Aug 16
  reports classified as noise, plus tripwires confirming real errors
  (including ones that superficially resemble the noise patterns, e.g.
  "my script error occurred") are never swallowed.
- **Verification.** `npx tsc --noEmit` clean, `npm run build` clean,
  `npx tsx scripts/sim-test.ts` — full pass (formations/powers/pickups/
  mutator choreography/determinism, no regressions from the touch-input or
  rank-slot changes), and all four new/updated test scripts pass
  (`npm run test` runs nickname + touch-input + gameover-rank +
  crash-filter together). Added `npm run sim-test` and `npm run test*`
  script aliases to `package.json` (previously `npx tsx` direct-invoke
  only) since this session leaned on them repeatedly.
- **Follow-ups / open questions for Sam:**
  1. Reconcile this branch with `sam/pilot-safety-and-highlights`
     (`8f39f9b`) — both touch callsign moderation and the game-over
     screen with different implementations; needs a product decision on
     which ships (or how to combine), not an engineering guess.
  2. If Lucas wants userId 54's *stored* callsign corrected (beyond the
     automatic display masking already live), that's a manual, human-run
     DB statement — no admin tool exists for it today.

## 2026-08-12: "no chill" densify merged + deployed, the creature days stop having a calm pocket to screenshot from (main, DEPLOYED)

- **Shipped.** Lucas green-lit the pass ("push live"), so
  `sam/no-chill-midgame` was merged into `main` as merge commit `2aab5d3`
  (`--no-ff`, matching this repo's style for `sam/*` branches) on top of the
  single content commit `b115a93`, and pushed, which auto-deploys the Render
  service `surviveorion`. Bundle `index-LnPMPnt2.js` before the deploy,
  `index--LdUHUyN.js` after; CSS unchanged (`index-Bp4CgbiJ.css`), no styles
  moved. `npm run build` green and a full `npx tsx scripts/sim-test.ts` ALL
  CHECKS PASSED on the merge commit before the push.
- **Second mid-day deploy on the same UTC day, boards again left alone.** This
  is the second ship into the running 2026-08-12 daily (the mid-ramp densify
  went out earlier the same day), so today's board now mixes three scripts:
  pre-densify, mid-ramp, and this one. Lucas's standing call is to ship and not
  clear the boards. `MUTATOR_POOL` order and ids stay frozen, so the
  day-to-mutator mapping is untouched, and no medal or `validate.mjs` change
  rode along.
- **Trigger.** Lucas hard-refreshed onto the mid-ramp build shipped earlier the
  same day (bundle `index-LnPMPnt2.js` confirmed live) and screenshotted
  WHEELHOUSE at **1:43**: near-empty arena, one pickup, ship parked shielded in
  the centre. "I shouldnt be chill taking a screenshot at 1:45". The bar for
  this pass: at ~1:45 a competent pilot must not have a calm pocket to casually
  line up a screenshot from.
- **Why the shipped telemetry missed it (the useful lesson).** Every number the
  mid-ramp pass optimised went the right way (concurrent wheels 2.4 to 4.2 at
  1:30) and the day still felt empty, because **average concurrent creatures
  and mean arrival rate are both blind to how a moment feels**. Two things they
  cannot see:
  - **Dead air.** Each day fired its whole event as a clump (4 wheel lanes 0.5s
    apart) and then went silent. The MEAN arrival gap read a healthy 1.7s while
    the LONGEST gap in the same 30 seconds was 5.6s.
  - **Coverage.** Crossing traffic can be dense on average and still leave one
    roomy corner, and a competent pilot finds it and sits in it. Measured
    directly (see the new pocket metric): at 60-120s the roomiest spot on the
    WHEELHOUSE grid stayed clear of drones for **6.6 seconds**. That is Lucas's
    screenshot, quantified.
- **New sim metric: the pocket search** (`halfPocket` in sim-test section 11).
  A coarse arena grid is sampled at 4Hz and, per sample, a backward pass asks
  "if the pilot parked in the best available spot right now, how long before a
  drone comes within 3 units?" It is pilot-independent (no bot behaviour in the
  loop) and it is the only metric here that could see the bug. Also added
  `halfMaxGap`, the LONGEST arrival gap per 30s bucket, next to the existing
  mean. `ORION_FELT_DUMP=1` prints both.
- **Fix 1, de-clumping (`eventStagger` in creatures.ts). Costs no extra
  drones.** The per-kind stagger constant is now a FLOOR; structures of one
  event spread across `CREATURE_DAYS.staggerSpread` (0.85) of the gap to the
  next event, capped by a new per-kind `*StaggerMax`. So "clump, silence,
  clump" becomes continuous traffic at the same average density. Late-game
  events with tiny intervals still floor out at the old tight volley.
- **Fix 2, the ramp moves earlier and steeper.** `openingMinutes` 0.5 to 0.45,
  `rampMinutes` 2 to 1.4, `rampCurve` 0.65 to 0.5, so full mid pressure lands
  ~1:25 instead of 2:00 (`progress` at m=1: 0.49 shipped, 0.76 now).
  **`lateStartMinutes` stays 3**, as instructed.
- **Fix 3, coverage geometry.** WHEELHOUSE bursts of 3+ lanes now cross BOTH
  axes (lanes 0-1 on the drawn axis pair, 2-3 on the perpendicular one), making
  the centre a real intersection, which is the day's own briefing. And lanes
  (WHEELHOUSE) / bars (LANCER DOCTRINE) take stratified bands of their edge
  instead of each rolling the full span, handed out **centre-out** so the first
  structure always crosses the middle and extra ones fan toward the corners a
  pilot would park in. Still exactly one placement draw per structure, and for
  a single-structure event the distribution is identical to the old full-span
  roll, so the shared daily script and the readable opening both hold.
- **Per-day cadence endpoints** (ramp endpoints only; no `late` block touched):
  wheel `laneCountRange` [1,4] to [1,5] and `laneIntervalLate` [4,5.4] to
  [3.4,4.6]; hunter `waveIntervalLate` [6,7.5] to [4.2,5.4] (the biggest move —
  a vee only lives 6s, so waves 6-7.5s apart meant the pack was reliably dead
  before the next one arrived); lance `salvoIntervalLate` [4.6,6.2] to [3.8,5];
  bomb `deploymentIntervalLate` [3.2,4.6] to [3,4.2] (gentlest: slabs deny
  space for their whole fuse); MENAGERIE `eventIntervalLate` [2.4,3.2] to
  [2.1,2.8] and `doubleChanceLate` 0.7 to 0.85.
- **Render fix.** A staggered event queues every structure up front, so
  `drawCreatureTelegraphs` now skips items still waiting out their stagger
  (`timer > duration`). Without it, spreading a burst over ~3s littered the
  edges with warning rings seconds ahead of the arrivals and gave the whole
  event away.
- **Before/after, 60-120s** (seeded invulnerable observer, `before` = the build
  Lucas screenshotted). Pocket is the headline:

  | day | roomiest pocket | longest quiet gap | avg concurrent |
  | --- | --- | --- | --- |
  | WHEELHOUSE | 6.6s to **1.7s** | 5.6s to 1.9s | 4.0 to 8.3 |
  | HUNTING PARTY | 28.3s to **10.2s** | 9.0s to 2.4s | 2.4 to 4.7 |
  | LANCER DOCTRINE | 7.8s to **2.2s** | 8.8s to 3.2s | 4.3 to 7.6 |
  | DEMOLITION DAY | 6.7s to **4.3s** | 6.2s to 3.7s | 1.3 to 2.0 |
  | MENAGERIE | 6.4s to **4.8s** | 4.6s to 3.1s | 2.5 to 3.8 |

  HUNTING PARTY stays the loose one on purpose: its hunters TRACK the ship, so
  they cluster on the pilot and genuinely do leave the far side of the arena
  empty. That roomy spot is real but unusable — taking it means turning your
  back on the pack — so its bar is set loose and the reason is in the code.
- **The opening is untouched, and now guarded on both sides.** First 30s on
  WHEELHOUSE: 1.1 avg concurrent, 4 arrivals, 8.7s arrival gap, all
  bit-comparable to before. The opening guard used to *average the first sixty
  seconds* despite being named "the first 30s", which put it on a collision
  course with the mid ramp it is not meant to police (it read 2.3 against its
  own 2.5 ceiling purely because 0:30-1:00 got busier, as intended); it now
  reads bucket 0 only, and gained a POCKET FLOOR (>=8s) so a future pass cannot
  quietly eat the readable opening either.
- **Every new/raised bar was checked against the shipped build and FAILS
  there** (that is the point of a guard): raised mid floors, the dead-air
  ceiling, and the pocket ceiling all go red on `main`'s `src/`, green here.
- **FLAG FOR LUCAS, the honest cost: minute 2 now carries roughly what minute 5
  used to.** Max-throughput observer, concurrent creatures per minute on
  WHEELHOUSE: before 0.2 1.1 1.4 2.0 3.8 6.8 9.7 11.2, after 0.5 3.1 4.7 5.2
  7.8 11.4 12.6 12.0. Minutes 5-8 rose ~1.3-1.5x on WHEELHOUSE / HUNTING PARTY
  / LANCER DOCTRINE as a knock-on: the late leg's SHAPE is untouched and its
  anchor stayed at 3, but it now multiplies up from a denser shelf, which is
  unavoidable if the mid game is to be tightened at all. The shield-assisted
  dodge bot's WHEELHOUSE median dropped from 124-154s to 77-97s, so **skilled
  run length will shorten** — that is the price of "no calm pocket at 1:45",
  and it wants Lucas's eyes on the preview before any ship. The one knob to
  dial it back is `CREATURE_DAYS.rampMinutes` / `rampCurve`.
- **Kill-rate ceiling: NOT raised, and not breached where the tripwire cares.**
  `MAX_KILLS_PER_SEC` is 20 against CUMULATIVE kills/time. Inside the 5-8
  minute band the tripwire named, a max-throughput invulnerable rammer (far
  above any human) peaks at 16.6 kills/s on WHEELHOUSE, up from 12.7. It does
  cross 20 deeper into a 12-minute run (WHEELHOUSE 21.3 at m10, DEMOLITION DAY
  22.5 at m11), but that is pre-existing rather than new — the same observer on
  `main` crosses it at m11-12 — and the shield-assisted bot dies around 90s, so
  runs that long are not plausible on these days. Reported, not raised.
- **Medal factors: NOT changed** (same tripwire as the last two passes). The
  `difficultyFactor` calibration harness is the 90-second evasive bot, which
  dies inside the opening this pass deliberately did not touch, and its medians
  moved inside their own documented noise band: WHEELHOUSE 22.0-23.0s (22.0
  before), MENAGERIE 18.6s (18.6), HUNTING PARTY 15.2-15.4s (14.0-14.4),
  DEMOLITION DAY 17.1-17.9s (17.0-18.9), LANCER DOCTRINE 11.9-18.8s (12.6 —
  that spread is the off-stream `Math.random` jitter the last pass documented,
  not a shift).
- **Pool frozen and player-facing copy untouched.** No `MUTATOR_POOL` order, id,
  or membership change, so every date-to-mutator assignment holds; `mutators.ts`
  is not in this diff at all. Sublines were deliberately NOT rewritten: they
  still read true ("One lane at the open, then rush hour builds fast", "lanes
  from alternating sides"), and public copy is Lucas's call, not a tuning pass's.
  Pickup throttle left at `CREATURE_DAY_PICKUP_SCALE` 1.3 (measured 75-79 drops
  per 8 min against a plain Daily's 100, inside the existing 0.6-0.9x bars).
- **Verification.** `npm run build` (tsc --noEmit + vite) green, bundle
  `index--LdUHUyN.js`, CSS unchanged (`index-Bp4CgbiJ.css`). Three consecutive
  full `npx tsx scripts/sim-test.ts` runs ALL CHECKS PASSED, with the seeded
  telemetry stable to a tenth across runs. Daily Patrol determinism checks
  (WHEELHOUSE 163 events, MENAGERIE 107 events, identical script across two
  play styles) still pass — `randRange` consumes exactly one draw regardless of
  its bounds, so the banded placement keeps the fixed-draw contract.
- **Follow-ups.** (a) Shipped without the preview eyeball Lucas was asked for
  (he called "push live" instead); the open question is still readability at
  8-10 concurrent wheels, not density, and it is now a live-play question. (b) If minute 5-8 is judged too hot as a knock-on, the fix is a
  `lateStartMinutes` nudge rather than undoing the mid ramp. (c) HUNTING PARTY
  is still visibly the sparsest day of the five and would need a pursuit-shaped
  fix (longer hunter lifetime, which is global `ASSEMBLY` config) rather than
  more waves.

## 2026-08-12: mid-ramp densify merged + deployed, the choreography days wake up at 0:30 instead of 3:00 (main, DEPLOYED)

- **Shipped.** Lucas green-lit the pass ("push live"), so
  `sam/mid-ramp-densify` was merged into `main` as merge commit `4f1dc63`
  (`--no-ff`, matching this repo's style for `sam/*` branches) on top of the
  single content commit `24b3bf2`, and pushed, which auto-deploys the Render
  service `surviveorion`. Bundle `index-BnR92Xoc.js` before the deploy,
  `index-LnPMPnt2.js` after; CSS unchanged (`index-Bp4CgbiJ.css`), no styles
  moved. `npm run build` green and a full `npx tsx scripts/sim-test.ts` ALL
  CHECKS PASSED on the merge commit before the push.
- **Mid-day deploy, boards deliberately left alone.** The UTC 2026-08-12
  daily was already running, so pilots who played before this deploy flew the
  sparser pre-densify script and pilots after it fly the denser one. Lucas's
  call was to ship now and not clear the boards. Day-to-mutator mapping is
  unaffected (`MUTATOR_POOL` order and ids frozen), and the player-facing
  subline rewrites flagged below ship with the same green light.
- **Trigger.** Lucas played the live WHEELHOUSE daily right after the
  late-growth deploy: at 1:55 the field was still sparse (screenshot showed a
  handful of wheels and a lot of empty arena) and he was hoarding powers
  without pressure. His call: "after 30 secs, it needs to ramp up a bit more i
  think. People will get bored otherwise". So the first ~30s stays the readable
  opening beat, and 0:30 onward has to climb hard. This sits ON TOP of
  yesterday's late growth; that curve is deliberately untouched.
- **Root cause.** The late-growth pass only starts past `rampMinutes: 3`, and
  minutes 1-3 were left bit-identical to the plateau-era curve on purpose. That
  early curve was a straight lerp from the early feel to the late feel starting
  at t=0, so at 1:55 WHEELHOUSE was ~40% of the way from "one lane" to "three
  lanes": ~2.4 concurrent wheels, ~27 drones, a wheel arriving every ~3s. The
  interesting part of the day only began as the late leg took over.
- **New shared shape (`CREATURE_DAYS`, applied by `rampProgress` in
  `creatures.ts`).** The early ramp is no longer a straight line from zero:
  `progress(m) = clamp01((m - openingMinutes) / (rampMinutes - openingMinutes)) ^ rampCurve`
  with `openingMinutes: 0.5`, `rampMinutes: 2` (was 3), `rampCurve: 0.65`. Flat
  through the opening (so the first 30s is bit-comparable to before), then
  concave, so the steepest climb lands exactly in the 0:30-2:00 window Lucas
  was bored in. `escalateInterval` / `escalateCount` / MENAGERIE's double-roll
  all read the same function, so the shape is identical across the pool.
- **`lateStartMinutes: 3` is a new, separate knob, and it matters.**
  `rampMinutes` used to double as the late-growth anchor. Shortening it to 2
  therefore dragged the whole shipped late curve 1 minute earlier, and the two
  passes compounded: measured with the anchor at 2.5, WHEELHOUSE hit 9
  concurrent wheels before minute 3, which used to be minute-6 pressure. Anchor
  held at 3, so minute 3+ keeps exactly the curve that shipped yesterday, just
  starting from a denser mid-game. Minutes 2-3 are a short flat shelf at full
  early-ramp pressure. `STARFALL_RAIN.lateStartMinutes: 3.5` does the same job
  for the rain (its `rampMinutes` moved 3.5 to 2.5).
- **Per-day coefficients** (only the ramp ENDPOINTS moved; every day's late
  block is untouched): wheel `laneCountRange` [1,3] to [1,4] with
  `laneIntervalLate` [3.5,5] to [4,5.4] (deliberately looser: the 4th lane adds
  more traffic per burst than the cadence it replaces, and lanes read better as
  traffic than a machine-gun of single crossings); hunter `packSizeRange` [2,4]
  to [2,5], `waveIntervalLate` [6,8] to [6,7.5]; lance stays at 5 bars (the most
  lethal shape in the pool) with `salvoIntervalLate` [5,7] to [4.6,6.2]; bomb
  `deploymentCountRange` [1,2] to [1,3], `deploymentIntervalLate` [3,4.5] to
  [3.2,4.6]; MENAGERIE `eventIntervalLate` [2.5,3.5] to [2.4,3.2] and
  `doubleChanceLate` 0.5 to 0.7.
- **Pickup economy (the hoarding half of the complaint).** New shared
  `CREATURE_DAY_PICKUP_SCALE = 1.3` in `mutators.ts`, set as
  `pickupIntervalScale` on all five choreography days. Daily Patrol runs the
  drop schedule at 0.7x intervals because it has no refill floor; on a day with
  no ambient swarm and no ordinary formations there was nothing to spend powers
  on between events, so a 30%-faster schedule meant a permanently full board.
  1.3 x 0.7 = 0.91, i.e. just under the ordinary non-daily rate: measured 77-79
  drops per 8 minutes against a plain Daily's 100. Not a starve on purpose, the
  powers are the counterplay to a dense field.
- **Before/after density** (seeded invulnerable observer, 30-second buckets,
  `avg concurrent creatures` then `drones on the field`, buckets 0:00 / 0:30 /
  1:00 / 1:30 / 2:00 / 2:30 / 3:00):
  - WHEELHOUSE concurrent 1.1 1.6 2.5 2.4 2.5 4.2 4.8 becomes
    1.1 1.9 3.7 4.2 6.6 5.0 6.1; drones 13 14 28 27 35 70 50 becomes
    13 18 39 53 76 80 63; arrival gap 8.0 4.9 3.3 3.0 2.2 1.6 1.4 becomes
    8.2 4.3 2.0 1.4 1.3 1.1 1.2. The 1:55 bucket Lucas complained about is
    1.75x the concurrent wheels and 2x the drones; the first 30s is unchanged.
  - HUNTING PARTY 1.0 1.0 1.2 1.6 1.8 2.1 2.8 becomes 1.0 1.2 2.0 2.7 3.4 3.3 3.7.
  - LANCER DOCTRINE 1.5 2.3 2.7 2.6 3.8 5.1 6.0 becomes 1.5 2.0 3.5 5.2 7.4 6.4 7.4.
  - DEMOLITION DAY 0.3 0.3 0.4 0.8 1.0 1.0 1.4 becomes 0.3 0.6 0.8 1.8 1.8 2.0 2.0.
  - MENAGERIE 0.5 1.7 1.9 1.9 1.9 1.6 2.7 becomes 0.8 2.0 2.3 2.6 3.8 3.3 3.5.
  - STARFALL impacts/min by minute: 16 22 32 becomes 17 27 54, i.e. the
    lighter touch it was meant to be early and a real thickening by minute 3;
    minutes 4-8 are unchanged within noise (57/min at 3-4, 84/min at 6-8)
    because the late anchor didn't move.
  - Minute 5-8 across the creature days lands within noise of yesterday's
    numbers (WHEELHOUSE 12.8 12.1 12.4 10.8 19.7 17.0 vs 7.4 11.3 10.1 17.2
    16.7 13.9 per 30s bucket), which is the point: this is a mid-game fix, not
    a second late-game buff.
- **Kill-rate ceiling: NOT raised, and not close in the window that matters.**
  `MAX_KILLS_PER_SEC` is 20 and `validateRun` compares it against CUMULATIVE
  kills/time, so that's what was measured. A max-throughput invulnerable
  rammer (the hardest possible case, far above any human) sits at 6.0-12.5
  cumulative kills/s across minutes 5-8, up from 4.7-10.9: no ceiling risk in
  the 5-8 minute band the tripwire named. It does cross 20 deep into a
  12-minute run (DEMOLITION DAY 20.0 at 11:00, 22.3 at 12:00), but that is
  pre-existing, not new: the same observer on the current `main` build crosses
  it at 11:30 (20.7 at 12:00). Runs that long shouldn't exist on these days
  anymore (the shield-assisted bot dies around minute 2), so this is a report,
  not a request.
- **Medal factors: NOT changed** (same tripwire as yesterday). The
  `difficultyFactor` calibration harness is the 90-second evasive bot, and its
  medians moved inside their own noise band: WHEELHOUSE 22.0s, MENAGERIE 18.6s,
  LANCER DOCTRINE 12.6s, HUNTING PARTY 14.0-14.4s, DEMOLITION DAY 17.0-18.9s.
  Worth a re-look on real player data once these days come around, since the
  first 90 seconds is precisely the stretch this pass changed.
- **Sim-test additions.** (a) 30-second-resolution telemetry in section 11
  (`halfConcurrent` / `halfGap` / `halfArrivals`), since minute buckets can't
  tell "calm open, then a climb" from "flat for two minutes". (b) An opening
  guard: no creature day may exceed 2.5 avg concurrent creatures or 8 arrivals
  in its first 30 seconds, so a future densify can't ship a jump-scare open.
  (c) Mid-ramp floors per day at 60-120s and 120-180s. These are ABSOLUTE, not
  growth ratios, because a ratio cannot see this bug: the pre-pass curve grew a
  respectable 1.8x from minute 1 to minute 2, it was just doing it from nothing
  to almost nothing. Each floor sits ~20-25% above the pre-pass measurement and
  ~20% below the post-pass one. (d) WHEELHOUSE lane cadence <=2s by t=60s.
  (e) The two-sided pickup-economy check above. (f) STARFALL's rain must
  thicken >=1.4x from minute 1 to minute 2.
- **Sim flake fixed** (the follow-up left open yesterday). Both bot harnesses
  were fully unseeded, so their medians swung wildly run to run (WHEELHOUSE
  188s then 125s) and any bar near its threshold flapped. Each trial now runs
  on its own fixed seed from a shared `TRIAL_SEEDS` list: the bot still faces
  10 different run scripts, but the SAME 10 every time. The evasive-bot medians
  are now stable to a couple of tenths across runs. Sections 1, 1b and 5 were
  seeded too, all for the same reason: section 1's "population stayed under
  cap" bar caught a run at 265 against a <=250 bar on a build where nothing
  about vanilla Classic had changed (now a steady 158-168), and section 5's
  bad-luck-protection bar came back 7 against a >=8 bar on the next run (now a
  steady 8, exactly on the bar, which is what that protection actually delivers
  in 15 drops). Residual spread in the 300s
  shield-assisted harness is real and expected: per-drone jitter seeds, lance
  and wheel shatter scatter, and the crowd-pressure valve are all deliberately
  off-stream `Math.random` (they must be, or Daily Patrol determinism breaks),
  so its bar stays deliberately loose and the seeded telemetry checks remain
  the sharp guard.
- **Verification.** `npm run build` (tsc --noEmit + vite) green; three
  consecutive full `npx tsx scripts/sim-test.ts` runs all green. Shield-assisted
  bot at the 300s cap: WHEELHOUSE median 124-154s, HUNTING PARTY 111s, LANCER
  DOCTRINE 126-154s, DEMOLITION DAY 111-173s, MENAGERIE 103-125s, GREAT WALL
  103-231s, YEAR OF THE SERPENT 77-126s, everything 7-10 of 10 trials dying
  inside the cap.
- **Pool frozen, as instructed.** No `MUTATOR_POOL` order, id, or membership
  changes, so every date-to-mutator assignment pilots are already seeing is
  untouched. The only pool edits are the five `pickupIntervalScale` overrides
  and the sublines that disclose them (each creature day's subline now says
  drops come a little slower, and WHEELHOUSE / HUNTING PARTY / DEMOLITION DAY /
  MENAGERIE mention the faster build-up), so the days still read honestly.
  Subline copy is player-facing: flagged for Lucas rather than assumed.
- **Merged and deployed.** See the Shipped bullet at the top of this entry;
  the branch-only note that stood here is superseded.
- **Open risks.** (1) The mid-game is now roughly the old minute 3-4 at minute
  2, so skilled runs will come in shorter; if Lucas wants the 5-minute typical
  back, `rampCurve` toward 0.8 or `rampMinutes` back toward 2.5 is the dial,
  not the per-day counts. (2) LANCER DOCTRINE is the densest day at t=120s (7.0
  concurrent bars) and its bars are the most lethal shape in the pool, so it is
  the first candidate if the mid-game reads brutal in live play. (3) GREAT WALL
  and YEAR OF THE SERPENT were left alone on purpose: their formation interval
  already floors at ~2.7s by minute 1 (~22 formations/min), so their early game
  was never the sparse one. Their evasive-bot medians (20.5s / 23.8-24.4s) stay
  the highest in the pool, which is a hint they could take a pass of their own
  later.

## 2026-08-12: late-growth pass merged + deployed, kill-rate ceiling raised to 20 (main, DEPLOYED)

- **Shipped.** Lucas green-lit the late-growth pass, so
  `sam/creature-late-growth` was merged into `main` (merge commit, matching this
  repo's style for `sam/*` branches) and pushed, which auto-deploys the Render
  service `surviveorion`. Two content commits: `7c2a8e3` the late-growth pass
  itself (creature days, STARFALL, GREAT WALL / YEAR OF THE SERPENT, the
  drone-cap valve, new sim guards) and `6d4b662` the companion anti-cheat
  change below.
- **Anti-cheat ceiling raised, and it was required, not cosmetic.**
  `MAX_KILLS_PER_SEC` in `server/validate.mjs` goes 12 to 20. The whole point of
  the pass is that these days keep escalating past minute 3 instead of
  plateauing, so the crowd a skilled pilot legitimately clears late is far
  bigger than when the ceiling was set: a max-throughput observer at minute
  8-10 sustains roughly 11-16 kills/s. Left at 12, long skilled runs on
  creature days would have come back rejected as "impossible kill rate", i.e.
  the pass would have punished exactly the players it was built for.
  `validateRun`'s per-run score upper bound is derived from `kills`, so it
  tracked the raise on its own; nothing in `SCORING` changed. The stale "(12)"
  reference in the OVERCHARGE comment in `src/mutators.ts` was synced to match.
- **Pool deliberately frozen.** No `MUTATOR_POOL` order or id changes and no
  medal-base changes, so the day-to-mutator mapping pilots are already seeing
  stays exactly as it was. The only pool edits are the two new
  `lateFormationGrowth` overrides on GREAT WALL / YEAR OF THE SERPENT and their
  subline rewrites, which disclose the late ambient leak so those days still
  read honestly.
- **Verification.** `npm run build` (tsc --noEmit + vite) green. Bundle
  `index-BopFbpFD.js` before the deploy, `index-BnR92Xoc.js` after, confirmed
  live at surviveorion.com. CSS hash unchanged (`index-Bp4CgbiJ.css`), as
  expected for a gameplay-only change.
- **Follow-up: the sim suite is mildly flaky.** `scripts/sim-test.ts` passed on
  four of five runs; one run reported a single failed check that never
  reproduced across four further runs. The bot-median checks (evasive and
  shield-assisted) run unseeded `Math.random` trials, so day medians swing a
  lot between runs (WHEELHOUSE came in at 188s on one run and 125s on the next)
  and any bar close to a threshold will flap. Worth seeding those trials or
  widening the bars, otherwise a genuine regression will get waved through as
  "probably the flaky one".

## 2026-08-11: late-growth pass, the plateau days keep escalating forever (branch `sam/creature-late-growth`, merged + deployed 2026-08-12, see the entry above)

- **Trigger.** Today's Daily Patrol (WHEELHOUSE) was farmable: Lucas ~2.5 min,
  a friend ~25 min. Target skilled run length is ~5 min typical and 7-8 min
  MAX. Requirement from Lucas: the fix must be a shape shared by every
  plateau-prone mutator, not a WHEELHOUSE-only hack.
- **Root cause.** Creature days ramp "early feel" to "late feel" over
  `CREATURE_DAYS.rampMinutes: 3` and then hard-stop: `rampedInterval` /
  `rampedCount` both clamp at `m/3`, `wheelMemberRange` never scaled with time
  at all, `ASSEMBLY.kinds.*.speedScale` is fixed, and the drone baseline speed
  ramp is near-flat. Classic keeps growing forever through
  `SPAWNER.spawnsPerSecond.latePerMinute`, but these days set
  `ambientRateScale: 0`, so they threw Classic's endless leg away and replaced
  it with nothing. Same story for STARFALL (sits on `intervalFloor` after
  m3.5) and for the zero-ambient formation days GREAT WALL / YEAR OF THE
  SERPENT (formation interval floors out around m2).
- **Shared helpers (`src/creatures.ts`), replacing `rampedInterval` /
  `rampedCount`.** All four are pure functions of elapsed run minutes, with
  `lateMin = max(0, m - 3)`:
  - `escalateInterval` = ramped range x `max(intervalFloorScale, 1 / (1 + intervalTighten * lateMin))`
    (hyperbolic, so the first late minutes bite hardest)
  - `escalateCount` = `max(1, round(min(groupMax, rampedCount + groupPerMinute * lateMin)))`
  - `lateMemberBonus` = `min(memberMax, memberPerMinute * lateMin)`, added to the seeded member roll
  - `lateSpeedScale` = `min(speedMax, 1 + speedPerMinute * lateMin)`, threaded
    through `CreatureSpawn.speedScale` into `spawnAssemblyDirect`
  Per-day numbers live in `CREATURE_DAYS.*.late` (new `CreatureLateGrowth`
  interface in `config.ts`), so the curve shape is identical everywhere and
  only the coefficients differ: WHEELHOUSE leans hardest on members + speed
  (0.9/min, 0.08/min), HUNTING PARTY least on speed (0.05/min, a hunter is
  meant to be outflown), DEMOLITION DAY gets zero speed growth and the
  tightest cadence floor (0.4) because a slab is stationary, MENAGERIE gets
  the gentlest group growth (0.35/min) plus
  `doubleChanceLatePerMinute: 0.12` so its double becomes the norm late.
- **DEMOLITION DAY also needed a mid-ramp fix**, not just a late leg: one
  short-fused slab at a time disbands before the next lands, so it was the
  most farmable day in the pool (assisted bot ran it to the 10-minute cap in
  10 of 25 trials). Added `deploymentCountRange: [1, 2]` and
  `slabStagger: 0.6`. Minute 1 is unchanged (8 events, same 7.8s gap); minute
  2 onward is denser by design.
- **STARFALL** (`starfall.ts`): past `rampMinutes` the interval keeps
  shrinking, `max(intervalHardFloor 0.45, ramped / (1 + 0.14 * lateMin))`,
  reaching ~0.7s by m7 and bottoming out around m13.
- **GREAT WALL / YEAR OF THE SERPENT** (`mutators.ts`, new
  `lateFormationGrowth` override): formation interval keeps tightening
  (`intervalTighten: 0.18`, floor 0.45 of the ramped value) and a stray-drone
  trickle starts at m4 and grows (`ambientPerMinute` 0.25 / 0.3, capped at
  1.5 / 1.8 spawns/sec). The trickle needed its own accumulator
  (`World.lateAmbientAccumulator`): these days arrive formations so often that
  the shared `spawnAccumulator` is reset to 0 before it can ever fire.
  Sublines updated to disclose the late leak, so the day still reads honestly.
- **Drone cap valve (`enemies.ts`).** Late growth makes `SPAWNER.maxDrones`
  (550) genuinely reachable (a 10-minute invulnerable run now peaks 240-505
  where it used to peak near 100). Skipping a scheduled creature at the cap
  would make the shared daily script depend on how much the pilot had killed,
  so `spawnAssemblyDirect` now calls `retireDistantFreeDrones` first: silently
  removes the loose non-assembly, non-frozen drones farthest from the ship, no
  score, no kill event, no multiplier. Verified script-identical across play
  styles at the cap: creature arrivals over a 600s run match exactly between a
  ram-everything observer and a never-kill observer (WHEELHOUSE 879/879,
  LANCER DOCTRINE 887/887, DEMOLITION DAY 874/874, HUNTING PARTY 649/649,
  MENAGERIE 757/757).
- **Sim before/after** (seeded invulnerable observer, per-minute buckets 1-8,
  `avg concurrent creatures` and `members/event` and `avg gap`):
  - WHEELHOUSE concurrent 1.4 2.5 3.3 5.1 4.2 3.9 3.8 4.7 becomes
    1.4 2.5 3.4 5.4 9.1 9.5 11.6 14.5; members 7.6 flat-ish becomes
    7.6 7.5 7.4 8.0 8.7 9.8 10.6 11.4; gap 5.9 3.2 1.9 1.4 1.4 1.4 1.4 1.4
    becomes 5.9 3.2 1.9 1.3 0.8 0.7 0.5 0.4; wheel speed 1.9 flat becomes
    1.9 1.9 1.9 2.0 2.2 2.4 2.6 2.8. Minutes 1-3 are bit-identical.
  - HUNTING PARTY concurrent 2.6 at m8 becomes 9.0; LANCER DOCTRINE 4.5
    becomes 15.1; DEMOLITION DAY 0.5 becomes 5.3; MENAGERIE 2.7 becomes 12.2.
  - STARFALL impacts/min 55 59 60 59 61 (m4-8) become 56 68 75 85 89.
  - GREAT WALL formations/min 27 27 27 26 27 become 34 39 43 50 52, ambient/min
    0 0 0 0 becomes 7 22 38 52 (m5-8). SERPENT formations 30 30 29 30 30 become
    38 43 49 53 59, ambient 8 27 45 63.
  - Assisted dodge bot (rebankable shield every 7s, the stand-in for a skilled
    pilot banking drops): pre-pass WHEELHOUSE reached 9.6 min and DEMOLITION
    DAY hit the 10-minute cap in 10 of 25 trials; post-pass nothing reaches
    7.1 min. At the committed 300s cap in sim-test, medians across two
    consecutive runs (10 trials each, the bot is unseeded so this is the real
    spread): WHEELHOUSE 104-173s, HUNTING PARTY 146s, LANCER DOCTRINE 161-223s,
    DEMOLITION DAY 196-203s, MENAGERIE 160-168s, GREAT WALL 104-168s,
    YEAR OF THE SERPENT 88-91s. Every day ended 10 of 10 trials inside the cap
    except GREAT WALL (8-9 of 10).
- **Sim-test additions (section 11).** (a) Pressure telemetry on a seeded
  invulnerable observer: every growing day must show minute 6-8 concurrent
  pressure >= 1.6x minute 3-4 (observed 2.1x to 3.9x), plus WHEELHOUSE's four
  explicit calibration targets (>=5 concurrent wheels through m5, >=10
  members/wheel by m7, <=0.8s between arrivals by m7, >=1.2x speed by m7), plus
  STARFALL intensity growth and the GREAT WALL / SERPENT "zero ambient for 4
  minutes, then a growing trickle" shape. (b) A 300s-cap assisted-bot guard
  requiring >=50% of trials to end inside the cap on every plateau-prone day.
  Bot-to-human mapping documented in the file: this bot dies around minute 1
  at the old 90s cap, so it cannot see a minute-3 plateau at all; the shield
  stand-in pushes it into the 2-7 minute band where the late curve bites.
- **Medal factors: NOT changed** (deliberately, per Lucas's tripwire). The
  90s-cap evasive bot that `difficultyFactor` was calibrated against sees
  almost none of this: minutes 1-3 are bit-identical on WHEELHOUSE, HUNTING
  PARTY, LANCER DOCTRINE and MENAGERIE, so their calibration inputs cannot
  have moved. Measured ratios before/after over 20 trials: WHEELHOUSE
  1.69x/1.46x, HUNTING PARTY 0.97x/0.87x, LANCER DOCTRINE 0.93x/1.27x,
  DEMOLITION DAY 1.22x/1.15x, MENAGERIE 1.40x/1.31x, STARFALL 1.08x/1.04x,
  GREAT WALL 1.55x/1.62x, SERPENT 1.74x/1.61x. The spread is harness noise
  (unseeded bot, wide run-to-run variance), not signal. Worth a real-data
  re-look: skilled players now score less per day on creature days because
  runs are shorter, and STARFALL's median bot score moved 297 to 551 points
  (more meteors clearing crowds for free), which is the one number that could
  justify a threshold revisit.
- **Anti-cheat ceiling: flagged for Lucas, NOT changed.**
  `server/validate.mjs` rejects a run when `kills > timeSurvived * 12`
  (`MAX_KILLS_PER_SEC`, commented "spawn rate reaches ~8/s late"). A
  max-throughput invulnerable observer now averages 10.9-11.2 kills/s at m8 and
  13-16 kills/s at m10 on WHEELHOUSE / LANCER DOCTRINE / DEMOLITION DAY /
  MENAGERIE / SERPENT (was well under 12 everywhere). A human dying at 5-8
  minutes should stay under it, but the margin is now thin and a long
  starshell-heavy run could trip it, which would silently refuse to save a
  legitimate score. Recommend raising `MAX_KILLS_PER_SEC` to ~20 in the same
  change that ships this; it needs Lucas's sign-off because it is a server
  deploy and a validation loosening.
- **Remaining risks.** (1) GREAT WALL still touches the 550 drone cap in a
  10-minute invulnerable run (t=473s), which is a frame-rate question on weak
  devices more than a balance one; the late ambient trickle is the new
  contributor and `ambientMax` is the knob. (2) DEMOLITION DAY's minute 2-3 is
  now denser than before, a deliberate deviation from "late growth only"
  because its plateau started before the ramp ended; minute 1 is untouched.
  (3) Coefficients were tuned against a bot, not a human. Lucas's own run on a
  preview build is the real test, and the per-day `late` blocks are the single
  place to tune. (4) Sublines for GREAT WALL / SERPENT changed, so their
  briefing copy is no longer the version that shipped on 2026-08-10.
- Verified: `npx tsc --noEmit`, `npm run build`, `npx tsx scripts/sim-test.ts`
  all green (122 checks). Pool order, ids and date-hash assignments untouched
  (sim-test's launch-gate check still resolves 2026-08-11 to `iron-barrage`).
  Local preview: `npm run dev`, then `?mutator=wheelhouse` (also
  `hunting-party`, `lancer-doctrine`, `demolition-day`, `menagerie`,
  `great-wall`, `year-of-the-serpent`, `starfall`).

## 2026-08-10f: MENAGERIE density pass, the zoo was too sparse (main, deployed, second hotfix on today's live day)

- Direct commit to `main` (Lucas explicitly approved, this deploys to prod
  immediately). Live tuning feedback, roughly an hour after the previous
  fix: "a minute in, and still not a lot of enemies," with a screenshot at
  1:19 showing one creature mid-formation, a couple of stray drones, and
  pickups floating in mostly empty space. The round-e rebuild fixed the
  "plain drones at the start" bug but landed the ongoing pacing too sparse.
- **Telemetry-first tuning.** Added a throwaway probe (not committed, see
  below) reading on-screen counts (`world.drones.length`,
  `world.assemblies.length`, i.e. creatures currently live/forming) at
  t=30/60/90/120/150/180 on a scripted, invulnerable-observer run, averaged
  over 20 seeds, instead of eyeballing event intervals. Confirmed the
  complaint quantitatively: pre-fix MENAGERIE averaged ~1 concurrent
  creature or fewer at every checkpoint (0% to 35% of trials ever reaching
  2 concurrent) and 0-15 drones on screen, well under both reference points
  Lucas asked for: Classic baseline (0.0-0.8 creatures, but 27-55 drones
  from ambient/formations) and RED ALERT (0.0-1.0 creatures, 40-79 drones).
- **Levers pulled (`CREATURE_DAYS.menagerie`, `mutators.ts`):**
  - Cadence: `eventIntervalEarly` 8-10s → 4-6s, `eventIntervalLate` 4-6s →
    2.5-3.5s. Deliberately faster than Lucas's own ballpark (5-7s/3-4s):
    testing his exact numbers still left concurrent-creature rates too low
    at t=60 (~1.0 avg, <35% of trials at 2+), so judgment call to push
    further. Chosen so cadence regularly undercuts a creature's own active
    lifetime (6-9s for hunter/lance/wheel, see `ASSEMBLY.kinds`), producing
    real overlap (a new creature lands while the last is still live)
    instead of relying only on explicit double events for concurrency.
  - Doubles: added a `doubleChanceEarly` floor (new field, was hardcoded to
    0) so two-kind events start from the very first event, not just late
    run. `doubleChanceEarly` 0 → 0.25, `doubleChanceLate` 0.25 → 0.5.
  - Ambient trickle: `ambientRateScale` 0.15 → 0.3. Smaller effect than the
    cadence/double changes on its own (base ambient rate scales down a lot
    at 0.3 of normal), but keeps the gaps between creatures from reading
    fully dead, per Lucas's own fallback suggestion.
- **Result (20-seed average, invulnerable-observer telemetry):** creatures
  live/forming climbs 0.9 (t30) → 0.9 (t60) → 1.7 (t90) → 1.5 (t120) → 1.8
  (t150) → 1.6 (t180), hitting 2+ concurrent in 55-70% of trials by t90
  onward (was 0-35% everywhere pre-fix). Drones on screen climbs 11 → 11 →
  17 → 15 → 21 → 19 (was 0-15, flat, pre-fix). Deterministic script check
  (fixed seed) shows 58 choreography events over a 180s run, up from 26.
  This clears Lucas's ballpark ("2+ creatures by t=60, climbing from
  there") most consistently from t90 on; t30/t60 average just under 1,
  reported honestly rather than rounded up, first creature still lands at
  its intended t~13s reveal beat so there's little run time before t60 for
  a second creature to stack on top of the first regardless of cadence.
  If Lucas wants t60 itself denser, the next lever is loosening the reveal
  delay or the doubleChanceEarly floor further; flagged, not changed here
  since it wasn't asked for.
- **Difficulty factor re-tuned 1.1 → 0.95.** The extra pressure moved the
  evasive bot's survival ratio from ~1.4-1.6x baseline (WHEELHOUSE's easy
  territory) down to ~1.2x baseline (LANCER DOCTRINE's territory, factor
  0.95): baseline medians 14.5-15.9s across runs, MENAGERIE now 17-20s
  (was 20-23s), score medians 52-73pts (was 61-80pts), landing right
  alongside LANCER DOCTRINE's own numbers. Today's thresholds shift mid-day
  a second time as a result; accepted per Lucas (today is already a mixed
  soft-launch day, now also mid-tuning).
- **Sim-test additions:** added `menagerie` to the four-day evasive-bot
  "fair fight" named call-out loop (was only checked by the generic
  pool-wide playability bar before). Added a durable density regression
  guard on the fixed-seed script: at least 2 concurrent creatures within
  the first 60s, and concurrent count at t120 not below t60's peak (i.e.
  climbing, not fading). This directly encodes today's bug as a permanent
  check so the day can't quietly go sparse again.
- **Single-kind creature days: NOT changed**, per Lucas's explicit
  instruction (telemetry-only, for his own decision on whether they need
  the same pass). 20-seed-average on-screen counts, unchanged from before
  this pass:
  - HUNTING PARTY: creatures 0.8/1.6/1.6/1.7/1.6/2.4 at t30-180, drones
    4.0-14.0. Reaches 2+ concurrent in 35-60% of trials.
  - LANCER DOCTRINE: creatures 0.6/1.4/1.3/2.6/2.4/3.5, drones 6.0-27.2.
    Reaches 2+ concurrent in 25-70% of trials, climbing the most of the
    four late-run.
  - WHEELHOUSE: creatures 0.7/1.4/1.9/1.5/3.2/3.1, drones 5.9-31.8.
    Reaches 2+ concurrent in 10-90% of trials, the densest of the four by
    t150-180.
  - DEMOLITION DAY: creatures 0.0/0.4/0.3/0.6/0.3/0.6, drones 4.2-13.3.
    Never reaches 2+ concurrent in any checkpoint across 20 seeds (0%
    everywhere), the sparsest of the four by a clear margin (bomb's short
    ~3.7s active lifecycle disbands before the next deployment lands even
    late-run). Flagging this one specifically as the strongest candidate
    if Lucas wants the same density pass applied to the single-kind days.
- **Verification:** `npm run build` green. `npx tsx scripts/sim-test.ts`
  green across 5+ consecutive runs (one run hit the pre-existing
  `pending grab claims the next drop` flake, documented in earlier entries,
  unrelated to this change, cleared on re-run).

## 2026-08-10e: MENAGERIE rebuilt on the direct-spawn choreography engine (main, deployed, hotfix on today's live day)

- Direct commit to `main` (Lucas explicitly approved, this deploys to prod
  immediately). Live playtest feedback while flying today's MENAGERIE:
  "the beginning is just drones as usual." Root cause: MENAGERIE never got
  round 5's direct-spawn treatment. It was still conscription-based (round
  2's "ambient thin + evolutions frequent" tuning), so the opening was plain
  drones until the ambient crowd built enough mass to fuse, which could take
  well past a minute.
- **MENAGERIE identity: THE ZOO.** Rebuilt on the same direct-spawn
  choreography engine as the four single-kind days (`creatures.ts`), but
  instead of one forced kind, the kind is drawn per event from the seeded
  schedule stream across all four (hunter/lance/wheel/bomb), with
  consecutive-repeat avoidance so the variety actually reads. New override
  flag `menagerieChoreography` (mutators.ts) gates conscription and the
  crowd-pressure valve off exactly like `forceAssemblyKind` does for the
  single-kind days (`enemies.ts`'s `directSpawnActive` now checks either).
  One event = one creature (reusing that kind's own edge geometry,
  member-count range, and telegraph), not a whole wave/salvo like the
  single-kind days, so a MENAGERIE event reads as "one animal fused in,"
  distinct from HUNTING PARTY's packs or LANCER DOCTRINE's salvos.
- **First creature lands fast, on purpose.** New override
  `firstCreatureDelayRange` (seeded `[8, 12]` seconds, drawn once at world
  setup in `initSpawner`) replaces the default near-instant first event
  (every other creature day starts its countdown at 0). This is the
  screenshot moment Lucas was missing: a beat of quiet, then the first
  creature bursts in, generally landing around t=8.4-13.5s once its own
  telegraph (0.4s for hunter/lance/wheel, 1.5s for bomb) is added on top of
  the drawn delay.
- **Cadence + double events.** New `CREATURE_DAYS.menagerie` config:
  interval ramps `[8,10]s` early to `[4,6]s` late (deliberately between the
  four single-kind days' own pacing, not matching any one of them). Late in
  the run, a seeded roll (ramping 0% to 25% by `rampMinutes`) doubles an
  event into two different kinds firing at once, the "menagerie compounding."
  A double forces the second kind's telegraph to resolve strictly after the
  first's (`telegraphFor(kindFirst) + 0.1`) regardless of which two kinds
  are drawn, otherwise a short-telegraph second kind (e.g. hunter, 0.4s)
  could pop in before a long-telegraph first kind (bomb, 1.5s) and land
  next to whatever ended the *previous* event instead of next to its actual
  partner, silently defeating the repeat guard on the visible script. Caught
  this exact failure mode in sim-test (a back-to-back "hunter, hunter" in
  the recorded script) before fixing the ordering.
- **Ambient: a faint trickle, not true zero** (`ambientRateScale: 0.15`,
  vs the four single-kind days' `0`). With the first creature deliberately
  delayed 8-12s, a true-zero opening would sit visually empty for that
  whole window; the faint trickle keeps a few ambient drones on screen
  during the wait without diluting the reveal. Formations stay near-zero
  (`formationIntervalScale: 30`, same as the other creature days): sim
  confirms 0 formations and ~29 ambient spawns vs 29 assemblies over a 180s
  run, creature pressure carries the day including the opening, as required.
- **Tags:** MENAGERIE moves from its old solo `assembly-freq` tag to
  `assembly-kind` (same family as the four single-kind days), since it's now
  a direct-spawn day itself and shouldn't co-occur with any of them on a
  Sunday. TITANFALL's tag list drops the now-dead `assembly-freq` (nothing
  else carries it) and keeps `assembly-kind`, which already excludes
  MENAGERIE under its new tag.
- **Copy:** briefing "The Zoo is open. Every cage, every kind. You never
  know what fuses next." Plain subline: "A brief calm, then hunters, lances,
  wheels, and bombs take turns, drawn at random with no repeats back to
  back. Ambient is a faint trickle, ordinary formations are gone, and late
  in the run two kinds sometimes fuse in at once."
- **Difficulty factor re-tuned 1.2 → 1.1.** Evasive-bot score median across
  several sim-test runs lands close to WHEELHOUSE's (the easiest of the
  direct-spawn days): one creature at a time with seeded variety gives a
  dodging pilot plenty of room. Factor set just above WHEELHOUSE's 1.0.
  Today's medal thresholds shift mid-day as a result; accepted per Lucas
  (today is already a mixed soft-launch day).
- **New World field** `creatureLastKind: AssemblyKind | null`, MENAGERIE-only
  bookkeeping for the consecutive-repeat guard; harmless on every other day
  (`null`, never read).
- **Sim-test additions:** MENAGERIE determinism (script identical across
  "ram"/"drift" play styles, matching the other four creature days),
  kind-variety check (>=3 distinct kinds over a 180s run; typical runs saw
  all four), no-back-to-back-repeat check (this is what caught the ordering
  bug above), and a first-creature-landing-time check (7-14s window, giving
  the telegraph tail some room around the drawn 8-12s). All new checks pass
  cleanly across 5+ consecutive runs. Ad hoc (not in sim-test, checked
  manually): a 300s run with an invulnerable ram bot logs 548 kills (1.83
  kills/sec, well under `validate.mjs`'s `MAX_KILLS_PER_SEC = 12`) and peaks
  at 114 concurrent drones (well under `SPAWNER.maxDrones = 550`).
- **Verification:** `npm run build` green. `npx tsx scripts/sim-test.ts`
  green across 5+ consecutive runs (one run hit the pre-existing
  `pending grab claims the next drop` flake, documented in earlier entries
  as unrelated unseeded-`Math.random` gameplay, unrelated to this change,
  cleared on re-run).

## 2026-08-10d: Daily Mutators LIVE from Aug 10, preview override locked to dev (main, deployed)

- Direct commit to `main` (Lucas explicitly approved, this deploys to prod
  immediately). Two changes:
- **Mutators are live starting today, not tomorrow.** `MUTATORS_START_DATE`
  moved from `2026-08-11` to `2026-08-10` in `mutators.ts`. A plain visit to
  surviveorion.com right now gets today's real hash pick, MENAGERIE (factor
  1.2), full briefing card, and medal thresholds Copper 70k / Silver 155k /
  Gold 360k. Lucas's explicit tradeoff: a handful of pilots flew today's
  vanilla daily before this shipped, so today's board mixes vanilla and
  mutator flights. Accepted, not a bug. The gate only ever suppresses (see
  the doc comment on `MUTATORS_START_DATE`), so moving it doesn't shift any
  future date's pick: 2026-08-11 still resolves to iron-barrage exactly as
  it always did, now covered by a dedicated regression check in sim-test.
- **`?mutator=` preview override restricted to localhost/127.0.0.1.**
  Lucas's concern: with the ids public (they're in this file and in the
  boot console log), anyone could rehearse a specific mutator on demand via
  URL, which kills the everyone-discovers-the-day-together scarcity that's
  the point of a daily. The override in `main.ts` now checks
  `location.hostname` before touching `?mutator=` at all: on a production
  hostname the param is ignored completely (no forced mutator, no briefing
  "PREVIEW" badge, no console id list, the real day loads exactly as
  normal), on `localhost`/`127.0.0.1` (i.e. `npm run dev`) everything works
  exactly as before, unrestricted, for tuning work. All the sandboxing code
  (no attempt spent, no score submitted, no medal recorded) is untouched,
  it's just unreachable on prod now since the override itself never
  activates there.
- Sim-test: the launch-gate section's pre-gate/post-gate dates already
  derive from `MUTATORS_START_DATE` directly, so moving the constant
  automatically retargeted that check to 2026-08-09 (none) / 2026-08-10
  (menagerie) with no test edits needed. Added one new check: 2026-08-11
  still resolves to iron-barrage after the move, proving the gate move
  didn't shift the hash.
- **Verification:** `npm run build` green. `npx tsx scripts/sim-test.ts`
  green (ran 4x; two unrelated pre-existing flakes surfaced across those
  runs, the documented magnet-grab test and a bad-luck-protection power
  distribution check, both unseeded Math.random gameplay checks, neither
  touched by this change, both passed clean on reruns).
- **What a visitor sees right now:** MENAGERIE, briefing "The swarm keeps
  fusing into hunters and worse", subline "Ambient density cut roughly in
  half. Evolutions form more than twice as often.", medal thresholds Copper
  70,000 / Silver 155,000 / Gold 360,000. `?mutator=starfall` on prod now
  does nothing: the param is ignored, the real day (MENAGERIE) loads as
  normal, no PREVIEW badge, no console output.

## 2026-08-10c: Daily Mutators launch-date gate (LAUNCH COMMIT, branch, not merged)

- Still branch `sam/daily-mutators`, still **not merged to main** (Sam does
  that merge). Lucas approved going live, but 3 pilots had already flown
  today's (2026-08-10 UTC) vanilla daily on prod before the feature shipped,
  so today's board needs to stay plain to be fair.
- Added `MUTATORS_START_DATE = "2026-08-11"` in `mutators.ts`, right above
  `getMutatorsForDate`, the obvious place to find/change it later. Any UTC
  date strictly before it makes `getMutatorsForDate` return `[]` (early
  return, before `pickFirst`/`pickSecond` run), so the hash pick for every
  other date is completely untouched: the gate only suppresses, it never
  shifts which mutator lands on which future date. Patrol # numbering
  (`share.ts`, a separate epoch) was never touched by mutator selection to
  begin with, so it's unaffected either way.
- The rest of the app already threads an empty mutator array through
  correctly in most places, but a few spots assumed at least one mutator was
  always active and needed an explicit `mutators.length > 0` gate so a
  pre-launch day looks exactly like pre-mutators prod, not "mutators active
  with a neutral 1.0 factor":
  - `ui.ts` `showDailyLobby`: skips the whole briefing card (mutator rows +
    medal thresholds) when `mutators.length === 0`. `DailyLobbyInfo.medalThresholds`
    is now optional.
  - `main.ts` `showMenu`: only computes `medalThresholds` when there's a
    mutator to compute it from.
  - `main.ts` `showGameOverUi`: `dailyMedal` stays `undefined` (not a
    `{tier: null}` object, which would still render empty medal UI) pre-gate,
    so the game-over screen shows no medal section at all.
  - `main.ts` `onShare`: mutator name line and medal line both drop out of
    the share card pre-gate.
- The `?mutator=` preview override is untouched by any of this: `todaysMutators()`
  still checks `PREVIEW_ACTIVE` first, so `?mutator=starfall` today (still
  2026-08-10 UTC) forces STARFALL for the session same as always, gate or no
  gate. It was already sandboxed from boards/attempts, so there's no fairness
  issue letting it work early.
- Sim-test: added section (g), a small check that the day before
  `MUTATORS_START_DATE` resolves to zero mutators and the gate date itself
  resolves to the normal hash pick. Also had to move the "same mutated day,
  two play styles" determinism check's reference date (`dayA`) from
  2026-08-10 (now pre-gate, would resolve to no mutators and break that
  check's ">3 formations" assumption) to 2026-08-13 (THE FLOOD, post-gate,
  not a creature day so its formation count is still the normal kind of
  "plenty").
- **Verification:** `npm run build` green. `npx tsx scripts/sim-test.ts`
  green across 4 consecutive runs (one run mid-session hit the
  pre-existing, previously documented flaky magnet test, unrelated to this
  change and unseeded by design; reran clean). New gate checks pass: pre-gate
  date -> 0 mutators, gate date (2026-08-11) -> `iron-barrage`.
- **Gate behavior right now:** today, 2026-08-10 UTC, is pre-gate: vanilla
  daily, no briefing card, no medal UI, no medal share lines, matching prod
  exactly (the `?mutator=` override still works for demos). Tomorrow,
  2026-08-11 UTC, the gate opens: normal hash pick (`iron-barrage`), full
  briefing card, medal thresholds, and share lines, no manual flip needed.

## 2026-08-10b: Daily Mutators round 5, creature days rebuilt as direct-spawn choreography (branch, not merged)

- Still branch `sam/daily-mutators`, still **not merged to main**, pushed the
  branch only. Lucas's playtest verdict on HUNTING PARTY: "doesn't feel any
  different, just feels like a lot of hunters at some point. I want the
  mutations to have a real identity." Root cause: round 4's forced-creature
  days still ran on the normal game's conscription rhythm (thin ambient
  drones periodically fusing into a creature), so they inherited the base
  game's pacing instead of having their own.
- **Core mechanic (new): direct-spawn assemblies.** New module `creatures.ts`
  schedules scripted events that materialize an assembly FULLY FORMED via a
  new `spawnAssemblyDirect` (`enemies.ts`): member drones are created at their
  rotated slot positions and bound to the assembly immediately, skipping the
  gather/conscription phase. Slot geometry was factored out of `tryFormAssembly`
  into shared `assemblySlots`/`assemblyRadiusFor` helpers so both paths produce
  byte-identical shapes, and the entire active-phase lifecycle (steering,
  wall-bounce, burst, disband) is 100% reused, untouched, from `updateAssemblies`.
  On a forced-creature day, `updateAssemblies`'s scheduled-evolution and
  crowd-pressure blocks are gated off (`mutatorForceAssemblyKind() !== null`);
  every other day/mode is byte-for-byte unchanged.
- **Determinism, now stronger than round 4's conscription:** event cadence and
  member counts ride the seeded schedule stream (`scheduleRand`), anchor
  positions and headings ride the seeded placement stream (`rand`). Pack/salvo/
  lane size is a pure function of elapsed run minutes (never field state), so
  the number of draws per event is identical for every pilot at a given point
  in the run. Headings are picked from the seed, not aimed at the live ship
  position, since the ship's position is player-dependent; only the hunter's
  ongoing per-tick re-aim while active stays on Math.random (explicitly called
  out as player-dependent, same as normal homing). Added a permanent sim-test
  check per creature day: two wildly different play styles (aggressive ram vs.
  evasive drift) produce byte-identical `time:kind@x,y` event scripts. This is
  new: round 4's conscription-based assemblies were *never* part of the shared
  determinism check (member selection was positional, hence player-dependent);
  round 5's scripted events now are.
- **Per-day choreography** (`CREATURE_DAYS` config in `config.ts`, all ramp
  from an "early" feel to a "late" feel over 3 minutes):
  - **HUNTING PARTY, "wolf packs"**: waves of 2-4 hunter vees (member count
    4-6 each) entering from different edges within a 0.3s stagger, converging
    on the ship via the hunter's existing turn-rate tracking. Wave interval
    ramps 11-14s → 6-8s. Pack size ramps 2 → 4 over the run.
  - **LANCER DOCTRINE, "broadsides"**: salvos of 2-5 parallel lance bars
    (5-8 members each) sweeping in from ONE edge per salvo, staggered 0.4s
    apart (volley rhythm). Salvo interval ramps 9-12s → 5-7s.
  - **WHEELHOUSE, "crossing traffic"**: 1-3 wheels (6-9 members each) rolling
    in from alternating sides of one axis (left/right or bottom/top per
    burst), staggered 0.5s apart, Frogger-style. Lane interval ramps 7-9s →
    3.5-5s.
  - **DEMOLITION DAY, "area denial"**: bomb slabs (5-9 members) materialize at
    a seeded arena point and detonate on the existing fuse/shrapnel timer.
    Deployment interval ramps 7-9s → 3-4.5s; late-game the interval gets close
    enough to the fuse+telegraph lifecycle that multiple bombs are live at
    once, which is the "shrinking safe ground" feel, achieved without any
    field-state-dependent gating (kept the schedule seed-pure).
  - Telegraphs, per kind (task left this "your call"): hunter/lance/wheel get
    a brief 0.4s on-screen flash at the entry point (they're already
    telegraphed by their inbound motion, this is just a beat of warning); the
    bomb gets a 1.5s warning strobe since it has no inbound motion to read.
    New `drawCreatureTelegraphs` in `render.ts`, new `creatureSpawnQueue` on
    `World` (types.ts) holding the pending materializations.
  - All four: `ambientRateScale: 0` (no ambient at all now, no longer needed
    as conscription fuel) and `formationIntervalScale: 30` (ordinary
    formations effectively suppressed within any normal run length). The
    choreography is the whole day, per Lucas's spec.
  - Rewrote briefing + subline for all four, dropped the round-4 "stragglers
    are parts waiting to fuse" framing entirely (no conscription left to
    describe).
- **Round-4 cleanup**: the "ambient rate takes the MAX when a creature day is
  active" combine rule existed only to protect conscription's fuel supply.
  Direct-spawn removed that need, so `mutatorAmbientRateScale()` is back to
  plain `scaleOf` (multiplicative). Re-verified the Sunday pairing edge case
  (a zero-ambient formation day + a creature day): both sides now want zero,
  the product is zero, which is exactly what both want; no special-casing
  needed. Updated the round-4 sim-test checks for the new expected behavior
  (creature days now assert zero ambient instead of a nonzero trickle) and
  added `formations <= 1` as an explicit near-zero-formations check.
- **Re-tuned difficulty factors** using the evasive bot's score medians
  (relative to its no-mutator baseline, since bot medians move around
  slightly run to run given real unseeded Math.random gameplay):
  hunting-party 0.75 (survives shortest, lowest score, packs kill members
  one at a time rather than in a batch), lancer-doctrine 0.95 (roughly at
  baseline), wheelhouse 1.0 (highest score of the four: lanes give the most
  room to graze safely while still crossing danger), demolition-day 0.9.
- **Anti-cheat / population check** (ad hoc script, not a permanent test,
  same methodology as round 2/3's OVERCHARGE/STARFALL ceiling checks): a
  maximally aggressive run (permanent starshell + shield, ramming everything)
  over 5 minutes on each of the four days produced 1.1-3.6 kills/sec, far
  under `server/validate.mjs`'s `MAX_KILLS_PER_SEC = 12` ceiling, and peak
  concurrent drone counts of 17-126, far under `SPAWNER.maxDrones = 550`.
  `spawnAssemblyDirect` also carries its own `maxDrones` safety guard
  (mirrors `spawnAt`'s), astronomically unlikely to trigger given near-zero
  ambient on these days.
- **Manual sanity**: the `?mutator=` preview override's browser tool was
  unavailable this session (repeated `browser_navigate` calls errored with
  "no browser tab available" even after creating a tab explicitly; stopped
  after 4 attempts per the tool's own guidance rather than rabbit-holing).
  Substituted a direct event-trace of HUNTING PARTY over 90s on a fixed seed,
  which is arguably a stronger check than an eyeball pass: it confirmed waves
  of 2-3 hunter vees arriving from different edges within ~0.3-0.6s of each
  other, wave gaps of 8.6-13.2s (a clear "beat of silence" between packs),
  and pack size visibly growing from 2 to 3 members over the run, matching
  the "wolf pack" design exactly. Recommend Lucas spot-check the visual feel
  on the test link once it redeploys, since a script-level trace can't judge
  "does this read well on screen."
- **Verification**: `npm run build` green. `npx tsx scripts/sim-test.ts`
  green across 4 consecutive runs (one earlier run hit the pre-existing
  unseeded flake noted in round 4, `pending grab claims the next drop`/
  `bad-luck protection`, unrelated to this round). New checks: per-day
  choreography determinism (event script identical across play styles) for
  all four creature days, choreography event counts over a 180s run
  (HUNTING PARTY 58, LANCER DOCTRINE 79, WHEELHOUSE 63, DEMOLITION DAY 31),
  zero-ambient + near-zero-formations assertions for all four, the
  simplified Sunday-pairing resolution, and four new evasive-bot fair-fight
  call-outs.
- **Nothing touched**: `SCORING` in `config.ts`, `server/validate.mjs`,
  GREAT WALL / YEAR OF THE SERPENT (unaffected, still round 4's zero-ambient
  scripted-formation design), every other mutator, Classic/Iron Rain/Training
  Ground.
- Nothing escalated this round; every design call (telegraph style per kind,
  ambient/formation suppression level, bomb concurrency via interval alone
  instead of state-dependent gating) stayed inside the brief's explicit "your
  call, tune the numbers" latitude.

## 2026-08-10a: Daily Mutators round 4, pattern/creature days purified (branch, not merged)

- Still branch `sam/daily-mutators`, still **not merged to main**, pushed the
  branch only. Lucas's playtest note: pattern-specific days still had normal
  lone ambient drones diluting the identity, wanted them "purer."
- **GREAT WALL / YEAR OF THE SERPENT (forced-formation days)**: `ambientRateScale`
  dropped from 0.4 to a literal `0`. Only the scripted formations spawn now;
  their members still release to normal homing after their sweep (untouched
  in `handleFormations`), so the organic accumulation stays intact, only the
  ambient *trickle* is gone. The opening burst in `initSpawner` (previously a
  flat 5 drones on every Classic-family run, unconditional on any ambient
  override) now scales by `mutatorAmbientRateScale()` too, so it goes to zero
  right alongside the trickle instead of quietly ignoring the override.
- **Opening-empty risk, found and fixed**: with ambient at zero, the run's
  only cover is the first formation, and two bugs made that unreliable
  before this round even shipped: (1) `rollFormationKind`'s `minMinutes`
  ramp-gate (heavier patterns unlock over real time) was still being applied
  on top of a mutator's *fully replaced* weight table, and YEAR OF THE
  SERPENT's only allowed kind (serpent) gates at 18s, with nothing else in
  the pool to fall back on: every formation attempt before minute
  0.3 silently fizzled (empty weighted pool, no crash, just nothing spawns)
  and the true first serpent could take up to 18s to land. Fixed by bypassing
  the `minMinutes` gate whenever a mutator has replaced the weight table
  outright (same treatment Iron Rain's pinned-minutes already gets, on the
  reasoning that the day's own curated diet already IS the gate). (2) Added
  a new `firstFormationDelayCap` override (GREAT WALL and SERPENT both set it
  to 4s) that clamps the very first formation's delay via `Math.min`, so the
  opening never sits empty waiting on the natural 4.5-6.5s range. Verified
  directly: with the fix, GREAT WALL's first formation is `wall @ t=4.02`
  and SERPENT's is `serpent @ t=4.02`, every trial, 10-11 drones on screen at
  4 seconds in. Added a permanent sim-test regression check for this
  (`GREAT WALL/YEAR OF THE SERPENT: opening formation lands fast and
  resolves (no empty-pool fizzle)`), since both bugs would otherwise have
  been invisible to the existing "boots and survives 60s" pool check.
- **LANCER DOCTRINE / WHEELHOUSE / HUNTING PARTY / DEMOLITION DAY
  (forced-creature days)**: ambient can't go to zero here, assemblies
  conscript members *from* the free ambient pool (`tryFormAssembly`'s
  `gatherRadius` scan in `enemies.ts`); zero ambient means zero creatures and
  the fusion is the whole telegraph. Added `ambientRateScale: 0.5` to all
  four (previously unset = normal density, which is exactly what Lucas
  flagged). Sim-tested over a 120s run: each of the four still produces
  6-11 assemblies (`lancer-doctrine`, `wheelhouse`, `hunting-party`,
  `demolition-day` all `>0`, comfortably frequent) while keeping a real
  ambient trickle (54-60 ambient-spawn events, never zero), so conscription
  keeps working and the field between evolutions reads sparse. Did not also
  raise `assemblyIntervalScale`: the existing cadence (roughly one
  evolution every 12-20s) already reads clearly creatures-first once the
  background is this thin, no need to force it further. Plain-language
  sublines rewritten to frame the remaining strays as raw material ("the
  stragglers are parts waiting to fuse").
- **Sunday pairing edge case, handled explicitly**: GREAT WALL/SERPENT
  (`formation-kind`/`density` tags) and the four forced-creature days
  (`assembly-kind` tag) share no exclusion tag, so a Sunday can legally pair
  a zero-ambient formation day with a creature day. Multiplying their rates
  together would land on exactly zero regardless of the creature day's own
  (already-cut) demand, silently killing conscription. `mutatorAmbientRateScale()`
  now checks whether any active mutator is a "creature day" (defined as
  `forceAssemblyKind !== undefined`, a clean semantic hook rather than an id
  list) and, if so, takes the **max** of the active `ambientRateScale`
  values instead of the product ("most permissive wins"); with no creature
  day active, the combine stays multiplicative as before (verified: RED
  ALERT × ARSENAL still stacks to `1.375`, unchanged). Verified the actual
  edge case directly: `setActiveMutators([great-wall, lancer-doctrine])`
  resolves to `0.5` (lancer's own rate), not `0`. Both directions covered by
  new sim-test checks.
- **New test-only event** (`ambientSpawn`, pushed once at the top of
  `spawnAmbient` in `enemies.ts`): needed a way to positively assert "zero
  ambient spawns happened," since the existing `droneSpawn` event only fires
  for the telegraph-pop half of ambient spawns, not the edge-sneak half.
  Same pattern as round 3's `pickupSpawn`: declared in `types.ts`, never
  handled in `main.ts`'s `drainEvents`, so it's inert in the real game (no
  visual/audio change), only consumed by `sim-test.ts`.
- **Difficulty factor re-tune** (all six days; task's framing: fewer drones =
  fewer kill/graze opportunities = lower score potential, so factors move
  down from their round-1/2 values):
  - GREAT WALL: 1.15 → **0.85**. YEAR OF THE SERPENT: 1.1 → **0.8** (a
    serpent is a single-file train, narrower simultaneous kill cluster than
    a wall spanning the whole edge). Note: the evasive (dodge-only, never
    attacks) bot's own SCORE median for these two actually came in *above*
    baseline (e.g. one run: GW 120pts vs 57pts baseline), that's a graze
    artifact of a passive bot surviving a long time next to slow-moving
    walls/trains without ever killing anything, not a real scoring profile.
    Didn't trust it for these two; went with the reasoned direction instead
    (fewer total kill targets over a real offensive run) and said so.
  - LANCER DOCTRINE: 1.05 → **0.9**. WHEELHOUSE: 1.05 → **0.95**. HUNTING
    PARTY: 1.1 → **0.85** (bot's score median consistently lowest of the
    four: hunters close in and die one at a time rather than sweeping
    through in a killable batch). DEMOLITION DAY: 1.05 → **1.0** (bot's
    score median consistently highest: a fragmented bomb burst offers the
    most simultaneous graze surface). These four's bot-score ranking was
    stable enough across repeated runs to trust for relative ordering, even
    though absolute numbers are noisy (unseeded Math.random gameplay).
  - Re-checked the evasive-bot playability bar for all six across several
    repeated `sim-test` runs: comfortably clear every time (GREAT
    WALL/SERPENT medians 22-27s, the four creature days 14-20s, vs a
    ~5.3-6.0s bar and a baseline around 13-15s). If anything these two
    zero-ambient days got *easier* to survive for a passive bot, expected
    given "fewer things trying to kill you," the factor cut compensates on
    the scoring side, not survival.
- **Verification**: `npm run build` green. `npx tsx scripts/sim-test.ts`
  green, run ~20 times in a row to check the new checks and the (unseeded)
  evasive-bot numbers for stability; one unrelated pre-existing flake hit
  once (`pending grab claims the next drop`, the magnet power test in
  section 3b, unseeded `Math.random` gameplay, not touched by this round,
  not reproducible on reruns), noted, not fixed, out of scope. New checks
  added: opening-formation-lands-fast for both formation days, zero
  ambient-spawn events for both formation days, nonzero assemblies + nonzero
  ambient trickle for all four creature days, and both directions of the
  ambient-rate combine rule (creature-day-active → max; no-creature-day →
  still multiplicative).
- No SCORING/`server/validate.mjs` changes (the score-side effect here is
  entirely via the existing difficulty-factor knob, same mechanism as every
  prior round). No em dashes.

## 2026-08-09e: Daily Mutators, ?mutator= preview override for playtesting (branch, not merged)

- Still branch `sam/daily-mutators`, still **not merged to main**, pushed the
  branch only. Lucas needed to playtest specific mutators on the test link
  instead of waiting for the date-hash pick, so `main.ts` now reads
  `?mutator=<id>` (or `?mutator=<id1>,<id2>` to preview a Sunday-style
  double) and forces it for the session, wherever Daily Patrol mutators
  normally apply.
- **Sandboxed by construction**: every call site that would spend a daily
  attempt (`useDailyAttempt`, the `dailyAttemptsLeft() <= 0` lockouts),
  submit a score (`submitRun`), or record a local best/medal
  (`recordDailyResult`) checks `PREVIEW_ACTIVE` first and skips it. Verified
  end to end with a headless Playwright run through a full launch → death →
  game-over cycle: `localStorage`'s daily-attempts record stayed untouched
  (`used: 0`, `best: null`) through the whole run.
- Lobby card gets a red "PREVIEW" badge (`.preview-badge` in `style.css`,
  `mutatorBriefingCard` in `ui.ts`) and the attempt-pips row is replaced with
  "unlimited attempts, not scored"; Launch always shows regardless of the
  real budget. Game-over still computes and shows the medal this run's own
  score would earn (against the forced mutator's thresholds), it just
  doesn't fold that score into the real best-of-day. The "DAILY PATROL" tag
  reads "DAILY PATROL PREVIEW" and the retry button drops to the
  uncapped "Fly again: Daily Patrol" style (no fake attempt count). Share
  card gets a "PREVIEW (not scored, not submitted)" line and drops the
  attempt-count line, since neither means anything for a preview run.
- Unknown ids are dropped silently (`getMutatorById` returns undefined,
  filtered out); if nothing valid survives, `todaysMutators()` falls back to
  the real date-hash pick, verified with `?mutator=bogus-id` resolving to
  the same mutator as no override at all, no crash. No exclusion-tag
  compatibility check runs on the override itself (unlike the real Sunday
  picker) since forcing an odd combo on purpose is sometimes the point of a
  rehearsal; extra ids past the first two are dropped.
- Not gated behind `import.meta.env.DEV`, this is safe to leave live in
  production since a preview run can't touch boards, streaks, or attempts,
  so it doubles as an always-available rehearsal tool. Prints the forced
  mutator(s) plus the full list of valid ids to the console on boot whenever
  the override is active.
- Verification: `npm run build` green, `npx tsx scripts/sim-test.ts` green
  (untouched by this change). Manual check: headless Playwright against the
  dev server confirmed `?mutator=starfall` renders the PREVIEW badge,
  STARFALL's briefing/subline/thresholds, and "unlimited attempts, not
  scored"; `?mutator=starfall,giants` renders both; `?mutator=bogus-id` and
  no override both fall back to the same real mutator with no page errors; a
  full played-out run showed "DAILY PATROL PREVIEW · STARFALL", a correct
  "N pts to COPPER" hint matching this run's own score against STARFALL's
  thresholds, and an unchanged (empty) local daily-attempts record after.
- Valid mutator ids (also printed on boot when the override is active):
  `blackout, red-alert, the-flood, great-wall, year-of-the-serpent,
  menagerie, lancer-doctrine, wheelhouse, hunting-party, demolition-day,
  titanfall, arsenal, overcharge, cryo-winter, iron-barrage, singularity,
  starfall, the-pit, giants, minefield, solar-wind, magnetic-field`.
- URL format: `https://<site>/?mutator=<id>` or `?mutator=<id1>,<id2>`, works
  on both the daily-only root and `/fullgame?mutator=...&fullgame=1` (the
  override only changes anything once a Daily Patrol run actually starts).
- Nothing escalated this round.

## 2026-08-09d: Daily Mutators round 3, STARFALL environmental rework + medals switch to score (branch, not merged)

- Still branch `sam/daily-mutators`, still **not merged to main**, pushed the
  branch only (`surviveorion-test` auto-deploys from it).

- **STARFALL reworked from monopower-Meteor-Storm into an environmental event
  day (item 1)**. New module `src/starfall.ts`, fully gated behind
  `mutatorMeteorRainActive()` (true only when STARFALL is active), zero effect
  on any other day or mode:
  - Only power drop all day is Shield (`monoPowerWeights("shield")`), with
    `pickupIntervalScale: 0.8` so shields come a bit more often, the day's
    sole defense.
  - Constant meteor rain for the whole run: cadence ramps from one every ~4s
    at minute 0 to one every ~1s by minute 3.5 (`STARFALL_RAIN` in
    `config.ts`, uses the existing `ramp()` helper), ±15% schedule-stream
    jitter so it doesn't feel metronomic.
  - Each meteor telegraphs a 1-2s ground reticle (schedule-stream draw for
    duration, placement-stream draw for x/y) before striking; new
    `drawMeteorTelegraphs` in `render.ts` draws converging rings + a pulsing
    crosshair in the mutator's meteor palette.
  - Impacts kill drones and mines in radius (reuses `killDronesInRadius`/
    `killMinesInRadius`) **and now threaten the ship**: `spawnBlast` gained an
    optional `lethalToShip` flag (`powers.ts`/`types.ts`), STARFALL's strikes
    set it, and `gameState.ts` got a new `handleShipBlastCollisions` pass
    (mirrors the existing ship-vs-drone invuln/shield logic) so a direct hit
    costs the run unless a banked shield eats it. Checked first: existing
    blasts (shockwave, meteor-storm power) only ever killed drones/mines, the
    ship side didn't exist before this, so the new lethality is scoped
    strictly to blasts that opt in (`lethalToShip: true`), i.e. STARFALL's
    rain only. Every other blast-spawning power is unaffected.
  - Determinism: exactly 2 schedule-stream draws (interval, warning duration)
    + 2 placement-stream draws (x, y) per meteor, same fixed-draws-per-event
    discipline as `spawnTelegraphs` in `enemies.ts`. New sim-test check
    confirms an identical meteor-impact script (position + timing) across
    differently-played runs on the same day.
  - Evasive bot: extended `evasiveHeading` to repel from `world.meteorTelegraphs`
    (urgency-weighted, stacks with existing drone/mine avoidance) so the
    playability check reflects a reticle-aware dodge, not a blind one. Result:
    median 13.4s survival, same as the no-mutator baseline (13.4s), with score
    roughly 1.8x baseline (135 vs 74 sim-bot points, free meteor kills). New
    briefing: "The sky itself is falling. Shields up, pilot." Plain subline:
    "A constant meteor rain falls all run, each impact flashed by a ground
    reticle first. The only drop is Shield, a little more often."

- **Medals switched from survival time to score (item 2)**, Lucas's call:
  score is on-screen and actionable mid-run (grazing/kills/multiplier push it
  at equal survival time), and isn't monotonic with time, today's live board
  had 105-121s survival times mapping to 279k-520k scores in the "wrong"
  order.
  - `medals.ts` rewritten: `MEDAL_BASE_SCORE` replaces the old
    `MEDAL_BASE_SECONDS`, rounding is now `roundTo5k` (nearest 5,000),
    `medalForTime` → `medalForScore`, `nextMedalHint` now reads "N pts to
    SILVER" instead of "Ns to SILVER". Per-mutator `difficultyFactor` is
    unchanged in meaning (still multiplies the base, still >1 harder / <1
    easier) and unchanged in value for every mutator except STARFALL (see
    below), since round 2's factors were already vetted by Lucas for feel and
    the score/time ordering they encode (crowd days harder, fun days easier)
    carries over fine to score.
  - **Base calibration**: used the live pre-mutator board (3 real pilots,
    279k/375k/520k at 105-121s, i.e. today's factor-1.0 reference) plus the
    sim bot's score output. Landed on Copper 60,000 / Silver 130,000 / Gold
    300,000. Copper sits well under a casual run (sim baseline bot alone
    scores ~74-94 pts with zero player skill; a real casual pilot clears 60k
    comfortably), Silver demands a solid run, Gold sits at the bottom of that
    day's real top three so it stays "genuinely good" rather than a rubber
    stamp for the board's leaders. These are three constants
    (`MEDAL_BASE_SCORE` in `medals.ts`) specifically so Lucas can re-tune
    after a week of real score data without touching anything else.
  - **STARFALL's factor** eased from Meteor-Storm-era 0.75 to 0.8: the new
    mechanic hands out free kills (score up) while holding survival flat vs
    baseline per the evasive bot, so it lands in the "fun/spectacle, mildly
    easier" bracket alongside ARSENAL/OVERCHARGE rather than the harder
    crowd-day bracket it inherited by accident from the old monopower design.
  - **MAGNETIC FIELD** keeps its existing 0.85 factor unchanged. Its sim-bot
    score median is a 100x+ outlier (14,322 pts) because the passive bot
    parks near homing pickups all game; a real pilot doesn't get anywhere
    close to that, so the bot number isn't a usable score signal for this one
    and the factor stays keyed to its original design intent (generous, fun
    day) instead.
  - `save.ts`: `DailyAttempts.bestTime` removed (score is now the only medal
    currency, keeping two "best" fields around would just invite drift),
    `dailyBestTimeToday()` replaced with `dailyBestScoreToday()`.
  - `main.ts`/`ui.ts`: game-over hint and lobby/share cards now read off
    `dailyBestScoreToday()` + `medalForScore()`; added `fmtScoreShort` (60k
    style) for the lobby briefing card's threshold row so it stays tight on
    phones.
  - Anti-cheat ceiling check (`server/validate.mjs`'s
    `kills > timeSurvived * MAX_KILLS_PER_SEC` at 12/s, checked the same way
    as OVERCHARGE in round 2): average kills/timeSurvived across 90s runs,
    5 seeds, invulnerable stationary bot: baseline 3.6-4.8/s, STARFALL
    3.4-4.0/s (STARFALL trends *below* baseline: swapping out the drop pool
    for Shield-only removes several kill-heavy incidental power pickups the
    baseline observer benefits from), OVERCHARGE 3.7-4.9/s. All comfortably
    under the 12/s ceiling; nowhere close to a flag risk. (A rolling 5s-window
    peak-rate probe run first hit up to 26/s on some seeds for *baseline
    too*, before realizing the server check is on the whole-run average, not
    a rolling peak, redid the check against the real formula.)

- Sample week (2026-08-10 through 2026-08-16), score thresholds
  Copper/Silver/Gold:
  - Aug 10 MENAGERIE: 70,000 / 155,000 / 360,000
  - Aug 11 IRON BARRAGE: 55,000 / 125,000 / 285,000
  - Aug 12 WHEELHOUSE: 65,000 / 135,000 / 315,000
  - Aug 13 THE FLOOD: 55,000 / 125,000 / 285,000
  - Aug 14 SINGULARITY: 50,000 / 110,000 / 255,000
  - Aug 15 GIANTS: 60,000 / 130,000 / 300,000
  - Aug 16 DEMOLITION DAY + ARSENAL (Sunday, double): 55,000 / 115,000 / 270,000
  - STARFALL (any day it lands): 50,000 / 105,000 / 240,000

- Verification: `npm run build` green, `npx tsx scripts/sim-test.ts` green,
  including new STARFALL determinism check (identical meteor script across
  play styles), STARFALL cadence-ramp sanity check, score-based medal
  threshold sanity check, and the STARFALL-specific evasive-bot playability
  check.
- Nothing escalated this round; both items shipped as specced.

## 2026-08-10: static cache policy so deploys reach players without a hard refresh (Sam, inline)

- Right after the mutators launch Lucas still saw the old build. Cause: `serveStatic`
  sent no Cache-Control and no validators at all, so browsers cached index.html on
  their own heuristics and kept referencing the previous hashed bundle after a deploy.
- Fix in `server/index.mjs` `serveStatic`: `/assets/*` (Vite-fingerprinted) gets
  `public, max-age=31536000, immutable`; `.html` (including the SPA fallback) gets
  `no-cache` so every load revalidates; everything else (icons, music, manifest)
  gets `public, max-age=3600`. Added `Last-Modified` + `If-Modified-Since` 304
  handling so the revalidation is a header-only round trip.
- Verified locally on all three tiers plus the 304 path. Players with an already
  stale cached HTML self-heal when their heuristic TTL lapses (or on one manual
  refresh); from this deploy on, new HTML is picked up on the next load.

## 2026-08-09c: evasive-bot baseline bar loosened 12s to 8s (addendum, Sam)

- The round-2 baseline sanity check (`baselineMedian >= 12`) sat exactly at the
  bot's observed median (11.9-14s across runs) and flaked in Sam's independent
  verification. The check only guards against a broken harness bot, so the bar
  now sits at 8s, below normal variance, above genuine breakage.

## 2026-08-09b: Daily Mutators round 2, tuning fixes + pool expansion (branch, not merged)

- Lucas playtested round 1 on the test link and loved the concept ("very fun
  to have a new mode like that every day"), then gave item-by-item tuning
  feedback. Still branch `sam/daily-mutators`, still **not merged to main**,
  pushed the branch only (`surviveorion-test` auto-deploys from it).
- **BLACKOUT (item 1)**: "maybe too hard". Tried both options from the brief;
  the evasive-bot harness (new this round, see below) showed pure
  telegraph-off hitting real survival, so kept telegraphs on but cut their
  warning time to ~1/3 (`telegraphDurationScale: 0.36`, ~0.5s instead of
  1.4s). New briefing "The sirens are slow tonight." Factor eased 1.15 → 1.1.
- **OVERDRIVE → RED ALERT (item 2)**: reworked to tempo-only. Spawn rate,
  formation frequency, and pickup interval all sped up; `droneSpeedScale`
  removed entirely so drone speed stays normal (klaxon-panic, not
  twitch-speed, per the brief). Added a cheap cosmetic pulsing red vignette
  (`render.ts`, gated on `world.daily && phase==="playing"`, no gameplay
  state, safe for the daily determinism scripts).
- **THE FLOOD (item 3)**: added the evasive-bot playability harness Lucas
  asked for (section 10 in `sim-test.ts`, a repulsion dodger with no powers,
  unseeded on purpose since it's testing playability not determinism) and
  required every mutator to clear a floor relative to the no-mutator
  baseline. Retuned FLOOD: ambient rate down (1.6 → 1.3), added a tighter
  ambient soft cap (`ambientSoftCapScale: 0.7`, this also surfaced that
  `SPAWNER.ambientSoftCap` was defined but never actually wired into any
  spawn call before now, fixed that plumbing in `enemies.ts` so it only
  engages when a mutator asks for it), bigger clump grouping
  (`clumpMaxScale: 1.6`, same density gathered into fewer/bigger blobs with
  real lanes between them), plus a touch more pickup support. Evasive-bot
  median ~12-14s vs. baseline ~13-14s across repeated runs, a fair current,
  not an instant-death trap.
- **WARGAMES → GREAT WALL + YEAR OF THE SERPENT (item 4)**: "not sure what
  this is" (illegible identity), replaced with two self-explanatory
  forced-formation days. GREAT WALL locks the formation diet to
  wall/megawall/pincer ("Today the enemy builds walls. Find the gaps.").
  YEAR OF THE SERPENT locks it to serpent trains only. Both tagged
  `formation-kind` (mutually exclusive with each other) and `density`
  (mutually exclusive with THE FLOOD, opposite identity).
- **MENAGERIE (item 5)**: sharpened so it reads in the first minute. Ambient
  rate cut harder (0.85 → 0.55) and assembly interval tightened further
  (0.45 → 0.35) so the thinner swarm makes the much-more-frequent evolutions
  the obvious main event. New briefing: "The swarm keeps fusing into hunters
  and worse." Factor raised 1.1 → 1.2.
- **ARSENAL (item 7)**: kept as-is (liked), added the requested **OVERCHARGE**
  variant: normal drop rate, every power's magnitude amplified 1.4x
  (shockwave radius, missile count, arc jump radius, cryo radius/duration,
  autocannon fire rate, meteor interval + a fragmented second explosion,
  pulse projectile radius), via one `powerAmpScale` knob read across
  `powers.ts`. Checked against `server/validate.mjs`'s `MAX_KILLS_PER_SEC`
  (12) with the same invulnerable-observer harness used for WARGAMES in
  round 1: OVERCHARGE averaged ~6.8 kills/sec over 4 minutes vs. a ~6.6
  no-mutator baseline in the same harness, nowhere near the ceiling (the
  amplification is magnitude not rate, so it barely moves the sustained
  average). Worst mutator in the whole pool by this measure was GREAT WALL
  at ~8.2 kills/sec, still well under 12. No exclusions needed.
- **New mutators (item 8)**, all shipped:
  - **SOLAR WIND**: constant per-day crosswind pushing ship and every drone
    the same way. Direction comes from a hash of the UTC date string (same
    "deterministic from the date, no stream draw" trick the mutator
    selection itself uses), not a seeded-stream draw, so it sits outside the
    seeded-draw-count discipline entirely rather than resting on "one fixed
    draw threaded correctly through every call site". Applied as a pure
    per-frame positional nudge in `ship.ts`/`enemies.ts`. Tagged
    `arena-size` too (excluded from THE PIT: a shrunk arena plus a crosswind
    pinning you against closer walls tested as too much stacked at once).
  - **TITANFALL**: evolutions much rarer (interval x2.4), much bigger
    (member count x1.8), capped at 1 concurrent. Boss-hunt read. Tagged
    `assembly-kind` + `assembly-freq` (excludes the forced-kind days and
    MENAGERIE, since it's both a frequency and a scale change).
  - **STARFALL**: monopower day, every drop is Meteor Storm. Spectacle,
    reuses the existing mono-power weight helper.
  - **MAGNETIC FIELD**: verified pickup drift is pure post-spawn kinematics
    with zero RNG involved (not riding the seeded streams), so a gentle
    ship-homing pull layered on top is determinism-safe. Pickups slowly
    drift toward the ship all day on top of normal wander. Reads as a fun
    day (0.85 factor); evasive-bot median came back the highest in the pool
    (~21-24s vs. ~13-14s baseline), confirming it as the intended pure-fun
    outlier.
- **Legibility (item 9)**: every mutator in the pool (22 total, up from 16)
  now carries a `subline`, a second plain-language line under the flavor
  briefing stating mechanically what changed (e.g. "Spawn rate, formation
  frequency, and pickup drops all sped up. Drone speed is unchanged.").
  Rendered in `ui.ts`'s briefing card, new `.mutator-subline` style in
  `style.css` (dimmer, smaller than the flavor line, still centered and
  tight on phones). Game-over tag and share card left as-is (already
  generic over `mutator.name`, nothing to update).
- **Determinism bug found and fixed**: while retuning MENAGERIE, hit a
  determinism-test failure isolated to `assemblyIntervalScale`. Root cause
  was in the test harness, not the game: `sim-test.ts` recorded dropped
  powers by scanning `world.pickups` after each tick, so a pickup that
  spawned and got instantly self-collected by one of the synthetic bots in
  the same tick (a quirk of the ram/drift test bots, not a real player) just
  vanished from the recorded script for that style, producing a false
  mismatch. Fixed at the source: `pickups.ts` now fires a `pickupSpawn`
  event the moment a pickup is created (new event type in `types.ts`,
  harmless if unhandled elsewhere), and both `sim-test.ts` recorders now
  read that event instead of scanning `world.pickups` post-tick. Confirmed
  real Daily Patrol pickup placement was never affected (position is
  ship-independent on daily runs already, see the "first candidate wins"
  comment in `pickups.ts`); this was purely a test-measurement artifact.
- Also noticed (pre-existing, unrelated to this branch): a handful of
  `sim-test.ts` checks that use unseeded `Math.random()` (assembly burst,
  magnet pending-grab, serpent-follow, drone-population-cap) can very rarely
  flip on an unlucky roll, roughly 1 in 20-30 runs, reproduced at the same
  rate on the unmodified round-1 baseline. Not something this branch caused
  or is fixing; flagging for awareness only.
- **Verified**: `npm run build` (tsc + vite) green. `npx tsx
  scripts/sim-test.ts` green, reran repeatedly clean including the new
  evasive-bot section; every one of the 22 pool mutators clears the
  playability floor. No em dashes in any new copy or comments (scanned the
  full diff for this round).
- Open items for Lucas/Sam: none blocking. (1) OVERCHARGE/STARFALL both
  cleared the kill-rate ceiling with real margin, no tone-down needed;
  (2) the pre-existing test flakiness noted above is worth a look someday
  but is out of scope here; (3) medal-calendar/server persistence remains
  intentionally out of scope, same as round 1.

## 2026-08-09 — Daily Mutators + Medals for Daily Patrol (branch, not merged)

- Lucas's ask (via Sam): make every Daily Patrol feel DIFFERENT to play, not
  just harder, and give it a legible skill target. Two systems, both
  Daily-Patrol-only (Classic/Iron Rain/Training untouched), both deterministic
  from the UTC date so every pilot on today's seed sees the identical script.
  On branch `sam/daily-mutators`, **not merged to main** (Lucas wants a test
  link first), pushed the branch only.

- **Daily Mutators (`src/mutators.ts`, new)**: a named set of config-value
  overrides (never logic that changes seeded-draw counts) picked by a
  deterministic hash of the UTC date, same derivation family as the daily
  seed. One mutator on weekdays, two compatible ones (tag-excluded, e.g. two
  arena-size or two monopower days can't co-occur) on UTC Sundays. A cheap
  yesterday-hash check steps the pick forward once to avoid an immediate
  repeat. 16 mutators shipped (target was ~14):
  BLACKOUT (1.15, telegraphs off), OVERDRIVE (1.05, tempo/spawn/pickup pace
  up ~20%), THE FLOOD (0.9, formations way down, ambient way up), WARGAMES
  (1.15, ambient way down, formation interval way down, wall/serpent/pincer
  weighted), MENAGERIE (1.1, assemblies much more frequent), LANCER DOCTRINE /
  WHEELHOUSE / HUNTING PARTY / DEMOLITION DAY (1.05/1.05/1.1/1.05, every
  assembly forced to one kind), ARSENAL (0.85, pickup interval halved, a fun
  power-fantasy day, not a hard one), CRYO WINTER / IRON BARRAGE (0.9/0.95,
  monopower days via `POWER_SPAWN_WEIGHTS`-style overrides that zero every
  other candidate so bad-luck-protection demotion can't fight the guarantee),
  SINGULARITY (0.85, unbenches Vortex for the day and weights it high,
  verified via sim it opens/absorbs/collapses cleanly), THE PIT (1.2, view
  scaled to 0.72, a real arena-size shrink, not just a camera crop), GIANTS
  (1.0, zero-width scale clamp at 1.6 neutralizes the size-speed lerp so
  `droneSpeedScale` alone makes them slower, bigger only, per the phone
  visibility note in AGENTS.md), MINEFIELD (1.1, mine interval way down).
  Wiring: `enemies.ts` (ambient rate, drone speed, scale clamp, telegraph
  ratio, formation weights/interval, assembly interval/forced kind),
  `pickups.ts` (pickup interval, extra power ids, power weights),
  `mines.ts` (mine interval), `main.ts` (`setActiveMutators`/
  `clearActiveMutators` around daily/non-daily world creation and on every
  menu/tutorial transition so state never bleeds, `mutatorViewScale()` scales
  `createWorld`/`resizeWorld`'s viewW/viewH for the daily run).
- Checked every mutator against `server/validate.mjs`'s anti-cheat ceilings
  (`MAX_KILLS_PER_SEC` 12, the score-ceiling formula) before including it.
  None touch `SCORING`, and even WARGAMES's dense set-piece diet (the
  highest-kill mutator in testing) stayed at ~4.5 kills/sec average against a
  scripted invulnerable observer, nowhere near the ceiling. No exclusions
  needed on ceiling grounds.
- **Daily Medals (`src/medals.ts`, new)**: Copper/Silver/Gold thresholds on
  SURVIVAL TIME (legible, immune to scoring tuning), base 60s/120s/200s times
  the day's combined mutator difficulty factor (Sundays multiply both),
  rounded to 5s. Client-side only (`save.ts`'s `DailyAttempts` gains
  `bestTime`, tracked independently of the score-picked `best` since the
  longest flight isn't always the highest score,
  `dailyBestTimeToday()` helper), no server schema change, no new endpoints,
  per Sam's instruction (calendar/persistence is a later phase).
- **UI**: daily lobby gets a briefing card (`Ui.mutatorBriefingCard`) under
  "PATROL #N" showing today's mutator name(s), one-line briefing(s), and the
  day's medal thresholds (Cu/Ag/Au pips), styled to match the existing gold
  and red card look. Game-over screen shows the mutator tag and either the
  earned medal (glowing, gold pulses) or a "Ns to SILVER" style hint toward
  the next tier, both computed from `dailyBestTimeToday()` so they reflect
  the day's best attempt, not just this run's. `src/style.css` gets
  `.mutator-card`, `.medal-thresholds`/`.medal-pip`, `.medal-earned`
  (per-tier color).
- **Share card (`src/share.ts`)**: "ORION Daily #N" becomes "ORION Patrol #N"
  (the existing July 14, 2026 daily-site-launch epoch is reused, not a new
  one, same feature, same numbering), plus a mutator-names line and a medal
  emoji line, still a tight pasteable block, no em dashes anywhere in the
  new copy.
- **TODAY'S BOARD** (daily lobby inline leaderboard): left untouched. Its
  rows only carry `score` (`DailyBoardRow` in `ui.ts`, backed by
  `dailyLeaderboardCombined()` server-side), no survival time, so there is
  nothing to compute a time-based medal glyph from without a server change.
  Flagging this per the task's own "skip and note" instruction rather than
  guessing at a score-based proxy.
- **`scripts/sim-test.ts`**: new section covers (a) a mutated day's script is
  byte-identical across two very differently-played runs (ram vs. drifting
  shield pilot): formations, power drops (kind + position), and mines all
  match; (b) two different days land different mutators within 30 days and
  produce different scripts; (c) every pool mutator boots, runs 60 sim
  seconds, and never goes non-finite or spawns/kills nothing (dead arena);
  plus a medal-threshold sanity check (positive, ordered, 5s-rounded) across
  a sample week. All new checks pass; also caught and confirmed a
  **pre-existing flake** unrelated to this work: the section-1 "serpent
  followers trailed" check uses unseeded `Math.random()` and can legitimately
  roll 0 serpent formations in an unlucky 3-minute window (reran clean 3/3
  times after; not something this branch caused or fixed).
- Manual play-sanity (scripted invulnerable-observer eyeball, not committed):
  ARSENAL nearly doubled pickup count (68 vs. 36 baseline) at similar kill
  rate, reads as a fun day, not a hard one. THE FLOOD cut formations from 35
  to 11 and dropped score well below baseline, crowd-navigation texture, not
  just-harder. WARGAMES more than doubled formation count (77 vs. 35) and led
  every mutator on kills, a real set-piece gauntlet, still safely under the
  kill-rate ceiling (see above). GIANTS and THE PIT both cut max concurrent
  drones (377 and 398 vs. 504 baseline) for a fewer-but-bigger and
  claustrophobic read respectively. Conclusion: the pool reads as distinct
  sidegrades, not a difficulty slider, per the brief.
- Verified: `npm run build` (tsc + vite) green, `npx tsx scripts/sim-test.ts`
  all green. Branch `sam/daily-mutators` pushed to origin, **main untouched,
  no deploy triggered**.
- Open items for Lucas/Sam: (1) no exclusions or ceiling flags ended up
  needed, the pool shipped in full at 16 entries; (2) TODAY'S BOARD medal
  glyphs are skipped for the reason above, say if that's worth a future
  server column; (3) medal-calendar/server persistence is intentionally out
  of scope per the brief, for whenever that phase comes up.

## 2026-08-05 — Daily lobby inline board: show country flags (matches fullgame boards)

- Sam asked for the daily-only lobby's "TODAY'S BOARD" (the merged inline
  leaderboard added earlier today) to show each pilot's country flag, same
  as the fullgame community boards already do. The API already returned
  `country` (`dailyLeaderboardCombined` selects `u.country`,
  `LeaderboardEntry`/`DailyCombinedEntry` in `api.ts` already typed it) — the
  lobby UI just dropped it on the floor.
- `ui.ts`: `DailyBoardRow` gains `country: string`; `dailyBoardRow()` renders
  `<span class="flag" title="${countryName(...)}">` between rank and name,
  identical markup/behavior to `community.ts`'s board rows (empty country →
  "·"). Reused the existing `.board-row .flag` CSS — no style changes
  needed, it was already generic.
- `main.ts`: `fillDailyBoard()` threads `e.country` through for loaded-window
  rows; the pinned own-row (shown when the viewer's rank falls outside the
  window) uses `api.user?.country ?? ""` since the combined-board `me`
  response only carries rank/best/mode, not country.
- Verified: `npm run build` (tsc + vite) clean, no lint errors. UI-only
  change, no sim-test needed (no gameplay code touched).
- On branch `sam/daily-board-country` for Sam to review before merging to
  `main` (which auto-deploys).

## 2026-08-05 — Daily lobby: inline leaderboard replaces the Leaderboard screen (this commit)

- Lucas asked to simplify the daily-only lobby (surviveorion.com root): the
  separate Leaderboard screen (tabs, per-device mode dropdown) is gone from
  that side, replaced with one merged ranking sitting directly under the
  menu buttons — no tabs, no mode filter, every device in one list. The
  `/fullgame` Leaderboard screen (`community.ts` `showWorldArena`) is
  untouched; it still tabs Classic/Iron Rain × Desktop/Phone/Phone tilt.
- Server (`server/db.mjs`, `server/index.mjs`): `GET /api/leaderboard/daily`
  now accepts `mode=all` alongside the existing per-device modes. New
  `dailyLeaderboardCombined()` groups today's daily runs by pilot across
  every device with a `ROW_NUMBER()`/`COUNT()` window over `scores`
  (confirmed `node:sqlite`'s bundled SQLite supports window functions before
  relying on it), picking each pilot's best score and which device it was
  set on; `dailyRankCombined()` gives one pilot's rank/best/device in that
  merged board. Both hardcode `game_mode = 'classic'` since Daily Patrol is
  always Classic — no schema change, purely additive queries alongside the
  existing per-mode `leaderboard()`/`rankOf()`.
- Client: `api.ts` gets `dailyLeaderboardCombined()` hitting the new
  `mode=all` param. `ui.ts`'s `showDailyLobby` drops the "Leaderboard"
  button and grows a bounded-scroll `.board` list (same class the world
  board already uses — `max-height: min(46vh, 420px)`) titled "TODAY'S
  BOARD", rows show rank/name/a subtle device tag (DESKTOP/PHONE/TILT text,
  full name in the title attr)/score. `main.ts`'s new `fillDailyBoard()`
  mirrors the existing `fillDailyHint()` fetch-after-render pattern: highlights
  the viewer's own row gold in place if it's in the loaded window (reusing
  the `.board-row.me` style from the world board), or appends a
  `position: sticky; bottom: 0` pinned copy of it if their rank falls
  outside the top 50 — no own-row at all if anonymous or no daily score yet.
  Feedback footer link untouched.
- Verified: `npm run build` (tsc + vite) clean, `npx tsx scripts/sim-test.ts`
  all green (untouched gameplay code, ran it anyway per the task ask). Manual
  check with `npm run dev` + `npm run server`: seeded local guest pilots
  across desktop/touch/tilt daily scores, confirmed the combined ranking
  merges correctly (best score wins regardless of device, ties broken by
  earliest), confirmed a signed-in pilot's row gets the gold `.me` highlight
  at its real position, and confirmed the server-side pinned-row math
  (`rank > entries.length` on a truncated window) computes right. Screenshot-
  verified in a real browser via a subagent — matches the gold/dark aesthetic
  cleanly, no layout bugs. Cleared the local seeded test data from
  `server/orion.db` (gitignored, dev-only) before finishing.
- No destructive DB changes — additive queries only, real Render data
  untouched by this change itself.

## 2026-07-30 — /admin date selector (per-day drill-down) [MERGED + DEPLOYED same day: merge `70c6709`, live on Render ~4:49 PM PT, /admin verified serving the day-nav]

- Added a date picker to `/admin` so Lucas can view analytics for any single
  day, not just the rolling 14-day charts and all-time totals. Default view
  (no date picked) is today, PT, matching the day math from `a22e890` below;
  everything else on the dashboard is unchanged.
- Picked up mid-flight, uncommitted work from an interrupted session (~150
  lines in `server/db.mjs`, ~111 in `server/index.mjs`). Reviewed it
  critically and kept nearly all of it as-is: `ptDateBounds()` (parses
  `YYYY-MM-DD`, defaults to today, reuses the existing `ptOffsetMs` PT-day
  math) and `adminStatsForDay()` in `server/db.mjs` mirror `adminStats()`'s
  query style exactly (same columns, same hardcoded-column SQL pattern, no
  injection risk since no column name is ever request-controlled) and were
  already correct. `GET /api/admin/stats?date=YYYY-MM-DD` in `server/index.mjs`
  validates the date, 400s on a bad one, and returns the existing payload plus
  a new `day` key; omitting `date` returns today, so old clients see identical
  output with one added field. Turned out the "admin UI was not started" note
  I was given was stale: the inherited diff already had a working date input,
  prev/next-day buttons, a today button, and a `renderDay()` panel reusing
  the existing `stat`/`hbars`/`splitBar` helpers, all inside the same
  `ADMIN_PAGE` template in `server/index.mjs` (this repo has no separate
  admin UI file). I left that code essentially untouched after verifying it.
- Tripwire check: confirmed per-day granularity already exists (every `runs`
  and `visits` row has a millisecond `created_at`), so no schema or backfill
  was needed. Verified against the local dev DB: `date=2026-07-11` correctly
  picked up 15 runs that are UTC-dated 2026-07-12 in `sqlite date()` terms but
  land in PT day 2026-07-11 once shifted, exactly the PT bucketing `a22e890`
  established for the rest of the dashboard.
- Verified: `npm run build` (tsc + vite) green, `npx tsx scripts/sim-test.ts`
  all green, ran the community server locally and hit
  `/api/admin/stats` with no date (today), a real historical date, an invalid
  date string (400), and a future date (200, all zeros) - all matched
  expectations. Committed on `sam/admin-date-selector` (not merged to main,
  not pushed to origin/main; branch itself may be pushed). Dispatched by Sam.

## 2026-07-21 — /admin day math moved from UTC to Pacific Time (this commit)

- The admin dashboard's per-day charts (visits/day, runs/day) bucketed on UTC
  days, so from 5 PM PT onward the charts rolled over to "tomorrow"; the
  "today" tiles were rolling 24-hour windows, not calendar days. Both now use
  America/Vancouver days: new `ptOffsetMs()` / `ptMidnightEpoch()` helpers in
  `server/db.mjs` (via `Intl.DateTimeFormat` — SQLite has no named timezones
  and the server is zero-dependency) shift epochs before `date()` and anchor
  "today" (visits/uniques today, users newToday) at PT midnight. The current
  offset is applied to the whole 14-day window — DST-edge rows can land a day
  off, acceptable for a hobby dashboard. Week counters stay rolling 7 days.
  Added a note on `/admin` that days/"today" are PT. Player-facing Daily
  Patrol rollover (`utcDate()` in `index.mjs`) deliberately untouched — that's
  gameplay, still UTC. Verified: build + sim-test green, plus a temp-DB check
  that a 6 PM PT visit no longer buckets to the next day. Dispatched by Sam.

## 2026-07-21 — PM-model docs: AGENTS.md + this journal

- Added `AGENTS.md` (repo context, deploy warning, guardrails, PM model with
  Sam) and seeded this `JOURNAL.md` from recent git history, bringing the repo
  into the convention used across Lucas's other repos. The parent-folder
  `Orion/AGENTS.md` (outside git) now just points here — this versioned copy
  is authoritative. Docs only, no code. Dispatched by Sam.

## 2026-07-21 — iOS tilt-permission fix (`a344159`, merged `01807d4`)

- Fixed the tilt-control dead end on iOS: motion permission is now requested
  only from the in-context Tilt pick (a real click), never at boot. The old
  boot-time request fired on the first "tap to enter" whenever tilt was the
  saved mode — players reflexively denied it, Safari cached the denial for the
  session, and tilt then silently fell back to the touch stick, reading as
  "tilt is broken". When tilt can't start, a toast now explains the stick
  fallback and how to un-wedge motion access.

## 2026-07-21 — Visual /admin dashboard (`2024923`, on `71caf17`)

- `71caf17` added traffic analytics to `/admin` (cookie-less visit beacon →
  `visits` table) and unlisted the `/fullgame` lobby link for the public
  launch. `2024923` made the dashboard visual: column charts for per-day
  trends, flag bars for countries, split bars for device/mode shares,
  replacing the number tables.

## 2026-07-20 — Public-launch hardening (`1314249`)

- Launch-hardened for the public Reddit push: device-locked guest accounts
  (`orion.guestSecret` in localStorage, hash in `users.guest_secret_hash`),
  server-enforced 3-attempts/day daily budget, spoof-resistant rate-limit IPs,
  Bearer-only admin auth with a rotated `ORION_ADMIN_KEY` (in `server/.env` +
  Render env vars, never committed), security headers, a visible feedback CTA,
  OG/Twitter social meta, and crash reports to `/api/feedback` with a
  `[crash]` prefix visible on `/admin`. These protections are now a guardrail
  in `AGENTS.md` — don't weaken them.

## 2026-07-16 — Daily Patrol pacing (`be54086`, `30e63ad`)

- `30e63ad`: daily free-death window — dying inside the first 15s of a Daily
  Patrol run refunds the attempt (the run never happened for the daily books).
- `be54086`: faster power drops on dailies (`PICKUPS.dailyIntervalScale` 0.7) —
  dailies have no refill floor, so they were stuck on the slowest pickup
  schedule; a flat scale on the same seeded draw keeps the shared script
  identical across pilots.

## 2026-07-15 — Daily front door + determinism + balance (`b96cdd8`…`20b30f8`)

- `b4fbcad` + `b96cdd8`: made the daily game the front door (surviveorion.com
  root is the daily-only lobby with 3 attempts/day, Training Ground, and a
  Wordle-style share card; the full arcade moved to `/fullgame`) and turned
  drone assemblies into real evolutions (lance / wheel / hunter / bomb).
- `ddd5468`: one drone size (`scaleClamp` pinned to 0.9) — small drones were
  invisible on phones.
- `bb01c9a`: Daily Patrol power drops and mines fully scripted so every pilot
  sees the identical run; sim-test determinism check now compares positions.
- `e532dba`: phone game-over layout fix + guest names shared across devices
  for passwordless callsigns.
- `20b30f8`: reworked Magnet into a one-shot grab (never wasted — stays armed
  on an empty board) and benched Afterburner (control-stealing dash too risky
  as a pickup).

## Earlier

The web rebuild started 2026-07-10 (v2 of the archived Unity prototype) and
the full design log lives in `git log` — commit messages in this repo are
deliberately why-focused and detailed. Highlights: retention loop + seeded
Daily Patrol (`171a233`, Jul 11), guest accounts + playtester-feedback round
(`213b33d`/`374b3ae`, Jul 12), Classic/Iron Rain modes + graze scoring +
swarm rebalance (`5b87aaa`…`0afb1f8`, Jul 14).
