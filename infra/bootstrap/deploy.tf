# GitHub Actions signs in with a short-lived OIDC token, so no AWS key is ever stored in GitHub.
# If this account already has a GitHub OIDC provider (only one is allowed per URL), import it
# instead of creating it: `tofu import aws_iam_openid_connect_provider.github <arn>`.
resource "aws_iam_openid_connect_provider" "github" {
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

# The trust is exactly one repository and exactly one branch. Never widen it (CLAUDE.md): a pull
# request from a fork or a feature branch must not be able to deploy.
resource "aws_iam_role" "deploy" {
  name = "tetsu-deploy"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = aws_iam_openid_connect_provider.github.arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = {
          "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          "token.actions.githubusercontent.com:sub" = "repo:${var.github_repo}:ref:refs/heads/master"
        }
      }
    }]
  })
}

# Roles the app stack creates for its Lambdas are named tetsu-app-* and must carry this boundary,
# so the deploy role cannot mint a role more powerful than "item actions on the tetsu table plus
# logs". Without it, "may create tetsu-app-* roles" would quietly mean "may become admin".
resource "aws_iam_policy" "app_boundary" {
  name = "tetsu-app-boundary"

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem", "dynamodb:BatchGetItem", "dynamodb:Query",
          "dynamodb:PutItem", "dynamodb:DeleteItem", "dynamodb:ConditionCheckItem",
        ]
        Resource = "arn:aws:dynamodb:us-east-1:${local.account_id}:table/tetsu"
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "arn:aws:logs:us-east-1:${local.account_id}:log-group:/aws/lambda/tetsu-*:*"
      },
    ]
  })
}

locals {
  app_role_arn = "arn:aws:iam::${local.account_id}:role/tetsu-app-*"
}

# Scoped to tetsu-* wherever the service lets a policy name the resource. The few `Resource = "*"`
# statements say why they can't be narrower.
resource "aws_iam_role_policy" "deploy" {
  name = "tetsu-deploy"
  role = aws_iam_role.deploy.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "TerraformState"
        Effect = "Allow"
        Action = ["s3:ListBucket", "s3:GetObject", "s3:PutObject", "s3:DeleteObject"]
        Resource = [
          aws_s3_bucket.state.arn,
          "${aws_s3_bucket.state.arn}/*",
        ]
      },
      {
        Sid      = "Table"
        Effect   = "Allow"
        Action   = "dynamodb:*"
        Resource = "arn:aws:dynamodb:us-east-1:${local.account_id}:table/tetsu"
      },
      {
        Sid      = "Functions"
        Effect   = "Allow"
        Action   = "lambda:*"
        Resource = "arn:aws:lambda:us-east-1:${local.account_id}:function:tetsu-*"
      },
      {
        Sid      = "LogGroups"
        Effect   = "Allow"
        Action   = "logs:*"
        Resource = "arn:aws:logs:us-east-1:${local.account_id}:log-group:/aws/lambda/tetsu-*"
      },
      {
        # DescribeLogGroups does not support resource-level permissions; the provider calls it
        # to read back a log group.
        Sid      = "ListLogGroups"
        Effect   = "Allow"
        Action   = "logs:DescribeLogGroups"
        Resource = "*"
      },
      {
        Sid    = "LambdaRoles"
        Effect = "Allow"
        Action = [
          "iam:GetRole", "iam:DeleteRole", "iam:UpdateRole", "iam:TagRole", "iam:UntagRole",
          "iam:ListRolePolicies", "iam:ListAttachedRolePolicies", "iam:ListInstanceProfilesForRole",
          "iam:PutRolePolicy", "iam:GetRolePolicy", "iam:DeleteRolePolicy",
          "iam:UpdateAssumeRolePolicy",
        ]
        Resource = local.app_role_arn
      },
      {
        # The boundary condition is what makes the statement above safe. See app_boundary.
        Sid      = "CreateBoundedLambdaRoles"
        Effect   = "Allow"
        Action   = ["iam:CreateRole", "iam:PutRolePermissionsBoundary"]
        Resource = local.app_role_arn
        Condition = {
          StringEquals = { "iam:PermissionsBoundary" = aws_iam_policy.app_boundary.arn }
        }
      },
      {
        Sid       = "PassLambdaRoles"
        Effect    = "Allow"
        Action    = "iam:PassRole"
        Resource  = local.app_role_arn
        Condition = { StringEquals = { "iam:PassedToService" = "lambda.amazonaws.com" } }
      },
      {
        # API Gateway v2 ids are generated, so a policy can't name the API by `tetsu-*`.
        Sid      = "HttpApi"
        Effect   = "Allow"
        Action   = "apigateway:*"
        Resource = ["arn:aws:apigateway:us-east-1::/apis", "arn:aws:apigateway:us-east-1::/apis/*"]
      },
      {
        # Cognito (M10): user pool ids are generated, and CreateUserPool takes no resource.
        Sid      = "UserPool"
        Effect   = "Allow"
        Action   = "cognito-idp:*"
        Resource = "*"
      },
      {
        Sid      = "WebBucket"
        Effect   = "Allow"
        Action   = "s3:*"
        Resource = ["arn:aws:s3:::tetsu-web-${local.account_id}", "arn:aws:s3:::tetsu-web-${local.account_id}/*"]
      },
      {
        # CloudFront (M10): distribution ids are generated, and Create* takes no resource.
        Sid      = "Cdn"
        Effect   = "Allow"
        Action   = "cloudfront:*"
        Resource = "*"
      },
      {
        # ACM (M10): certificate ARNs are generated, and RequestCertificate takes no resource.
        Sid      = "Certificate"
        Effect   = "Allow"
        Action   = "acm:*"
        Resource = "*"
      },
    ]
  })
}
