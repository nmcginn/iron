data "aws_caller_identity" "current" {}

# Provisioned at 5/5 sits inside DynamoDB's always-free 25/25 (D8). On-demand billing would not,
# and autoscaling or a GSI would spend capacity we do not have. PITR is off for the same reason.
resource "aws_dynamodb_table" "tetsu" {
  name         = "tetsu"
  billing_mode = "PROVISIONED"

  read_capacity  = 5
  write_capacity = 5

  hash_key  = "pk"
  range_key = "sk"

  attribute {
    name = "pk"
    type = "S"
  }

  attribute {
    name = "sk"
    type = "S"
  }

  point_in_time_recovery {
    enabled = false
  }

  # Every workout anyone has logged lives here, so a stray `tofu destroy` has to fail loudly.
  deletion_protection_enabled = true

  lifecycle {
    prevent_destroy = true
  }
}
