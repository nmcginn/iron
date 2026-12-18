# Keeps `tofu test` wired up. Real free-tier assertions arrive with the resources (M9+).
mock_provider "aws" {}

run "empty_config_plans" {
  command = plan
}
