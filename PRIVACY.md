# Privacy Policy

**JP-Startpage** · last updated 24 December 2026

JP-Startpage has no server, no accounts, and no analytics. The developer
receives nothing.

## What is stored, and where

Your browser's local storage holds your settings on your own machine: panels,
links, hotkeys, colors, greeting, weather city, search engines, and quotes.
Images are stored in the browser's IndexedDB, also on your own
machine.

Websites cannot read what the extension stores. A copy of the page that runs
outside the extension does not have this protection. In Chrome and other
Chromium browsers, any HTML file opened from disk can read and change the
settings and images of a copy opened from disk. A hosted copy shares them with
every page on the same origin.

If you turn on **profile sync**, or press `PUSH` under `PROFILE`, settings are
also written to your browser's own extension storage, which Chrome and Firefox
sync between machines signed into your account. With them go random IDs for
your machines and your latest setups, each with a time. That sync is handled
entirely by the browser. The data travels through your browser vendor, not
through the developer, and there is no copy anywhere else. Images are never
included. Profile sync is off until you switch it on.

While profile sync is on, local storage also keeps earlier versions of your
setup, so that changes from several machines can be combined. A link that you
removed can stay in them. Turning profile sync off on a machine deletes them
there, and so does `RESET DEFAULTS`.

## What leaves your machine

Five features contact other services. None of them sends anything to the
developer.

**Weather.** The extension requests a forecast from
[Open-Meteo](https://open-meteo.com) to show current conditions. A new tab
triggers the request, unless a recent forecast is cached, and so does a change
of the city or the mode. It repeats every 30 minutes while the page is open.
What it sends depends on the mode:

- `MANUAL`, the default, sends only the city name, which is `TOKYO` until you
  change it.
- `APPROX` first asks [FreeIPAPI](https://freeipapi.com/privacy) to estimate
  your position from your IP address. FreeIPAPI receives your IP address and
  the usual request headers. It returns an approximate city.
- `PRECISE` reads your location from the browser's own location service.
  Chrome grants the `geolocation` permission at install; Firefox asks the
  first time you select this mode. Either way the extension reads a position
  only while `PRECISE` is selected. Coordinates are rounded to roughly one
  kilometer before the forecast request is made.

Your browser's local storage keeps the last place name and forecast, and a new
tab reuses them for up to 30 minutes. Your position is never transmitted to the
developer.

**Search.** When you press Enter on the terminal line, the tab opens the search
engine you chose with the words you typed. That engine is
[Kagi](https://kagi.com) until you choose another.

**Favicons.** Off by default. When switched on, the extension asks Google for
an icon for each link's domain, which discloses those domains to Google. Of the
link, the request carries the host name alone, so a path, query, or password in
it stays on your machine. Your browser adds the Google cookies it holds, so
Google can connect the domains with your account if you are signed in. IP
addresses, single-word host names, and private, reserved, or special-use names
are excluded and never sent. Those names end in `.localhost`, `.local`,
`.localdomain`, `.lan`, `.internal`, `.intranet`, `.private`, `.home`, `.corp`,
`.test`, `.invalid`, `.example`, `.onion`, `.alt`, or `.arpa`. An internal host
under a public domain, such as `nas.example.com`, is sent.

**Remote quotes.** Only if you paste a URL into the quote source and press
`PULL`. The extension fetches the file from that address, or from GitHub's API
if the address is a gist page.

**Gist sync.** Only if you use it. Your settings are written to a secret GitHub
Gist under a personal access token that you create and paste in. Anyone who has
the address of a secret gist can read it. The extension stores the token solely
in your browser, and it is deliberately excluded from both the config export
and every synced payload. A copy of the page that runs outside the extension
never stores the token and forgets it when the page closes. Use the extension
for gist sync.

Requests to Open-Meteo, FreeIPAPI, GitHub, and the address of your quote file
carry an `Origin` header that names the extension: Chrome sends the extension's
ID, and Firefox sends an ID it creates for each installation.

## What is never collected

The extension does not collect or transmit personally identifiable
information, health data, or financial and payment information. It does not
touch personal communications, web history, user activity, or the content of
pages you visit. It touches no authentication credentials other than the GitHub
token that you paste in for gist sync, which goes only to GitHub.

Your data is never sold, never transferred to third parties for unrelated
purposes, and never used to assess creditworthiness or for lending.

The use of user data by this extension complies with the Chrome Web Store User
Data Policy, including the Limited Use requirements.

## Removing your data

Uninstalling the extension removes its local storage and its image store.
`RESET DEFAULTS` in the config tray clears the settings, the token, and the
images on this machine without uninstalling. A gist stays on GitHub until you
delete it there. Turning profile sync off stops further writes, unless you
press `PUSH`. To clear what your browser has already synced, use your browser's
own sync data controls.

## Source

The extension is open source under the MIT license. Every behavior described
here is verifiable in the code at
[github.com/mritchot/jp-startpage](https://github.com/mritchot/jp-startpage).

Questions or corrections: open an issue on the repository.
