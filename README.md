# Fast Queue

A Chrome extension that downloads a list of file-sharing links one after another. Paste your links, click **Download**, and it opens each page, presses the Download button and closes the ad tabs that pop up.

Only download files you have the right to. Not affiliated with any of the sites below.

## Supported sites

| Site | Links | Notes |
| --- | --- | --- |
| FuckingFast | Files | |
| MediaFire | Files | Folder links are not supported |
| Pixeldrain | Files and lists | Each file in a list becomes its own entry |
| Gofile | Folders | Each file becomes its own entry. Subfolders are skipped |
| WeTransfer | Transfers, including `we.tl` links | WeTransfer asks you to accept its terms the first time. Several files arrive as one zip |
| MEGA | Files | Files over about 960 MB need you to press Download and choose where to save. For folders, you choose what to download on the page |
| DataNodes | Files | Has a short wait and a robot check |
| FileKeeper | Files | Has a short wait and sometimes a robot check |

You can mix links from different sites in one list.

## Install

Requires Chrome 116 or later.

1. Download the `fast-queue` zip from the [latest release](https://github.com/eyc98/fast_queue/releases/latest) and unzip it.
2. Go to `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the unzipped folder.

Keep the folder where it is, because Chrome runs the extension from there.

## Use

1. Click the Fast Queue icon in the Chrome toolbar.
2. Paste your links. Any other text around them is ignored.
3. Optional: give them one name, such as "Wedding video".
4. Click **Download**.

Links you add together are shown as one download, with a bar that has a segment for each file: green is done, amber needs you and red failed. Click its name to fold the files away.

In **Settings** you can change how many files download at once (1 to 10, default 3) and the folder inside Downloads they are saved in.

A small helper window opens to load each page. Leave it open while the queue is running. If you close it while a page is loading, the queue pauses.

WeTransfer and MEGA deliver files through their own page, so the helper window stays on one file until it is finished. They run one at a time, after your other links.

- **Pause** stops new downloads from starting. Files already downloading will finish.
- **Remove** takes a file off the list, and cancels it if it is downloading.
- **Retry failed** puts failed files back in the queue.

The list is saved, so it is still there after you restart Chrome.

## When a file needs you

A small window opens in front of the others and says what is needed, such as a robot check or a password. Press **Show page** to deal with it, or **Skip this file** to move on.

For WeTransfer's terms, you can press **Accept and continue** there. If you tick **Accept WeTransfer's terms for me** in Settings, Fast Queue waits 60 seconds for you and then accepts them for you. It is off until you turn it on, so read the terms first. Robot checks, passwords and Chrome's questions about risky files are never answered for you.

## Running overnight

Add your links, then tick **Run overnight** above the list to leave a long list running.

- Your computer stays awake while files are left, for up to 12 hours. The screen can turn off.
- Keep it plugged in, with the lid open and Chrome running. Closing the lid usually puts a laptop to sleep anyway.
- If a site's free limit runs out, its files wait and try again. Fast Queue does not get around limits.
- If a file needs you, such as for a robot check, it is set aside after 5 minutes so the rest can carry on. Press **Retry** on it when you are back.

With **Notify me** ticked in Settings, you get a notification when your downloads finish, when one needs you and when a site's limit is reached. If none appear, check that notifications for Chrome are allowed on your computer and that Do Not Disturb is off.

## History

The **History** tab lists what you have downloaded. Links you add together are one entry, however many files they are. You can search, rename an entry, open a file's folder, download it all again, or remove it. Removing an entry or clearing the history never deletes your files.

## Backup

The **Backup** tab copies your downloads to Google Drive, OneDrive or iCloud Drive. Fast Queue does not sign in to them. It copies files into a folder that the cloud app already syncs on your computer, and that app does the uploading.

1. Install the cloud app and sign in: Google Drive for desktop, OneDrive, or iCloud (built in on a Mac, or iCloud for Windows).
2. On the **Backup** tab, choose the folder your downloads are saved in. It must be a subfolder of Downloads, because Chrome does not share the main Downloads folder.
3. Choose a folder inside each cloud drive you want to use.
4. Turn on **Back up new downloads automatically**, or press **Back up** on an entry in History.

- Keep the Fast Queue page open while it copies. Anything left waits until you open it again.
- "Copied" means the file is in your cloud folder. Check the cloud app to see that it has finished uploading.
- The original stays in Downloads, so each file uses space twice unless your cloud app frees it up.
- Existing files are never overwritten.
- Large MEGA files can't be backed up this way, because MEGA saves them itself. Save those straight into your cloud folder instead.
- If Chrome asks about folder access, choose **Allow on every visit** to stop it asking again.

## If something goes wrong

- **The icon shows `!`:** a page needs you. Open Fast Queue and click **Show page**. Fast Queue does not solve captchas, so you may need to complete one yourself.
- **"Limit reached":** the site's free limit has run out. Fast Queue waits and tries again, and carries on with your other sites meanwhile. It does not get around limits or countdowns.
- **"Chrome is asking whether to keep this file":** Chrome does this for some file types, such as apps. Press Ctrl+J and choose. Only keep files you trust.
- **"This file needs a password":** click **Show page**, enter the password and start the download there.
- **"Download button not found":** press the button on the page yourself. If this happens on every link from one site, that site has probably changed and the extension needs an update.
- **A file failed:** Fast Queue retries most problems by itself before giving up. "File not found" means the file is no longer on the site.

## Updating

Chrome does not update extensions installed this way. To get a new version:

1. Download the new zip from the [latest release](https://github.com/eyc98/fast_queue/releases/latest).
2. Replace the files in your existing folder with the new ones.
3. Click the reload icon on the Fast Queue card in `chrome://extensions`, and accept any new permissions.

## Permissions and privacy

| Permission | Why it is needed |
| --- | --- |
| Access to the supported sites | Find and press the Download button |
| `downloads` | Track, resume, cancel and name downloads |
| `storage` | Save your list and settings |
| `webNavigation` | Spot ad tabs and pages that fail to load |
| `contentSettings` | Let the supported sites download several files without asking, and open tabs only while the queue is using them |
| `alarms` | Check regularly for stuck downloads |
| `power` | Keep the computer awake while **Run overnight** is on |
| `notifications` | Tell you when downloads finish or need you |

Your list, history and settings stay in your browser. That includes your links, and a MEGA link contains the key to its file. Folder access for backup is only what you choose, and you can turn it off at any time. The extension has no analytics and does not send your data to the developers.

## Files

| File | What it does |
| --- | --- |
| `manifest.json` | Extension settings and permissions |
| `background.js` | Runs the queue, tracks downloads and closes ad tabs |
| `page.js` | Presses the Download button on each page |
| `links.js` | Lists the supported sites and finds their links in pasted text |
| `backup.js` | Copies files into your cloud folders |
| `queue.html`, `queue.js` | The Fast Queue page |
| `style.css`, `queue.css` | How it looks |
| `ask.html`, `ask.js` | The window that opens when a file needs you |
