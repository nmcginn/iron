# GitHub puts the owner and repository ids into the OIDC subject of every repository created after
# 2026-07-15 (D34), so the trust policy has to name them too. The ids are public and never change:
# `gh api repos/<owner>/<name> --jq '"\(.owner.id) \(.id)"'`.
variable "github_repo" {
  description = "The GitHub repository allowed to deploy, as owner@owner_id/name@repo_id."
  type        = string
  default     = "nmcginn@2986379/iron@1502351334"

  validation {
    condition     = can(regex("^[A-Za-z0-9-]+@[0-9]+/[A-Za-z0-9._-]+@[0-9]+$", var.github_repo))
    error_message = "github_repo must include the numeric ids, as owner@owner_id/name@repo_id. GitHub's OIDC subject contains them, so AWS would refuse every deploy without them."
  }
}
