mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }

  # The provider validates ARNs even under mocks, so computed ARNs need a well-formed value.
  mock_resource "aws_iam_role" {
    defaults = { arn = "arn:aws:iam::123456789012:role/mock" }
  }
  mock_resource "aws_apigatewayv2_api" {
    defaults = { execution_arn = "arn:aws:execute-api:us-east-1:123456789012:mockapi" }
  }
  mock_resource "aws_dynamodb_table" {
    defaults = { arn = "arn:aws:dynamodb:us-east-1:123456789012:table/tetsu" }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = { arn = "arn:aws:logs:us-east-1:123456789012:log-group:/aws/lambda/mock" }
  }
}

variables {
  domain_name          = "tetsu.example.test"
  google_client_id     = "client-id"
  google_client_secret = "client-secret"
  allowed_emails       = ["a@example.test", "b@example.test"]
  lambda_api_zip       = "tests/fixtures/lambda-placeholder.txt"
  lambda_presignup_zip = "tests/fixtures/lambda-placeholder.txt"
  jwt_issuer           = "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_example"
  jwt_audience         = ["client-id"]
}

# CLAUDE.md priority 4: the bill for three users stays under $1.
run "table_is_provisioned_at_5_5_and_protected" {
  command = plan

  assert {
    condition     = aws_dynamodb_table.tetsu.billing_mode == "PROVISIONED"
    error_message = "On-demand billing is not in the always-free tier; the table must be PROVISIONED."
  }
  assert {
    condition     = aws_dynamodb_table.tetsu.read_capacity == 5 && aws_dynamodb_table.tetsu.write_capacity == 5
    error_message = "Table capacity must stay 5 RCU / 5 WCU."
  }
  assert {
    condition     = aws_dynamodb_table.tetsu.deletion_protection_enabled
    error_message = "The table holds every logged workout, so deletion protection stays on."
  }
  assert {
    condition     = length(aws_dynamodb_table.tetsu.global_secondary_index) == 0
    error_message = "A GSI would spend capacity the free tier does not cover (D8)."
  }
  assert {
    condition     = aws_dynamodb_table.tetsu.hash_key == "pk" && aws_dynamodb_table.tetsu.range_key == "sk"
    error_message = "The key schema is PLAN's: pk and sk, both strings."
  }
  assert {
    condition     = alltrue([for a in aws_dynamodb_table.tetsu.attribute : a.type == "S"])
    error_message = "pk and sk are strings."
  }
  assert {
    condition     = !one(aws_dynamodb_table.tetsu.point_in_time_recovery).enabled
    error_message = "Point-in-time recovery is billed per GB-month; it stays off (D8)."
  }
}

run "both_lambdas_are_arm64_on_the_custom_runtime" {
  command = plan

  assert {
    condition     = aws_lambda_function.api.architectures == tolist(["arm64"]) && aws_lambda_function.presignup.architectures == tolist(["arm64"])
    error_message = "Lambdas are built for arm64 (cheaper) by `make lambda`."
  }
  assert {
    condition     = aws_lambda_function.api.runtime == "provided.al2023" && aws_lambda_function.presignup.runtime == "provided.al2023"
    error_message = "The Rust binaries need the provided.al2023 runtime."
  }
  assert {
    condition     = aws_lambda_function.api.memory_size == 256 && aws_lambda_function.api.timeout == 10
    error_message = "tetsu-api is 256 MB with a 10 s timeout."
  }
  assert {
    condition     = aws_lambda_function.presignup.memory_size == 128 && aws_lambda_function.presignup.timeout <= 5
    error_message = "tetsu-presignup is 128 MB, and Cognito allows a trigger 5 s."
  }
}

run "lambda_environment_matches_what_the_binaries_read" {
  command = plan

  assert {
    condition     = aws_lambda_function.api.environment[0].variables["TABLE_NAME"] == "tetsu"
    error_message = "tetsu-lambda refuses to start without TABLE_NAME."
  }
  assert {
    condition     = aws_lambda_function.api.environment[0].variables["TETSU_VERSION"] == "dev"
    error_message = "TETSU_VERSION comes from var.app_version."
  }
  assert {
    condition     = aws_lambda_function.presignup.environment[0].variables["ALLOWED_EMAILS"] == "a@example.test,b@example.test"
    error_message = "The allowlist is passed comma-separated, as tetsu-presignup parses it."
  }
}

run "an_empty_allowlist_is_passed_through_empty_so_signup_stays_closed" {
  command = plan
  variables {
    allowed_emails = []
  }

  assert {
    condition     = aws_lambda_function.presignup.environment[0].variables["ALLOWED_EMAILS"] == ""
    error_message = "An empty list must reach the trigger as an empty string, which it rejects (D26); never a wildcard."
  }
}

