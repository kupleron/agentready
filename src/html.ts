import { summarize, type AuditReport } from './report.js';

const escape = (value: unknown) =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const percent = (value: number | null) =>
  value === null ? "—" : `${value.toFixed(1)}%`;
const number = (value: number) => Math.round(value).toLocaleString("en-US");

function findings(report: AuditReport): string {
  const order = { fail: 0, warn: 1, pass: 2, skip: 3 };
  const rows = [...report.checks]
    .sort((a, b) => order[a.status] - order[b.status])
    .map(
      (check) =>
        `<li class="check">
<span class="badge ${escape(check.status)}">${escape(check.status)}</span>
<div>
<strong>${escape(check.message)}</strong>
<span class="check-id">${escape(check.id)}</span>${check.hint ? `<p>${escape(check.hint)}</p>` : ""}</div>
</li>`,
    )
    .join("");
  return rows;
}

function contentComparison(comparison: AuditReport["comparison"]): string {
  return comparison
    ? `<section class="section">
<div class="section-head">
<div>
<span class="eyebrow">CONTENT</span>
<h3>HTML and Markdown</h3>
</div>
<p>Token estimates use four characters per token.</p>
</div>
<div class="metrics">
<div>
<span>HTML tokens, estimated</span>
<strong>${number(comparison.htmlTokens)}</strong>
</div>
<div>
<span>Markdown tokens, estimated</span>
<strong>${number(comparison.markdownTokens)}</strong>
</div>
<div>
<span>Estimated savings</span>
<strong>${percent(comparison.savingsPercent)}</strong>
</div>
<div>
<span>Word coverage</span>
<strong>${percent(comparison.contentCoverage)}</strong>
</div>
<div>
<span>Heading coverage</span>
<strong>${percent(comparison.headingCoverage)}</strong>
</div>
<div>
<span>Link coverage</span>
<strong>${percent(comparison.linkCoverage)}</strong>
</div>
</div>${comparison.missingHeadings.length ? `<p class="examples">
<strong>Missing headings</strong> ${comparison.missingHeadings.map(escape).join(" · ")}</p>` : ""}${comparison.missingLinks.length ? `<p class="examples">
<strong>Missing links</strong> ${comparison.missingLinks.map(escape).join(" · ")}</p>` : ""}</section>`
    : "";
}

function baselineChanges(changes: AuditReport["changes"]): string {
  return changes
    ? `<section class="section">
<div class="section-head">
<div>
<span class="eyebrow">BASELINE</span>
<h3>Changes since the previous audit</h3>
</div>
</div>${changes.length ? `<ul class="changes">${changes.map((change) => `<li>
<span class="badge ${change.kind === "regression" ? "fail" : change.kind === "improvement" ? "pass" : "skip"}">${escape(change.kind)}</span>
<strong>${escape(change.id)}</strong>
<span>${escape(change.before ?? "—")} → ${escape(change.after ?? "—")}</span>
</li>`).join("")}</ul>` : "<p>No check status changes found.</p>"}</section>`
    : "";
}

function page(report: AuditReport, index: number): string {
  const { summary } = report;
  const rows = findings(report);
  const metrics = contentComparison(report.comparison);
  const delta = baselineChanges(report.changes);
  return `<article class="report" id="page-${index + 1}">
<div class="report-head">
<div>
<span class="eyebrow">PAGE ${String(index + 1).padStart(2, "0")}</span>
<h2>Audit results</h2>
<p class="url">${escape(report.url)}</p>
</div>
<div class="score">
<span>Readiness score</span>
<strong>${report.score === null ? "—" : escape(report.score)}<small>${report.score === null ? "" : " / 100"}</small>
</strong>${report.score === null ? "" : `<progress max="100" value="${Math.max(0, Math.min(100, report.score))}" aria-label="Readiness score">
</progress>`}<span>Based on completed checks</span>
</div>
</div>
<div class="totals" aria-label="Check totals">
<div>
<strong>${summary.pass}</strong>
<span>Passed</span>
</div>
<div>
<strong>${summary.warn}</strong>
<span>Warnings</span>
</div>
<div>
<strong>${summary.fail}</strong>
<span>Failed</span>
</div>
<div>
<strong>${summary.skip}</strong>
<span>Skipped</span>
</div>
</div>${metrics}${delta}<section class="section">
<div class="section-head">
<div>
<span class="eyebrow">FINDINGS</span>
<h3>All checks</h3>
</div>
<p>Review warnings and failures for suggested actions.</p>
</div>
<ul class="checks">${rows}</ul>
</section>
</article>`;
}

