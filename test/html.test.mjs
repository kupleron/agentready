import { test } from "node:test";
import assert from "node:assert/strict";
import { renderHtml } from "../dist/html.js";

test("renders audit details safely in a standalone document", () => {
  const report = {
    url: "https://example.test/<script>",
    summary: { pass: 0, warn: 1, fail: 0, skip: 0 },
    score: 50,
    checks: [
      {
        id: "test",
        status: "warn",
        message: "<img src=x onerror=alert(1)>",
        hint: "Fix & review",
      },
    ],
    comparison: {
      htmlTokens: 200,
      markdownTokens: 100,
      savingsPercent: 50,
      contentCoverage: 80,
      headingCoverage: 100,
      linkCoverage: null,
      missingHeadings: [],
      missingLinks: ["<unsafe>"],
    },
    changes: [
      { id: "test", kind: "regression", before: "pass", after: "warn" },
    ],
  };
  const html = renderHtml([report]);
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<script|<img/);
  assert.match(html, /Fix &amp; review/);
  assert.match(html, /&lt;unsafe&gt;/);
  assert.match(html, /regression/);
  assert.match(html, /Estimated savings/);
});

test("renders a linked batch index and prioritizes failures", () => {
  const checks = [
    { id: "ok", status: "pass", message: "Passed" },
    { id: "bad", status: "fail", message: "Failed" },
    { id: "warning", status: "warn", message: "Warning" },
  ];
  const report = {
    url: "https://example.test/",
    checks,
    summary: { pass: 1, warn: 1, fail: 1, skip: 0 },
    score: 50,
  };
  const html = renderHtml([
    report,
    { ...report, url: "https://example.test/two" },
  ]);
  assert.match(html, /Combined readiness score 50 \/ 100/);
  assert.match(html, /href="#page-2"/);
  assert.match(html, /id="page-2"/);
  assert.ok(
    html.indexOf(">Failed</strong>") < html.indexOf(">Warning</strong>"),
  );
  assert.ok(
    html.indexOf(">Warning</strong>") < html.indexOf(">Passed</strong>"),
  );
  assert.match(html, /<progress/);
});
