//! The card a chat app shows for a shared link (PLAN § Link previews): what it says
//! ([`Card::describe`]) and its picture ([`Card::draw`]).
//!
//! Pure, like `tetsu-core`: no async, no AWS, no HTTP and no clock. It takes only a [`Summary`]
//! and the owner's own exercises in it, so a workout's notes and owner can't end up on a card.
//!
//! [`Summary`]: tetsu_core::Summary

mod data;
mod draw;
mod words;

pub use draw::{HEIGHT, WIDTH};
pub use words::Card;

#[derive(Debug, thiserror::Error)]
pub enum CardError {
    /// A file built into this crate is broken. The tests load every one, so a release can't be.
    #[error("the card's built-in {0} can't be read")]
    BadAsset(&'static str),
    #[error("the card couldn't be saved as a PNG: {0}")]
    Encode(String),
}
