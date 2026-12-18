//! Volume and Epley (PLAN § Units and numbers).
//!
//! Weights are carried as whole tenths of a pound (`i64`) while summing and comparing, so
//! `0.1 + 0.2`-style float noise can never turn a tie into a record.

use crate::model::{ExerciseEntry, SetEntry, Workout};

/// Pounds to whole tenths, rounding half away from zero (102.25 → 1023 → 102.3).
#[allow(clippy::cast_possible_truncation)]
pub(crate) fn to_tenths(weight_lb: f64) -> i64 {
    (weight_lb * 10.0).round() as i64
}

#[allow(clippy::cast_precision_loss)]
pub(crate) fn from_tenths(tenths: i64) -> f64 {
    tenths as f64 / 10.0
}

/// Round to the nearest 0.1 lb. `-0.0` becomes `0.0`.
pub(crate) fn round_to_tenth(weight_lb: f64) -> f64 {
    from_tenths(to_tenths(weight_lb)) + 0.0
}

fn set_volume_tenths(s: &SetEntry) -> i64 {
    to_tenths(s.weight_lb) * i64::from(s.reps)
}

/// Σ `weight_lb × reps` over one exercise's sets. Zero-weight sets add 0.
#[must_use]
pub fn exercise_volume(e: &ExerciseEntry) -> f64 {
    from_tenths(e.sets.iter().map(set_volume_tenths).sum())
}

/// Σ `weight_lb × reps` over every set in the workout.
#[must_use]
pub fn volume(w: &Workout) -> f64 {
    from_tenths(
        w.exercises
            .iter()
            .flat_map(|e| &e.sets)
            .map(set_volume_tenths)
            .sum(),
    )
}

/// Estimated one-rep max, rounded to 0.1 lb: `weight_lb × (1 + reps / 30)`.
///
/// `None` unless `weight_lb > 0` and `1 ≤ reps ≤ 12`: Epley drifts badly above 12 reps and a
/// zero-weight set has no one-rep max. At exactly one rep the set *is* a one-rep max, so the
/// result is the weight itself (the formula would inflate it by 3.3%).
#[must_use]
pub fn epley(weight_lb: f64, reps: u32) -> Option<f64> {
    if !weight_lb.is_finite() || !(1..=12).contains(&reps) {
        return None;
    }
    let tenths = to_tenths(weight_lb);
    if tenths <= 0 {
        return None;
    }
    if reps == 1 {
        return Some(from_tenths(tenths));
    }
    // tenths × (30 + reps) / 30, rounded half up, in integers so the result is exact.
    let reps = i64::from(reps);
    let e1rm_tenths = (2 * tenths * (30 + reps) + 30) / 60;
    Some(from_tenths(e1rm_tenths))
}

/// What one exercise did in one workout, per record kind. `None` means the kind has no
/// qualifying set, so it can neither set nor break a record.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub(crate) struct ExerciseBests {
    pub heaviest_lb: Option<f64>,
    pub e1rm_lb: Option<f64>,
    pub volume_lb: Option<f64>,
    pub reps: Option<u32>,
}

impl ExerciseBests {
    pub(crate) fn of(e: &ExerciseEntry) -> Self {
        let mut heaviest = None::<i64>;
        let mut e1rm = None::<f64>;
        let mut reps = None::<u32>;
        for s in &e.sets {
            let tenths = to_tenths(s.weight_lb);
            if tenths > 0 {
                heaviest = heaviest.max(Some(tenths));
                if let Some(x) = epley(s.weight_lb, s.reps) {
                    e1rm = Some(e1rm.map_or(x, |best| best.max(x)));
                }
            } else {
                reps = reps.max(Some(s.reps));
            }
        }
        let vol = exercise_volume(e);
        Self {
            heaviest_lb: heaviest.map(from_tenths),
            e1rm_lb: e1rm,
            volume_lb: (vol > 0.0).then_some(vol),
            reps,
        }
    }
}
