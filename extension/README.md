# Phygineer extension

Gives the web desktop at [phygineer.com](https://phygineer.com) abilities that a website does not have. It works in Chrome and
Edge on a computer. The desktop works without it, apart from the features listed here.

| Feature | Used by | What it does |
|---|---|---|
| `web.fetch` | Browser | Loads a public web page on your own computer |
| Save to a project | Projects | Saves a page, a selection with its picture, or a link in the project you choose in the popup |
| Save a file | Projects | Saves a file you downloaded, up to 12 MB. Asks for access to your downloads first |
| Tab sets | Projects | Saves the tabs of a window and opens them again. Off until you turn it on |

## Add it

1. Download it from **Settings → General** on phygineer.com, or from [phygineer.com/extension.zip](https://phygineer.com/extension.zip), and unzip it.
2. Open `chrome://extensions` (in Edge, `edge://extensions`) and turn on **Developer mode**.
3. Press **Load unpacked** and choose the unzipped folder. Keep that folder: Chrome reads the extension from it.
4. Reload phygineer.com.

To save something, press the Phygineer button in the toolbar on the page you are reading, check the project at the top of the popup, and
press Save. If your desktop is closed, clips wait in the browser, up to 50 of them. **App Library → Browser companion** in Phygineer shows
what is waiting, opens tab sets, and says what an older copy of the extension cannot do.

## Where a clip goes

The popup always shows the project, and nothing is saved without one. It picks for you only if one project is open, or if the project you chose
last is still open. With two projects open in two tabs, or when the project you used is gone, it asks. The clip names its project, so it
arrives there whichever tab receives it. If that project is deleted in the meantime, the clip waits until you choose another one.

A clip keeps its address, title, time and kind, and for a link, the page it was on. Files are fetched again from their website without your sign-ins,
because an extension cannot read your Downloads folder. If the website sends something else, the popup says so: drag the file into Files instead.

It does not update by itself. **Settings → General** says when there is a new version: replace the files in the folder with
the new ones and press the reload button on its card in `chrome://extensions`.

## What it can do

Chrome warns that it can "read and change all your data on all websites", because it must be able to load any page. In fact it:

- answers only the desktop at `https://phygineer.com`, in the page's own window, not apps or other sites
- never uses your cookies or sign-ins, so it sees sites as a stranger would
- reads the page in front of you only when you open the extension popup
- hands back nothing from your own computer or home network, such as a router's page
- stores pending clips and the names of your projects locally
- asks separately, when you first use them, for access to your downloads and your tabs
- opens tabs for the desktop only while tab sets are on, and only http and https pages

A site can point its public name at a private address. The extension only learns the address once the request is out,
so such a request can arrive there, but its answer is thrown away.

## Add a feature

1. Write it in `features/` and add a line to `METHODS` in `background.js`. Raise `version` in `manifest.json` and
   `EXTENSION_VERSION` in `public/os/version.js`, so that Settings offers the update.
2. Call it from the desktop with `extension.call('name', params)` (`public/os/extension.js`). Missing or older copies of
   the extension give the errors `ENOEXT` and `EOLDEXT`. Apps cannot call the extension: the desktop decides which app
   may use what, as `public/os/web-fetch.js` does.
   Add the feature to `EXTENSION_FEATURES` there too, so that App Library can say who needs the update.
3. Put a new permission in `optional_permissions` and ask for it when the feature is first used. If it were in `permissions`, Chrome could
   turn the extension off until each person accepts it.
4. Keep the methods that are there. Old desktops and old extensions both stay in use, so each side asks what the other can do: the desktop
   checks `hello`, and `clip.list` hands a desktop only the `kinds` of clip it says it takes.

| Method | Since | What it does |
|---|---|---|
| `hello` | 1.0 | Version and methods |
| `web.fetch` | 1.0 | Loads one public web page |
| `clip.list`, `clip.ack` | 1.1 | The waiting clips, and which ones are stored |
| `desktop.register` | 1.1 | Names this desktop |
| `desktop.projects` | 1.2 | The projects of this desktop and the one open in this tab |
| `clip.file` | 1.2 | The bytes of a waiting file |
| `tabs.restore` | 1.2 | Opens a tab set in a new window |

See also the [privacy policy](PRIVACY.md).

## Limits

If you browse through a proxy on your own computer, every site looks like a private address, and pages will not load.
