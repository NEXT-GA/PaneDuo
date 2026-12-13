use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) struct Point(pub i32, pub i32);

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
pub(super) struct Pixels {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

impl Pixels {
    fn end(self, axis: usize) -> i32 {
        if axis == 0 {
            self.x + self.width
        } else {
            self.y + self.height
        }
    }

    fn start(self, axis: usize) -> i32 {
        if axis == 0 {
            self.x
        } else {
            self.y
        }
    }

    fn contains(self, point: Point) -> bool {
        point.0 >= self.x && point.0 < self.end(0) && point.1 >= self.y && point.1 < self.end(1)
    }
}

#[derive(Clone, Copy, Deserialize, Serialize)]
struct Millimetres {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
pub(super) struct Display {
    pixels: Pixels,
    physical: Millimetres,
}

impl Display {
    fn mm(self, axis: usize) -> (f64, f64) {
        if axis == 0 {
            (self.physical.x, self.physical.width)
        } else {
            (self.physical.y, self.physical.height)
        }
    }

    fn pixel_mm(self, axis: usize) -> f64 {
        self.mm(axis).1 / f64::from(self.pixels.end(axis) - self.pixels.start(axis))
    }
}

struct EdgeLink {
    target: Display,
    start_mm: f64,
    end_mm: f64,
    gap_mm: f64,
}

struct Zone {
    display: Display,
    edges: [Vec<EdgeLink>; 4],
}

pub(super) struct Layout(Vec<Zone>);

impl Layout {
    pub fn new(displays: Vec<Display>) -> Result<Self, String> {
        if displays.iter().any(|display| {
            let Display {
                pixels,
                physical: m,
            } = display;
            !(1..=100_000).contains(&pixels.width)
                || !(1..=100_000).contains(&pixels.height)
                || pixels.x.abs_diff(0) > 1_000_000
                || pixels.y.abs_diff(0) > 1_000_000
                || ![m.x, m.y, m.width, m.height]
                    .iter()
                    .all(|value| value.is_finite())
                || m.width <= 0.0
                || m.height <= 0.0
        }) {
            return Err("Invalid mouse display geometry".into());
        }
        let zones = displays
            .iter()
            .enumerate()
            .map(|(index, &display)| Zone {
                display,
                edges: std::array::from_fn(|side| {
                    let axis = side / 2;
                    let positive = side % 2 == 1;
                    let (normal, size) = display.mm(axis);
                    let (along, span) = display.mm(1 - axis);
                    displays
                        .iter()
                        .enumerate()
                        .filter_map(|(other, &target)| {
                            if index == other {
                                return None;
                            }
                            let (target_normal, target_size) = target.mm(axis);
                            let (target_along, target_span) = target.mm(1 - axis);
                            let gap = if positive {
                                target_normal - normal - size
                            } else {
                                normal - target_normal - target_size
                            };
                            if gap < -target_size.min(size) / 2.0 || gap > 120.0 {
                                return None;
                            }
                            let start_mm = along.max(target_along);
                            let end_mm = (along + span).min(target_along + target_span);
                            (start_mm < end_mm).then_some(EdgeLink {
                                target,
                                start_mm,
                                end_mm,
                                gap_mm: gap.abs(),
                            })
                        })
                        .collect()
                }),
            })
            .collect();
        Ok(Self(zones))
    }

    fn screen_at(&self, point: Point) -> Option<Pixels> {
        self.0
            .iter()
            .map(|zone| zone.display.pixels)
            .find(|screen| screen.contains(point))
    }

    pub fn same_screen(&self, before: Point, after: Point) -> bool {
        self.screen_at(before)
            .is_some_and(|screen| screen.contains(after))
    }

    pub fn crossing(&self, previous: Point, next: Point, native_move: bool) -> Option<Point> {
        let zone = self
            .0
            .iter()
            .find(|zone| zone.display.pixels.contains(previous))?;
        let source = zone.display;
        if source.pixels.contains(next) {
            return None;
        }

        let from = [previous.0, previous.1];
        let to = [next.0, next.1];
        let exits = [0, 1].map(|axis| {
            let start = source.pixels.start(axis);
            let last = source.pixels.end(axis) - 1;
            if (start..=last).contains(&to[axis]) {
                return f64::INFINITY;
            }
            let edge = if to[axis] > last { last } else { start };
            (f64::from(edge) - f64::from(from[axis]))
                / (f64::from(to[axis]) - f64::from(from[axis]))
        });
        let axis = usize::from(exits[1] < exits[0]);
        let along = 1 - axis;
        let positive = to[axis] > from[axis];
        let side = axis * 2 + usize::from(positive);
        // Windows can ease a crossing onto a different-height screen by snapping
        // its along-edge coordinate into that screen's range. Preserve the
        // coordinate from the physical source in that case.
        let source_along = if native_move
            && self.screen_at(next).is_some_and(|screen| {
                !(screen.start(along)..screen.end(along)).contains(&from[along])
            }) {
            from[along]
        } else {
            to[along]
        };
        let seam_pixel = f64::from(from[along])
            + (f64::from(source_along) - f64::from(from[along])) * exits[axis];
        let to_mm = |pixel: f64| {
            source.mm(along).0
                + (pixel - f64::from(source.pixels.start(along))) * source.pixel_mm(along)
        };
        let seam_mm = to_mm(seam_pixel);
        let link = zone.edges[side]
            .iter()
            .filter(|link| seam_mm >= link.start_mm && seam_mm < link.end_mm)
            .min_by(|a, b| {
                a.gap_mm.total_cmp(&b.gap_mm).then_with(|| {
                    b.target
                        .pixels
                        .contains(next)
                        .cmp(&a.target.pixels.contains(next))
                })
            })?;
        let screen = link.target.pixels;
        let mut landing = [0; 2];
        // Keep the depth of a native crossing. A move over a Windows gap lands
        // slightly inside the destination so queued edge motion cannot bounce.
        landing[axis] = if native_move && screen.contains(next) {
            to[axis]
        } else if positive {
            screen.start(axis) + 3.min(screen.end(axis) - screen.start(axis) - 1)
        } else {
            screen.end(axis) - 1 - 3.min(screen.end(axis) - screen.start(axis) - 1)
        };
        let offset = (to_mm(f64::from(source_along)) - link.target.mm(along).0)
            / link.target.pixel_mm(along);
        landing[along] = screen.start(along)
            + (offset.round() as i32).clamp(0, screen.end(along) - screen.start(along) - 1);
        let point = Point(landing[0], landing[1]);
        (point != next).then_some(point)
    }

