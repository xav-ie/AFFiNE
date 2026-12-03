//! Path triangles kept on the GPU from one frame to the next.
//!
//! Painting a path shares its triangles with the scene (`ScenePath`), under
//! an identity that changes whenever they do. A renderer keeps the triangles
//! of each identity in one pool of vertices: the first frame that draws an
//! identity appends its triangles after the last ones, and every later frame
//! draws them from where they are, so a frame that draws only triangles it
//! drew before uploads none.
//!
//! The pool is never written where a frame may still read it. Appending
//! writes only vertices no frame drew. When the triangles to append do not
//! fit, or the triangles drawn use under an eighth of the pool, a new pool
//! takes its place, sized for the triangles of the frame, and only those are
//! written into it; frames that drew from the old pool keep it until they
//! are done. Each pool is at most `max` vertices.

use std::ops::Range;

use anyhow::{Result, ensure};

use crate::{PathGeometryId, PathVertex, PathVertices, Pixels, collections::FxHashMap};

/// The fewest vertices a pool holds: 1 MiB of them.
pub(crate) const MIN_POOL_VERTICES: u32 = 1 << 16;

/// Where the triangles of an identity are in the pool, and the last frame
/// that drew them.
#[derive(Clone, Copy)]
struct Placed {
    start: u32,
    frame: u64,
}

/// A slot that a frame reserved before it knew where the triangles go.
const UNPLACED: u32 = u32::MAX;

/// The identities in the pool and where their triangles are.
#[derive(Default)]
pub(crate) struct ResidentPaths {
    placed: FxHashMap<PathGeometryId, Placed>,
    frame: u64,
    /// The vertices of the pool, those written first.
    used: u32,
    capacity: u32,
    /// The vertices the current frame draws so far.
    drawn: u64,
    staged: Vec<PathVertex<Pixels>>,
}

/// What `ResidentPaths::place` asks the renderer to do before it draws.
#[derive(Debug, PartialEq)]
pub(crate) struct Upload<'a> {
    /// A new pool of this many vertices takes the place of the old one.
    pub(crate) new_pool: Option<u32>,
    /// The vertex of the pool where `vertices` go.
    pub(crate) first: u32,
    pub(crate) vertices: &'a [PathVertex<Pixels>],
}

impl ResidentPaths {
    /// Starts a frame. A frame can place paths more than once.
    pub(crate) fn begin_frame(&mut self) {
        self.frame += 1;
        self.drawn = 0;
    }

    /// Where the pool holds `vertices`, if the frame placed them: an empty
    /// range if not, or if there are none.
    pub(crate) fn range(&self, vertices: &PathVertices<Pixels>) -> Range<u32> {
        match self.placed.get(&vertices.id()) {
            Some(placed) if placed.frame == self.frame && placed.start != UNPLACED => {
                placed.start..placed.start + vertices.len() as u32
            }
            _ => 0..0,
        }
    }

    /// Finds a place in the pool for the triangles of each of `paths`, in
    /// order, and returns what to upload for them. Triangles drawn more than
    /// once in the frame are uploaded once.
    pub(crate) fn place<'a, 'p>(
        &'a mut self,
        paths: impl Iterator<Item = &'p PathVertices<Pixels>> + Clone,
        max: u32,
    ) -> Result<Upload<'a>> {
        let frame = self.frame;
        let mut added = 0u64;
        let mut placed_now = 0u64;
        for vertices in paths.clone().filter(|vertices| !vertices.is_empty()) {
            let len = vertices.len() as u64;
            let entry = self.placed.entry(vertices.id()).or_insert(Placed {
                start: UNPLACED,
                frame: 0,
            });
            if entry.frame == frame {
                continue;
            }
            if entry.start == UNPLACED {
                added += len;
            }
            entry.frame = frame;
            placed_now += len;
            self.drawn += len;
        }

        self.staged.clear();
        let overflows = u64::from(self.used) + added > u64::from(self.capacity);
        let oversized =
            self.capacity > MIN_POOL_VERTICES && self.drawn * 8 < u64::from(self.capacity);
        let new_pool = if overflows || oversized {
            ensure!(
                placed_now <= u64::from(max),
                "path triangles need {placed_now} vertices, above the pool maximum of {max}"
            );
            let wanted = placed_now.saturating_mul(2).next_power_of_two();
            self.capacity = wanted.clamp(u64::from(MIN_POOL_VERTICES), u64::from(max)) as u32;
            self.placed.retain(|_, placed| placed.frame == frame);
            for placed in self.placed.values_mut() {
                placed.start = UNPLACED;
            }
            self.used = 0;
            Some(self.capacity)
        } else {
            None
        };

