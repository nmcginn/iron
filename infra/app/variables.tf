variable "domain_name" {
  description = "The app's domain, for example tetsu.example.com. Used by hosting and sign-in (M10)."
  type        = string
}

variable "google_client_id" {
  description = "Google OAuth client id for Cognito's Google sign-in (M10)."
  type        = string
}

variable "google_client_secret" {
  description = "Google OAuth client secret. Arrives as TF_VAR_google_client_secret from a GitHub secret; never commit it."
  type        = string
  sensitive   = true
}

variable "allowed_emails" {
  description = "Emails allowed to sign up. Arrives from a GitHub secret. An empty list rejects everyone: the pre-sign-up trigger never fails open."
  type        = list(string)
  sensitive   = true
}

variable "lambda_api_zip" {
  description = "Path to the tetsu-lambda zip built by `make lambda`."
  type        = string
}

variable "lambda_presignup_zip" {
  description = "Path to the tetsu-presignup zip built by `make lambda`."
  type        = string
}

variable "app_version" {
  description = "Build id (the git SHA in CI), reported by /api/health as TETSU_VERSION."
  type        = string
  default     = "dev"
}

# TODO(M10): replace both with references to the Cognito user pool and web client, and delete
# these variables. Until the pool exists the JWT authorizer needs something to validate against.
variable "jwt_issuer" {
  description = "Token issuer the API accepts, https://cognito-idp.us-east-1.amazonaws.com/<pool id>."
  type        = string
}

variable "jwt_audience" {
  description = "App client ids the API accepts."
  type        = list(string)
}
