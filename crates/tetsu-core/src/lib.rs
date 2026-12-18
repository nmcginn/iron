//! Every rule about workouts, records and stats lives here (decision 4).
//!
//! No async, no AWS, no HTTP and no clock: time is always passed in. `make boundary`
//! fails if this crate depends on tokio, axum, hyper, lambda or aws.
//! The domain arrives in M1; this crate is empty until then.
