# Sign-in: a Cognito user pool that only knows Google, gated by the pre-sign-up allowlist.
# The browser flow (authorization code + PKCE) is M11; this is the pool it talks to.

resource "aws_cognito_user_pool" "tetsu" {
  name = "tetsu"

  # Essentials is free to 10,000 monthly active users (D8). The Lite and Plus tiers differ in
  # features, not in what three users cost, so this is stated rather than left to a default.
  user_pool_tier = "ESSENTIALS"

  username_attributes = ["email"]

  # Self-sign-up has to be open for a first Google sign-in to create the user. The pre-sign-up
  # trigger below is what keeps strangers out (D5), so it must stay wired.
  admin_create_user_config {
    allow_admin_create_user_only = false
  }

  lambda_config {
    pre_sign_up = aws_lambda_function.presignup.arn
  }
}

# Cognito invokes the trigger with this principal, scoped to this one pool.
resource "aws_lambda_permission" "presignup" {
  statement_id  = "AllowCognitoInvoke"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.presignup.function_name
  principal     = "cognito-idp.amazonaws.com"
  source_arn    = aws_cognito_user_pool.tetsu.arn
}

resource "aws_cognito_identity_provider" "google" {
  user_pool_id  = aws_cognito_user_pool.tetsu.id
  provider_name = "Google"
  provider_type = "Google"

  provider_details = {
    client_id        = var.google_client_id
    client_secret    = var.google_client_secret
    authorize_scopes = "openid email profile"
  }

  # The pre-sign-up trigger and the user's account both key on the verified email.
  attribute_mapping = {
    email    = "email"
    username = "sub"
  }
}

# Domain prefixes are unique across all of Cognito, so a fixed "tetsu" would likely be taken.
# The suffix is stored in state, so it never changes once chosen.
resource "random_id" "cognito_domain" {
  byte_length = 4
}

resource "aws_cognito_user_pool_domain" "tetsu" {
  domain       = "tetsu-${random_id.cognito_domain.hex}"
  user_pool_id = aws_cognito_user_pool.tetsu.id
}

resource "aws_cognito_user_pool_client" "web" {
  name         = "tetsu-web"
  user_pool_id = aws_cognito_user_pool.tetsu.id

  # A browser cannot keep a secret. PKCE (M11) is what protects the code exchange.
  generate_secret = false

  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email", "profile"]

  # Google only: no email-and-password sign-up, which would bypass "who is this" (D5).
  supported_identity_providers = ["Google"]

  # localhost:8080 lets the maintainer try the real flow against `make run`.
  callback_urls = ["https://${var.domain_name}/", "http://localhost:8080/"]
  logout_urls   = ["https://${var.domain_name}/", "http://localhost:8080/"]

  # The authorizer checks the access token, so its lifetime is the real session length; the
  # refresh token keeps a phone signed in for a month without a Google round trip.
  access_token_validity  = 60
  id_token_validity      = 60
  refresh_token_validity = 30
  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }

  enable_token_revocation = true

  # No direct username/password flows. Refresh tokens are the only non-OAuth flow the app uses.
  explicit_auth_flows = ["ALLOW_REFRESH_TOKEN_AUTH"]

  # The client may not reference a provider that does not exist yet.
  depends_on = [aws_cognito_identity_provider.google]
}
