//! The card's picture: words on the left, the muscle map on the right.
//!
//! Drawn at 1200 × 630, the size chat apps ask for, but mostly seen about 300 px wide. So
//! nothing here is smaller than 48 px, and there is no small print.

use tiny_skia::{Color, FillRule, Paint, Path, PathBuilder, Pixmap, PixmapPaint, Transform};
use ttf_parser::{Face, OutlineBuilder};

use crate::CardError;
use crate::data::{Theme, View, theme};
use crate::words::{Card, Level};

pub const WIDTH: u32 = 1200;
pub const HEIGHT: u32 = 630;

const SEMIBOLD: &[u8] = include_bytes!("../fonts/BarlowCondensed-SemiBold.ttf");
const BOLD: &[u8] = include_bytes!("../fonts/BarlowCondensed-Bold.ttf");

const LEFT: f32 = 64.0;
const TOP: f32 = 60.0;
const BOTTOM: f32 = 570.0;
/// Widths of the words, beside the map and without one.
const COLUMN: f32 = 530.0;
const FULL: f32 = 1072.0;

const HEADLINE_PX: f32 = 60.0;
const DETAIL_PX: f32 = 50.0;
const DETAIL_STEP: f32 = 58.0;
/// The lead text is as big as fits, between these. A headline above it takes some of its room.
const LEAD_MIN_PX: f32 = 60.0;
const LEAD_MAX_PX: f32 = 112.0;
const LEAD_UNDER_HEADLINE_MAX_PX: f32 = 84.0;
const AMOUNT_MAX_PX: f32 = 260.0;
const STEP_PX: f32 = 2.0;

/// Height of a capital in Barlow Condensed, as a share of the font size.
const CAP: f32 = 0.7;

/// The map's figures, each a 1000 × 2000 outline scaled down.
const FIGURE_WIDTH: u32 = 264;
const FIGURE_HEIGHT: u32 = 528;
const FIGURE_TOP: i32 = 51;
const FRONT_LEFT: i32 = 616;
const BACK_LEFT: i32 = 892;

impl Card {
    /// The picture, as the bytes of a PNG.
    ///
    /// # Errors
    /// If a file built into this crate can't be read, or the PNG can't be written.
    pub fn draw(&self) -> Result<Vec<u8>, CardError> {
        let theme = theme()?;
        let colors = &theme.colors;
        let semibold = Font::load(SEMIBOLD)?;
        let bold = Font::load(BOLD)?;
        let mut page = Pixmap::new(WIDTH, HEIGHT).ok_or(CardError::BadAsset("picture size"))?;
        page.fill(color(&colors.background)?);
        let has_map = !self.load.is_empty();
        let width = if has_map { COLUMN } else { FULL };

        let mut top = TOP;
        if let Some(headline) = &self.headline {
            let px = semibold.fit(headline, width, HEADLINE_PX);
            let baseline = TOP + CAP * HEADLINE_PX;
            semibold.write(
                &mut page,
                headline,
                px,
                LEFT,
                baseline,
                color(&colors.accent)?,
            );
            top = baseline + 48.0;
        }

        let mut details = vec![(&self.effort, &colors.text_dim)];
        let (lines, px) = if self.muscles.is_empty() {
            // Nothing to name: the amount leads, so it isn't repeated below.
            (
                vec![self.amount.clone()],
                bold.fit(&self.amount, width, AMOUNT_MAX_PX),
            )
        } else {
            details.insert(0, (&self.amount, &colors.text));
            let max_px = if self.headline.is_some() {
                LEAD_UNDER_HEADLINE_MAX_PX
            } else {
                LEAD_MAX_PX
            };
            #[allow(clippy::cast_precision_loss)]
            let details_top = BOTTOM - CAP * DETAIL_PX - (details.len() - 1) as f32 * DETAIL_STEP;
            fit_list(
                &bold,
                &self.muscles,
                width,
                details_top - 40.0 - top,
                max_px,
            )
        };
        let mut baseline = top + CAP * px;
        for line in &lines {
            bold.write(&mut page, line, px, LEFT, baseline, color(&colors.text)?);
            baseline += px;
        }

        let mut baseline = BOTTOM;
        for (text, ink) in details.into_iter().rev() {
            let px = semibold.fit(text, width, DETAIL_PX);
            semibold.write(&mut page, text, px, LEFT, baseline, color(ink)?);
            baseline -= DETAIL_STEP;
        }

        if has_map {
            for (view, left) in [(&theme.front, FRONT_LEFT), (&theme.back, BACK_LEFT)] {
                let figure = self.figure(theme, view)?;
                let paint = PixmapPaint::default();
                page.draw_pixmap(
                    left,
                    FIGURE_TOP,
                    figure.as_ref(),
                    &paint,
                    Transform::identity(),
                    None,
                );
            }
        }
        page.encode_png()
            .map_err(|e| CardError::Encode(e.to_string()))
    }

