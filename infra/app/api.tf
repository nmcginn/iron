# HTTP API (v2), not REST: it is cheaper, has the JWT authorizer built in, and its first
# million requests a month are free (D8).
resource "aws_apigatewayv2_api" "api" {
  name          = "tetsu"
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_stage" "default" {
  api_id      = aws_apigatewayv2_api.api.id
  name        = "$default"
  auto_deploy = true

  # A cap on what a leaked token or a buggy retry loop can cost: 10 requests per second steady,
  # bursts to 20. Three people never get near it.
  default_route_settings {
    throttling_burst_limit = 20
    throttling_rate_limit  = 10
  }

  # Anyone on the internet can call this one. The table has 5 RCU for everybody, so a popular or
  # abused link is cut off well before it uses up what saving a workout needs (D38).
  #
  # Naming the route by reference, not as text, makes OpenTofu create it before this setting.
  # API Gateway refuses settings for a route key that doesn't exist yet.
  route_settings {
    route_key              = aws_apigatewayv2_route.shared.route_key
    throttling_burst_limit = 10
    throttling_rate_limit  = 2
  }

  # A shared link's page and picture (D41). Each reads the table like the route above, and at
  # 1 a second each, all three together stay under the table's 5 RCU. A workout with custom
  # exercises costs half a unit more for each, so a flood on one of those can go over (D42).
  route_settings {
    route_key              = aws_apigatewayv2_route.preview_page.route_key
    throttling_burst_limit = 10
    throttling_rate_limit  = 1
  }
  route_settings {
    route_key              = aws_apigatewayv2_route.preview_card.route_key
    throttling_burst_limit = 5
    throttling_rate_limit  = 1
  }
}

resource "aws_apigatewayv2_integration" "api" {
  api_id                 = aws_apigatewayv2_api.api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.api.invoke_arn
  integration_method     = "POST"
  payload_format_version = "2.0" # What lambda_http's API Gateway v2 request type expects.
}

resource "aws_lambda_permission" "api" {
  statement_id  = "AllowApiGatewayInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.api.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.api.execution_arn}/*/*"
}

# Validates the Cognito *access* token (PLAN § Auth). The Lambda then trusts the `sub` claim the
# gateway has already verified, so it never parses a token itself.
resource "aws_apigatewayv2_authorizer" "jwt" {
  api_id           = aws_apigatewayv2_api.api.id
  name             = "cognito"
  authorizer_type  = "JWT"
  identity_sources = ["$request.header.Authorization"]

  jwt_configuration {
    issuer   = "https://${aws_cognito_user_pool.tetsu.endpoint}"
    audience = [aws_cognito_user_pool_client.web.id]
  }
}

# The most specific route wins, so health, shared and the previews stay open while everything else under /api
# needs a valid token. tests/js/infra-guard.test.js fails if any other route is opened.
# Health lets the deploy smoke test and the app's reachability check run signed out.
resource "aws_apigatewayv2_route" "health" {
  api_id             = aws_apigatewayv2_api.api.id
  route_key          = "GET /api/health"
  target             = "integrations/${aws_apigatewayv2_integration.api.id}"
  authorization_type = "NONE"
}

# A workout its owner has shared (PLAN § Sharing). GET only: turning a link on or off is
# /api/workouts/{id}/share, which the proxy route below keeps behind a token.
resource "aws_apigatewayv2_route" "shared" {
  api_id             = aws_apigatewayv2_api.api.id
  route_key          = "GET /api/shared/{id}"
  target             = "integrations/${aws_apigatewayv2_integration.api.id}"
  authorization_type = "NONE"
}

# What a shared link opens first: the page chat apps read, and the picture it names (PLAN § Link
# previews). Same rules as the route above: GET only, and only while the owner is sharing.
resource "aws_apigatewayv2_route" "preview_page" {
  api_id             = aws_apigatewayv2_api.api.id
  route_key          = "GET /s/{id}"
  target             = "integrations/${aws_apigatewayv2_integration.api.id}"
  authorization_type = "NONE"
}

resource "aws_apigatewayv2_route" "preview_card" {
  api_id             = aws_apigatewayv2_api.api.id
  route_key          = "GET /s/{id}/card.png"
  target             = "integrations/${aws_apigatewayv2_integration.api.id}"
  authorization_type = "NONE"
}

resource "aws_apigatewayv2_route" "proxy" {
  api_id             = aws_apigatewayv2_api.api.id
  route_key          = "ANY /api/{proxy+}"
  target             = "integrations/${aws_apigatewayv2_integration.api.id}"
  authorization_type = "JWT"
  authorizer_id      = aws_apigatewayv2_authorizer.jwt.id
}
