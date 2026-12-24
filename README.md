# Fast Queue

A Chrome extension that downloads a list of fuckingfast.co links one after another. Paste your links, click **Download all**, and it opens each page, presses the Download button and closes the ad tabs that pop up.

Not affiliated with fuckingfast.co.

## Install

Requires Chrome 116 or later.

1. Download the `fast-queue` zip from the [latest release](https://github.com/eyc98/fast_queue/releases/latest) and unzip it.
2. Go to `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the unzipped folder.

Keep the folder where it is, because Chrome runs the extension from there.

## Use

1. Click the Fast Queue icon in the Chrome toolbar.
2. Paste your links. Any other text around them is ignored.
3. Optional: change how many files download at once (1 to 10, default 3), or enter a subfolder of Downloads to save them in.
4. Click **Download all**.

A small helper window opens to load each page. Leave it open while the queue is running. If you close it while a page is loading, the queue pauses.

- **Pause queue** stops new downloads from starting. Files already downloading will finish.
- **Remove** takes a file off the list, and cancels it if it is downloading.
- **Retry failed** puts failed files back in the queue.

The list is saved, so it is still there after you restart Chrome.

## If something goes wrong

- **The icon shows `!`:** a page needs you. Open Fast Queue and click **Show page**. Fast Queue does not solve captchas, so you may need to complete one yourself.
- **"Download button not found":** press the button on the page yourself. If this happens on every link, the site has probably changed and the extension needs an update.
- **A file failed:** Fast Queue retries most problems by itself before giving up. "File not found" means the file is no longer on the site.

## Updating

Chrome does not update extensions installed this way. To get a new version:

1. Download the new zip from the [latest release](https://github.com/eyc98/fast_queue/releases/latest).
2. Replace the files in your existing folder with the new ones.
3. Click the reload icon on the Fast Queue card in `chrome://extensions`.

## Permissions and privacy

| Permission | Why it is needed |
| --- | --- |
| Access to fuckingfast.co | Find and press the Download button |
| `downloads` | Track, resume, cancel and name downloads |
| `storage` | Save your list and settings |
| `webNavigation` | Spot ad tabs and pages that fail to load |
| `contentSettings` | Let fuckingfast.co download several files without Chrome asking each time |
| `alarms` | Check regularly for stuck downloads |

Your list and settings stay in your browser. The extension has no analytics and does not send your data to the developers.

## Files

| File | What it does |
| --- | --- |
| `manifest.json` | Extension settings and permissions |
| `background.js` | Runs the queue, tracks downloads and closes ad tabs |
| `page.js` | Presses the Download button on each page |
| `links.js` | Finds links in pasted text |
| `queue.html`, `queue.js` | The Fast Queue page |
