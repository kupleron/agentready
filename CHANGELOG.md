# Changelog

## 0.2.0

- Compare extracted HTML content with served Markdown and estimate token savings.
- Check selected crawler access using `robots.txt` and audit up to 25 pages.
- Generate standalone HTML reports and summarize completed checks with a readiness score.
- Compare check statuses with a saved JSON baseline and report regressions.
- Print the package version with `--version` or `-v`.

## 0.1.0

- Audit a page’s HTML and Markdown responses, canonical URL, language, structured data and discovery files.
- Export a page to Markdown or generate a starter `llms.txt` from selected pages.
- Use JSON output and strict mode for automated checks.
- Try a local demo and run the test suite with Node.js 22 or newer.

The audit reads source HTML and performs basic document checks. It does not execute JavaScript or crawl child sitemaps.
