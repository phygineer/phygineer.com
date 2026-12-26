# Phygineer extension

Loads web pages for the **Browser** app on [phygineer.com](https://phygineer.com). It works in Chrome and Edge on a computer.

## Add it

1. Download this repository: **Code → Download ZIP** on [its page](https://github.com/phygineer/phygineer.com), then unzip it.
2. Open `chrome://extensions` (in Edge, `edge://extensions`) and turn on **Developer mode**.
3. Press **Load unpacked** and choose the `extension` folder. Keep that folder: Chrome reads the extension from it.
4. Reload phygineer.com.

## What it can do

Chrome warns that it can "read and change all your data on all websites", because it must be able to load any page. In fact it:

- answers only the desktop at `https://phygineer.com`, in the page's own window, not apps or other sites
- never uses your cookies or sign-ins, so it sees sites as a stranger would
- does not read or change the tabs you have open
- hands back nothing from your own computer or home network, such as a router's page
- sends nothing anywhere except the request for the page itself, and keeps nothing

A site can point its public name at a private address. The extension only learns the address once the request is out,
so such a request can arrive there, but its answer is thrown away.

If you browse through a proxy on your own computer, every site looks like a private address, and pages will not load.
