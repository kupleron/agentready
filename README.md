# AgentReady

[![CI](https://github.com/kupleron/agentready/actions/workflows/ci.yml/badge.svg)](https://github.com/kupleron/agentready/actions/workflows/ci.yml)

Does your site actually serve Markdown when a client asks for it? Can a cache tell the HTML and Markdown responses apart?

AgentReady requests both versions of a page and runs 13 checks on the responses and the site's discovery files. It can also turn HTML into Markdown and create a starter `llms.txt` from selected pages. Everything runs locally with no API key.

**[Run a live audit on souh.al](https://souh.al/#open-source)** · [Français](https://souh.al/fr/#open-source) · [العربية](https://souh.al/ar/#open-source)

The demo runs the same checks as the CLI in your browser against the selected homepage. Expand any result to see what AgentReady found.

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
```

## Audit a page

```sh
node dist/cli.js audit https://example.com/
node dist/cli.js audit https://example.com/ --json
node dist/cli.js audit https://example.com/ --strict
```

The audit requests the page as HTML and Markdown, then examines the response and site-root resources. Checks cover content negotiation and `Vary`, canonical URL, language and alternate links, JSON-LD, discovery links, `/llms.txt`, `/sitemap.xml`, `/.well-known/api-catalog`, and `/openapi.json`. Missing optional resources can be reported as skipped.

Each check reports a pass, warning, failure, or skip. The following abbreviated JSON example shows the output format.

```json
{
  "url": "https://example.com/",
  "summary": { "pass": 8, "warn": 1, "fail": 0, "skip": 4 },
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

| Exit | Meaning |
| --- | --- |
| `0` | Completed with no failed checks. Warnings are allowed by default. |
| `1` | A check failed, or `--strict` encountered a warning. |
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

Use the final HTTP(S) URL. Each request allows up to five same-origin redirects, a 10-second timeout and a 2 MiB response. The CLI only requests URLs you supply and the four conventional paths listed above. It does not follow links discovered in page content.

See [CONTRIBUTING.md](CONTRIBUTING.md) for development guidance. AgentReady is released under the [MIT License](LICENSE).
