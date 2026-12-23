mock_provider "aws" {
  mock_data "aws_caller_identity" {
    defaults = { account_id = "123456789012" }
  }
}

run "state_bucket_is_private_versioned_and_encrypted" {
  command = plan

  assert {
    condition     = aws_s3_bucket.state.bucket == "tetsu-tfstate-123456789012"
    error_message = "The state bucket must be named tetsu-tfstate-<account_id>."
  }
  assert {
    condition     = aws_s3_bucket_versioning.state.versioning_configuration[0].status == "Enabled"
    error_message = "State must be versioned so a bad apply can be rolled back."
  }
  assert {
    condition = alltrue([
      aws_s3_bucket_public_access_block.state.block_public_acls,
      aws_s3_bucket_public_access_block.state.block_public_policy,
      aws_s3_bucket_public_access_block.state.ignore_public_acls,
      aws_s3_bucket_public_access_block.state.restrict_public_buckets,
    ])
    error_message = "The state bucket must block all public access."
  }
  assert {
    condition     = one(aws_s3_bucket_server_side_encryption_configuration.state.rule).apply_server_side_encryption_by_default[0].sse_algorithm == "AES256"
    error_message = "State must use SSE-S3, which is free; a KMS key is not."
  }
}

run "deploy_role_trusts_only_master_of_this_repo" {
  command = plan

  assert {
    condition     = aws_iam_openid_connect_provider.github.url == "https://token.actions.githubusercontent.com"
    error_message = "The OIDC provider must be GitHub Actions'."
  }

  assert {
    condition     = length(jsondecode(aws_iam_role.deploy.assume_role_policy).Statement) == 1
    error_message = "The deploy role must have exactly one trust statement."
  }
  assert {
    condition     = jsondecode(aws_iam_role.deploy.assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:sub"] == "repo:nmcginn@2986379/iron@1502351334:ref:refs/heads/master"
    error_message = "Trust must be pinned to master of this repository, in the immutable subject format GitHub sends for it (D34)."
  }
  assert {
    condition     = jsondecode(aws_iam_role.deploy.assume_role_policy).Statement[0].Condition.StringEquals["token.actions.githubusercontent.com:aud"] == "sts.amazonaws.com"
    error_message = "Trust must require the sts.amazonaws.com audience."
  }
  assert {
    condition     = jsondecode(aws_iam_role.deploy.assume_role_policy).Statement[0].Action == "sts:AssumeRoleWithWebIdentity"
    error_message = "Only web-identity federation may assume the deploy role."
  }
}

run "a_fork_cannot_borrow_the_deploy_role" {
  command = plan
  variables {
    github_repo = "someone-else@1/iron@2"
  }

  assert {
    condition     = !strcontains(aws_iam_role.deploy.assume_role_policy, "nmcginn")
    error_message = "The trusted repository must come only from var.github_repo."
  }
}

# GitHub never sends the plain form for this repository, so trusting it would only fail later, as an
# opaque AssumeRoleWithWebIdentity error on the first deploy.
run "a_repo_without_its_ids_is_refused" {
  command = plan
  variables {
    github_repo = "nmcginn/iron"
  }
  expect_failures = [var.github_repo]
}

run "deploy_policy_cannot_make_an_unbounded_role" {
  command = plan

  # Roles are created only with the boundary attached, and only under the tetsu-app- prefix, so
  # the deploy role cannot grant itself (or a Lambda) more than the boundary allows, and
  # tetsu-deploy itself (not tetsu-app-*) is outside every IAM statement.
  assert {
    condition = anytrue([
      for s in jsondecode(aws_iam_role_policy.deploy.policy).Statement :
      s.Sid == "CreateBoundedLambdaRoles"
      && s.Resource == "arn:aws:iam::123456789012:role/tetsu-app-*"
      && try(s.Condition.StringEquals["iam:PermissionsBoundary"], "") == aws_iam_policy.app_boundary.arn
    ])
    error_message = "iam:CreateRole must require the permissions boundary."
  }
  assert {
    condition = alltrue([
      for s in jsondecode(aws_iam_role_policy.deploy.policy).Statement :
      s.Resource == "arn:aws:iam::123456789012:role/tetsu-app-*"
      if anytrue([for a in flatten([s.Action]) : startswith(a, "iam:")])
    ])
    error_message = "Every IAM statement must be limited to tetsu-app-* roles."
  }
  assert {
    condition     = !contains(flatten([for s in jsondecode(aws_iam_role_policy.deploy.policy).Statement : s.Action]), "*")
    error_message = "The deploy role must never be granted Action *."
  }
  assert {
    condition     = !anytrue([for s in jsondecode(aws_iam_role_policy.deploy.policy).Statement : s.Action == "iam:*"])
    error_message = "The deploy role must never be granted iam:*."
  }
}

run "boundary_allows_only_the_table_and_logs" {
  command = plan

  assert {
    condition     = length(jsondecode(aws_iam_policy.app_boundary.policy).Statement) == 2
    error_message = "The boundary must be just the table and log writes."
  }
  assert {
    condition     = alltrue([for s in jsondecode(aws_iam_policy.app_boundary.policy).Statement : s.Resource != "*"])
    error_message = "The boundary must never allow a wildcard resource."
  }
}
