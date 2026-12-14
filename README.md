## 1.2.99 — Scheduled server cuts

In Board → Formation & Servers, enter a **Cut time** beside an employee and press **Save**. The time appears on that employee’s Board row. Clearing and saving the field cancels their reminder. Each AM or PM assignment uses Huntsville local time.

While the host app is open, signed-in hosts receive a reminder five minutes before each scheduled cut. **Cut Server** stops new seating for that employee. **Keep Active** acknowledges the reminder across devices. **Remind Me in 5 Min** postpones it on the current device.

## 1.2.84 — accept reservations independently of Floor capacity

Save, edit and restore reservations without READY-table, formation, combination or existing-booking capacity gates. Online booking follows the same policy. Table suitability and ownership are still validated when seating guests.

## 1.2.83 — unlimited reservation quotas

Removed numeric guest quotas from every reservation time window, including host create/edit/restore and online booking. Suitable table capacity, seating hours, atomic saves and duplicate protection remain in place.

## 1.2.82 — shared 8-server tables and Section 3

In `8 SERVER`, H1–H4 and M1–M2 are shared by Section 1 and BAR and display `1/Bar`. Both employees receive eligible recommendations; seating records and rotation remain with the chosen employee. BAR accepts larger parties during weekday AM shifts. In PM shifts and weekend AM shifts the BAR limit is five guests per party.

`config.sectionRules` (seed: `dist/seed-section-rules.json`) fixes E1/F1 to Section 3 in every formation. In the combined `2 SERVER` formation they belong to the `3-5` employee while displaying Section 3. In `2 SERVER - 2`, Section 3 remains unstaffed. Formation changes preserve seated parties and their serving employee.

# FZ Host Board

## v1.2.81 — Single six-server formation

Remove 6 SERVER - FORMATION 1. Display the retained Formation 2 as **6 SERVER**, preserving its current live table assignments (including E1 in S3). Keep the retained internal key for compatibility. Apply the same catalog and display-name change to the live shared configuration; do not change active shifts, parties or Floor coordinates.

## v1.2.80 — PM closer and manager cut reviews

PM Formation & Servers and Edit Formation now save **Closer** (one person) and **Work tomorrow AM** for each employee. These settings follow the employee across formation changes and stay separate from AM.

- Sun–Thu: first review 8:15 PM for Double / Long Shift / tomorrow AM; second 9:00 PM. Keep BAR, S1 and closer (3 unique people).
- Fri–Sat: first review 9:15 PM, up to 4 eligible cuts (target 3–4, subject to remaining coverage); second 10:00 PM. Keep BAR, S1, closer and one extra S4/S5 section (4 unique people). A closer in S4 keeps S5 and vice versa when staffed. Otherwise prefer a non-early-cut employee in S4/S5.
- If roles overlap or S1 is absent, another active section fills the closing headcount. Never cut protected closing staff to meet the first-cut target. Missing closer is shown prominently.
- A named review opens 5 minutes before each cut while the app is visible in any entered role, including Front Host and Floor Host. CUT and NOT CUT are explicit, shared decisions per person and stage; no automatic cut. NOT CUT is considered again at the next stage. Review Later snoozes 5 minutes. All entered roles can use CUT / NOT CUT and reopen the review from More → Cut / Uncut Employee. Other manager-only tools remain protected. Login, reconnect and returning to the app recheck pending reviews.
- Decisions revalidate the latest staff, formation and shared review before committing. A stale tablet must review updated names. Cutting a server preserves seated parties, table status, rotation entries and reservations. Existing AM cut rules and the physical Floor map are unchanged.


Operational host app for Board, Floor and Operations. This is a new application; the previous board remains separate.

## First launch

Choose Manager or Owner and create a new manager password once. The previous application's password is not migrated. Set the current formation and servers, then use Host for daily operation. Install through the browser's Add to Home Screen on iPad or Samsung tablet.

## Included operations

Formation & Servers; Breaking Section; Edit Table Map; Edit Formation; Correct Wrong AM/PM; Cut/Uncut Employee; Reservations; Manager Chat, voice notes and calls; Team Shout Out; Edit Manager Password; Repair BAR Manual/Auto Skip; Clear All Board + Floor; Undo Delete.

