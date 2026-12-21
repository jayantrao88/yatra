# Playbook

## Update a trip (most common)
1. Edit `trips/<id>.json`. Bump `"updated"` and add a new entry at the **top** of `"changes"` describing what changed in plain words. This is what the family sees in the banner.
2. Run `node build.mjs <id>` and type the trip password. If you type a different password from last time, the build asks before changing it.
3. Check locally (optional): `python3 -m http.server 8765 --bind 127.0.0.1 --directory docs`, then open `http://localhost:8765/t/<slug>/`.
4. Commit and push `docs/` (only when the user asks). Pages updates in about 1 minute. Phones pick it up the next time the app is opened online.

**Check:** `grep -c "<a real name>" docs/t/<slug>/index.html` must print 0. The page must contain only ciphertext.

## Start a new trip
1. Copy `trips/example.json` to `trips/<place>-<yyyy>-<mm>.json`.
2. Set a new random slug: `node -e "console.log(require('crypto').randomBytes(4).toString('hex'))"`. **Never change a slug once its link is shared.**
3. Fill it in from the trip's itinerary. Reuse the same person ids as earlier trips where the person is the same (e.g. `asha`); later features may rely on this.
4. Pick a new password (a short phrase of 3–4 words is easy to share by voice). Build, push, then share the link and password in that trip's own WhatsApp group, not another trip's.

## Remove someone from a trip
Rebuild with a new password and share it with everyone else. Everyone re-enters it once.

## Trip file format (`schema: 1`)
Top level: `schema` (1), `slug`, `title`, `subtitle`, `timezone` (IANA, e.g. `Asia/Kolkata`), `updated`, `changes`, `people`, `groups`, `places`, `days`, `bookings`, `contacts`, `info`, `checklists`. Unknown fields are ignored by the app, so adding optional fields later doesn't break old trips.

| Field | Shape | Notes |
|---|---|---|
| `changes` | `[{date, items: [text]}]`, newest first | The newest entry shows as a banner until dismissed; all entries are listed under Info |
| `people` | `[{id, name}]` | ids are lowercase, stable across trips |
| `groups` | `[{id, name, members: [personId], pick?}]` | e.g. "Bengaluru 7"; used in `who`. `pick: true` puts the group in the "Whose plan" picker. If no group has it, the picker shows the largest groups that split everyone with no overlap, or no groups if they don't |
| `places` | `{id: {name, q}}` | `q` is the Google Maps search text |
| `days[]` | `{date: "YYYY-MM-DD", label, title, summary, night, items}` | `summary` supports the small markdown below |
| `days[].items[]` | `{time, end, title, who, place, status, notes}` | `time` "HH:MM" (a leading "~" is fine). Leave out `who` for everyone |
| `bookings[]` | `{title, when, who, status, ref, ticket, notes, qr?, qrWide?, codes?}` | `ref` must be masked; `ticket` says who holds it. `qr` is one PNG as base64 (no `data:` prefix); set `qrWide` for a linear barcode so it isn't shown square. `codes` is `[{label, qr, wide}]` when one booking has several. The images ride inside the encrypted page, so never put them in a committed file |
| `contacts[]` | `{name, role, phone}` | becomes a tap-to-call button |
| `info[]` | `{title, body}` | collapsible sections |
| `checklists[]` | `{id, title, items: [{text, who, due}]}` | ticks are saved per phone, keyed by item text |

- `status`: `booked`, `todo` ("To book"), `arrange`, `tbd` ("To decide"), `optional`, `cancelled`.
- Small markdown in `notes`, `summary`, `body` and change items: `**bold**`, lines starting with `- ` become bullets, `[text](https://…)` links, `\n` for new lines.

## Ticket codes (every trip, without being asked)
When a ticket or receipt is added, or a booking is marked booked:

1. Scan every page of the file for a QR code, a Code 128 barcode, or a PDF417 boarding code.
2. Redraw a QR or a Code 128, then scan the new image. It must read back the same text. For a PDF417, crop the code off the ticket itself and scan that crop; a redrawn PDF417 often will not scan.
3. Put the PNG on that booking as base64 with no `data:` prefix. One square code is `qr`. A linear barcode or a PDF417 also sets `qrWide: true`. Several tickets on one booking use `codes: [{label, qr, wide}]`, with a label naming who that code is for.
4. Leave `ref` masked. The image may contain the full PNR or receipt number. That is the point of the code, and it stays inside the encrypted page.
5. If the file has no code, say so. Do not invent one.
6. Never write the code's text, or the image, into a committed file, a handoff, or the chat.

## Gotchas
- **Icons:** `app/icons/icon-{180,192,512}.png` are hand-made (gopuram). The build only draws a fallback pin if one is missing. Phones keep the icon from when it was added; re-add to see a change.
- **Secure page needed:** the unlock uses the browser's crypto, which only works on https or localhost. `file://` won't work.
- **iPhone:** a home-screen icon has its own storage, separate from Safari, so a password saved in Safari doesn't carry over. Each trip page has its own manifest, so the icon opens that trip and asks for the password once inside the icon. Icons opened at the "My trips" page show a "paste a trip link" box. Unlock other trips from inside the same icon.
- **Old copy on the phone:** GitHub Pages keeps a page for 10 minutes, and the service worker used to pass that copy through. `sw.js` now asks the network with `cache: "reload"`, so an online phone gets the new page. The saved copy is only for offline. The "updated" date in the header tells people which version they have. A home-screen icon can still show the previous page on the first open after a publish; close it and open it again. A link with `?v=1` (any new value) skips the saved copy immediately.
- **The build refuses 12-digit numbers** (to catch Aadhaar). Mask them; don't work around the check.
- **Browser screenshots in the Cursor browser tool lag one frame** after DOM changes. Take a second screenshot before concluding something didn't render.
- **Android and `viewport-fit=cover`:** Android can draw the page under its navigation buttons and still report `env(safe-area-inset-bottom)` as 0, which hides fixed bottom bars. On Android, `app.js` removes `cover` and adds class `android` to `<html>`; the CSS then pins the tabs to the top and pads the bottom sheets. To mimic the bug, use the phone-frame page with a 48px mock nav bar over the bottom of each iframe.
- **Phone-size testing:** don't use `Emulation.setDeviceMetricsOverride` (screenshots stop refreshing). Instead put a temporary `docs/_phone.html` with two 390×800 iframes of the test trip, drive them through `iframe.contentDocument` (same origin), and resize the iframes by 1px before each screenshot to force a repaint. Delete the file afterwards.
- **Test builds:** copy the trip JSON to `trips/_uitest.json` with slug `uitest00`, build with `TRIP_PASSWORD=<throwaway>`, then delete both the JSON and `docs/t/uitest00`. Never rebuild a real trip for testing; that would replace the owner's password.
- **Don't put the password in any file, commit message or chat.** `TRIP_PASSWORD=… node build.mjs` exists for testing with throwaway passwords only.
