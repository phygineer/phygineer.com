# Privacy
What stays on your device, and what leaves it.

Your files, settings and saved games are never stored on the Phygineer server. These things do use the network:

- **A connected agent.** What its tools read, including screenshots, passes through the Phygineer server to the agent. The server passes it on and does not keep it.
- **The built-in Agent.** Your message, the chat before it, the documents open in the project, attached files and pictures, and what it reads go straight from your browser to the service you chose, using your own key: Anthropic, OpenAI, Google, xAI, OpenRouter, Mistral, Groq or DeepSeek. The line under the message shows where, and what goes with it. Models in Ollama stay on your computer, except its cloud models, which run at ollama.com. The on-device model sends nothing after its download.
- **API keys** are kept in this browser and sent only to their own service. Backups and exports leave them out.
- **The weather widget.** It asks before sending the name of your city to Open-Meteo.
- **The Browser app.** The extension loads pages from your computer, without your sign-ins. Words typed in its address bar go to the Marginalia search engine.
- **Web widgets.** They show a live page from the address you enter.

Every app runs in a sandbox. It cannot read the desktop, another app's data, or files you did not open in it.