    pub fn blocked(&self, cursor: Point, dx: i32, dy: i32) -> Option<Point> {
        if !self
            .0
            .iter()
            .any(|zone| zone.display.pixels.contains(cursor))
        {
            return None;
        }
        let steps = [Point(dx.signum(), 0), Point(0, dy.signum())];
        let first = usize::from(dy.unsigned_abs() > dx.unsigned_abs());
        for step in [steps[first], steps[1 - first]] {
            let next = Point(cursor.0 + step.0, cursor.1 + step.1);
            if !self.0.iter().any(|zone| zone.display.pixels.contains(next)) {
                if let Some(crossing) = self.crossing(cursor, next, false) {
                    return Some(crossing);
                }
            }
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn display(pixels: (i32, i32, i32, i32), mm: (f64, f64, f64, f64)) -> Display {
        Display {
            pixels: Pixels {
                x: pixels.0,
                y: pixels.1,
                width: pixels.2,
                height: pixels.3,
            },
            physical: Millimetres {
                x: mm.0,
                y: mm.1,
                width: mm.2,
                height: mm.3,
            },
        }
    }

    #[test]
    fn routes_between_actual_portrait_and_landscape_edges_in_both_directions() {
        let left = display((-2160, -411, 2160, 3840), (-340.0, -64.7, 340.0, 600.0));
        let main = display((0, 0, 3840, 2160), (-97.0, 101.7, 600.0, 340.0));
        let layout = Layout::new(vec![left, main]).unwrap();
        assert_eq!(
            layout.crossing(Point(1, 1080), Point(-18, 1080), true),
            Some(Point(-18, 1742))
        );
        assert_eq!(
            layout.crossing(Point(-1, 1742), Point(16, 1742), true),
            Some(Point(16, 1080))
        );
        assert!(layout
            .crossing(Point(1, 1080), Point(0, 1080), true)
            .is_none());
        assert!(layout.blocked(Point(0, 1080), -1, 0).is_none());
    }

    #[test]
    fn raw_motion_bridges_a_windows_gap_after_resolution_changes() {
        let left = display((-3060, -411, 2160, 3840), (-340.0, -64.7, 340.0, 600.0));
        let main = display((0, 0, 2560, 1440), (-97.0, 101.7, 600.0, 340.0));
        let layout = Layout::new(vec![left, main]).unwrap();
        assert_eq!(
            layout.blocked(Point(0, 720), -8, 0),
            Some(Point(-904, 1742))
        );
        assert!(layout.blocked(Point(0, 720), 8, 0).is_none());
        let disconnected = display((-3060, -411, 2160, 3840), (-900.0, -64.7, 340.0, 600.0));
        let layout = Layout::new(vec![disconnected, main]).unwrap();
        assert!(layout.blocked(Point(0, 720), -8, 0).is_none());
    }

    #[test]
    fn routes_above_and_below_with_mixed_resolution() {
        let main = display((0, 0, 3840, 2160), (0.0, 0.0, 600.0, 340.0));
        let upper = display((1800, -1080, 1920, 1080), (0.0, -270.0, 480.0, 270.0));
        let layout = Layout::new(vec![main, upper]).unwrap();
        assert_eq!(layout.blocked(Point(600, 0), 0, -8), Some(Point(2175, -4)));
        assert_eq!(
            layout.crossing(Point(2175, -1), Point(2175, 5), true),
            Some(Point(600, 5))
        );
    }

    #[test]
    fn windows_corner_snap_uses_the_source_height_on_return_to_the_lower_resolution_primary() {
        let portrait = display((-2160, -1617, 2160, 3840), (-437.0, -191.0, 340.0, 600.0));
        let main = display((0, 0, 2560, 1440), (-97.0, -24.0, 600.0, 340.0));
        let layout = Layout::new(vec![portrait, main]).unwrap();
        assert_eq!(
            layout.crossing(Point(-2, -400), Point(2, 0), true),
            Some(Point(2, 98))
        );
        assert_eq!(
            layout.crossing(Point(-2, 1580), Point(2, 1439), true),
            Some(Point(2, 1408))
        );
    }
}
