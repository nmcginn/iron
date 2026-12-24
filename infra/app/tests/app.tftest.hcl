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
  mock_resource "aws_lambda_function" {
    defaults = { arn = "arn:aws:lambda:us-east-1:123456789012:function:mock" }
  }
  mock_resource "aws_cognito_user_pool" {
    defaults = {
      arn      = "arn:aws:cognito-idp:us-east-1:123456789012:userpool/us-east-1_mock"
      endpoint = "cognito-idp.us-east-1.amazonaws.com/us-east-1_mock"
    }
  }
  mock_resource "aws_cloudfront_distribution" {
    defaults = { arn = "arn:aws:cloudfront::123456789012:distribution/EMOCK" }
  }
  mock_resource "aws_s3_bucket" {
    defaults = { arn = "arn:aws:s3:::tetsu-web-123456789012" }
  }
  mock_resource "aws_acm_certificate" {
    defaults = { arn = "arn:aws:acm:us-east-1:123456789012:certificate/mock" }
  }
  mock_resource "aws_dynamodb_table" {
    defaults = { arn = "arn:aws:dynamodb:us-east-1:123456789012:table/tetsu" }
  }
  mock_resource "aws_cloudwatch_log_group" {
    defaults = { arn = "arn:aws:logs:us-east-1:123456789012:log-group:/aws/lambda/mock" }
  }
}

mock_provider "random" {
  mock_resource "random_id" {
    defaults = { hex = "abcd1234" }
  }
}