Floor supports Ready, Clean, Move/Change, Edit People, Delete Party/Remove Board and Edit Secondary. Deleting from any member table removes the entire linked party from the Board and makes all its tables READY in one database transaction. Undo restores the same party if its tables are still available and preserves newer entries.

Owners can open History Log to review or download a filtered PDF of the current Huntsville business day and the thirteen preceding days. Table filters include linked tables and moves. Seating times reflect Board entries. Each daily reset archives the outgoing table log and removes expired days. Bounded Undo and operation receipts are current-day operational data. Table maps, roster, formation templates, reservations and communications are separate from the daily live state.

## Realtime and daily reset

Firebase SDK listeners share committed data across clients. Each Seat, Delete or Undo uses one transaction on the isolated live object. The interface reports success after server acknowledgement; an uncertain pending operation is kept for explicit recovery instead of silently repeating it.

The operational day starts at 04:00 America/Chicago, including daylight saving changes. An open client checks the boundary every 15 seconds. The scheduled GitHub workflow also resets the live Board and Floor during the 04:00 hour, using conditional writes to avoid overwriting concurrent operations. GitHub schedules can be delayed. Templates and reservations are retained.

Firebase uses the existing project, under `juicyTableLive/JUICY-HUNTSVILLE/hostBoardNextV1`. No legacy operational branch is written. Existing database access rules are unchanged. The manager password is an application UI gate; it is not Firebase Authentication or database authorization.

On Floor, **Start PM Shift** announces the evening shift on the server TV and switches the host device to PM after confirmation. **Closing Shift** plays the team's closing recording with applause and leaves the selected shift, rosters, parties and history intact. Each button acts on a deliberate press. Repeated presses coalesce for 20 seconds for PM start and 25 seconds for closing. The TV can receive each event for three minutes. Selecting a shift with the shift picker only changes the displayed Board.

## Build and deploy

Node 22+: `npm install`, `npm run check`, `npm test`. Publish `dist` as static files. The included GitHub Pages workflow runs checks and publishes on pushes to `main`; GitHub Pages must be available for the repository. The daily reset workflow requires GitHub Actions enabled.

Fifty-five automated core and DOM tests cover party links, secondary deletion, Undo, concurrent clients, acknowledgement, day boundaries, formation, BAR auto skips and operational controls. Real-device network latency and microphone/camera calls still require testing on the restaurant's tablets. Calls use STUN; networks requiring TURN need `rtcIceServers` configured. No one-second network guarantee has been verified.

Firebase compatibility SDK 10.14.1 is vendored for consistent loading. Firebase SDK is Apache-2.0 licensed; see LICENSES/Firebase.txt.

## Classic interface (1.1.0)

The previous Quick Board layout is restored: role entry, floating shift and logout, bottom Board/Floor/More tabs, Next in Rotation, 15-column rotation cells, light Floor map, table action dialogs and a three-step Seat wizard. Backend transaction and realtime transport code are unchanged. Rotation cells expand beyond three rows when needed to keep existing entries visible.

Front Host can remove an incorrect seated party without manager sign-in and restore it with Undo. Reservation shortcuts appear on Board and Floor; upcoming reservations are shown by default. PM BAR rows have a visible Auto Skip ON/OFF control; ON inserts one skip after each two real party entries.

## Floor assignment and reminder update (1.2.0)

Floor labels show table plus assigned section, with section numbers and server names. Board MIN/MAX guides track active rotation slots, including skips and large-party continuation cells. New roster names can be added in Formation without losing the current selections, or through More → Add New Server.

Reservations show upcoming dates by default. In-app reminders check every 30 seconds during the two-hour pre-arrival window, using America/Chicago time and one alert per device/reservation schedule. System notifications require the user to enable permission and keep the app running; this version does not implement background Web Push. Reminder content is not written into the hot Board object.

## Fit Floor update (1.2.1)

