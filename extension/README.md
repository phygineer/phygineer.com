# Phygineer extension

Gives the web desktop at [phygineer.com](https://phygineer.com) abilities that a website does not have. It works in Chrome and
Edge on a computer. The desktop works without it, apart from the features listed here.

| Feature | Used by | What it does |
|---|---|---|
| `web.fetch` | Browser | Loads a public web page on your own computer |
| Clip to Inbox | Projects | Saves a selected page, text, or image in the active project when you use the extension popup |

## Add it

1. Download it from **Settings → General** on phygineer.com, or from [phygineer.com/extension.zip](https://phygineer.com/extension.zip), and unzip it.
2. Open `chrome://extensions` (in Edge, `edge://extensions`) and turn on **Developer mode**.
3. Press **Load unpacked** and choose the unzipped folder. Keep that folder: Chrome reads the extension from it.
4. Reload phygineer.com.

To clip a page, open a project in Web OS, then use the Phygineer toolbar popup in the source tab. Clips wait locally if your desktop is closed.

It does not update by itself. **Settings → General** says when there is a new version: replace the files in the folder with
the new ones and press the reload button on its card in `chrome://extensions`.

## What it can do

Chrome warns that it can "read and change all your data on all websites", because it must be able to load any page. In fact it:

- answers only the desktop at `https://phygineer.com`, in the page's own window, not apps or other sites
- never uses your cookies or sign-ins, so it sees sites as a stranger would
- reads the selected tab for clipping only when you use the extension popup
- hands back nothing from your own computer or home network, such as a router's page
- stores pending clips locally until the desktop imports them

A site can point its public name at a private address. The extension only learns the address once the request is out,
so such a request can arrive there, but its answer is thrown away.

## Add a feature

1. Write it in `features/` and add a line to `METHODS` in `background.js`. Raise `version` in `manifest.json` and
   `EXTENSION_VERSION` in `public/os/version.js`, so that Settings offers the update.
2. Call it from the desktop with `extension.call('name', params)` (`public/os/extension.js`). Missing or older copies of
   the extension give the errors `ENOEXT` and `EOLDEXT`. Apps cannot call the extension: the desktop decides which app
   may use what, as `public/os/web-fetch.js` does.
3. Add a permission only with the feature that needs it. Chrome may turn the extension off until each person accepts it.

See also the [privacy policy](PRIVACY.md).

## Limits

If you browse through a proxy on your own computer, every site looks like a private address, and pages will not load.
