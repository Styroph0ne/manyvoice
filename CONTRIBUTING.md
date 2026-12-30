# Help build Manyvoice

Thank you for being here. You don't need permission to start, and you don't need to write code.

## Without code

- **Try it on your phone or browser** and [report what's broken or confusing](https://github.com/Styroph0ne/manyvoice/issues/new/choose). "I didn't understand this screen" is a good report.
- **Run a server.** The [server guide](docs/SERVER.md) takes a few minutes to follow.
- **Report spam that got through, or a real post that was hidden.** Describe what it looked like. Leave out people's names, and don't include the link.
- **Share an idea** in [Discussions](https://github.com/Styroph0ne/manyvoice/discussions).

## With code

You need [Node.js](https://nodejs.org) 24 or newer.

```sh
npm install
npm run demo     # a practice network at http://localhost:4301
npm test         # every test
npm run check    # types
```

After changing the app, run `npm run build` and reload the page. `npm run dev` updates as you type.

| Folder | What's in it |
| --- | --- |
| `web` | The app people see. The algorithm is in [rank.ts](web/src/rank.ts), the look is in [styles.css](web/src/styles.css), and the movement is in [feel.tsx](web/src/feel.tsx) |
| `server` | The server |
| `shared` | The rules both sides follow, including the [spam filter](shared/spam.ts) |
| `demo` | The practice network |

[How it works](docs/DESIGN.md) explains the main choices, and lists what isn't built yet. That list is a good place to find something to do.

### What gets merged

- **Small changes.** One thing at a time is easier to check. For anything big, open an issue first so you don't waste your effort.
- **A test for anything that could break quietly**, especially in `shared` and `server`.
- **Plain words on screen.** Someone's grandparent should understand it. No jargon, and say what to do when something goes wrong.
- **Few dependencies.** Each one is code people have to trust with their keys. Add one only if there's no reasonable way without it.
- **Nothing that phones home.** No analytics, no outside scripts, and nothing sent to a server the person didn't choose.
- **No real people's posts in tests or screenshots.** Rebuild the shape with made-up names.

By contributing, you agree that your work is shared under the project's [AGPL-3.0](LICENSE) licence. You keep the copyright to what you wrote.

Please follow the [code of conduct](CODE_OF_CONDUCT.md). If you find a security problem, [report it privately](SECURITY.md) instead of opening an issue.
