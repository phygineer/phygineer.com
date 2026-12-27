# Apps made by your agent
Ask for an app, and the agent builds it on your desktop.

Ask an agent with full control for something small, such as "make me a habit tracker". It writes one HTML page and calls `apps.create`. You confirm, and the app opens and appears in the Store under **Made by you**.

- `apps.errors` tells the agent what went wrong when the app started.
- `apps.update` fixes it. This does not ask again.
- `apps.read_source` reads the page back, and `apps.delete` removes the app.

## Rules for the page

- One complete HTML page, with its CSS, JavaScript and pictures inside it.
- No internet, downloads, popups, camera or microphone.
- `Phy.store` keeps small texts. `Phy.fs` reads and writes files in the app's own folder. `Phy.notify` leaves a notification.
- `<html data-app>` with `/kit/app.css` gives it the desktop's look.

To share an app as a file, or to ask for permissions and add commands, make an [app package](#app-packages).
