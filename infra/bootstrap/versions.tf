terraform {
  required_version = ">= 1.9"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }

  # Deliberately local state: this stack creates the bucket the app's state lives in, so it can't
  # live there itself. It holds three small resources and changes almost never. Never commit the
  # state file (.gitignore covers *.tfstate); keep it on the maintainer's machine.
}

provider "aws" {
  region = "us-east-1"
}
