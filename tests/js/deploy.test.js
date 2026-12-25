import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { REQUIRED_OUTPUTS } from "../../tools/write-config-lib.mjs";

// The deploy workflow, the runbook and the .tf files each spell the same names. A rename in one
// that misses the others is only found on the first real deploy, which is the worst time, so
// these tests find it first.

const read = (/** @type {string} */ p) => readFileSync(p, "utf8");
const workflow = read(".github/workflows/deploy.yml");
const runbook = read("docs/DEPLOY.md");
const appTf = ["variables", "outputs", "hosting", "auth", "data", "compute", "api", "main"]
  .map((f) => read(`infra/app/${f}.tf`))
  .join("\n");

/** @param {string} source @param {"variable" | "output"} kind */
function declared(source, kind) {
  return [...source.matchAll(new RegExp(`^${kind}\\s+"([a-z0-9_]+)"`, "gm"))].map((m) => m[1]);
}

const stacks = {
  "infra/app": { variables: declared(appTf, "variable"), outputs: declared(appTf, "output") },
  "infra/bootstrap": {
    variables: declared(read("infra/bootstrap/variables.tf"), "variable"),
    outputs: declared(read("infra/bootstrap/outputs.tf"), "output"),
  },
};

test("the runbook's reference lists every variable and output exactly as the .tf files spell them", () => {
  const rows = [...runbook.matchAll(/^\| (variable|output) \| `([a-z0-9_]+)` \|/gm)].map(
    (m) => `${m[1]} ${m[2]}`,
  );
  const expected = Object.values(stacks).flatMap((s) => [
    ...s.variables.map((v) => `variable ${v}`),
    ...s.outputs.map((o) => `output ${o}`),
  ]);
  assert.ok(expected.length >= 15, "the .tf files were not parsed");
  assert.deepEqual([...rows].sort(), [...expected].sort());
});

test("every output the runbook tells the maintainer to use is spelled as in outputs.tf", () => {
  const used = [
    ...runbook.matchAll(
      /\b(acm_validation_records|google_redirect_uri|cloudfront_domain|cognito_domain|user_pool_client_id|web_bucket|distribution_id|state_bucket|deploy_role_arn)\b/g,
    ),
  ];
  assert.ok(used.length > 0);
  const all = new Set(Object.values(stacks).flatMap((s) => s.outputs));
  for (const [name] of used) assert.ok(all.has(name), `${name} is not an output`);
});

test("the workflow sets a TF_VAR for every infra/app variable, and only for those", () => {
  const set = [...workflow.matchAll(/^\s+TF_VAR_([a-z0-9_]+):/gm)].map((m) => m[1]);
  // app_version is set per step (so it can differ from nothing else); count it once.
  assert.deepEqual([...new Set(set)].sort(), [...stacks["infra/app"].variables].sort());
});

test("the workflow reads only outputs that exist, including the ones web/config.js needs", () => {
  const read = [...workflow.matchAll(/output (?:-raw|-json) ([a-z0-9_]+)/g)].map((m) => m[1]);
  assert.ok(read.length > 0);
  for (const name of [...read, ...REQUIRED_OUTPUTS]) {
    assert.ok(stacks["infra/app"].outputs.includes(name), `${name} is not an output of infra/app`);
  }
});

test("the first pass targets resources that exist", () => {
  const targets = [...workflow.matchAll(/-target=([a-z0-9_]+\.[a-z0-9_]+)/g)].map((m) => m[1]);
  assert.deepEqual(targets.sort(), [
    "aws_acm_certificate.site",
    "aws_cognito_user_pool_domain.tetsu",
  ]);
  for (const t of targets) {
    const [type, name] = t.split(".");
    assert.match(appTf, new RegExp(`resource "${type}" "${name}"`), `${t} is not declared`);
  }
});

test("every repository variable and secret the workflow uses is explained in the runbook", () => {
  const names = [...workflow.matchAll(/\b(?:vars|secrets)\.([A-Z][A-Z0-9_]+)/g)].map((m) => m[1]);
  const wanted = [...new Set(names)].filter((n) => n !== "GITHUB_TOKEN");
  assert.ok(wanted.length >= 7, `expected the full set, found ${wanted}`);
  for (const name of wanted) {
    assert.ok(runbook.includes(`\`${name}\``), `docs/DEPLOY.md never mentions ${name}`);
  }
});

test("the workflow only deploys master, never a pull request, and never cancels a deploy", () => {
  assert.doesNotMatch(workflow, /pull_request/);
  assert.match(workflow, /workflow_run:[\s\S]*?branches: \[master\]/);
  assert.match(workflow, /id-token: write/);
  assert.match(workflow, /contents: read/);
  assert.match(workflow, /concurrency:\s*\n\s+group: deploy\s*\n\s+cancel-in-progress: false/);
  assert.match(workflow, /workflow_run\.conclusion == 'success'/);
  assert.match(workflow, /workflow_run\.event == 'push'/);
});

