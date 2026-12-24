locals {
  # Created once by infra/bootstrap; named, not referenced, because this stack can't read that state.
  boundary_arn = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:policy/tetsu-app-boundary"

  lambda_assume_role = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

# --- tetsu-api -----------------------------------------------------------------------------

# Named tetsu-app-* and given the bootstrap boundary: the deploy role may only create roles like
# this (infra/bootstrap/deploy.tf).
resource "aws_iam_role" "api" {
  name                 = "tetsu-app-api"
  assume_role_policy   = local.lambda_assume_role
  permissions_boundary = local.boundary_arn
}

# Exactly the item actions DynamoStore uses (reads, puts and deletes) on one table.
# No Scan, no UpdateItem, no index access: there are no indexes, and nothing here may read others.
resource "aws_iam_role_policy" "api" {
  name = "tetsu-api"
  role = aws_iam_role.api.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem", "dynamodb:BatchGetItem", "dynamodb:Query",
          "dynamodb:PutItem", "dynamodb:DeleteItem",
        ]
        Resource = aws_dynamodb_table.tetsu.arn
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.api.arn}:*"
      },
    ]
  })
}

# Created here, not left for Lambda to create on first call: Lambda's own group never expires.
# 14 days keeps CloudWatch inside its 5 GB free allowance (D8).
resource "aws_cloudwatch_log_group" "api" {
  name              = "/aws/lambda/tetsu-api"
  retention_in_days = 14
}

resource "aws_lambda_function" "api" {
  function_name = "tetsu-api"
  role          = aws_iam_role.api.arn

  runtime       = "provided.al2023"
  handler       = "bootstrap" # cargo-lambda names the binary `bootstrap` in the zip.
  architectures = ["arm64"]
  memory_size   = 256
  timeout       = 10

  filename         = var.lambda_api_zip
  source_code_hash = filebase64sha256(var.lambda_api_zip)

  environment {
    variables = {
      TABLE_NAME    = aws_dynamodb_table.tetsu.name
      TETSU_VERSION = var.app_version
      SITE_URL      = "https://${var.domain_name}" # for link previews
    }
  }

  # The group must exist (with its retention) before the function can log into it.
  depends_on = [aws_cloudwatch_log_group.api, aws_iam_role_policy.api]

  logging_config {
    log_format = "JSON"
    log_group  = aws_cloudwatch_log_group.api.name
  }
}

# --- tetsu-presignup -----------------------------------------------------------------------

resource "aws_iam_role" "presignup" {
  name                 = "tetsu-app-presignup"
  assume_role_policy   = local.lambda_assume_role
  permissions_boundary = local.boundary_arn
}

# Logs only. The trigger reads its allowlist from the environment and touches no other service.
resource "aws_iam_role_policy" "presignup" {
  name = "tetsu-presignup"
  role = aws_iam_role.presignup.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect   = "Allow"
      Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
      Resource = "${aws_cloudwatch_log_group.presignup.arn}:*"
    }]
  })
}

resource "aws_cloudwatch_log_group" "presignup" {
  name              = "/aws/lambda/tetsu-presignup"
  retention_in_days = 14
}

resource "aws_lambda_function" "presignup" {
  function_name = "tetsu-presignup"
  role          = aws_iam_role.presignup.arn

  runtime       = "provided.al2023"
  handler       = "bootstrap"
  architectures = ["arm64"]
  memory_size   = 128
  timeout       = 5 # Cognito gives a pre-sign-up trigger 5 s at most.

  filename         = var.lambda_presignup_zip
  source_code_hash = filebase64sha256(var.lambda_presignup_zip)

  environment {
    variables = {
      ALLOWED_EMAILS = join(",", var.allowed_emails)
    }
  }

  depends_on = [aws_cloudwatch_log_group.presignup, aws_iam_role_policy.presignup]

  logging_config {
    log_format = "JSON"
    log_group  = aws_cloudwatch_log_group.presignup.name
  }
}
