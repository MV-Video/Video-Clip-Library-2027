# Capabilities Reel (CapReel)

A free, offline-capable video kiosk for iPad (A16, 128 GB). Plain static files, no build step, no extra software.

## Files

| File | What it is |
|---|---|
| `index.html` | Page layout and styles |
| `app.js` | Navigation, upload, on-device video storage (IndexedDB), playback, lock, idle reset |
| `config.js` | **Edit this** to set the title, the Home sections (SAR, Medical, Agriculture, Kinetic, Airframe), payload names and categories |
| `sw.js` | Service worker that keeps the app working offline. When the iPad is online it always loads the newest files, so changes show on the next open. Bump `VERSION` after any change |
| `manifest.webmanifest`, `icons/` | Home Screen name and icon |
| `images/` | `mv-logo.png`, the logo left of the title |

## Hosting (needs HTTPS)

Offline mode only works over HTTPS (or `localhost`). Any free static host works: Netlify (drag the folder onto the Deploys page), GitHub Pages, or Cloudflare Pages. Upload the whole folder as-is; `index.html` must be at the top.

To try it on a computer first: in this folder run `python3 -m http.server 8000` and open http://localhost:8000.

## Install on the iPad

1. Open the kiosk's web address in **Safari**.
2. Tap **Share** (on iPadOS 26 it may be under the **⋯** button), then **Add to Home Screen**.
3. Leave **Open as Web App** on, keep or change the name, tap **Add**.
4. From now on, open the kiosk **from its Home Screen icon**, not from Safari. The Home Screen app has its own storage, so videos added in Safari will not appear there.

## Load videos

1. In the kiosk, tap an empty tile (the gray + tile) where the video belongs, then pick a clip from Files or Photos and tap **Save**.
2. Videos are saved on the iPad and play with no internet. **Settings** (gear button) lists them, shows space used, and lets you delete them.
3. Test offline: turn on Airplane Mode, close the app (swipe it away), reopen it, play a video.

Tips: one-minute H.264 MP4s at 1080p are usually 50–150 MB. Keep at least a few GB free on the iPad. Removing the Home Screen icon deletes the stored videos.

Renaming a title or category, or changing a description, is saved when you add videos, or with **Save names** if you only want to rename. It applies to that iPad only and only changes the shown name: videos already stored stay in place. Clear a name box to go back to the name in `config.js`.

## Settings (gear button)

The gear button, to the right of **Lock**, opens Settings. It lists every video on this iPad, grouped by payload and category. For each video you can:

