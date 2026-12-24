# Hosting: a private S3 bucket behind CloudFront, with /api/* going to the HTTP API so the app and
# its API share one origin and there is no CORS to configure (D6).

locals {
  # AWS's managed policies have fixed, documented ids. Naming them here (not looking them up)
  # keeps `tofu test` able to assert which one a behaviour uses.
  caching_optimized_policy_id             = "658327ea-f89d-4fab-a63d-7e88639e58f6" # Managed-CachingOptimized
  caching_disabled_policy_id              = "4135ea2d-6df8-44a3-9df3-4b5a84be39ad" # Managed-CachingDisabled
  all_viewer_except_host_origin_policy_id = "b689b0a8-53d0-40ab-baf2-68738e2966ac" # Managed-AllViewerExceptHostHeader

  # "https://abc123.execute-api.us-east-1.amazonaws.com" -> "abc123.execute-api.us-east-1.amazonaws.com"
  api_origin_domain = replace(aws_apigatewayv2_api.api.api_endpoint, "https://", "")
}

# --- the web bucket ------------------------------------------------------------------------

resource "aws_s3_bucket" "web" {
  bucket = "tetsu-web-${data.aws_caller_identity.current.account_id}"

  # The contents are a copy of web/ that every deploy rewrites, so destroying is safe.
  force_destroy = true
}

resource "aws_s3_bucket_public_access_block" "web" {
  bucket                  = aws_s3_bucket.web.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_cloudfront_origin_access_control" "web" {
  name                              = "tetsu-web"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# Only this distribution may read the bucket. The bucket itself stays private.
resource "aws_s3_bucket_policy" "web" {
  bucket = aws_s3_bucket.web.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid       = "AllowCloudFrontRead"
      Effect    = "Allow"
      Principal = { Service = "cloudfront.amazonaws.com" }
      Action    = "s3:GetObject"
      Resource  = "${aws_s3_bucket.web.arn}/*"
      Condition = { StringEquals = { "AWS:SourceArn" = aws_cloudfront_distribution.site.arn } }
    }]
  })

  depends_on = [aws_s3_bucket_public_access_block.web]
}

# --- the certificate -----------------------------------------------------------------------

# CloudFront only accepts certificates from us-east-1. The provider is already there, but the
# region is stated on the resource so moving the provider can never silently break this.
resource "aws_acm_certificate" "site" {
  region            = "us-east-1"
  domain_name       = var.domain_name
  validation_method = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

# The domain lives at a registrar, not Route 53 (D8), so nothing here can add the validation
# record. This resource waits until the maintainer has added it (output acm_validation_records),
# so the first deploy is two steps; docs/DEPLOY.md (M12) covers the order.
resource "aws_acm_certificate_validation" "site" {
  region          = "us-east-1"
  certificate_arn = aws_acm_certificate.site.arn

  # The deploy role's credentials last an hour. Waiting longer than that (the default is 75 min)
  # would leave the apply unable to save its state, orphaning whatever it had just created.
  timeouts {
    create = "30m"
  }
}

# --- the distribution ----------------------------------------------------------------------

resource "aws_cloudfront_distribution" "site" {
  enabled             = true
  comment             = "tetsu"
  aliases             = [var.domain_name]
  default_root_object = "index.html"
  price_class         = "PriceClass_100"
  http_version        = "http2and3"
  is_ipv6_enabled     = true

  origin {
    origin_id                = "web"
    domain_name              = aws_s3_bucket.web.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.web.id
  }

  origin {
    origin_id   = "api"
    domain_name = local.api_origin_domain

    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  # The app itself. Files are served with no-cache and revalidated by ETag (D13), and each deploy
  # also invalidates, so a new build is live as soon as the deploy ends.
  default_cache_behavior {
    target_origin_id       = "web"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD", "OPTIONS"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = local.caching_optimized_policy_id
  }

  # The API. Never cached: every response is one user's data. The origin request policy forwards
  # the Authorization header and the query string, but not Host, which API Gateway would reject.
  ordered_cache_behavior {
    path_pattern             = "/api/*"
    target_origin_id         = "api"
    viewer_protocol_policy   = "redirect-to-https"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    compress                 = true
    cache_policy_id          = local.caching_disabled_policy_id
    origin_request_policy_id = local.all_viewer_except_host_origin_policy_id
  }

  # Shared links (D41). Never cached, so Stop sharing takes effect at once. No origin request
  # policy: the id in the path is all these pages need, so nothing about the visitor is passed on.
  ordered_cache_behavior {
    path_pattern           = "/s/*"
    target_origin_id       = "api"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    cache_policy_id        = local.caching_disabled_policy_id
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.site.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }
}
