# Privacy
What stays on your device, and what leaves it.

Your files, settings and saved games are never stored on the Phygineer server. These things do use the network:

- **A connected agent.** What its tools read, including screenshots, passes through the Phygineer server to the agent. The server passes it on and does not keep it.
- **The built-in Agent with Claude.** Your task and what it reads go to Anthropic, using your own key. The on-device model sends nothing after its download.
- **The weather widget.** It asks before sending the name of your city to Open-Meteo.
- **The Browser app.** The extension loads pages from your computer, without your sign-ins. Words typed in its address bar go to the Marginalia search engine.
- **Web widgets.** They show a live page from the address you enter.

Every app runs in a sandbox. It cannot read the desktop, another app's data, or files you did not open in it.