Floor uses the available viewport without fixed minimum map dimensions or scrolling. Assignment cards sit outside the table canvas, in a right-hand panel on wide screens and a bottom grid on portrait phones. Table text adapts to the measured canvas size; compact views use shorter labels while full table/section/server information remains accessible on tap. ResizeObserver, viewport and orientation changes update the layout. Automated DOM checks exercise six canvas sizes and ensure assignment cards are not children of the map. Physical-device visual testing remains outstanding because the browser inspection service is timing out.


## v1.2.8 — Formation changes
Edit Table Map moves table membership between sections. Edit Formation changes formation and sections while preserving each server row, rotation, skips, active parties, secondary links and Undo. Unassigned servers remain CUT with retained entries. All 61 tests pass.

### 1.2.15
Floor identity cards adapt to available space beside their own sections, including five and nine servers, instead of collecting below the map.

### 1.2.16
White Board, Floor and More backgrounds with blue operational cards and ready table boxes. Occupied and cleaning table status colors stay distinct.

### 1.2.17
Refined white-and-sapphire finish with crisp blue cards, subtle cyan accents and dimensional borders.

### 1.2.18
Black and champagne gold canvas; ready tables white, occupied tables red, assigned current-day reservations blue. Optional reservation table selection updates Floor in realtime; occupied and cleaning status take priority. Reservation blue expires one hour after its scheduled time.

### 1.2.19
Restore a white canvas while retaining white ready tables with clear outlines, red occupied tables and blue assigned reservations.

### 1.2.20
Match classic Quick Board references: navy Board/More, gold next row, blue navigation, white Floor with dark table outlines. Every large-party rotation slot repeats its table number in red and opens the same party. Manual and BAR auto skips remain amber and retain their existing rotation rules.

### 1.2.21
Move/Change now asks for a destination table and previews the old table becoming READY. Joining tables is handled separately by Edit Secondary. Same-server moves preserve party identity and rotation position.

### 1.2.22
Separate Manager/Owner Clear Board + Shift AM and PM actions. Each clears only its shift formation, rows, parties, linked Floor tables, skips and Undo while preserving the opposite shift, reservations and shared configuration.

### 1.2.23
Each Board server row has CLEAR to select an incorrect party entry. Active entries release all linked Floor tables; completed Board entries can be removed without changing a newer party on the same table. Undo restores active or Board-only entries appropriately. Includes separate AM/PM clear controls.

### 1.2.24
Next Server uses the same numeric section order as Board when rotation turns tie. Fewest turns remains the first priority; BAR follows numbered sections.

### 1.2.25
READY closes the Floor status panel after database confirmation without opening a seating dialog. Rotation keeps the same next server when another server is seated out of turn.

### 1.2.26
BAR automatic SKIP cells use black backgrounds and white text, distinct from amber manual skips.

### 1.2.27
Larger Floor identity cards with two-line names and independent section sizing. Reuse unchanged identity DOM and cached label positions across updates and resize events to reduce repeated layout work on tablets.

### 1.2.28
Skip duplicate confirmed-state adoption and unchanged Board/Floor DOM rebuilds during save. Confirmation timing shows database wait, final UI time and transaction attempts for device-specific save diagnosis. Database acknowledgement remains required before success.

## v1.2.77 — Separate four-server and five-server formations

The former 5/4 SERVER template is now displayed as **5 SERVER**. Its existing storage key (`5_4 SERVER`) is retained so active shifts, history and older installed clients keep working. All five section assignments remain unchanged.

**4 SERVER** has sections 2, 3, 4 and 5 with the same table membership as the five-server template. C1–C4 and D1–D3 are outside this formation. BAR contains H1–H4, M1, M2 and Bar 1–12; the five-guest BAR limit applies to PM shifts and weekend AM shifts. There are 49 distinct tables/seats in this template.

The live configuration receives only the new template and its display labels. Existing shift selection, employees, rotation, seated parties, reservations and history are preserved. Select the desired formation through the existing Formation controls.

## v1.2.78 — Keep the physical Floor map on phones

The phone-specific tile grid is removed. Floor keeps the same saved table coordinates, table angles, Front Door, POS and bar areas on phones, tablets and desktop. Small screens start with the full map fitted to the available space; +/− and FIT FLOOR change the viewing scale, and native scrolling pans the enlarged map. Formation 4/5, live parties and database table positions are unchanged.
