import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

// CLAUDE.md priority 4 and guardrails: nothing that bills by the hour, or by the month, may enter
// `infra/` without a decision recorded first. `tofu test` asserts what the stacks *do* contain;
// this asserts what they must never contain, wherever it is written.

/** Resource types (prefix match) and why each is off limits.
 * @type {[string, string][]} */
const FORBIDDEN = [
  ["aws_nat_gateway", "bills per hour"],
  ["aws_lb", "a load balancer bills per hour"],
  ["aws_alb", "a load balancer bills per hour"],
  ["aws_elb", "a load balancer bills per hour"],
  ["aws_db_", "RDS bills per hour"],
  ["aws_rds_", "RDS bills per hour"],
  ["aws_elasticache", "ElastiCache bills per hour"],
  ["aws_vpc", "no VPC is needed, and VPC endpoints and NAT live in one"],
  ["aws_subnet", "no VPC is needed"],
  ["aws_instance", "EC2 bills per hour"],
  ["aws_eip", "an Elastic IP bills per hour"],
  ["aws_lambda_provisioned_concurrency_config", "provisioned concurrency bills per hour"],
  ["aws_kms_key", "a customer KMS key bills per month"],
  ["aws_secretsmanager", "Secrets Manager bills per secret per month"],
  ["aws_route53_zone", "a hosted zone bills per month; the domain lives at the registrar"],
  ["aws_wafv2", "WAF bills per month"],
  ["aws_dynamodb_global_table", "replicas multiply the write capacity"],
];

/** Settings that quietly turn a free resource into a billed one.
 * @type {[RegExp, string][]} */
