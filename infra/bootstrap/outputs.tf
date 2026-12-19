output "state_bucket" {
  description = "Pass to `tofu init -backend-config=bucket=...` for infra/app, and set as the STATE_BUCKET repo variable."
  value       = aws_s3_bucket.state.id
}

output "deploy_role_arn" {
  description = "Set as the AWS_ROLE_ARN repo variable; the deploy workflow assumes it."
  value       = aws_iam_role.deploy.arn
}
