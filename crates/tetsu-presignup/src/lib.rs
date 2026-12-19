//! Cognito pre-sign-up trigger. Tetsu is invite-only: Cognito asks this function before it
//! creates any account, and anything but an allowlisted email is turned away. The decision is
//! a pure function so it is tested without Lambda or Cognito.

use aws_lambda_events::event::cognito::CognitoEventUserPoolsPreSignup;
use lambda_runtime::{Error, LambdaEvent};

/// Shown to the person on Cognito's error page, so it says what happened and what to do.
pub const INVITE_ONLY: &str = "This Tetsu is invite-only. Ask the owner to add your email.";

#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub enum Rejected {
    #[error("{INVITE_ONLY}")]
    NotAllowed,
}

/// Is `email` on `allowlist` (a comma-separated list)?
///
/// - Case-insensitive, and whitespace around entries is ignored.
/// - A missing email is rejected: failing open here would let anyone in (CLAUDE.md: never
///   make the allowlist fail open).
/// - An empty allowlist (the variable unset or blank) rejects everyone, for the same reason.
///
/// # Errors
/// [`Rejected::NotAllowed`] unless the email is listed.
pub fn decide(email: Option<&str>, allowlist: &str) -> Result<(), Rejected> {
    let email = email.map(str::trim).filter(|e| !e.is_empty());
    let Some(email) = email else {
        return Err(Rejected::NotAllowed);
    };
    let listed = allowlist
        .split(',')
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .any(|entry| entry.eq_ignore_ascii_case(email));
    if listed {
        Ok(())
    } else {
        Err(Rejected::NotAllowed)
    }
}

/// Handles `PreSignUp_SignUp` and `PreSignUp_ExternalProvider` alike: both carry the email in
/// `request.user_attributes`, and Cognito wants the event handed back to approve it.
///
/// # Errors
/// An error whose message is [`INVITE_ONLY`], which Cognito shows to the person signing up.
pub async fn handler(
    event: LambdaEvent<CognitoEventUserPoolsPreSignup>,
    allowlist: &str,
) -> Result<CognitoEventUserPoolsPreSignup, Error> {
    let payload = event.payload;
    let email = payload
        .request
        .user_attributes
        .get("email")
        .map(String::as_str);
    if let Err(rejected) = decide(email, allowlist) {
        // The email is personal data: log that someone was refused, not who.
        tracing::warn!(trigger = ?payload.cognito_event_user_pools_header.trigger_source, "sign-up refused: not on the allowlist");
        return Err(rejected.into());
    }
    Ok(payload)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_listed_email_is_allowed() {
        assert_eq!(
            decide(Some("a@example.com"), "a@example.com,b@example.com"),
            Ok(())
        );
    }

    #[test]
    fn an_unlisted_email_is_rejected() {
        assert_eq!(
            decide(Some("c@example.com"), "a@example.com"),
            Err(Rejected::NotAllowed)
        );
    }

    #[test]
    fn case_does_not_matter_on_either_side() {
        assert_eq!(decide(Some("Alex@Example.COM"), "alex@example.com"), Ok(()));
        assert_eq!(decide(Some("alex@example.com"), "ALEX@Example.com"), Ok(()));
    }

    #[test]
    fn whitespace_around_list_entries_and_the_email_is_ignored() {
        assert_eq!(
            decide(Some("b@example.com"), " a@example.com ,\n b@example.com\t"),
            Ok(())
        );
        assert_eq!(decide(Some(" b@example.com "), "b@example.com"), Ok(()));
    }

    #[test]
    fn a_missing_email_is_rejected() {
        assert_eq!(decide(None, "a@example.com"), Err(Rejected::NotAllowed));
        assert_eq!(
            decide(Some("  "), "a@example.com"),
            Err(Rejected::NotAllowed)
        );
    }

    #[test]
    fn an_empty_allowlist_rejects_everyone() {
        assert_eq!(decide(Some("a@example.com"), ""), Err(Rejected::NotAllowed));
        assert_eq!(
            decide(Some("a@example.com"), " , ,"),
            Err(Rejected::NotAllowed)
        );
    }

    #[test]
    fn an_empty_email_never_matches_the_blank_entries_of_a_sloppy_list() {
        // "a@x.com," has an empty trailing entry; an empty email must not match it.
        assert_eq!(
            decide(Some(""), "a@example.com,"),
            Err(Rejected::NotAllowed)
        );
    }

    #[test]
    fn a_partial_match_is_not_a_match() {
        assert_eq!(
            decide(Some("a@example.com"), "xa@example.com"),
            Err(Rejected::NotAllowed)
        );
        assert_eq!(
            decide(Some("a@example.com"), "a@example.com.evil.net"),
            Err(Rejected::NotAllowed)
        );
    }

    #[test]
    fn the_rejection_message_tells_the_person_what_to_do() {
        assert_eq!(
            Rejected::NotAllowed.to_string(),
            "This Tetsu is invite-only. Ask the owner to add your email."
        );
    }

    fn event(
        trigger: &str,
        attributes: &serde_json::Value,
    ) -> LambdaEvent<CognitoEventUserPoolsPreSignup> {
        let payload = serde_json::json!({
            "version": "1",
            "triggerSource": trigger,
            "region": "us-east-1",
            "userPoolId": "pool",
            "userName": "u",
            "callerContext": {"awsSdkVersion": "x", "clientId": "c"},
            "request": {"userAttributes": attributes, "validationData": null},
            "response": {"autoConfirmUser": false, "autoVerifyEmail": false, "autoVerifyPhone": false},
        });
        let payload =
            serde_json::from_value(payload).expect("fixture matches Cognito's event shape");
        LambdaEvent::new(payload, lambda_runtime::Context::default())
    }

    #[tokio::test]
    async fn both_signup_and_google_signup_events_are_decided_by_email() {
        for trigger in ["PreSignUp_SignUp", "PreSignUp_ExternalProvider"] {
            let attrs = serde_json::json!({"email": "Me@Example.com"});
            let out = handler(event(trigger, &attrs), "me@example.com").await;
            assert!(out.is_ok(), "{trigger} should be allowed");
            let attrs = serde_json::json!({"email": "you@example.com"});
            let err = handler(event(trigger, &attrs), "me@example.com")
                .await
                .unwrap_err();
            assert_eq!(err.to_string(), INVITE_ONLY, "{trigger} should be refused");
        }
    }

    #[tokio::test]
    async fn an_event_with_no_email_attribute_is_refused() {
        let attrs = serde_json::json!({"phone_number": "+15550100"});
        let err = handler(event("PreSignUp_SignUp", &attrs), "me@example.com")
            .await
            .unwrap_err();
        assert_eq!(err.to_string(), INVITE_ONLY);
    }
}
