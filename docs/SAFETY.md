# Safety limits

Manyvoice is built to be hard to shut down. It isn't impossible to block, and it doesn't make you anonymous. If being identified could put someone in danger, read this first.

## What it protects

- **No single off switch.** Your account is a key you hold. No company or server owner can delete it across the network.
- **Copies in several places.** A server going away doesn't remove your posts from the others.
- **Posts can't be faked.** Every post is signed, and the app rejects anything changed or forged.
- **Private messages stay private from servers.** They can't read the text, and the message doesn't say who sent it. They can see who it's for and when it arrived, and many public servers let anyone look that up.
- **Photos and videos lose their hidden details.** Location, camera and date information is erased before upload from photos and from MP4 and MOV videos.
- **What the algorithm learns about you stays with you.** It's kept on your device, encrypted with your account's key, and never sent anywhere. If your account isn't locked with a password, someone using your device can still open it.

## What it doesn't protect

- **Your internet address.** Every server you connect to can see it, and your internet provider can see which servers you use. Use Tor or a VPN you trust if that matters.
- **Who you message, from a server that's watching.** A server you're signed in to could link a message to you by the connection it arrived on.
- **People using someone else's name.** Names aren't unique. Check a person's ID, which starts with npub1, before trusting them.
- **A country blocking every server you use.** You need at least one that still works, so add several, run by different people in different countries. A complete internet shutdown stops everything.
- **Finding the app for the first time.** It opens from a saved copy only after you've visited once on that device.
- **Your identity, if you reveal it.** Public posts, writing style, contacts and posting times can all point to you.
- **Hidden details in other video types.** WebM and unusual files are uploaded unchanged. The app warns you when that happens. Nothing can hide a place that's recognizable in the picture or sound.
- **Mistakes by the spam filter.** It misses some scams, so be careful with links and anyone promising money. It can also hide an honest post from people who don't know its author, and someone could try to cause that by copying a post from many accounts. What's hidden is always counted and one tap away.
- **Which clips you download.** On the wider network, clips are kept by many different hosts. Each one can see your internet address and which videos your app gets from it, including a few loaded ahead of time. The app asks before playing clips from hosts you don't know. Your servers can also see your app asking about people whose taste is similar to yours.
- **Photos and videos on free hosts.** If none of your servers keep files, they go to public hosts run by other people. Those hosts see your internet address when you post, set their own rules, and could delete files at any time.
- **Accounts, if the app shares an address with other sites.** Anything on the same web address can read keys stored there. Only open the app from an address used for nothing else.
- **Old messages, if your key is stolen.** Someone with your key and copies of your encrypted messages can read all of them, past and future.
- **A lost key.** Nobody can reset it. Without your recovery words, the account is gone.
- **Deleting for certain.** Your servers and file hosts are asked to delete a post and its files, but some are slow or refuse, and anyone may have kept a copy.
- **A dishonest website.** The server you load the app from could give you an altered version that steals your key. Use a server you trust, or run your own.
- **A phone or computer that's been taken over.** Nothing here helps if someone else controls the device.

## Speech and moderation

Nobody can remove a person from the whole network. Each server owner decides what their server carries, and each person decides what they see. That also means people will meet things they dislike, and server owners must still follow the laws where they are.

### Protecting children

This is the one thing that isn't left to taste. Open networks like this one are used by people who try to exploit children, and channels asking under-18s for pictures were easy to find on real servers when this was tested.

- The app never suggests a channel from a stranger. You see channels from people you follow, and can search for others.
- The app and the server refuse channels that ask young people for sexual or private pictures, and posts tagged as adult that mention children. The rules are in [safety.ts](../shared/safety.ts).
- Those rules are simple word checks in English. They miss a lot, and can't look inside pictures or private messages. They don't replace people reading reports.

If you find sexual images of a child, or someone asking a child for them, don't save or share them. Report it to the [CyberTipline](https://report.cybertip.org) in the US, or find your country's hotline through [INHOPE](https://www.inhope.org). If a child is in danger now, call the police.

## Not yet done

No outside security expert has reviewed this code. That should happen before anyone promotes it to people at real risk.