variables {
  domain_name          = "tetsu.example.test"
  google_client_id     = "client-id"
  google_client_secret = "client-secret"
  allowed_emails       = ["a@example.test", "b@example.test"]
  lambda_api_zip       = "tests/fixtures/lambda-placeholder.txt"
  lambda_presignup_zip = "tests/fixtures/lambda-placeholder.txt"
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
    condition     = aws_lambda_function.api.environment[0].variables["SITE_URL"] == "https://tetsu.example.test"
    error_message = "tetsu-lambda refuses to start without SITE_URL; it has no slash at the end."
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

run "health_and_shared_are_open_and_everything_else_needs_a_token" {
  command = plan

  assert {
    condition     = aws_apigatewayv2_route.health.route_key == "GET /api/health" && aws_apigatewayv2_route.health.authorization_type == "NONE"
    error_message = "GET /api/health must be unauthenticated."
  }
  assert {
    condition     = aws_apigatewayv2_route.shared.route_key == "GET /api/shared/{id}" && aws_apigatewayv2_route.shared.authorization_type == "NONE"
    error_message = "A shared workout opens without a token, and the open route is GET only (D38)."
  }
  assert {
    condition     = aws_apigatewayv2_route.preview_page.route_key == "GET /s/{id}" && aws_apigatewayv2_route.preview_card.route_key == "GET /s/{id}/card.png"
    error_message = "A shared link's page and picture are GET only (D41)."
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
    condition     = aws_apigatewayv2_authorizer.jwt.jwt_configuration[0].issuer == "https://cognito-idp.us-east-1.amazonaws.com/us-east-1_mock"
    error_message = "The authorizer must validate tokens issued by this stack's user pool."
  }
  assert {
    condition     = length(aws_apigatewayv2_authorizer.jwt.jwt_configuration[0].audience) == 1
    error_message = "The authorizer accepts exactly one audience, the tetsu-web app client."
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
    condition = {
      for r in aws_apigatewayv2_stage.default.route_settings :
      r.route_key => "${r.throttling_rate_limit} rps, ${r.throttling_burst_limit} burst"
      } == {
      "GET /api/shared/{id}" = "2 rps, 10 burst"
      "GET /s/{id}"          = "1 rps, 10 burst"
      "GET /s/{id}/card.png" = "1 rps, 5 burst"
    }
    error_message = "The public routes are held to 4 rps in all, so strangers can't use up the capacity saves need (D38, D41)."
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

# --- M10: sign-in --------------------------------------------------------------------------

run "user_pool_is_essentials_and_gated_by_the_presignup_trigger" {
  command = plan

  assert {
    condition     = aws_cognito_user_pool.tetsu.user_pool_tier == "ESSENTIALS"
    error_message = "Essentials is free to 10,000 MAU (D8); Plus bills per user."
  }
  assert {
    condition     = aws_cognito_user_pool.tetsu.username_attributes == toset(["email"])
    error_message = "Users sign in by email."
  }
  assert {
    condition     = aws_cognito_user_pool.tetsu.lambda_config[0].pre_sign_up == aws_lambda_function.presignup.arn
    error_message = "Without the pre-sign-up trigger anyone with a Google account could register (D5). It must stay wired."
  }
  assert {
    condition     = aws_lambda_permission.presignup.principal == "cognito-idp.amazonaws.com" && aws_lambda_permission.presignup.function_name == "tetsu-presignup"
    error_message = "Cognito must be allowed to invoke the presignup Lambda, and only that."
  }
}

run "google_is_the_only_identity_provider" {
  command = plan

  assert {
    condition     = aws_cognito_identity_provider.google.provider_type == "Google" && aws_cognito_identity_provider.google.provider_name == "Google"
    error_message = "The identity provider is Google."
  }
  assert {
    condition     = aws_cognito_identity_provider.google.provider_details["authorize_scopes"] == "openid email profile"
    error_message = "Google is asked for openid, email and profile."
  }
  assert {
    condition     = aws_cognito_identity_provider.google.attribute_mapping["email"] == "email"
    error_message = "The email claim must map to the pool's email attribute; the allowlist reads it."
  }
  assert {
    condition     = aws_cognito_user_pool_client.web.supported_identity_providers == toset(["Google"])
    error_message = "The client may offer Google only. COGNITO would allow email-and-password sign-up."
  }
}

run "web_client_uses_the_code_flow_with_no_secret" {
  command = plan

  assert {
    condition     = !aws_cognito_user_pool_client.web.generate_secret
    error_message = "A browser client cannot hold a secret."
  }
  assert {
    condition     = aws_cognito_user_pool_client.web.allowed_oauth_flows == toset(["code"]) && aws_cognito_user_pool_client.web.allowed_oauth_flows_user_pool_client
    error_message = "Authorization code flow only. The implicit flow puts tokens in the URL."
  }
  assert {
    condition     = aws_cognito_user_pool_client.web.allowed_oauth_scopes == toset(["openid", "email", "profile"])
    error_message = "Scopes are openid, email and profile."
  }
  assert {
    condition     = aws_cognito_user_pool_client.web.explicit_auth_flows == toset(["ALLOW_REFRESH_TOKEN_AUTH"])
    error_message = "No direct username-and-password flows."
  }
  assert {
    condition     = aws_cognito_user_pool_client.web.enable_token_revocation
    error_message = "Token revocation must stay on so signing out can really end a session."
  }
}

run "callback_and_logout_urls_name_the_domain_and_localhost" {
  command = plan

  assert {
    condition     = aws_cognito_user_pool_client.web.callback_urls == toset(["https://tetsu.example.test/", "http://localhost:8080/"])
    error_message = "Callback URLs are the app's domain (from var.domain_name) and localhost:8080 for local testing."
  }
  assert {
    condition     = aws_cognito_user_pool_client.web.logout_urls == toset(["https://tetsu.example.test/", "http://localhost:8080/"])
    error_message = "Logout URLs match the callback URLs."
  }
  assert {
    condition     = alltrue([for u in aws_cognito_user_pool_client.web.callback_urls : startswith(u, "https://") || startswith(u, "http://localhost:")])
    error_message = "Only https, or http on localhost, may receive a sign-in code."
  }
}

run "token_lifetimes_are_an_hour_and_thirty_days" {
  command = plan

  assert {
    condition     = aws_cognito_user_pool_client.web.access_token_validity == 60 && aws_cognito_user_pool_client.web.id_token_validity == 60 && aws_cognito_user_pool_client.web.refresh_token_validity == 30
    error_message = "Access and id tokens last 60 minutes, the refresh token 30 days."
  }
  assert {
    condition     = aws_cognito_user_pool_client.web.token_validity_units[0].access_token == "minutes" && aws_cognito_user_pool_client.web.token_validity_units[0].id_token == "minutes" && aws_cognito_user_pool_client.web.token_validity_units[0].refresh_token == "days"
    error_message = "Units are minutes, minutes and days, or 60 and 30 mean something else."
  }
}

run "cognito_domain_and_google_redirect_agree" {
  command = plan

  assert {
    condition     = aws_cognito_user_pool_domain.tetsu.domain == "tetsu-abcd1234"
    error_message = "The domain prefix is tetsu- plus the stored random hex."
  }
  assert {
    condition     = output.google_redirect_uri == "https://tetsu-abcd1234.auth.us-east-1.amazoncognito.com/oauth2/idpresponse"
    error_message = "Google's authorised redirect URI is Cognito's /oauth2/idpresponse on our domain."
  }
  assert {
    condition     = output.cognito_domain == "tetsu-abcd1234.auth.us-east-1.amazoncognito.com"
    error_message = "cognito_domain is the bare host M11 builds its URLs from."
  }
}

# --- M10: hosting --------------------------------------------------------------------------

run "web_bucket_is_private_and_readable_only_by_this_distribution" {
  command = plan

  assert {
    condition     = aws_s3_bucket.web.bucket == "tetsu-web-123456789012"
    error_message = "The deploy role is granted tetsu-web-<account id> and nothing else."
  }
  assert {
    condition     = aws_s3_bucket_public_access_block.web.block_public_acls && aws_s3_bucket_public_access_block.web.block_public_policy && aws_s3_bucket_public_access_block.web.ignore_public_acls && aws_s3_bucket_public_access_block.web.restrict_public_buckets
    error_message = "All four public-access blocks must be on."
  }
  assert {
    condition     = alltrue([for s in jsondecode(aws_s3_bucket_policy.web.policy).Statement : s.Principal.Service == "cloudfront.amazonaws.com" && s.Action == "s3:GetObject" && contains(keys(s.Condition.StringEquals), "AWS:SourceArn")])
    error_message = "The only reader is CloudFront, for GetObject, and only for our own distribution."
  }
  assert {
    condition     = aws_cloudfront_origin_access_control.web.signing_behavior == "always" && aws_cloudfront_origin_access_control.web.origin_access_control_origin_type == "s3"
    error_message = "CloudFront signs every request to S3 with an origin access control."
  }
}

run "certificate_is_in_us_east_1_and_dns_validated" {
  command = plan

  assert {
    condition     = aws_acm_certificate.site.region == "us-east-1" && aws_acm_certificate_validation.site.region == "us-east-1"
    error_message = "CloudFront only accepts ACM certificates from us-east-1."
  }
  assert {
    condition     = aws_acm_certificate.site.domain_name == var.domain_name && aws_acm_certificate.site.validation_method == "DNS"
    error_message = "The certificate is for var.domain_name, validated by DNS (the domain is at a registrar, not Route 53)."
  }
}

run "distribution_serves_the_domain_cheaply_over_https" {
  command = plan

  assert {
    condition     = aws_cloudfront_distribution.site.price_class == "PriceClass_100" && aws_cloudfront_distribution.site.http_version == "http2and3"
    error_message = "PriceClass_100 (D8) and HTTP/2 + 3."
  }
  assert {
    condition     = aws_cloudfront_distribution.site.aliases == toset([var.domain_name]) && aws_cloudfront_distribution.site.default_root_object == "index.html"
    error_message = "The distribution answers for var.domain_name and serves index.html at the root."
  }
  assert {
    condition     = aws_cloudfront_distribution.site.default_cache_behavior[0].viewer_protocol_policy == "redirect-to-https" && alltrue([for b in aws_cloudfront_distribution.site.ordered_cache_behavior : b.viewer_protocol_policy == "redirect-to-https"])
    error_message = "Every behaviour redirects http to https; tokens travel on these requests."
  }
  assert {
    condition     = aws_cloudfront_distribution.site.viewer_certificate[0].ssl_support_method == "sni-only"
    error_message = "A dedicated-IP certificate costs $600 a month; SNI is free."
  }
  assert {
    condition     = aws_cloudfront_distribution.site.viewer_certificate[0].minimum_protocol_version == "TLSv1.2_2021"
    error_message = "No TLS older than 1.2."
  }
}

run "app_files_are_cached_by_the_managed_optimized_policy_from_the_private_bucket" {
  command = plan

  assert {
    condition     = aws_cloudfront_distribution.site.default_cache_behavior[0].target_origin_id == "web" && aws_cloudfront_distribution.site.default_cache_behavior[0].cache_policy_id == "658327ea-f89d-4fab-a63d-7e88639e58f6"
    error_message = "The default behaviour serves the web origin with Managed-CachingOptimized."
  }
  assert {
    condition     = aws_cloudfront_distribution.site.default_cache_behavior[0].allowed_methods == toset(["GET", "HEAD", "OPTIONS"])
    error_message = "The static site only needs read methods."
  }
}

run "api_behaviour_is_never_cached_and_forwards_the_token" {
  command = plan

  assert {
    condition     = [for b in aws_cloudfront_distribution.site.ordered_cache_behavior : b.path_pattern] == ["/api/*", "/s/*"]
    error_message = "Exactly two extra behaviours: /api/* and /s/* (shared links)."
  }
  assert {
    condition     = aws_cloudfront_distribution.site.ordered_cache_behavior[0].cache_policy_id == "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
    error_message = "/api/* must use Managed-CachingDisabled: every response is one user's data."
  }
  assert {
    condition     = aws_cloudfront_distribution.site.ordered_cache_behavior[0].origin_request_policy_id == "b689b0a8-53d0-40ab-baf2-68738e2966ac"
    error_message = "/api/* must use AllViewerExceptHostHeader so Authorization reaches API Gateway and Host does not."
  }
  assert {
    condition     = aws_cloudfront_distribution.site.ordered_cache_behavior[0].allowed_methods == toset(["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"])
    error_message = "The API uses PUT and DELETE, so every method must be allowed."
  }
  assert {
    condition     = aws_cloudfront_distribution.site.ordered_cache_behavior[0].target_origin_id == "api"
    error_message = "/api/* goes to the API origin."
  }
}

run "shared_link_pages_are_never_cached_and_learn_nothing_about_the_visitor" {
  command = plan

  assert {
    condition     = aws_cloudfront_distribution.site.ordered_cache_behavior[1].target_origin_id == "api" && aws_cloudfront_distribution.site.ordered_cache_behavior[1].cache_policy_id == "4135ea2d-6df8-44a3-9df3-4b5a84be39ad"
    error_message = "/s/* goes to the API with Managed-CachingDisabled, or a preview would outlive Stop sharing."
  }
  assert {
    condition     = aws_cloudfront_distribution.site.ordered_cache_behavior[1].allowed_methods == toset(["GET", "HEAD"])
    error_message = "Shared links are read-only."
  }
  assert {
    condition     = aws_cloudfront_distribution.site.ordered_cache_behavior[1].origin_request_policy_id == null || aws_cloudfront_distribution.site.ordered_cache_behavior[1].origin_request_policy_id == ""
    error_message = "/s/* must not forward the visitor's headers or cookies."
  }
}

run "api_origin_is_the_http_api_over_https_only" {
  command = plan

  assert {
    condition     = one([for o in aws_cloudfront_distribution.site.origin : o if o.origin_id == "api"]).custom_origin_config[0].origin_protocol_policy == "https-only"
    error_message = "CloudFront reaches API Gateway over https only."
  }
  assert {
    condition     = !startswith(one([for o in aws_cloudfront_distribution.site.origin : o if o.origin_id == "api"]).domain_name, "https://")
    error_message = "A CloudFront origin is a host name, not a URL."
  }
}

run "outputs_the_hosting_facts_the_deploy_needs" {
  command = plan

  assert {
    condition     = output.web_bucket == "tetsu-web-123456789012"
    error_message = "web_bucket is where the deploy syncs web/."
  }
}