test("the workflow keeps the guardrails: role from a secret, no long-lived AWS keys, no secret in a script", () => {
  assert.match(workflow, /DEPLOY_ROLE_ARN: \$\{\{ secrets\.AWS_ROLE_ARN \}\}/);
  assert.match(workflow, /role-to-assume: \$\{\{ env\.DEPLOY_ROLE_ARN \}\}/);
  assert.doesNotMatch(workflow, /AWS_ACCESS_KEY_ID|AWS_SECRET_ACCESS_KEY/);
  // A secret belongs in an `env:` entry, where the runner masks it; inlined into a script it can leak.
  const uses = workflow.split("\n").filter((line) => line.includes("secrets."));
  assert.ok(uses.length >= 2);
  for (const line of uses) assert.match(line, /^\s+[A-Za-z_]+: \$\{\{ secrets\.[A-Z_]+ \}\}$/);
});

test("no workflow runs outside code that can change without a commit here (D53)", () => {
  const all = readdirSync(".github/workflows").map((f) => read(`.github/workflows/${f}`));
  const lines = all.join("\n").split("\n");
  const uses = lines.filter((line) => /\buses:/.test(line));
  assert.ok(uses.length >= 8, "the workflows were not parsed");
  for (const line of uses) assert.match(line, /uses: [\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
  const installs = lines.filter((line) => /\bpip3? install\b/.test(line));
  assert.ok(installs.length >= 1);
  for (const line of installs) assert.match(line, /--require-hashes --only-binary :all: -r /);
});

test("the job that compiles dependencies has no AWS access and no secrets, and the one that has them compiles nothing (D53)", () => {
  const [before, build, deploy, ...rest] = workflow.split(/^ {2}(?:build|deploy):$/m);
  assert.ok(before && build && deploy && rest.length === 0, "expected a build and a deploy job");
  assert.match(before, /^permissions:\n {2}contents: read\n\n/m); // what a job gets if it asks for nothing
  for (const part of [before, build]) {
    assert.doesNotMatch(part, /id-token|secrets\.|aws-actions|permissions:\n {4}/);
  }
  assert.match(build, /make lambda/);
  assert.match(deploy, /needs: build/);
  assert.match(deploy, /id-token: write/);
  assert.doesNotMatch(deploy, /make |cargo |pip3? |npm |npx |rust-cache/);
});

test("nothing that can be downloaded from a run was made next to a secret (D53)", () => {
  // Anyone signed in to GitHub can download a public repository's artifacts.
  const deploy = workflow.split(/^ {2}deploy:$/m)[1] ?? "";
  assert.match(deploy, /secrets\./);
  assert.doesNotMatch(deploy, /upload-artifact|actions\/cache/);
  const ci = read(".github/workflows/ci.yml");
  assert.match(ci, /upload-artifact/);
  assert.doesNotMatch(ci, /secrets\.|id-token/);
});

test("the public run log never shows the AWS account id", () => {
  assert.match(workflow, /mask-aws-account-id: true/);
  // Both values contain the account id, and the runner echoes `vars` in the clear.
  assert.doesNotMatch(workflow, /vars\.(AWS_ROLE_ARN|STATE_BUCKET)/);
});

test("the certificate wait ends before the role's one-hour credentials do, so state can be saved", () => {
  const minutes = read("infra/app/hosting.tf").match(
    /"aws_acm_certificate_validation" "site" \{[\s\S]*?create = "(\d+)m"/,
  );
  assert.ok(minutes, "aws_acm_certificate_validation.site needs an explicit create timeout");
  assert.ok(Number(minutes[1]) <= 30);
});

test("the state file is locked during an apply (D16)", () => {
  assert.match(workflow, /-backend-config="use_lockfile=true"/);
});

test("deploy order is apply, config, version, sync, sw.js, then invalidate (D13, D37)", () => {
  const at = (/** @type {string} */ s) => workflow.indexOf(s);
  const order = [
    "make lambda",
    "tofu apply -auto-approve -input=false\n",
    "tools/write-config.mjs",
    'node tools/write-version.mjs "$DATE-$SHA"',
    // sw.js last and alone: a phone that sees the new one saves the whole release at once (D37).
    'aws s3 sync web/ "s3://$BUCKET" --delete --cache-control "no-cache" --exclude "sw.js"\n',
    'aws s3 cp web/sw.js "s3://$BUCKET/sw.js" --cache-control "no-cache"',
    "aws cloudfront create-invalidation",
  ].map(at);
  assert.ok(
    order.every((i) => i >= 0),
    `a step is missing: ${order}`,
  );
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  );
});

test("the runbook covers the traps: the OIDC import, the two-pass first apply, and the D32 assumptions", () => {
  assert.match(
    runbook,
    /tofu -chdir=infra\/bootstrap import aws_iam_openid_connect_provider\.github/,
  );
  assert.match(runbook, /first_pass/);
  assert.match(runbook, /CORS/);
  assert.match(runbook, /error_description/);
  assert.match(runbook, /invite-only/);
  assert.match(runbook, /## Costs/);
});