function batchIndex(reports: AuditReport[]): string {
  if (reports.length < 2) return "";
  const { score } = summarize(reports.flatMap((report) => report.checks));
  const items = reports
    .map(
      (report, index) =>
        `<li>
<a href="#page-${index + 1}">${escape(report.url)}</a>
<span>Score ${report.score ?? "—"} · ${report.summary.warn} warning${report.summary.warn === 1 ? "" : "s"} · ${report.summary.fail} failed</span>
</li>`,
    )
    .join("");
  return `<nav class="report section" aria-label="Page index">
<span class="eyebrow">BATCH OVERVIEW</span>
<h2>Pages</h2>
<p>Combined readiness score ${score === null ? "—" : `${score} / 100`}</p>
<ul class="page-index">${items}</ul>
</nav>`;
}

export function renderHtml(reports: AuditReport[]): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>AgentReady audit report</title>
<style>
  :root { color-scheme:light; --ink:#182a28; --muted:#596d68; --line:#d5e1da; --paper:#fff; --green:#175e48}
  * { box-sizing:border-box}
  body { margin:0; background:#eef3ee; color:var(--ink); font-family:system-ui,-apple-system,Segoe UI,sans-serif; line-height:1.5}
  header { background:#173e35; color:#fff; padding:50px max(24px,calc((100% - 1040px)/2)) 56px}
  header .brand { font-size:13px; font-weight:800; letter-spacing:.14em; text-transform:uppercase; color:#b9e5ce}
  h1,h2,h3,p { margin:0}
  h1 { font-family:Georgia,serif; font-weight:400; font-size:clamp(38px,6vw,64px); line-height:1.05; margin:20px 0 12px}
  header p { color:#d2e4d9; max-width:600px}
  main { max-width:1080px; margin:-22px auto 0; padding:0 20px 64px}
  .report { background:var(--paper); border:1px solid var(--line); border-radius:12px; margin-bottom:24px; overflow:hidden; box-shadow:0 10px 30px #203c3010}
  .report-head { display:flex; justify-content:space-between; gap:30px; padding:32px}
  .eyebrow { color:#4d7b68; font-size:11px; font-weight:800; letter-spacing:.15em}
  .report-head h2 { font:400 30px Georgia,serif; margin:5px 0}
  .url { color:var(--muted); overflow-wrap:anywhere}
  .score { min-width:190px; background:#eaf3eb; border-radius:8px; padding:16px 20px; display:flex; flex-direction:column}
  .score span { font-size:12px; color:#49695b}
  .score strong { font-size:35px; line-height:1.2; color:var(--green)}
  .score small { font-size:14px; font-weight:500}
  .totals { display:grid; grid-template-columns:repeat(4,1fr); border-top:1px solid var(--line); border-bottom:1px solid var(--line)}
  .totals div { padding:17px 32px; border-right:1px solid var(--line); display:flex; align-items:baseline; gap:9px}
  .totals div:last-child { border:0}
  .totals strong { font-size:24px}
  .totals span,.metrics span { font-size:13px; color:var(--muted)}
  .section { padding:32px; border-bottom:1px solid var(--line)}
  .section:last-child { border:0}
  .section-head { display:flex; justify-content:space-between; align-items:end; gap:20px; margin-bottom:20px}
  .section-head h3 { font:400 25px Georgia,serif; margin-top:4px}
  .section-head p { font-size:13px; color:var(--muted)}
  .metrics { display:grid; grid-template-columns:repeat(3,1fr); gap:10px}
  .metrics div { background:#f3f7f3; border-radius:6px; padding:14px 16px; display:flex; flex-direction:column; gap:4px}
  .metrics strong { font-size:22px}
  .examples { font-size:13px; overflow-wrap:anywhere; color:var(--muted); margin-top:14px}
  .examples strong { color:var(--ink); margin-right:8px}
  .checks,.changes { padding:0; margin:0; list-style:none}
  .check,.changes li { display:grid; grid-template-columns:90px 1fr; gap:14px; padding:15px 0; border-top:1px solid #e8eee9}
  .check strong { font-size:14px}
  .check-id { display:block; color:var(--muted); font-size:12px; margin-top:2px}
  .check p { font-size:13px; color:var(--muted); margin-top:5px}
  .badge { align-self:start; justify-self:start; border-radius:4px; padding:3px 7px; text-transform:uppercase; font-size:10px; font-weight:800; letter-spacing:.05em; background:#eef1ef; color:#53645d}
  .badge.pass { background:#e4f3e9; color:#246a48}
  .badge.warn { background:#fff1d6; color:#805009}
  .badge.fail { background:#fbe7e3; color:#9c392b}
  .changes li { grid-template-columns:110px 1fr auto; font-size:13px}
  .changes li span:last-child { color:var(--muted)}
  footer { max-width:1080px; margin:auto; padding:0 20px 40px; color:var(--muted); font-size:12px}
  @media(max-width:620px) { .report-head { flex-direction:column; padding:24px}
  .totals { grid-template-columns:repeat(2,1fr)}
  .totals div { padding:14px 24px}
  .metrics { grid-template-columns:repeat(2,1fr)}
  .section { padding:24px}
  .section-head { display:block}
  .section-head p { margin-top:8px}
  .changes li { grid-template-columns:1fr; gap:4px}
  }
  @media print { body { background:#fff}
  header { padding:24px; background:#173e35; print-color-adjust:exact}
  h1 { font-size:36px}
  main { margin:0; padding:0}
  .report { box-shadow:none; border-radius:0; break-inside:auto; margin:0}
  .report-head,.section { break-inside:avoid}
  .badge,.metrics div,.score { print-color-adjust:exact}
  footer { padding:20px}
  }
  nav.report p { font-size: 14px; margin-top: 4px; }
  .page-index { list-style: none; padding: 0; margin: 16px 0 0; }
  .page-index li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 12px; padding: 10px 0; border-top: 1px solid var(--line); break-inside: avoid; }
  .page-index a { color: var(--green); overflow-wrap: anywhere; }
  .page-index span { color: var(--muted); font-size: 13px; }
  .report-head > *, .check > *, .changes li > * { min-width: 0; overflow-wrap: anywhere; }
  progress { width: 100%; height: 8px; accent-color: var(--green); margin: 8px 0; }
  @media (max-width: 620px) { .page-index li { grid-template-columns: minmax(0, 1fr); gap: 2px; } }
  @media (max-width: 380px) {
    .totals div { padding: 12px; gap: 5px; }
    .metrics { grid-template-columns: minmax(0, 1fr); }
    .check { grid-template-columns: minmax(0, 1fr); gap: 6px; }
  }
  @media print { .check, .changes li { break-inside: avoid; } .section { break-inside: auto; } }
  </style>
</head>
<body>
<header>
<div class="brand">AgentReady / Audit</div>
<h1>Agent readiness report</h1>
<p>Generated ${escape(new Date().toISOString().slice(0, 10))} UTC</p>
</header>
<main>${batchIndex(reports)}${reports.map(page).join("")}</main>
<footer>Each pass earns one point and each warning earns half a point. Failures earn zero. Skipped checks are excluded.
Scores do not predict search rankings or agent behavior.</footer>
</body>
</html>`;
}
