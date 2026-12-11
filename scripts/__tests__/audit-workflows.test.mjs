import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const helpers = require('../audit/github-helpers.cjs');

/**
 * Five unattended auditors publish to a public tracker every day. What a quiet edit
 * could break, and nothing else would notice:
 *
 * - all five exist, run in distinct off-peak hours and share one runner;
 * - the runner has the web evidence toolchain, no Android/device setup and no Vercel access;
 * - the prompt demands reproduction, redaction and at most one dated finding,
 *   with the checked commands and results recorded on a clean day;
 * - the day guard counts issues actually filed, so a partial day is filled;
 * - publication is append-only on existing issues and never hands work to the
 *   implementer without a human;
 * - the health monitor and the pg_cron dispatcher know all five.
 *
 * `process.cwd()`, not `import.meta.url`: the unit suite runs in jsdom.
 */
const DOMAINS = ['performance', 'security', 'ui-ux', 'scalability', 'maintainability'];

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('the specialised audits file only what they reproduced', () => {
  const runner = read('.github/actions/audit-runner/action.yml');
  const base = read('.github/opencode/audits/_base.md');
  const health = read('.github/workflows/issue-automation-health.yml');
  const migration = read('supabase/migrations/20261215000000_dispatch_audit_workflows.sql');

  it('has five workflows, each on its own off-peak hour', () => {
    const hours = [];
    for (const domain of DOMAINS) {
      const file = `.github/workflows/audit-${domain}.yml`;
      const workflow = read(file);
      expect(workflow).toContain('uses: ./.github/actions/audit-runner');
      expect(workflow).toContain(`domain: ${domain}`);
      expect(workflow).toContain(`label: audit:${domain}`);
      expect(workflow).toContain(`prompt-file: .github/opencode/audits/${domain}.md`);
      expect(workflow).toMatch(/^\s*- cron: '10 (\d+) \* \* \*'$/m);
      hours.push(Number(/cron: '10 (\d+)/.exec(workflow)[1]));
    }
    expect(new Set(hours).size).toBe(5);
    expect(Math.min(...hours)).toBeGreaterThanOrEqual(10);
    expect(Math.max(...hours)).toBeLessThan(15);
  });

  it('installs the web toolchain only, because the APK shows the WebView', () => {
    expect(runner).toContain('npx playwright install --with-deps chromium');
    expect(runner).not.toContain('platforms;android-36');
    expect(runner).not.toContain('setup-java');
    expect(base).not.toContain('npm run check:visual');
    expect(runner).toContain('.github/work-priorities.json');
    expect(runner).toContain('--version 2.3.2');
    expect(runner).toContain('opencode run --model');
    for (const domain of DOMAINS) {
      expect(read(`.github/workflows/audit-${domain}.yml`)).not.toContain('VERCEL_TOKEN');
      expect(read(`.github/workflows/audit-${domain}.yml`)).not.toContain('VERCEL_ORG_ID');
      expect(read(`.github/workflows/audit-${domain}.yml`)).not.toContain('VERCEL_PROJECT_ID');
    }
  });

  it('gives the agent Supabase and E2E access', () => {
    for (const domain of DOMAINS) {
      const workflow = read(`.github/workflows/audit-${domain}.yml`);
      expect(workflow, domain).toContain('SUPABASE_ACCESS_TOKEN');
      expect(workflow, domain).toContain('SUPABASE_SERVICE_ROLE_KEY');
      expect(workflow, domain).toContain('E2E_TEST_EMAIL');
      expect(workflow, domain).toContain('E2E_VISUAL_EMAIL');
      expect(workflow, domain).toContain('issues: write');
    }
    expect(base).toContain('read-only');
  });

  it('never assumes: evidence, redaction and senior-level fixes are in the contract', () => {
    expect(base).toContain('Never assume');
    expect(base).toContain('## Evidence');
    expect(base).toContain('## Long-term fix');
    expect(base).toContain('## Why not a quick fix');
    expect(base).toContain('repository is public');
    expect(base).toContain('393 x 852');
    expect(base).toContain('Launch scope');
    expect(base).toContain('real-device');
    expect(base).toContain('graphify query');
  });

  it('demands depth, rotation and real gates instead of shallow checklist theatre', () => {
    expect(base).toContain('Coverage and rotation');
    expect(base).toContain('deferred');
    expect(base).toContain('confidence: "high"');
    expect(base).toContain('at least two independent pieces of evidence');
    expect(base).toContain('bypasses RLS');
    expect(base).toContain('median and p95');
    expect(read('.github/opencode/audits/performance.md')).toContain('perf:check');
    expect(read('.github/opencode/audits/security.md')).toContain(
      'audit:deps -- --scope=production'
    );
    expect(read('.github/opencode/audits/security.md')).toContain('code-scanning/alerts');
    expect(read('.github/opencode/audits/maintainability.md')).toContain(
      'check:runner-permissions'
    );
    expect(read('.github/opencode/audits/ui-ux.md')).toContain('npx playwright test <spec>');
  });

  it('points the cost auditors at the durable sample series, not a missing metrics API', () => {
    expect(base).toContain('origin_samples');
    expect(base).toContain('db_query_counters');
    expect(base).toContain('perf_samples');

    const performance = read('.github/opencode/audits/performance.md');
    expect(performance).toContain('origin_samples');
    expect(performance).toContain('perf:cost');
    expect(performance).not.toContain('No origin metrics API is reachable');

    const scalability = read('.github/opencode/audits/scalability.md');
    expect(scalability).toContain('origin_samples');
    expect(scalability).toContain('db_query_counters');
    expect(scalability).not.toContain('#1885 is the task that adds them');
  });

  it('publishes at most one finding and owns its labels rather than trusting the model', () => {
    expect(base).toContain('at most one');
    expect(base).toContain('kind": "finding"');
    expect(base).toContain('"checked"');
    expect(base).toContain('ready-for-agent');
    expect(base).toContain('Never add');
    expect(runner).toContain('candidates.slice(0, 1)');
    // The publisher derives the label set from the helper, which enforces the
    // allowlist; dropping the filter turns this into a model-chosen label set.
    expect(runner).toContain('helpers.publishLabels(candidate, sourceLabel)');
    expect(runner).not.toContain('...extra');
  });

  it('drops ready-for-agent and every label outside the publish allowlist', () => {
    const candidate = { labels: ['bug', 'ready-for-agent', 'opencode:stuck'] };
    const { labels, dropped } = helpers.publishLabels(candidate, 'audit:maintainability');

    expect(labels).toEqual(['opencode:audit', 'audit:maintainability', 'bug']);
    expect(labels).not.toContain('ready-for-agent');
    expect(dropped).toEqual(['ready-for-agent', 'opencode:stuck']);
  });

  it('publishes only the workflow labels when every offered label is outside the allowlist', () => {
    const { labels, dropped } = helpers.publishLabels(
      { labels: ['security', 'opencode:audit', 'audit:security'] },
      'audit:security'
    );

    expect(labels).toEqual(['opencode:audit', 'audit:security']);
    expect(dropped).toEqual(['security', 'opencode:audit', 'audit:security']);
  });

  it('publishes just the workflow labels for a candidate that offers none', () => {
    expect(helpers.publishLabels({}, 'audit:ui-ux')).toEqual({
      labels: ['opencode:audit', 'audit:ui-ux'],
      dropped: [],
    });
  });

  it('counts findings actually filed and accepts a clean day with a deliverable', () => {
    expect(runner).toContain('if (!force && (total >= 1 || earlierSuccess))');
    expect(runner).toContain('Date.parse(issue.created_at) >= startOfDayUtc.getTime()');
    expect(runner).toContain('created += 1');
    expect(runner).toContain('if (total === 0 && !deliverableOk)');
    expect(runner).toContain('core.setFailed');
    expect(runner).toContain("if: always() && steps.guard.outputs.run == 'true'");
  });

  it('edits existing issues append-only and de-duplicates before filing', () => {
    expect(runner).toContain('existingTitles.has(key)');
    expect(runner).toContain('github.rest.issues.createComment');
    expect(runner).toContain('audit:update:');
    expect(read('scripts/audit/github-helpers.cjs')).toContain('[email redacted]');
    expect(base).toContain('Do not re-file it');
  });

  it('opens private advisories only in the security audit', () => {
    const security = read('.github/workflows/audit-security.yml');
    expect(security).toContain('security-events: write');
    expect(security).toContain("security-advisories: 'true'");
    expect(runner).toContain('POST /repos/{owner}/{repo}/security-advisories');
    for (const domain of DOMAINS.filter((d) => d !== 'security')) {
      expect(read(`.github/workflows/audit-${domain}.yml`)).not.toContain('security-events: write');
    }
  });

  it('is watched by the health monitor and dispatched by pg_cron', () => {
    for (const domain of DOMAINS) {
      expect(health, domain).toContain(`audit-${domain}.yml`);
      expect(migration, domain).toContain(`audit-${domain}.yml`);
    }
    expect(health).not.toContain('issue-planner.yml');
    expect(migration).toContain("cron.unschedule('dispatch-issue-planner')");
  });

  it('retires the Product Audit without leaving a half-wired domain', () => {
    expect(DOMAINS).not.toContain('product');
    expect(() => read('.github/workflows/audit-product.yml')).toThrow();
    expect(() => read('.github/opencode/audits/product.md')).toThrow();
    expect(health).not.toContain('audit-product.yml');
    const retirement = read('supabase/migrations/20270211000000_retire_product_audit.sql');
    expect(retirement).toContain("cron.unschedule('dispatch-audit-product')");
    expect(retirement).toContain('scheduled_job_expectation');
  });
});