    /// One side of the body on its own small canvas, which trims the outlines that run past the
    /// edge of their box just as the app's SVG does.
    fn figure(&self, theme: &Theme, view: &View) -> Result<Pixmap, CardError> {
        let colors = &theme.colors;
        let mut canvas =
            Pixmap::new(FIGURE_WIDTH, FIGURE_HEIGHT).ok_or(CardError::BadAsset("figure size"))?;
        let base = color(&colors.muscle_base)?;
        for points in &view.base {
            fill(&mut canvas, &polygon(points)?, base);
        }
        for (region, polygons) in &view.regions {
            let ink = match self.load.get(region) {
                Some(Level::Primary) => color(&colors.muscle_primary)?,
                Some(Level::Secondary) => color(&colors.muscle_secondary)?,
                None => base,
            };
            for points in polygons {
                fill(&mut canvas, &polygon(points)?, ink);
            }
        }
        Ok(canvas)
    }
}

/// Lays `items` out as "A, B, C", never breaking inside a name, at the biggest size that fits.
/// If even the smallest is too big, the last ones become "+2 more".
fn fit_list(
    font: &Font,
    items: &[String],
    width: f32,
    height: f32,
    max_px: f32,
) -> (Vec<String>, f32) {
    for kept in (1..=items.len()).rev() {
        let mut shown = items[..kept].to_vec();
        if kept < items.len() {
            shown.push(format!("+{} more", items.len() - kept));
        }
        let mut px = max_px;
        while px >= LEAD_MIN_PX {
            let lines = wrap(font, &shown, width, px);
            #[allow(clippy::cast_precision_loss)]
            let tall = CAP * px + (lines.len() - 1) as f32 * px;
            if tall <= height && lines.iter().all(|line| font.width(line, px) <= width) {
                return (lines, px);
            }
            px -= STEP_PX;
        }
    }
    (items.iter().take(1).cloned().collect(), LEAD_MIN_PX)
}

/// Always at least one line.
fn wrap(font: &Font, items: &[String], width: f32, px: f32) -> Vec<String> {
    let mut lines = Vec::new();
    let mut line = String::new();
    for (i, item) in items.iter().enumerate() {
        let comma = if i + 1 < items.len() { "," } else { "" };
        let longer = if line.is_empty() {
            format!("{item}{comma}")
        } else {
            format!("{line} {item}{comma}")
        };
        if line.is_empty() || font.width(&longer, px) <= width {
            line = longer;
        } else {
            lines.push(std::mem::replace(&mut line, format!("{item}{comma}")));
        }
    }
    lines.push(line);
    lines
}

struct Font {
    face: Face<'static>,
}

impl Font {
    fn load(bytes: &'static [u8]) -> Result<Self, CardError> {
        let face = Face::parse(bytes, 0).map_err(|_| CardError::BadAsset("font"))?;
        Ok(Self { face })
    }

    fn scale(&self, px: f32) -> f32 {
        px / f32::from(self.face.units_per_em())
    }

