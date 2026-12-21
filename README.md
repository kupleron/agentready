# AgentReady

[![CI](https://github.com/kupleron/agentready/actions/workflows/ci.yml/badge.svg)](https://github.com/kupleron/agentready/actions/workflows/ci.yml)

Does your site actually serve Markdown when a client asks for it? Can a cache tell the HTML and Markdown responses apart?

AgentReady runs 13 basic checks on the HTML and Markdown responses and the site's discovery files. Audit up to 25 pages, see what the Markdown leaves out, check crawler rules, and compare results across deployments. You can also export Markdown and create a starter `llms.txt`. Everything runs locally with no API key.

**[Run a live audit on souh.al](https://souh.al/#open-source)** · [Français](https://souh.al/fr/#open-source) · [العربية](https://souh.al/ar/#open-source)

The browser demo runs the 13 basic checks against the selected homepage. Expand any result to see what AgentReady found.

## Get started

Use Node.js 22 or newer and npm. Clone the repository and install its dependencies.

```sh
git clone https://github.com/kupleron/agentready.git
cd agentready
npm ci
npm test
npm run demo
```

The demo starts a temporary local server with one deliberate configuration mistake. The Markdown response is missing a header that tells caches which version to serve.

```text
PASS  markdown  The server returned text/markdown when requested.
WARN  vary  Vary is missing Accept on at least one representation.
      → Set Vary: Accept on the HTML and Markdown responses so caches can keep them separate.
```

Run `npm test` to compile and test the project, or use these commands to build and inspect the CLI.

```sh
npm run build
node dist/cli.js --help
node dist/cli.js --version
```

Try the extended checks and create a report from the local example.

```sh
npm run demo -- --compare --robots --html report.html
```

## Audit pages

```sh
node dist/cli.js audit https://example.com/
node dist/cli.js audit https://example.com/ --json
node dist/cli.js audit https://example.com/ --strict
node dist/cli.js audit https://example.com/ https://example.com/about/ --compare --robots --html report.html
```

The audit requests the page as HTML and Markdown, then examines the response and site-root resources. Checks cover content negotiation and `Vary`, canonical URL, language and alternate links, JSON-LD, discovery links, `/llms.txt`, `/sitemap.xml`, `/.well-known/api-catalog`, and `/openapi.json`. Missing optional resources can be reported as skipped.

Each check reports a pass, warning, failure, or skip. The following abbreviated JSON example shows the output format.

```json
{
  "url": "https://example.com/",
  "summary": { "pass": 8, "warn": 1, "fail": 0, "skip": 4 },
  "score": 94,
  "checks": [
    {
      "id": "vary",
      "status": "warn",
      "message": "Vary is missing Accept on at least one representation.",
      "hint": "Set Vary: Accept on the HTML and Markdown responses so caches can keep them separate."
    }
  ]
}
```

### Read the score and share results

Batch JSON contains a `reports` array and combined `summary` and `score` fields. Reports follow input order and duplicate final URLs appear once. The CLI reuses discovery files for pages on the same origin.

The readiness score awards one point per pass, half a point per warning, and zero per failure. Divide the total points by the number of completed checks and round to the nearest percent. Skips are excluded. A batch score uses all completed checks across all pages. When all checks are skipped the score is `null`.

Use `--html report.html` to create a standalone report for sharing or printing. Existing files are never overwritten. You can combine `--html` with `--json` to save an HTML report while printing JSON.

### Compare HTML and Markdown

Use `--compare` to compare the served Markdown with the Markdown extracted from the HTML page. The JSON `comparison` field includes word, heading, and link coverage and examples of missing headings and links. A category with no reference items has `null` coverage.

The check warns when less than 90% of word occurrences are covered, a distinct heading or link is missing, or a short word containing digits disappears. That last check can flag stale prices or version numbers. Formatting differences can trigger warnings, and high coverage cannot establish that the meaning is unchanged.

Token estimates use one token per four Unicode code points in each raw response, rounded up. Negative savings mean Markdown is longer. Actual counts depend on the model and tokenizer. If the exported or served Markdown exceeds 262,144 UTF-16 code units, the report retains token estimates and skips content comparison.

### Check crawler rules

Use `--robots` to check GPTBot, OAI-SearchBot, ClaudeBot, and Claude-SearchBot. Select other crawler product tokens with `--crawlers GPTBot,ClaudeBot`. The check evaluates rules for the final page URL and reports the matching rule when available. A disallow warning invites review of your intended policy. Results describe the fetched file and cannot establish actual crawler access or behavior. For details see [RFC 9309](https://www.rfc-editor.org/rfc/rfc9309.html), [OpenAI crawler documentation](https://developers.openai.com/api/docs/bots), and [Anthropic crawler documentation](https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler).

## Compare deployments

Save JSON from an audit as a baseline, then run the same final URLs and options after deployment.

```sh
node dist/cli.js audit https://example.com/ --compare --robots --json > baseline.json
node dist/cli.js audit https://example.com/ --compare --robots --baseline baseline.json --json > current.json
```

Each current final URL must be present in the baseline. The `changes` array compares statuses by check ID. A pass or skip that becomes a warning or failure, or a warning that becomes a failure, counts as a regression. Added and removed checks are listed separately. This lets CI catch new warnings while allowing unchanged warnings. Changes to messages or percentages alone do not trigger a regression.

| Exit | Meaning |
| --- | --- |
| `0` | Completed with no failed checks or regressions. Warnings are allowed by default. |
| `1` | A check failed, a baseline regression was detected, or `--strict` encountered a warning. |
| `2` | Invalid arguments, network error, response limit, or file error. |

## Generate content

Convert a page to Markdown. The exporter prefers the first `<main>`, then the first `<article>`, then the body. Table layouts are flattened.

```sh
node dist/cli.js markdown https://example.com/ --out page.md
```

Create a starter `llms.txt` from one to 25 selected pages. Put your homepage first so its title and description introduce the site. The exporter lists each final URL once.

```sh
node dist/cli.js llms https://example.com/ https://example.com/about/ --out llms.txt
```

Omit `--out` to print to standard output. Output files are created exclusively, so an existing file is not overwritten. Review generated content for completeness and accuracy before publishing it.

## Scope

AgentReady inspects source HTML without running JavaScript or applying CSS. It checks sitemap membership against the canonical URL when available and skips membership for sitemap indexes. It checks the structure of JSON-LD and API documents without performing full schema validation. A warning about an absent feature is a prompt to decide whether it fits your site. Results cannot predict search rankings or whether an AI service will use the content.

Use the final HTTP(S) URL. Each request allows up to five same-origin redirects, a 10-second timeout and a 2 MiB response. The CLI requests supplied URLs and the four conventional paths listed above. Crawler checks also request `/robots.txt`. It does not follow links discovered in page content.

See [CONTRIBUTING.md](CONTRIBUTING.md) for development guidance. AgentReady is released under the [MIT License](LICENSE).
