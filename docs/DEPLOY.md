# Deploying Tetsu

This takes you from an empty AWS account to a working login. It is a one-time setup; after step 8
every merge to `master` deploys by itself. Nothing here needs more than a laptop with AWS
credentials for step 1 and a browser for the rest.

You need:

- an AWS account, and credentials on your machine that can create IAM and S3 (step 1 only);
- OpenTofu at the version in `.opentofu-version`;
- a domain you control at a registrar. Tetsu uses one name for the app, for example
  `tetsu.example.com`. Route 53 is not used (it bills monthly), so DNS records are added by hand;
- a Google account to create the OAuth client.

Why the order below looks odd: the certificate can't be validated until you add a DNS record by
hand, and the Google OAuth client can't be created until Cognito's domain exists, but a full apply
needs both. So the first run creates only those two things and stops (`first_pass`).

## 1. Apply `infra/bootstrap` locally

This creates the state bucket, the GitHub OIDC trust and the `tetsu-deploy` role. It uses local
state, so keep the `terraform.tfstate` it writes on your machine and never commit it.

```sh
tofu -chdir=infra/bootstrap init
tofu -chdir=infra/bootstrap apply
tofu -chdir=infra/bootstrap output
```

Note the outputs `state_bucket` and `deploy_role_arn`.

If the apply fails because the account **already has a GitHub OIDC provider** (AWS allows one per
URL), import it and apply again:

```sh
tofu -chdir=infra/bootstrap import aws_iam_openid_connect_provider.github \
  arn:aws:iam::<account id>:oidc-provider/token.actions.githubusercontent.com
```

`github_repo` defaults to this repository. Only `master` of that repository can assume the role.

## 2. Set the repository variables and secrets

In GitHub: Settings → Secrets and variables → Actions.

| Kind | Name | Value |
| --- | --- | --- |
| Variable | `AWS_ROLE_ARN` | the `deploy_role_arn` output |
| Variable | `STATE_BUCKET` | the `state_bucket` output |
| Variable | `DOMAIN_NAME` | the app's domain, no `https://`, for example `tetsu.example.com` |
| Variable | `GOOGLE_CLIENT_ID` | `placeholder` for now (step 4 replaces it) |
| Secret | `GOOGLE_CLIENT_SECRET` | `placeholder` for now (step 4 replaces it) |
| Secret | `ALLOWED_EMAILS` | a JSON list of the emails allowed to sign in: `["me@example.com","friend@example.com"]` |

Do **not** set `AUTO_DEPLOY` yet. An empty or malformed `ALLOWED_EMAILS` locks everyone out by
design (the pre-sign-up check never fails open).

## 3. First pass: certificate and Cognito domain

Actions → Deploy → Run workflow, on `master`, with **first_pass** ticked. When it finishes, open
the run's summary. It shows:

- `acm_validation_records`: a name, a type (CNAME) and a value to add at your registrar;
- `google_redirect_uri`: you need it in the next step.

Add the validation record at your registrar. ACM notices on its own, usually within minutes.

## 4. Create the Google OAuth client

1. In the Google Cloud console, create (or pick) a project, and set up the OAuth consent screen.
   "External" is fine; keep it in Testing and add the same emails as test users.
2. Credentials → Create credentials → OAuth client ID → Web application.
3. Under **Authorised redirect URIs** add the `google_redirect_uri` from step 3. No JavaScript
   origins are needed.
4. Copy the client ID into the `GOOGLE_CLIENT_ID` variable and the client secret into the
   `GOOGLE_CLIENT_SECRET` secret, replacing the placeholders.

## 5. Full deploy

Actions → Deploy → Run workflow on `master` with **first_pass** unticked. It builds the Lambdas,
applies all of `infra/app`, writes `web/config.js` from the outputs (`cognito_domain` and
`user_pool_client_id`, with `DOMAIN_NAME` for the redirect URI), syncs `web/` to the bucket
(`web_bucket`) and invalidates CloudFront (`distribution_id`).

The apply waits until the certificate is validated, so if you were slow with step 3 it simply
waits (up to 90 minutes before the job times out). If it times out, check the record and run it
again; nothing is lost.

## 6. Point the domain at CloudFront

The run's summary names the target: the `cloudfront_domain` output. At your registrar add a
`CNAME` from `DOMAIN_NAME` to that value. (Some registrars won't allow a CNAME on a bare apex
domain. Use a subdomain such as `tetsu.example.com`.) It can take a few minutes to start working.

## 7. Smoke test

Tick each one on the real site:

- [ ] `https://<domain>/api/health` returns `{"ok":true,"version":"<the deployed commit>"}`.
- [ ] The app loads, sends you to sign in, and **Sign in with Google** returns you to Tetsu signed in.
- [ ] A Google account that is **not** in `ALLOWED_EMAILS` is refused, and the app shows
  "This Tetsu is invite-only. Ask the owner to add your email." (D32 assumed Cognito sends
  the refusal back as `?error=…&error_description=…`. Confirm that is what actually arrives.)
