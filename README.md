<p align="center">
  <a href="https://styroph0ne.github.io/manyvoice/"><img src="docs/images/hero.webp" alt="Manyvoice, the social network that nobody owns. The home feed on a computer and a short video on a phone." width="100%"></a>
</p>

<p align="center">
  <b>Your account belongs to you. Your posts live on many independent servers.<br>If one is blocked or shut down, the others keep you connected.</b>
</p>

<p align="center">
  <a href="https://styroph0ne.github.io/manyvoice/"><b>Open the app</b></a> ·
  <a href="#try-it-in-one-minute">Try it on your computer</a> ·
  <a href="docs/SERVER.md">Run a server</a> ·
  <a href="docs/DESIGN.md">How it works</a> ·
  <a href="CONTRIBUTING.md">Help build it</a>
</p>

<p align="center">
  <a href="https://github.com/Styroph0ne/manyvoice/actions/workflows/checks.yml"><img src="https://github.com/Styroph0ne/manyvoice/actions/workflows/checks.yml/badge.svg" alt="Automatic checks"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-AGPL--3.0-1c77c9" alt="Licence: AGPL-3.0"></a>
  <a href="https://github.com/nostr-protocol/nips"><img src="https://img.shields.io/badge/works_with-Nostr-7650ea" alt="Works with Nostr"></a>
</p>

---

On most social networks, one company holds your account, your followers and the off switch. Manyvoice has no such company. It's a fast, friendly app on top of [Nostr](https://github.com/nostr-protocol/nips), an open network that already has servers around the world run by people who don't know each other.

**No email. No phone number. No ads. No coin.** Pick a name, write down 12 words, and you're in.

<p align="center"><img src="docs/images/phones.webp" alt="Four phone screens: a welcome card with first steps, a full-screen clip, an encrypted chat, and a post with six spam replies tucked away." width="100%"></p>

## What you get

| Part | What it does |
| --- | --- |
| **A home feed you control** | "For you" learns what you enjoy on your own device. You can see why each post was picked, steer it, or erase what it learned. |
| **Clips** | Full-screen short videos you swipe through, with comments. |
| **Private messages** | Encrypted, so only you and the other person can read them. Servers can't. |
| **Channels** | Broadcast to everyone, or open a public group anyone can join in. |
| **Photos and video** | Location and camera details are erased from photos and most videos before upload, and copies go to several hosts. |
| **Spam and bots tucked away** | Scam replies and automatic accounts are folded up, never silently deleted. One tap shows what was hidden. |
| **Works when things break** | The app opens from a saved copy, even if the website you got it from is gone. |
| **Not a walled garden** | Your account, posts and follows work in other Nostr apps too, and theirs work here. |

## How it's different

| | A typical network | Manyvoice |
| --- | --- | --- |
| Who can close your account? | The company | Nobody. Your 12 words are the account |
| Who decides what you see? | Their algorithm, on their computers | You, with an algorithm that runs on yours |
| What if a server is blocked? | You're offline | The app uses your other servers |
| What if the project dies? | Everything goes with it | Your account works in other apps, and anyone can continue the code |

```mermaid
flowchart LR
  you(["You write a post"]) -->|signed with your key| a["Server in Brazil"] & b["Server in Germany"] & c["Server in Japan"]
  a -. blocked .-x friend(["Your friend"])
  b --> friend
  c --> friend
```

Servers don't need to know about each other. Your app sends each post to all of yours, and your friend's app reads from any it can reach. Every post is signed, so no server can fake or change one.

## Try it in one minute

The quickest way is to **[open the app](https://styroph0ne.github.io/manyvoice/)**.

To run a whole practice network on your own computer, with three servers and made-up people, you need [Node.js](https://nodejs.org) 24 or newer:

```sh
git clone https://github.com/Styroph0ne/manyvoice.git
cd manyvoice
npm install
npm run demo
```

Then open http://localhost:4301. Nothing you do there leaves your computer.

**See it survive an outage.** Stop the demo, start only one of the three servers with `node demo/run.ts 4303`, and reload the same page. Everything is still there.

## Early, and honest about it

This is a young project. Posts, photos, clips, private messages and deletion have been tried on real public servers, but nobody uses it day to day yet, and it hasn't been tested on many phones and browsers. You could be one of the first.

**No outside security expert has checked it.** It also doesn't make you anonymous: servers can see your internet address. If being identified could put you in danger, read [Safety limits](docs/SAFETY.md) first.

## Run your own server

One small program is the server, the photo store and the website. You can start with a spare computer.

```sh
npm install && npm run build && npm start
```

Every server makes the network harder to shut down. The [server guide](docs/SERVER.md) covers a public address, settings and looking after it.

## Help build it

You don't have to write code. Trying it on your phone and [telling us what broke](https://github.com/Styroph0ne/manyvoice/issues/new/choose) is one of the most useful things you can do right now. Translations, design, documentation and running a server all matter too. [Start here](CONTRIBUTING.md).

If you'd like something like this to exist, a star helps other people find it.

## Questions

<details><summary><b>Is this a cryptocurrency or a blockchain?</b></summary><br>No. There's no coin, no token, no fees and nothing to buy. It borrows one good idea, which is that no single computer is in charge. <a href="docs/DESIGN.md#why-independent-servers-and-not-a-blockchain">Why not a blockchain</a></details>
<details><summary><b>Can a government block it?</b></summary><br>It can block any server it knows about. It's much harder to block all of them, in every country, including new ones. Add servers in several countries to be safer. A complete internet shutdown still stops everything.</details>
<details><summary><b>If nobody is in charge, who deals with abuse?</b></summary><br>Each server owner decides what their server carries, and you decide what you see. Protecting children isn't left to taste: the app and server refuse posts and channels that seek to exploit them. These checks are simple and don't catch everything. <a href="docs/SAFETY.md#speech-and-moderation">More about moderation</a></details>
<details><summary><b>How does the spam filter avoid becoming censorship?</b></summary><br>It runs on your device, looks at behaviour instead of opinions, never touches people you know, always shows how much it hid, and can be turned off. A message that many people share is still shown once, so nobody can bury it by spreading it. <a href="docs/DESIGN.md#spam-and-bots">How it works</a></details>
<details><summary><b>What if I lose my 12 words?</b></summary><br>The account is gone, because nobody else has a copy. That's the price of nobody being able to take it from you. Write them on paper.</details>
<details><summary><b>What does it cost?</b></summary><br>Nothing. The app is a plain website, and the servers are run by volunteers.</details>

## Licence

Manyvoice is free software under the [AGPL-3.0](LICENSE). You can use, study, change and share it. If you run a changed version for other people, you have to share your changes too, which keeps it from being closed off by anyone.

Icons and wallpaper drawings come from [Phosphor](https://phosphoricons.com) ([MIT](web/src/icons.LICENSE.txt)). The typeface is [Figtree](https://github.com/erikdkennedy/figtree) (OFL). The sample pictures and clips were drawn for this project.