        let first = self.used;
        for vertices in paths {
            if let Some(placed) = self.placed.get_mut(&vertices.id())
                && placed.start == UNPLACED
            {
                placed.start = self.used;
                self.used += vertices.len() as u32;
                self.staged.extend_from_slice(vertices);
            }
        }
        Ok(Upload {
            new_pool,
            first,
            vertices: &self.staged,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Path, point, px};

    fn triangles(count: usize) -> PathVertices<Pixels> {
        let mut path = Path::new(point(px(0.), px(0.)));
        for i in 0..count {
            let x = px(i as f32);
            path.push_triangle(
                (
                    point(x, px(0.)),
                    point(x, px(1.)),
                    point(x + px(1.), px(0.)),
                ),
                (point(0., 1.), point(0., 1.), point(0., 1.)),
            );
        }
        path.vertices
    }

    /// Places `paths` in a new frame and returns the uploaded vertex count,
    /// whether a new pool was made, and each path's range.
    fn frame(
        resident: &mut ResidentPaths,
        paths: &[&PathVertices<Pixels>],
        max: u32,
    ) -> (usize, Option<u32>, Vec<Range<u32>>) {
        resident.begin_frame();
        let upload = resident
            .place(paths.iter().copied(), max)
            .expect("paths fit");
        let (count, new_pool) = (upload.vertices.len(), upload.new_pool);
        let ranges = paths.iter().map(|path| resident.range(path)).collect();
        (count, new_pool, ranges)
    }

    #[test]
    fn resident_paths_upload_triangles_once_and_reuse_them_until_the_pool_turns_over() {
        let a = triangles(10);
        let b = triangles(20);
        let empty = PathVertices::default();
        let mut changed = a.clone();
        let mut path = Path::new(point(px(0.), px(0.)));
        path.vertices = changed.clone();
        path.push_triangle(
            (
                point(px(0.), px(0.)),
                point(px(1.), px(1.)),
                point(px(2.), px(0.)),
            ),
            (point(0., 1.), point(0., 1.), point(0., 1.)),
        );
        changed = path.vertices;
        assert_ne!(
            changed.id(),
            a.id(),
            "a change gives the triangles a new identity"
        );
        assert_eq!(a.clone().id(), a.id(), "a clone shares the identity");

        let mut resident = ResidentPaths::default();
        let max = 1 << 20;
        // (frame's paths, uploaded vertices, new pool, ranges)
        let cases: [(&[&PathVertices<Pixels>], usize, Option<u32>, &[Range<u32>]); 5] = [
            (
                &[&a, &b, &a],
                90,
                Some(MIN_POOL_VERTICES),
                &[0..30, 30..90, 0..30],
            ),
            (&[&a, &empty, &b], 0, None, &[0..30, 0..0, 30..90]),
            (&[&b, &changed], 33, None, &[30..90, 90..123]),
            (&[&changed, &a], 0, None, &[90..123, 0..30]),
            (&[], 0, None, &[]),
        ];
        for (index, (paths, uploaded, new_pool, ranges)) in cases.into_iter().enumerate() {
            let placed = frame(&mut resident, paths, max);
            assert_eq!(
                placed,
                (uploaded, new_pool, ranges.to_vec()),
                "frame {index}"
            );
        }

        // Triangles that do not fit turn the pool over: the new pool holds
        // only this frame's triangles, from its start.
        let big = triangles(MIN_POOL_VERTICES as usize / 3);
        let (uploaded, new_pool, ranges) = frame(&mut resident, &[&b, &big], max);
        assert_eq!(new_pool, Some(MIN_POOL_VERTICES * 4));
        assert_eq!(uploaded, 60 + big.len());
        assert_eq!(ranges, vec![0..60, 60..60 + big.len() as u32]);
        assert_eq!(frame(&mut resident, &[&big, &b], max).0, 0);

        // Drawing under an eighth of a pool larger than the least shrinks it.
        let (uploaded, new_pool, ranges) = frame(&mut resident, &[&a], max);
        assert_eq!(
            (uploaded, new_pool, ranges),
            (30, Some(MIN_POOL_VERTICES), vec![0..30])
        );
        assert_eq!(
            frame(&mut resident, &[&big], max).1,
            Some(MIN_POOL_VERTICES * 2)
        );

        // A frame larger than the most a pool holds is an error.
        let mut resident = ResidentPaths::default();
        resident.begin_frame();
        assert!(resident.place([&big].into_iter(), 100).is_err());
    }
}