- [ ] Sign-in completes without a CORS error in the browser console: D32 also assumed Cognito's
  `/oauth2/token` answers the app's origin with CORS headers.
- [ ] Log a workout, finish it, and see the summary.
- [ ] Finish a second workout: its summary compares against the first, which proves the first one
  was saved on the server and not just on the phone.
- [ ] Turn off the network, log a set and reload: the set is still there.

If the last two assumptions turn out to be wrong, note it in a PR comment; the next night's session
will fix the app.

## 8. Turn on automatic deploys

Set the repository variable `AUTO_DEPLOY` to `true`. From now on, when CI passes on a push to
`master`, the Deploy workflow deploys exactly that commit. To pause deploys, delete the variable.
Deploys never run for pull requests or forks.

## Reference: variables and outputs

Every variable and output in `infra/`, as the `.tf` files spell them. `tests/js/deploy.test.js`
checks this list against them.

`infra/bootstrap`:

| Kind | Name | Notes |
| --- | --- | --- |
| variable | `github_repo` | `owner/name` allowed to deploy; defaults to this repository |
| output | `state_bucket` | repository variable `STATE_BUCKET` |
| output | `deploy_role_arn` | repository variable `AWS_ROLE_ARN` |

`infra/app` (the workflow passes each variable as `TF_VAR_<name>`):

| Kind | Name | Notes |
| --- | --- | --- |
| variable | `domain_name` | from `DOMAIN_NAME` |
| variable | `google_client_id` | from `GOOGLE_CLIENT_ID` |
| variable | `google_client_secret` | from the secret `GOOGLE_CLIENT_SECRET` |
| variable | `allowed_emails` | from the secret `ALLOWED_EMAILS`, a JSON list |
| variable | `lambda_api_zip` | set by the workflow to the zip `make lambda` builds |
| variable | `lambda_presignup_zip` | set by the workflow to the zip `make lambda` builds |
| variable | `app_version` | set by the workflow to the commit being deployed |
| output | `acm_validation_records` | add at the registrar (step 3) |
| output | `google_redirect_uri` | add to the Google OAuth client (step 4) |
| output | `cloudfront_domain` | the CNAME target (step 6) |
| output | `cognito_domain` | written into `web/config.js` |
| output | `user_pool_client_id` | written into `web/config.js` |
| output | `web_bucket` | where `web/` is synced |
| output | `distribution_id` | what is invalidated after each deploy |
| output | `table_name` | for reference; the Lambda gets it from its environment |
| output | `api_endpoint` | for reference; the app reaches the API through CloudFront at `/api` |

## Costs

The target is under $1 a month for three people (D8). Every resource, and why it costs about nothing:

| Resource | Where | Free-tier status |
| --- | --- | --- |
| DynamoDB table `tetsu`, provisioned 5 RCU / 5 WCU | `infra/app/data.tf` | Always free (25/25). No autoscaling, no GSIs, PITR off |
| Lambda `tetsu-api` and `tetsu-presignup`, arm64 | `infra/app/compute.tf` | Always free (1M requests a month) |
| CloudWatch log groups, 14-day retention | `infra/app/compute.tf` | A few KB a day, inside the free 5 GB |
| API Gateway HTTP API | `infra/app/api.tf` | Pennies per million requests |
| Cognito user pool, Essentials tier | `infra/app/auth.tf` | Free to 10,000 monthly active users |
| CloudFront, `PriceClass_100` | `infra/app/hosting.tf` | Always free (1 TB, 10M requests) |
| S3 bucket for `web/` | `infra/app/hosting.tf` | A few MB, a fraction of a cent |
| ACM certificate | `infra/app/hosting.tf` | Free |
| S3 state bucket (versioned) | `infra/bootstrap/state.tf` | A few KB, a fraction of a cent |
| IAM role, boundary policy and OIDC provider | `infra/bootstrap/deploy.tf` | Free |

Not used because they bill by the hour or month: NAT gateways, load balancers, RDS, ElastiCache,
VPC endpoints, provisioned concurrency, KMS keys, Secrets Manager, Route 53 hosted zones, WAF.
`tests/js/infra-guard.test.js` fails if any of them appear in `infra/`.

## If a deploy fails

- **"Credentials could not be loaded" or "Not authorized to perform sts:AssumeRoleWithWebIdentity".**
  The run wasn't on `master`, or `AWS_ROLE_ARN` is wrong. The role trusts only `master` of this
  repository, on purpose.
- **The apply fails on the Lambda zip.** The zips are built in the same run by `make lambda`; check
  that step's log first.
- **`web/config.js` step fails with a missing output.** The apply didn't finish. Run the deploy again.
- **The site shows the old version.** The invalidation step failed, or the browser's service worker
  is still serving the old shell (M14). Reload twice.