run "logs_expire_after_14_days" {
  command = plan

  assert {
    condition     = aws_cloudwatch_log_group.api.retention_in_days == 14 && aws_cloudwatch_log_group.presignup.retention_in_days == 14
    error_message = "Log retention is 14 days so CloudWatch stays inside its free allowance."
  }
  assert {
    condition     = aws_cloudwatch_log_group.api.name == "/aws/lambda/${aws_lambda_function.api.function_name}" && aws_cloudwatch_log_group.presignup.name == "/aws/lambda/${aws_lambda_function.presignup.function_name}"
    error_message = "Each group must be the one its Lambda logs to, or the 14 days never applies."
  }
}

run "lambda_roles_carry_the_boundary_and_name_prefix_the_deploy_role_requires" {
  command = plan

  assert {
    condition     = startswith(aws_iam_role.api.name, "tetsu-app-") && startswith(aws_iam_role.presignup.name, "tetsu-app-")
    error_message = "The deploy role may only create roles named tetsu-app-*."
  }
  assert {
    condition     = aws_iam_role.api.permissions_boundary == "arn:aws:iam::123456789012:policy/tetsu-app-boundary" && aws_iam_role.presignup.permissions_boundary == "arn:aws:iam::123456789012:policy/tetsu-app-boundary"
    error_message = "The deploy role may only create roles with the bootstrap boundary attached."
  }
}

run "api_role_may_touch_only_the_tetsu_table_items" {
  command = plan

  assert {
    condition     = !contains(flatten([for s in jsondecode(aws_iam_role_policy.api.policy).Statement : s.Action]), "dynamodb:Scan")
    error_message = "Nothing in the API scans the table; do not allow it."
  }
  assert {
    condition     = alltrue([for s in jsondecode(aws_iam_role_policy.api.policy).Statement : !contains(flatten([s.Resource]), "*")])
    error_message = "The API's IAM policy must name its resources."
  }
  assert {
    condition = alltrue([
      for s in jsondecode(aws_iam_role_policy.api.policy).Statement :
      alltrue([for a in flatten([s.Action]) : startswith(a, "dynamodb:") || startswith(a, "logs:")])
    ])
    error_message = "The API role may use DynamoDB and logs, nothing else."
  }
}

run "health_is_open_and_everything_else_needs_a_token" {
  command = plan

  assert {
    condition     = aws_apigatewayv2_route.health.route_key == "GET /api/health" && aws_apigatewayv2_route.health.authorization_type == "NONE"
    error_message = "GET /api/health must be unauthenticated."
  }
  assert {
    condition     = aws_apigatewayv2_route.proxy.route_key == "ANY /api/{proxy+}" && aws_apigatewayv2_route.proxy.authorization_type == "JWT"
    error_message = "Every other /api route must require a valid JWT."
  }
  assert {
    condition     = aws_apigatewayv2_authorizer.jwt.identity_sources == toset(["$request.header.Authorization"])
    error_message = "The authorizer reads the bearer token from the Authorization header."
  }
  assert {
    condition     = aws_apigatewayv2_authorizer.jwt.jwt_configuration[0].issuer == var.jwt_issuer && aws_apigatewayv2_authorizer.jwt.jwt_configuration[0].audience == toset(var.jwt_audience)
    error_message = "The authorizer must validate against the configured issuer and audience."
  }
}

run "api_is_throttled_and_uses_payload_format_2" {
  command = plan

  assert {
    condition     = aws_apigatewayv2_stage.default.name == "$default" && aws_apigatewayv2_stage.default.auto_deploy
    error_message = "The $default stage keeps /api/... paths unprefixed and auto-deploys."
  }
  assert {
    condition     = aws_apigatewayv2_stage.default.default_route_settings[0].throttling_burst_limit == 20 && aws_apigatewayv2_stage.default.default_route_settings[0].throttling_rate_limit == 10
    error_message = "Throttling is 10 rps steady, 20 burst."
  }
  assert {
    condition     = aws_apigatewayv2_integration.api.payload_format_version == "2.0" && aws_apigatewayv2_integration.api.integration_type == "AWS_PROXY"
    error_message = "lambda_http expects the v2 proxy payload."
  }
  assert {
    condition     = aws_apigatewayv2_api.api.protocol_type == "HTTP"
    error_message = "Use the HTTP API, not REST (cost)."
  }
  assert {
    condition     = aws_lambda_permission.api.principal == "apigateway.amazonaws.com" && aws_lambda_permission.api.function_name == "tetsu-api"
    error_message = "API Gateway must be allowed to invoke tetsu-api, and only that."
  }
}
