# altana-ecosystem

The registry of teams building with Altana, shown on [altana.network/ecosystem](https://altana.network/ecosystem).

Each team is one file in `entries/` and one logo in `logos/`. A team asks to be listed by opening a pull request. Automated checks run on it, the Altana team reviews it, and once it is merged the site updates on its own.

## Get listed

### 1. Write your entry

Fill in the form on [altana.network/ecosystem](https://altana.network/ecosystem), which writes the entry for you, or write it by hand:

1. Fork this repository.
2. Pick a slug: lowercase letters and digits, with single hyphens between words, like `lumen-labs`.
3. Add `entries/<slug>.json` (see the [example](#example-entry) and the [fields](#fields)).
4. Add your logo as `logos/<slug>.svg`. Keep it under 100 KB, with a `viewBox`, and with only shapes, paths and text: no scripts, no event attributes, no links outside the file.

### 2. Prove you control your website

The checks look at your website's domain without a leading `www.`, so `https://www.lumen.example` proves `lumen.example`. The value is always `altana-ecosystem=<your GitHub username>`, for the account that opens the pull request. Pick one of three ways and set `verification.domain` to match.

| `domain` | What to do |
| --- | --- |
| `dns` | Add a TXT record named `_altana-ecosystem.lumen.example` with the value `altana-ecosystem=<your GitHub username>`. |
| `file` | Serve `https://lumen.example/.well-known/altana-ecosystem.txt` with the line `altana-ecosystem=<your GitHub username>`. It must be public over https. A redirect may only go to the same domain or its `www.` version. |
| `github-org` | Your GitHub organization has verified the domain on GitHub, the website on its GitHub profile is your site, and you are a public member of it. Set `verification.githubOrg` to the organization's name. |

GitHub only says that an organization verified a domain, not which one, so with `github-org` the Altana team also opens your organization's page to check it.

### 3. Prove you use Altana

Add at least one proof to `verification.proofs`, on the chains you use. Altana serves BNB Chain, Ethereum and Celo, each on mainnet and testnet.

- **Attribution tag.** Give the Altana SDK (1.2.0 or later) your app code: `createClient({ chains: [BNB], appCode: "lumen_labs" })`. Every transaction it sends then carries the public tag `altana,lumen_labs` (ERC 8021). Add one proof per chain, each with the hash of one successful transaction on that chain. The app code is lowercase letters, digits and underscores, up to 32 characters, and no other listing may use it. It can't be `altana` or `altana_mcp`, the codes Altana sends for everyone. On the Altana MCP server, set `ALTANA_APP_CODE` to add your own.
- **Smart Agentic Wallet.** The address of a Smart Agentic Wallet with at least one active key in the Keystore on that chain and network.

No onchain proof yet? [Contact the Altana team](https://altana.network/ecosystem#contact). It can vouch for teams it knows.

### 4. Set chains and status

The checks work out both from your proofs, and your entry must say the same:

- `chains` lists every chain one of your proofs is on, in this order: `bnb-chain`, `ethereum`, `celo`.
- `status` is `mainnet` when any proof is on a mainnet, and `testnet` otherwise.

Teams on testnet are welcome. They are listed with a Testnet badge.

### 5. Open a pull request into `staging`

`staging` is this repository's default branch, so a new pull request targets it. One opened into `main` is moved to `staging`. The Altana team reviews listings there and puts them on the site with its next release to `main`.

The checks run on every push to the pull request, and a bot comments the result:

- **Passed.** The pull request gets the `ready-for-review` label and goes to the Altana team, who are asked to review it on GitHub and in their team chat. They review it and merge it into `staging`.
- **Failed.** The comment lists every problem and how to fix it. Push a fix and the checks run again.
- **Could not finish.** A service the checks need (an RPC, DNS or your website) did not answer. This run does not count. Push again, or wait a few minutes first.

Each GitHub account gets three failed attempts, counted across all its pull requests. After the third, the pull request is closed. If you think a check got it wrong, [contact the Altana team](https://altana.network/ecosystem#contact).

Questions at any step? [Contact the Altana team](https://altana.network/ecosystem#contact).

## Example entry

A made up team, Lumen Labs, proving its domain with a DNS record and its use of Altana with one attribution tag on BNB Chain mainnet and one Smart Agentic Wallet on Celo testnet:

```json
{
  "$schema": "../schema/entry.schema.json",
  "slug": "lumen-labs",
  "name": "Lumen Labs",
  "description": "Research agents that buy market data and pay per request.",
  "altanaUse": "Each research agent pays for data from its own Smart Agentic Wallet with a daily limit.",
  "who": "agent-apps",
  "how": ["pay-for-services"],
  "chains": ["bnb-chain", "celo"],
  "status": "mainnet",
  "website": "https://lumen.example",
  "x": "lumenlabs",
  "docs": "https://lumen.example/docs",
  "logo": "logos/lumen-labs.svg",
  "keywords": ["market data", "research", "x402"],
  "verification": {
    "github": "lumen-dev",
    "domain": "dns",
    "proofs": [
      {
        "type": "attribution",
        "chain": "bnb-chain",
        "network": "mainnet",
        "appCode": "lumen_labs",
        "tx": "0x5d7f3c2a9b1e4f6a8c0d2e4f6a8b0c1d3e5f7a9b2c4d6e8f0a1b3c5d7e9f1a2b"
      },
      {
        "type": "wallet",
        "chain": "celo",
        "network": "testnet",
        "address": "0x4c7a1f0e9b2d3c5a6e8f0a1b2c3d4e5f6a7b8c9d"
      }
    ]
  }
}
```

## Fields

| Field | Required | What it holds |
| --- | --- | --- |
| `slug` | yes | Lowercase words joined by single hyphens, up to 48 characters. Same as the file names. |
| `name` | yes | Your team's name, up to 48 characters. |
| `description` | yes | What your team does, one line of 10 to 120 characters. |
| `altanaUse` | yes | How you use Altana, one line of 10 to 160 characters. |
| `who` | yes | One of `agent-apps`, `agent-platforms`, `marketplaces`, `defi-protocols`, `developer-tools`, `chains-and-ecosystems`, or `other`. |
| `whoOther` | with `other` | Who you are, in a few words, when none of the others fits. 3 to 40 characters. |
| `how` | yes | One or more of `pay-for-services`, `get-paid`, `trade-and-invest`, `agent-wallets-for-users`, `other`. |
| `howOther` | with `other` | What else your agents do, in a few words. 3 to 40 characters. |
| `chains` | yes | The chains of your proofs, in the order `bnb-chain`, `ethereum`, `celo`. |
| `status` | yes | `mainnet` or `testnet`, from your proofs. |
| `website` | yes | Your site, starting with `https://`. Teams on a domain of their own are listed before teams on a free hosting address such as `vercel.app` or `github.io`. |
| `logo` | yes | `logos/<slug>.svg`. |
| `app`, `docs` | no | Links starting with `https://`. |
| `x` | no | Your X handle without the @. |
| `keywords` | no | Up to 10 words or short phrases, 2 to 32 characters each. |
| `notes` | no | Anything for the reviewers, up to 1000 characters. Not shown on the site, but anyone can read it in this repository. |
| `verification.github` | yes | The GitHub username that opens the pull request. |
| `verification.domain` | yes | `dns`, `file` or `github-org`. |
| `verification.githubOrg` | with `github-org` | Your GitHub organization's name. |
| `verification.proofs` | yes | One to six proofs, as in the example. |

Nothing fits for `who` or `how`? Pick `other` and say what in `whoOther` or `howOther`, with letters, digits, spaces and & , . ' + / ( ) only. Those words show on your listing as written, and the Altana team reviews them: it may add a choice that fits.

`description` and `altanaUse` are shown as written, so keep them plain: no em or en dashes, and no hyphen joining two words (write `onchain`, not `on-chain`). Only public fields reach the site. `verification` and `notes` stay in this repository, where anyone can read them, so leave out anything private.

## Run the checks yourself

With Node 20 or later:

```sh
npm ci
npm run check -- entries/lumen-labs.json --author your-github-username
```

This runs every check the bot runs and prints the same report. It exits with 0 when everything passed, 1 when a check failed and 2 when a service could not be reached. Set `GITHUB_TOKEN` to raise the GitHub API limit if you use `github-org`.

Other commands:

| Command | What it does |
| --- | --- |
| `npm run validate` | Checks the format of every entry and logo, offline. |
| `npm test` | Runs the tests. They never touch the network. |
| `npm run build` | Writes `registry.json` from `entries/` and `taxonomy.json`. |

## For maintainers

The maintainers are listed in `taxonomy.json` under `maintainers`: `gabonaut` and `dhernz`.

**Fields only maintainers set.** `featured`, `featuredOrder`, `caseStudy`, `cover`, `example`, `hackathons` and `verification.vouchedBy` are accepted only in a pull request a maintainer opens. `featuredOrder` places a featured team among the others, from 1 first. `hackathons` lists the hackathons a team came from, by id from `hackathons` in `taxonomy.json`, and the site shows each one as a tag on the listing. An entry with `example: true` is a template to copy from: it stays in `entries/` and never reaches `registry.json` or the site. For a team that has no SVG, a maintainer may set `logo` to a picture, as `logos/<slug>.png`, `.jpg` or `.webp`, up to 200 KB and square. `cover` is the featured team's own graphic for the featured row, as `covers/<slug>.png`, `.jpg` or `.webp`, up to 1 MB and at least 1200 by 630. Ask the team for it, and use it as they send it. A team editing its own listing may keep values the Altana team set, as long as it does not change them.

**Vouching.** `"verification": { "vouchedBy": "<maintainer>" }` stands in for the domain and Altana use checks, for teams we know. `website` and `logo` become optional, and the check's comment says the Altana team verified the listing, without naming anyone.

**Maintainer pull requests** may change any file. Every listing they change is checked, and they have no attempt limit. When a maintainer edits a team's listing and leaves `verification.github` as the team set it, the team's own domain proof still counts. Teams may only add or change their own `entries/<slug>.json` and `logos/<slug>.svg`, one listing per pull request, and may not delete or rename files.

**Branch flow.**

1. Every change goes into `staging`: maintainers work on a branch and open a pull request into it, and team listing pull requests target it too.
2. Check the result on the site's staging preview, which reads the registry from `staging`.
3. To release, open a pull request from `staging` into `main`. Merging it puts the listings on altana.network.

The listing check always runs the code on `staging`, the default branch, so a change to the rules applies to pull requests as soon as it is merged there.

**Publishing.** After a merge to `main` or `staging`, the Publish registry workflow rebuilds `registry.json` on that branch, commits it as `github-actions[bot]` if it changed, and calls a deploy hook: `VERCEL_DEPLOY_HOOK_URL` redeploys altana.network from `main`, and `VERCEL_STAGING_DEPLOY_HOOK_URL` redeploys the staging preview. Set them as repository secrets (Settings, then Secrets and variables, then Actions). Without one, the workflow skips that deploy.

**Buzz messages.** When a team's listing passes, the bot also posts in the Altana team's Buzz channel, once per listing: a push to a listing that already passed does not post again, and pull requests from maintainers never post. It calls a Buzz workflow with a webhook trigger. To set it up:

1. In the Buzz app, turn on Workflows under Settings, then Experiments. Open Workflows, click New workflow, pick the channel, and paste this in the YAML tab, with each reviewer's Buzz name after an @. The `buzz` command line tool can't create or edit workflows; Buzz only signs them in the app.

   ```yaml
   name: Ecosystem listing ready
   description: Posts when a team's listing in altana-ecosystem passes its checks.
   trigger:
     on: webhook
   steps:
     - id: ping
       action: send_message
       text: "@gabby @Doris {{trigger.team}} passed the listing checks and is ready for review: {{trigger.url}}"
   ```

2. Make sure every reviewer named there is a member of the channel. Buzz matches each mention against the channel's members when the message posts, so a name that isn't a member notifies no one.

3. When you create it, Buzz shows the workflow's webhook URL and secret once (Copy URL and Copy Secret). Add them as the repository secrets `BUZZ_WEBHOOK_URL` and `BUZZ_WEBHOOK_SECRET`. Editing the workflow later keeps the same secret.

The mentions live in the workflow, so only people named there are notified. The bot sends only the team's name, with any @ removed, and the link to the pull request. Name people in the workflow, never agents. Without the two secrets, the checks run as before and skip the message.

**Branch rules.** A ruleset stops anyone from force pushing to or deleting `main` and `staging`. Only maintainers can merge, so every listing still goes through one of you. The ruleset doesn't require pull requests or checks on `main`, because Publish registry pushes `registry.json` there itself.

**How the bot stays safe.** Check listing runs with a token that can write to this repository, so it never runs code from a pull request. It checks out the default branch, installs from that branch's lockfile, and reads the pull request's files through the GitHub API as data only.