    /// Each glyph with where it starts, in font units. A character the font doesn't have is left
    /// out: a gap reads better than a box.
    fn glyphs(&self, text: &str) -> (Vec<(ttf_parser::GlyphId, f32)>, f32) {
        let mut x = 0.0;
        let mut glyphs = Vec::new();
        for id in text.chars().filter_map(|c| self.face.glyph_index(c)) {
            glyphs.push((id, x));
            x += f32::from(self.face.glyph_hor_advance(id).unwrap_or(0));
        }
        (glyphs, x)
    }

    fn width(&self, text: &str, px: f32) -> f32 {
        self.glyphs(text).1 * self.scale(px)
    }

    /// The biggest size up to `max_px` at which `text` is no wider than `width`.
    fn fit(&self, text: &str, width: f32, max_px: f32) -> f32 {
        let natural = self.width(text, max_px);
        if natural <= width {
            max_px
        } else {
            max_px * width / natural
        }
    }

    fn write(&self, page: &mut Pixmap, text: &str, px: f32, x: f32, baseline: f32, ink: Color) {
        let mut outline = Outline {
            path: PathBuilder::new(),
            scale: self.scale(px),
            x,
            baseline,
        };
        let (glyphs, _) = self.glyphs(text);
        for (id, offset) in glyphs {
            outline.x = x + offset * outline.scale;
            self.face.outline_glyph(id, &mut outline);
        }
        if let Some(path) = outline.path.finish() {
            fill(page, &path, ink);
        }
    }
}

/// Collects glyphs into one path, turning font units (y up) into pixels (y down).
struct Outline {
    path: PathBuilder,
    scale: f32,
    x: f32,
    baseline: f32,
}

impl Outline {
    fn at(&self, x: f32, y: f32) -> (f32, f32) {
        (self.x + x * self.scale, self.baseline - y * self.scale)
    }
}

impl OutlineBuilder for Outline {
    fn move_to(&mut self, x: f32, y: f32) {
        let (x, y) = self.at(x, y);
        self.path.move_to(x, y);
    }
    fn line_to(&mut self, x: f32, y: f32) {
        let (x, y) = self.at(x, y);
        self.path.line_to(x, y);
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        let (x1, y1) = self.at(x1, y1);
        let (x, y) = self.at(x, y);
        self.path.quad_to(x1, y1, x, y);
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let (x1, y1) = self.at(x1, y1);
        let (x2, y2) = self.at(x2, y2);
        let (x, y) = self.at(x, y);
        self.path.cubic_to(x1, y1, x2, y2, x, y);
    }
    fn close(&mut self) {
        self.path.close();
    }
}

fn fill(canvas: &mut Pixmap, path: &Path, ink: Color) {
    let mut paint = Paint::default();
    paint.set_color(ink);
    paint.anti_alias = true;
    canvas.fill_path(path, &paint, FillRule::Winding, Transform::identity(), None);
}

/// An SVG `points` string, scaled from the outlines' 1000-wide box to the figure.
fn polygon(points: &str) -> Result<Path, CardError> {
    let bad = || CardError::BadAsset("muscle outline");
    #[allow(clippy::cast_precision_loss)]
    let scale = FIGURE_WIDTH as f32 / 1000.0;
    let numbers = points
        .split_whitespace()
        .map(|n| n.parse::<f32>().map(|n| n * scale))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| bad())?;
    let mut path = PathBuilder::new();
    for (i, xy) in numbers.as_chunks::<2>().0.iter().enumerate() {
        if i == 0 {
            path.move_to(xy[0], xy[1]);
        } else {
            path.line_to(xy[0], xy[1]);
        }
    }
    path.close();
    path.finish().ok_or_else(bad)
}

/// "#rrggbb"
fn color(hex: &str) -> Result<Color, CardError> {
    let value = hex
        .strip_prefix('#')
        .and_then(|digits| u32::from_str_radix(digits, 16).ok())
        .ok_or(CardError::BadAsset("colour"))?;
    let [_, r, g, b] = value.to_be_bytes();
    Ok(Color::from_rgba8(r, g, b, 255))
}
