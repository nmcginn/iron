terraform {
  required_version = ">= 1.9"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # Configured by `tofu init -backend-config=...` in CI (M12).
  backend "s3" {}
}