- change its **category** (it can move to another payload too),
- **rename** its title and give it a short **description** (shown under the title on the clip's card),
- set its **order** number within its category (1 plays/shows first; a tie goes to the one you just renumbered),
- pick **\* HIDDEN \*** (the last choice) as its Category to take it off the kiosk. A hidden video does not appear or play on any screen visitors see and Hidden is not in the bottom bar, but the video is kept and listed under **Hidden videos** in Settings; tap **Open** there and pick a category,
- **Change** its thumbnail to a picture from the Photo Library (or Files). The picture is trimmed to fit the 16:9 tile. **First frame** puts back the video's own thumbnail, which is its first frame,
- **Change video**: pick another file to replace this one, keeping its title, category, order and description. The new file is used when you tap **Save**.
- **Delete** it from CapReel. It asks only "Are you sure you want to delete this video?"; **Yes** removes it from CapReel on this device right away. CapReel keeps its own copy of each video it adds; Delete clears that copy. The original file in Photos or Files, other devices and backup files are not touched.

Each category row in Settings has its name box and four checkboxes, each with its title right above its column: **Restricted**, **Under Development**, **Hide** and **Delete**:

- **Restricted** (left, red): every tile in the category shows a red circle with a line through it and does nothing when tapped.
- **Under Development** (right, green): every tile in the category shows the empty-object picture (a square in a circle) in green, in place of its thumbnail, and its title reads "Under Development" in place of the payload or video name. Its videos still play and its empty tiles still add videos. If both are ticked, Restricted wins.
- **Hide** (blue): the category is left off Home and the bottom bar until unticked. Its videos are kept as they are; they are not set to Hidden, and come back with the category.
- **Delete** (red): asks "Are you sure?" with **Yes** and **No**. Yes marks the row (its name is struck through); when you tap **Save**, the category is removed and every video in it is set to Hidden, so it is kept and listed under **Hidden videos**, where **Open** lets you move it to another category. Untick Delete before Save to keep the category. A category that came with the kiosk (SAR, Medical...) can't be brought back once deleted and saved, except by importing a settings backup made before.

The bottom of Settings shows how many videos are stored and how much space they use.

**Video guidelines:** keep each video to 30 seconds or less, and the library to about 20 videos. The kiosk doesn't check these; they keep backups small and quick to AirDrop.

## CapReel Config: copy the set-up to another iPhone or iPad

The bottom of Settings has two sections, each below a dividing line:

- **Share videos and all settings TO a new device**: **Step 1: Share link for WebApp** has the app's web address (selectable, with **Copy** and **Text** buttons; Text opens a new text with the address in it and the recipient left blank). **Step 2: Send directions to setup on new device** has the steps for putting it on a new device and importing a CapReel Config File there, in a box, with the same two buttons to send them. **Step 3: Share all videos and settings in the CapReel Config File** has the **Export File** button and notes about exporting.
- **Setup videos and settings ON new device**: the **Import File** button and notes about importing. Messages and the after-import checklist show under the button.

To set up a new user:

1. On your iPhone or iPad, open Settings and tap **Export File**. The button stays blue while it works and the share sheet opens: pick AirDrop and the other device. A line under the button then says "AirDrop to another device."
2. On the new iPhone or iPad, tap **Accept**. The file lands in Files > Downloads (it is also at the top of Recents).
3. Open the kiosk link in Safari, tap **Share**, then **Add to Home Screen**, and open the kiosk from that icon.
4. Open Settings (the gear), scroll down to **Setup videos and settings ON new device**, tap **Import File** and pick the file. Everything loads and the page reloads with a checklist.
5. Delete the file from Files afterwards: it is about the size of all the videos.

- **Export File** (on the device that has the videos) changes nothing; it opens the share sheet (on a computer, a download) with **CapReel Config**: one `.mvkiosk` file with the settings (category names and order, Restricted, Under Development and Hidden, payload names and descriptions) and every category's videos with their titles, descriptions, order and thumbnails. Under **Big library? Send it in parts instead** are the same contents as separate files: one **Settings** file (`.json`) and one file per category (`.mvkiosk`), for a big library or to resend one category. Videos are copied byte for byte, never re-encoded. A summary line under the button shows what the file holds and its size; each part file has its own **Share** (or **Download**) button.
- **Import File** (on the new device): tap it and pick the CapReel Config File, or the Settings file and category files together. It adds the settings, then the videos. Videos already on the device aren't added again, and aren't changed unless you choose **Overwrite** (their titles, descriptions, thumbnails, places and files stay as they are), nothing is deleted, category settings are replaced by the file's (except that Restricted stays on if either device has it, and videos in a category the file deletes are set to Hidden), and a file that arrived cut short is refused with a message. It saves right away, the page reloads, and a **New device checklist** shows what came across (✓) and any category files still to import (○).
- **Home Screen only:** on iPhone and iPad, loading from a Safari tab is refused with steps to add the kiosk to the Home Screen first, because a Safari tab keeps its own storage and the videos would not show up in the Home Screen app.
- **Warning first:** if the device already has videos or its own settings, a box says how many videos it has before anything is imported. When some of them are also in the file, it offers **Append** (they stay as they are; only new videos are added) or **Overwrite** (they are set back to the file's version, details, place and video file; a video the file has only a picture for keeps its video). Videos that are only on the device are kept either way. When none are in the file, it just asks Yes or No. **Cancel** or **No** changes nothing. A new, empty device isn't asked.
- **Space check:** before loading, the file's size is compared with the space free for the app. If it won't fit, nothing is loaded and the message says how much is needed.
- iPhone to iPad and iPad to iPhone work the same way; the layout adapts on load.

The top of Settings also holds the short **description** under each payload's name on Home (defaults come from `config.js`).

Nothing changes until you tap **Save**; **Cancel** throws the edits away. Until you change something there is one **Close** button instead. Tapping outside the Settings window closes it too, and asks first if you have unsaved changes. Settings are saved on that iPad only, like the videos themselves.

## Kiosk mode

- The app returns to Home after 2 minutes with no touches (not while a video is playing).

## Guided Access (keeps visitors inside the kiosk)

One-time setup:

1. **Settings > Accessibility > Guided Access**, turn it **on**.
2. **Passcode Settings > Set Guided Access Passcode**, choose a code only staff know (Face ID/Touch ID can also end it).
3. Optional: in the same screen, set **Display Auto-Lock** to **Never** so the screen stays on.

Each time you start the kiosk:

1. Open the kiosk from its Home Screen icon.
2. **Triple-click the top button** (the power button; on Face ID iPads, the top button as well).
3. Under **Options**, turn **off** Sleep/Wake Button; leave Touch on. Optionally circle the area at the top to disable taps there.
4. Tap **Start**.
5. To end: triple-click the top button, enter the passcode, tap **End**.

Keep the iPad on its charger while it is on display.

## Changing content

- Every category shows three places: its videos first, then dashed "empty slots" (Video 1, Video 2, Video 3) until there are three. Each card is one video: a video card plays it, and an empty slot never plays. While unlocked, tapping an empty slot opens a new entry for that one video; while locked it shows "Coming soon" and does nothing. A category with more than three videos shows them all.
- Airframe (`inline: true` in `config.js`) shows its three places right on Home, with no card to tap first.
- **Video entry**: every video has the same fields: Title, Title color in video (White, or Black for videos with a light background; it only changes the title shown over the playing video, and any part of it over the black bars around the picture stays white), Category, Description, Order, Thumbnail and (for a stored video) Change video and Delete. An empty slot's entry also has **Choose video…**. While a video plays and the kiosk is unlocked, **Edit** (top right) opens that video's entry. Nothing is stored until **Save**; **Back** and **Cancel** leave without saving. Beside the thumbnail, the entry says **Video file**, or **Image file** when only a picture is attached, with the file's name under it. The folder or album it came from isn't shown because browsers don't tell web apps. Videos and pictures saved before names were kept say "File name not recorded"; picking the file again records it.
- Every screen below Home has a **‹ Back** button at the top left, and the player has **‹ Back** at the top left too.
- Home and a category's clips are one row that moves only left and right. Those screens don't scroll up or down.

- A payload marked `direct: true` in `config.js` (Payload Alpha for now) skips its category menu. With one video, tapping it plays that video; with more, it opens one row of all its videos. Remove the flag to bring the menu back.
- Edit `config.js` (names, categories), bump `VERSION` in `sw.js`, and re-upload the folder. Already-loaded videos stay on the iPad as long as payload and category `id`s are unchanged.

## App version

The top of Settings shows **ver 1.0** next to the title, so everyone can see which version they are using. Change `APP_VERSION` near the top of `app.js` to bump it. It is separate from `VERSION` in `sw.js` (kiosk-vNN), which changes on every deploy.
