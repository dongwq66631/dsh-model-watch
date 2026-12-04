# dsh-model-watch

> Find models your provider already serves but DSH does not know about, add them to the DSH model list, and tell you.

DSH knows about models through a catalog that is **frozen at build time**:
`dist/providers/data/<provider>.json` inside `@earendil-works/pi-ai`, packed into `app.asar`.
It changes only when DSH is updated — so a provider can ship a new model and DSH will not see it.

The Models settings page does not help either: its *Fetch available models* button only
queries the network for **hand-declared custom routes**. For a provider that the bundled
catalog already describes, DSH answers from that catalog and never calls the endpoint.

This tool closes that gap: it compares the provider's live catalog with the bundled one,
and writes whatever is missing into `cordis.patch.yml` as protocol-specific routes.

```
provider /models  ──┐
                    ├── diff ──► cordis.patch.yml (new routes) ──► restart DSH ──► picker
DSH app.asar     ───┘                                     └──► notify (Lark/Feishu, webhook)
```

Not a DSH plugin, on purpose: `cordis.patch.yml` is the only source of truth for what a
provider serves, so "adding a model" is a config edit plus a restart. A CLI keeps that
auditable and reversible.

## Install

Node.js ≥ 20, no runtime dependencies.

```bash
npx dsh-model-watch --help
npm i -g dsh-model-watch
```

## Usage

```bash
dsh-model-watch                                # report only; exit 2 when new models exist
dsh-model-watch --json                         # machine readable
dsh-model-watch --apply                        # write to the profile (backup + YAML check + rollback)
dsh-model-watch --apply --notify --to ou_xxx   # also send a Feishu DM
dsh-model-watch --reasoning                    # emit reasoningEfforts from provider capabilities
dsh-model-watch --profile feishu               # target another DSH profile
```

Restart DSH after `--apply`.

Credentials follow DSH's own rules: a same-named environment variable wins, then `refs:`
in `~/.dsh/.credentials.yaml`. The tool only reads credentials.

| Option | Meaning |
|---|---|
| `--profile <name>` | DSH profile, default `desktop` |
| `--dsh-home <dir>` | DSH home, default `$DSH_HOME` or `~/.dsh` |
| `--source <id>` | provider source, currently `opencode-go` |
| `--reasoning` | also emit `reasoningEfforts` |
| `--to <open_id>` | Feishu recipient (`$LARK_NOTIFY_TO` also works) |
| `--webhook <url>` | POST the report as JSON instead |
| `--reset` | ignore remembered models and re-compare |

Exit codes: `0` nothing new · `2` new models found · `1` error · `3` write rolled back.

## What gets written

Inside the profile's `cordis.patch.yml`, under the `- id: llm-pi-ai` patch, a managed block
(`# >>> opencode-go auto-sync` … `# <<<`) holds only the **chat models the bundled catalog
does not list**, split by protocol:

| Route | Protocol | Base URL |
|---|---|---|
| `opencode-go-cc` | `openai-completions` | `https://opencode.ai/zen/go/v1` |
| `opencode-go-anthropic` | `anthropic-messages` | `https://opencode.ai/zen/go` |
| `opencode-go-responses` | `openai-responses` | `https://opencode.ai/zen/go/v1` |

Splitting is mandatory: pi-ai has no per-model `api` field, only a per-route one, and a
route-level `api` overrides every model on that route. Providers mix protocols, so each new
model needs a route of its own protocol.

Guarantees:

- The block is rewritten in full on every `--apply`, so runs converge instead of stacking.
- Everything outside the markers — comments, other providers, other patches — is untouched.
- After a DSH upgrade, models that the new bundled catalog finally knows about disappear from
  the block automatically.
- A timestamped backup is kept; with PyYAML available the result is parsed and a single bad
  byte rolls the whole write back.

State lives in `~/.dsh/model-watch/`: `<profile>.json` (baseline), `<source>.remote.json`
(raw payload), `<source>.report.md` (last report).

## Adding a provider

One adapter file describes four things (`classify`, `skipReason`, `toModel`, plus endpoint and
credential metadata); see [lib/sources/opencode-go.mjs](lib/sources/opencode-go.mjs) and register
it in `SOURCES` inside `lib/cli.mjs`.

## Limitations

- Built on undocumented endpoints (`GET /zen/go/v1/models`, `x-opencode-session`). The stable
  surface is `--json` and the exit codes, not the parsing details.
- Depends on the internal layout of `app.asar`; if the catalog cannot be read the tool degrades
  to state-file bookkeeping instead of failing.
- Only pi-ai's three protocols are routable — no Google `generate-content`, no embeddings,
  no classifiers.
- A DSH restart is required for changes to take effect.
- Not an official DeepSeek project.

## License

MIT — see [LICENSE](LICENSE).
