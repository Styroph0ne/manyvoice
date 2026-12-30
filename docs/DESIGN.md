# How it works

**An account is a key pair.** The secret key signs posts and the public key is your ID. The 12 recovery words produce the secret key, so the same account works on any server and in other Nostr apps.

**The app does the joining up.** Servers don't need to know about each other. The app connects to all of your servers, sends each post to every one, and merges what comes back. Posts a server missed are kept on your device and sent when it returns.

**Nothing from a server is trusted.** The app checks the shape, fingerprint and signature of every post, and compares each photo with its fingerprint. If one server's copy is missing or altered, it tries another.

**Photos and video go where there's room.** If any of your servers keep files, they go to all of those. If none do, each file goes to up to three free public hosts, moving on to the next if one refuses. A copy that a host changed doesn't count. Outside hosts are never used on a practice network. Deleting a post asks every host to erase its files.

**Pictures wait for permission.** Loading a picture shows your internet address to its host. By default, pictures load by themselves only if they come from people you follow or servers you already use.

**Clips are checked too.** Videos up to 40 MB are compared with their fingerprint before they play. On a slow connection a clip starts first and is checked once it has loaded, and it stops if it was altered. Larger videos, and ones whose host doesn't allow checking, play without that check.

**Signatures are checked in the background.** Real servers send thousands of posts at once, and each check takes a few milliseconds, so two helpers do them away from the screen.

**The website allows only its own code.** Pages can't run scripts from anywhere else, and nothing is loaded from other companies.

## The algorithm

"For you" works in four steps, all on the reader's device. The code is in [rank.ts](../web/src/rank.ts).

1. **Score.** Eight signals estimate how much someone will enjoy a post: its subjects, its creator, its length, people with similar taste, people they follow, its popularity, how new it is, and whether they follow the creator.
2. **Learn.** Watching to the end, watching again, liking or commenting counts in favour. Leaving within two seconds or choosing "Show less like this" counts against. The importance of each signal also shifts to match what actually predicts that person's choices. Old habits fade over about a month.
3. **Protect.** Anyone can make thousands of accounts, so likes from strangers count for very little, and accounts that behave identically count once when looking for people with similar taste. Accounts that post like machines, many times an hour for hours, are pushed down. The same post repeated counts once, and data meant for other programs is left out.
4. **Vary.** The order avoids repeating people and subjects. One place in six goes to a creator the person hasn't met and few others have found. They can change that to one in twelve or one in three.

The tests measure it on a simulated network with hidden tastes, averaged over 20 runs:

| Feed | Clips enjoyed |
| --- | --- |
| Newest first | 37% |
| Most liked | 44% |
| For you, after 75 clips | 65% |
| Nothing but their favourite subjects | About 75% |

With 1,000 fake accounts promoting spam, spam filled 40% of the most-liked feed and 3% of For you. These numbers come from a simulation. Real people are less predictable, so expect the settings to need tuning.

"Following" and "Everyone" are always there, newest first, with no algorithm.

## Spam and bots

Open networks attract a lot of spam. On the day this was written, two floods made up over a quarter of the public posts sampled. The filter runs on the reader's device and is in [spam.ts](../shared/spam.ts) and [guard.ts](../web/src/guard.ts).

It adds up clues about posts from people the reader has no connection to:

| Clue | Example |
| --- | --- |
| The words promise something for nothing, and there's a link or private contact | "Claim your free ETH" |
| Many accounts post the same wording, even with different links | A scam copied under hundreds of posts |
| Many accounts reply with the same link and have no profile | "Check yours, takes 20 seconds" |
| Nothing but hashtags and a page to visit | |
| The account posts for hours without a break, like clockwork, or keeps repeating itself | News and price bots |

Most clues aren't enough alone. To keep a spam filter from becoming a censor, it follows these rules:

- **It judges behaviour, not opinions.** Talking about money, scams or politics is fine.
- **People you know are never hidden.** That means anyone you follow, anyone they follow, and anyone you've answered or written to.
- **Nothing disappears silently.** You see how much was hidden and can open it. "This isn't spam" in a post's menu always lets that person through.
- **A message many people post is shown once in feeds**, so a petition or news story can't be buried by being shared.
- **You can turn it off** under Filters and privacy.

On 3,675 real public posts it caught 932 of the 934 posts from those two floods. It flagged two others, and both were scams. The rules were adjusted using these same posts, so expect it to do worse on new kinds of spam.

"Find people" suggests accounts whose posts others liked, and accounts that well-liked people follow. It ignores near-identical follow lists, because bots copy one list thousands of times to make each other look popular.

A server only refuses floods, unless its owner chooses otherwise.

## Why independent servers and not a blockchain

A blockchain makes every computer agree on one shared history. Posts don't need that, and it would add fees, delays and a permanent public record of everything. Signed posts copied to several servers give the useful part, which is no single owner, while staying fast and free.

## Standards used

| Part | Nostr standard |
| --- | --- |
| Posts, replies, likes, reposts, deletion | NIP-01, 09, 10, 18, 25 |
| Private messages | NIP-17, 44, 59 |
| Channels | NIP-28 |
| Lists, reports, server choices | NIP-51, 56, 65 |
| Signing in to a server, search | NIP-42, 50 |
| Recovery words, password lock | NIP-06, 49 |
| Photos and video | NIP-92 and Blossom BUD-01, 02, 11 |
| Clips and their comments | NIP-71 (kinds 21, 22, 34235, 34236), NIP-22 |

One addition isn't part of a standard: a channel can say `"posting": "owner"`, and Manyvoice then shows only the owner's posts. Other Nostr apps may show everyone's.

## Not built yet

- Private group chats
- Notifications when the app is closed
- Trimming, filters and music for clips
- Making videos smaller before upload
- Editing a clip after posting (clips edited in other apps do show up correctly)
- Showing articles, and previews of posts quoted inside other posts
- Spam rules for languages other than English, beyond a few words
- Automatic Tor support
- Phone app store versions