const FORBIDDEN_SETTINGS = [
  [/provisioned_concurrent_executions/, "provisioned concurrency bills per hour"],
  [/billing_mode\s*=\s*"PAY_PER_REQUEST"/, "on-demand DynamoDB is outside always-free (D8)"],
  [/\bautoscaling\b/i, "DynamoDB autoscaling raises capacity past the free 25/25 (D8)"],
  [/retention_in_days\s*=\s*(?!14\b)\d+/, "log retention is 14 days (D8)"],
  [/retention_in_days\s*=\s*0\b/, "never-expiring logs"],
  [/point_in_time_recovery\s*\{\s*enabled\s*=\s*true/, "PITR bills per GB-month (D8)"],
  [/global_secondary_index/, "a GSI spends capacity the free tier does not cover"],
  [/price_class\s*=\s*"PriceClass_(?!100\b)/, "CloudFront uses PriceClass_100"],
];

/** Blank out comments, so a comment explaining why something is forbidden does not trip the test.
 * @param {string} source @returns {string} */
function stripComments(source) {
  return source
    .split("\n")
    .map((line) => line.replace(/(^|\s)(#|\/\/).*$/, "$1"))
    .join("\n")
    .replace(/\/\*[\s\S]*?\*\//g, "");
}

/**
 * @param {string} source one .tf file's text
 * @returns {{line: number, what: string, why: string}[]}
 */
export function findForbidden(source) {
  const text = stripComments(source);
  /** @type {{line: number, what: string, why: string}[]} */
  const hits = [];
  text.split("\n").forEach((line, index) => {
    const declared = line.match(/^\s*(?:resource|data)\s+"([a-z0-9_]+)"/);
    if (declared) {
      const type = declared[1];
      for (const [prefix, why] of FORBIDDEN) {
        if (type === prefix || type.startsWith(prefix)) {
          hits.push({ line: index + 1, what: type, why });
        }
      }
    }
  });
  for (const [pattern, why] of FORBIDDEN_SETTINGS) {
    // Settings can span lines (a block), so locate them in the whole text.
    for (const match of text.matchAll(new RegExp(pattern.source, `${pattern.flags}g`))) {
      const line = text.slice(0, match.index).split("\n").length;
      hits.push({ line, what: match[0].replace(/\s+/g, " "), why });
    }
  }
  return hits;
}

/** @param {string} dir @returns {string[]} */
function tfFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === ".terraform") return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return tfFiles(path);
    return entry.name.endsWith(".tf") ? [path] : [];
  });
}

test("no stack under infra/ declares a resource that bills by the hour or the month", () => {
  const files = tfFiles("infra");
  assert.ok(files.length > 0, "found no .tf files; the scanner is looking in the wrong place");
  const problems = files.flatMap((file) =>
    findForbidden(readFileSync(file, "utf8")).map((h) => `${file}:${h.line} ${h.what}: ${h.why}`),
  );
  assert.deepEqual(problems, []);
});

test("the deploy role is trusted for master of one repository and nothing wider", () => {
  const text = stripComments(readFileSync("infra/bootstrap/deploy.tf", "utf8"));
  assert.match(text, /:ref:refs\/heads\/master"/, "trust must name master");
  assert.doesNotMatch(text, /StringLike/, "a wildcard match on the subject would widen the trust");
  assert.doesNotMatch(text, /refs\/heads\/\*|repo:[^"]*\*/, "no wildcard branches or repos");
  assert.doesNotMatch(text, /pull_request|environment:/, "pull requests must not deploy");
});

/** `tofu test` can only look at resources by name, so it would miss a new open route.
 * @param {string} source one .tf file's text
 * @returns {string[]} the route key of every API route that isn't behind the JWT authorizer */
export function openRoutes(source) {
  const blocks = stripComments(source).matchAll(
    /^resource "aws_apigatewayv2_route" "(\w+)" \{\n([\s\S]*?)^\}/gm,
  );
  return [...blocks]
    .filter(([, , body]) => !/^\s*authorization_type\s*=\s*"JWT"/m.test(body ?? ""))
    .map(([, name, body]) => body?.match(/route_key\s*=\s*"([^"]+)"/)?.[1] ?? `${name}`);
}

test("the only API routes open to the internet are health, a shared workout and its preview, all GET", () => {
  const open = tfFiles("infra").flatMap((file) => openRoutes(readFileSync(file, "utf8")));
  assert.deepEqual(open.sort(), [
    "GET /api/health",
    "GET /api/shared/{id}",
    "GET /s/{id}",
    "GET /s/{id}/card.png",
  ]);
  const all = tfFiles("infra").map((file) => stripComments(readFileSync(file, "utf8")));
  // A function URL is a second way in, past the authorizer and the throttle.
  assert.ok(!all.some((text) => text.includes("aws_lambda_function_url")));
});

test("scanner calls a route open when it says NONE or forgets to say", () => {
  const route = (/** @type {string} */ auth) =>
    `resource "aws_apigatewayv2_route" "x" {\n  route_key = "GET /api/x"\n${auth}}\n`;
  assert.deepEqual(openRoutes(route('  authorization_type = "NONE"\n')), ["GET /api/x"]);
  assert.deepEqual(openRoutes(route("")), ["GET /api/x"]);
  assert.deepEqual(openRoutes(route('  authorization_type = "JWT"\n')), []);
});

test("scanner flags every kind of billed resource", () => {
  for (const type of [
    "aws_nat_gateway",
    "aws_lb",
    "aws_lb_listener",
    "aws_db_instance",
    "aws_elasticache_cluster",
    "aws_vpc_endpoint",
    "aws_vpc",
    "aws_kms_key",
    "aws_lambda_provisioned_concurrency_config",
  ]) {
    assert.equal(findForbidden(`resource "${type}" "x" {}`).length >= 1, true, type);
  }
});

test("scanner flags billed settings on otherwise allowed resources", () => {
  for (const code of [
    'resource "aws_lambda_function" "f" {\n  provisioned_concurrent_executions = 1\n}',
    'billing_mode = "PAY_PER_REQUEST"',
    "retention_in_days = 30",
    "retention_in_days = 0",
    "point_in_time_recovery {\n    enabled = true\n  }",
    'price_class = "PriceClass_All"',
  ]) {
    assert.equal(findForbidden(code).length >= 1, true, code);
  }
});

test("scanner allows the free-tier settings and ignores comments that name forbidden things", () => {
  assert.deepEqual(
    findForbidden(
      [
        "# never add an aws_nat_gateway, which bills per hour",
        'resource "aws_dynamodb_table" "t" {',
        '  billing_mode = "PROVISIONED" // not PAY_PER_REQUEST',
        "  point_in_time_recovery {\n    enabled = false\n  }",
        "}",
        'resource "aws_cloudwatch_log_group" "g" { retention_in_days = 14 }',
        'resource "aws_vpn" "x" {}',
      ].join("\n"),
    ),
    [],
  );
});
