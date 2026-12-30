# Run a server

One program is the server, the photo store and the website. You need [Node.js](https://nodejs.org) 24 or newer.

```sh
git clone https://github.com/Styroph0ne/manyvoice.git
cd manyvoice
npm install
npm run build
npm start
```

It runs on port 4300. Everything is stored in the `data` folder, so back that up.

## Make it public

Create `manyvoice.config.json` in the project folder:

```json
{
  "name": "Harbor",
  "description": "A small server run by volunteers.",
  "contact": "mailto:you@example.org",
  "publicUrl": "https://voice.example.org",
  "host": "127.0.0.1",
  "behindProxy": true,
  "suggestedServers": ["wss://another-server.example"]
}
```

A public server needs HTTPS. The simplest way is [Caddy](https://caddyserver.com), which sets it up for you. Its whole configuration is:

```
voice.example.org {
  reverse_proxy localhost:4300
}
```

Fill in `suggestedServers` with servers run by other people. New members start with them, and they're what keeps your members connected if your server goes down.

## Settings worth knowing

All settings are listed in [config.ts](../server/src/config.ts). None of them affect other servers.

| Setting | What it does | Starts as |
| --- | --- | --- |
| `spam` | `"floods"` refuses the same message with a link once more than 10 accounts have posted it. `"all"` also refuses posts that read like scams. `"off"` refuses neither | `"floods"` |
| `postsPerMinute` | Posts allowed from one internet address | `60` |
| `postsPerMinutePerPerson` | Posts allowed from one account, wherever it connects from | `60` |
| `blockedWords` | Posts with these words are refused | None |
| `onlyPeople` | If filled in, only these accounts can post | Everyone |
| `acceptFiles` | Whether people can store photos and video | `true` |
| `maxBytesPerPerson` | Storage for each person | 1 GB |

`"all"` can refuse an honest giveaway. Whoever posted it is told why.

## Look after it

```sh
npm run admin -- stats
npm run admin -- reports
npm run admin -- block-person npub1...
npm run admin -- remove-post note1...
npm run admin -- remove-file <file hash>
```

You are responsible for what you host under your local law. Check what that means for you before opening a server to strangers, especially one that accepts photos and video.

Read reports often. People do use open networks to exploit children, and in many countries, including the US, a host that learns of it must report it. [Protecting children](SAFETY.md#protecting-children) says where.

## Only host the app

The app also works without a Manyvoice server, from any website that serves files, including a free one such as GitHub Pages. Run `npm run build` and put everything from `web/dist` on the site. It can be in a subfolder. People who open it there start with the public servers and free photo and video hosts listed at the top of [app-state.ts](../web/src/app-state.ts), and can change both on the Servers page.

Give it an address used for nothing else. Every project under one GitHub username shares the same web address, so another website there could read people's keys.
