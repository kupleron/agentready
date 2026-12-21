import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize, parseBaseline, compareChecks } from '../dist/report.js';

const check = (id, status) => ({ id, status, message: id });
const report = (url, checks) => ({ url, checks, summary: {}, score: null });

test('summarize scores pass as one, warn as one half, and excludes skips', () => {
  assert.deepEqual(summarize([check('p', 'pass'), check('w', 'warn'), check('s', 'skip')]), {
    summary: { pass: 1, warn: 1, fail: 0, skip: 1 }, score: 75
  });
  assert.equal(summarize([check('p', 'pass'), check('w1', 'warn'), check('w2', 'warn')]).score, 67);
  assert.equal(summarize([check('f', 'fail')]).score, 0);
  assert.equal(summarize([check('s1', 'skip'), check('s2', 'skip')]).score, null);
});

test('accepts legacy single report and batch baselines', () => {
  const one = parseBaseline(JSON.stringify({ url: 'https://example.test/#frag', checks: [check('html', 'pass')] }));
  assert.equal(one.get('https://example.test/').get('html'), 'pass');
  const batch = parseBaseline(JSON.stringify({ reports: [
    { url: 'https://one.test/', checks: [check('html', 'warn')] },
    { url: 'https://two.test/', checks: [check('html', 'skip')] }
  ] }));
  assert.equal(batch.get('https://one.test/').get('html'), 'warn');
  assert.equal(batch.get('https://two.test/').get('html'), 'skip');
});

test('compares by check id independent of order and reports every status change', () => {
  const baseline = parseBaseline(JSON.stringify({ url: 'https://example.test/', checks: [
    check('same', 'pass'), check('regress', 'pass'), check('worse', 'warn'), check('skip', 'skip'),
    check('upgrade', 'warn'), check('removed', 'fail'), check('changed', 'fail')
  ] }));
  const current = report('https://example.test/', [
    check('upgrade', 'pass'), check('added', 'warn'), check('changed', 'skip'), check('skip', 'warn'),
    check('worse', 'fail'), check('regress', 'warn'), check('same', 'pass')
  ]);
  assert.deepEqual(compareChecks(baseline, current), [
    { id: 'regress', before: 'pass', after: 'warn', kind: 'regression' },
    { id: 'worse', before: 'warn', after: 'fail', kind: 'regression' },
    { id: 'skip', before: 'skip', after: 'warn', kind: 'regression' },
    { id: 'upgrade', before: 'warn', after: 'pass', kind: 'improvement' },
    { id: 'removed', before: 'fail', after: null, kind: 'removed' },
    { id: 'changed', before: 'fail', after: 'skip', kind: 'changed' },
    { id: 'added', before: null, after: 'warn', kind: 'added' }
  ]);
});

test('rejects malformed, duplicate, unsupported and incomplete baselines', () => {
  const invalid = [
    '{',
    JSON.stringify({ reports: [] }),
    JSON.stringify({ url: 'https://example.test/', checks: [check('a', 'pass')] , reports: [
      { url: 'https://example.test/', checks: [check('a', 'pass')] }
    ] }),
    JSON.stringify({ reports: [
      { url: 'https://example.test/', checks: [check('a', 'pass')] },
      { url: 'https://example.test/', checks: [check('b', 'pass')] }
    ] }),
    JSON.stringify({ url: 'https://example.test/', checks: [check('a', 'pass'), check('a', 'warn')] }),
    JSON.stringify({ url: 'https://example.test/', checks: [check('a', 'unknown')] }),
    JSON.stringify({ url: 'https://example.test/', checks: [] })
  ];
  for (const value of invalid) assert.throws(() => parseBaseline(value));
  const baseline = parseBaseline(JSON.stringify({ url: 'https://example.test/', checks: [check('a', 'pass')] }));
  assert.throws(() => compareChecks(baseline, report('https://other.test/', [check('a', 'pass')])), /No baseline/);
});
