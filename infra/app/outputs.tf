output "api_endpoint" {
  description = "The HTTP API's own URL. CloudFront fronts it at /api/*; the app never calls this URL directly."
  value       = aws_apigatewayv2_api.api.api_endpoint
}

output "table_name" {
  value = aws_dynamodb_table.tetsu.name
}

output "cloudfront_domain" {
  description = "Point a CNAME for var.domain_name at this."
  value       = aws_cloudfront_distribution.site.domain_name
}

output "distribution_id" {
  description = "For `aws cloudfront create-invalidation` after each deploy."
  value       = aws_cloudfront_distribution.site.id
}

output "web_bucket" {
  description = "Where the deploy syncs web/."
  value       = aws_s3_bucket.web.bucket
}

output "acm_validation_records" {
  description = "DNS records to add at the registrar so ACM can validate the certificate."
  value = [
    for o in aws_acm_certificate.site.domain_validation_options : {
      name  = o.resource_record_name
      type  = o.resource_record_type
      value = o.resource_record_value
    }
  ]
}

output "cognito_domain" {
  description = "Cognito's hosted domain, the host the browser sends users to for sign-in."
  value       = "${aws_cognito_user_pool_domain.tetsu.domain}.auth.us-east-1.amazoncognito.com"
}

output "user_pool_client_id" {
  value = aws_cognito_user_pool_client.web.id
}

output "google_redirect_uri" {
  description = "Add this as an authorised redirect URI on the Google OAuth client."
  value       = "https://${aws_cognito_user_pool_domain.tetsu.domain}.auth.us-east-1.amazoncognito.com/oauth2/idpresponse"
}
