//! Paths drawn from the path pool and placed on the GPU, against the same
//! triangles placed on the CPU, as frames placed them before the pool: the
//! images must be equal to the byte, on Metal and in both wgpu instance
//! transports.

use std::f32::consts::FRAC_PI_8;

use crate::color::BackgroundTag;
#[cfg(target_os = "linux")]
use crate::platform::wgpu::WgpuHeadlessRenderer;
use crate::{
    Background, Bounds, ContentMask, DevicePixels, LinearColorStop, Path, PathBuilder, PathVertex,
    PathVertices, Pixels, PlatformHeadlessRenderer, Radians, ScaledPixels, Scene, ScenePath, Size,
    TransformationMatrix, checkerboard, hsla, point, px, size,
};

const VIEWPORT: Size<DevicePixels> = Size {
    width: DevicePixels(160),
    height: DevicePixels(120),
};

/// A filled star, a stroked wave and a curve with antialiased edges.
fn shapes() -> Vec<Path<Pixels>> {
    let mut star = PathBuilder::fill();
    let center = point(px(30.), px(28.));
    for i in 0..10 {
        let angle = i as f32 * std::f32::consts::PI / 5.;
        let radius = if i % 2 == 0 { 24. } else { 10. };
        let corner = center + point(px(radius * angle.sin()), px(-radius * angle.cos()));
        if i == 0 {
            star.move_to(corner);
        } else {
            star.line_to(corner);
        }
    }
    star.close();

    let mut wave = PathBuilder::stroke(px(2.5));
    wave.move_to(point(px(4.3), px(60.7)));
    for i in 0..6 {
        let x = 4.3 + 12.1 * i as f32;
        wave.cubic_bezier_to(
            point(px(x + 12.1), px(60.7)),
            point(px(x + 4.), px(48.2)),
            point(px(x + 8.), px(73.9)),
        );
    }

    let mut curve = Path::new(point(px(50.), px(10.)));
    curve.move_to(point(px(50.), px(10.)));
    curve.curve_to(point(px(70.), px(50.)), point(px(95.), px(5.)));
    curve.line_to(point(px(52.), px(48.)));

    vec![
        star.build().expect("star"),
        wave.build().expect("wave"),
        curve,
    ]
}

fn painted(path: &Path<Pixels>, scale_factor: f32, transform: TransformationMatrix) -> ScenePath {
    let mut painted = ScenePath::new(path, scale_factor, transform);
    painted.content_mask = ContentMask {
        bounds: Bounds::new(
            point(ScaledPixels(3.), ScaledPixels(2.)),
            size(ScaledPixels(150.), ScaledPixels(110.)),
        ),
    };
    painted
}

/// `path` with its triangles placed on the CPU, as `Path::scale_transformed`
/// placed them, and drawn unscaled and untransformed.
fn placed_on_cpu(path: &ScenePath) -> ScenePath {
    let unit = TransformationMatrix::unit();
    let vertices: PathVertices<Pixels> = path
        .vertices
        .iter()
        .map(|vertex| {
            let local = vertex.xy_position.scale(path.scale_factor);
            let placed = if path.transformation == unit {
                local
            } else {
                path.transformation.apply_scaled(local)
            };
            PathVertex {
                xy_position: point(px(placed.x.0), px(placed.y.0)),
                st_position: vertex.st_position,
            }
        })
        .collect();
    ScenePath {
        scale_factor: 1.,
        transformation: unit,
        vertices,
        ..path.clone()
    }
}

/// The headless renderers of this platform: Metal, or wgpu with storage
/// buffers and with the WebGL2 instance texture.
fn renderers() -> Vec<Box<dyn PlatformHeadlessRenderer>> {
    #[cfg(target_os = "macos")]
    let renderers = crate::MetalHeadlessRenderer::new()
        .map(|renderer| Box::new(renderer) as Box<dyn PlatformHeadlessRenderer>)
        .into_iter()
        .collect();
    #[cfg(target_os = "linux")]
    let renderers = [false, true]
        .into_iter()
        .filter_map(|texture| WgpuHeadlessRenderer::with_instance_texture(texture).ok())
        .map(|renderer| Box::new(renderer) as Box<dyn PlatformHeadlessRenderer>)
        .collect();
    renderers
}

fn render(renderer: &mut dyn PlatformHeadlessRenderer, paths: &[ScenePath]) -> Vec<u8> {
    let mut scene = Scene::default();
    for path in paths {
        scene.insert_primitive(path.clone());
    }
    scene.finish();
    renderer
        .render_scene_to_image(&scene, VIEWPORT)
        .expect("render")
        .into_raw()
}

fn gradient() -> Background {
    let mut gradient = Background::default();
    gradient.tag = BackgroundTag::LinearGradient;
    gradient.gradient_angle_or_pattern_height = 37.;
    gradient.colors = [
        LinearColorStop {
            color: hsla(0.1, 0.8, 0.5, 1.),
            percentage: 0.,
        },
        LinearColorStop {
            color: hsla(0.6, 0.7, 0.4, 0.8),
            percentage: 1.,
        },
    ];
    gradient
}

#[test]
fn gpu_placed_paths_match_cpu_placed_paths() {
    let mut renderers = renderers();
    if renderers.is_empty() {
        eprintln!("skipping: no headless GPU adapter");
        return;
    }
    let unit = TransformationMatrix::unit();
    let translate = unit.translate(point(ScaledPixels(13.37), ScaledPixels(-7.625)));
    let zoom = translate.scale(size(1.37, 1.37));
    let rotate = unit
        .translate(point(ScaledPixels(81.3), ScaledPixels(3.7)))
        .rotate(Radians(FRAC_PI_8));
    let fills: [Background; 3] = [
        hsla(0.6, 0.6, 0.5, 1.).into(),
        gradient(),
        checkerboard(hsla(0.9, 0.6, 0.5, 0.7), 6.),
    ];
    // A hole like a label's: the same triangles drawn four times, each time
    // masked to one of the rectangles around the hole.
    let hole = |scale_factor: f32| {
        let outside = |x: f32, y: f32, w: f32, h: f32| ContentMask {
            bounds: Bounds::new(
                point(
                    ScaledPixels(x * scale_factor),
                    ScaledPixels(y * scale_factor),
                ),
                size(
                    ScaledPixels(w * scale_factor),
                    ScaledPixels(h * scale_factor),
                ),
            ),
        };
        vec![
            outside(0., 0., 100., 20.),
            outside(0., 40., 100., 60.),
            outside(0., 20., 25., 20.),
            outside(45., 20., 55., 20.),
        ]
    };

    // (scale factor, transformation, local masks)
    let cases = [
        (1., unit, None),
        (1.25, unit, None),
        (2., unit, None),
        (1., translate, None),
        (1.25, zoom, None),
        (2., rotate, None),
        (1., unit, Some(hole(1.))),
        (1.25, unit, Some(hole(1.25))),
        (2., unit, Some(hole(2.))),
    ];
    let shapes = shapes();
    for (case, (scale_factor, transform, masks)) in cases.into_iter().enumerate() {
        let mut paths = Vec::new();
        for (index, shape) in shapes.iter().enumerate() {
            let mut path = painted(shape, scale_factor, transform);
            path.color = fills[(case + index) % fills.len()].scale(scale_factor);
            match &masks {
                Some(masks) => paths.extend(masks.iter().map(|&mask| ScenePath {
                    local_content_mask: mask,
                    ..path.clone()
                })),
                None => paths.push(path),
            }
        }
        let on_cpu: Vec<ScenePath> = paths.iter().map(placed_on_cpu).collect();
        let expected = render(renderers[0].as_mut(), &on_cpu);
        assert!(
            expected.iter().any(|&byte| byte != expected[0]),
            "case {case} draws nothing"
        );
        for (index, renderer) in renderers.iter_mut().enumerate() {
            let rendered = render(renderer.as_mut(), &paths);
            assert!(rendered == expected, "case {case}, renderer {index}");
        }
    }
}

#[cfg(target_os = "linux")]
#[test]
fn path_pool_reuses_uploads_and_survives_turning_over() {
    let Ok(mut renderer) = WgpuHeadlessRenderer::with_instance_texture(true) else {
        eprintln!("skipping: no headless GPU adapter");
        return;
    };
    let unit = TransformationMatrix::unit();
    let shapes = shapes();
    let paths: Vec<ScenePath> = shapes
        .iter()
        .map(|shape| {
            let mut path = painted(shape, 1.5, unit);
            path.color = hsla(0.3, 0.6, 0.4, 1.).into();
            path
        })
        .collect();
    // Many small triangles, more than the smallest pool holds.
    let mut big = Path::new(point(px(0.), px(0.)));
    for i in 0..30_000 {
        let x = px((i % 150) as f32);
        let y = px((i / 150) as f32 * 0.5);
        big.push_triangle(
            (point(x, y), point(x + px(0.5), y), point(x, y + px(0.5))),
            (point(0., 1.), point(0., 1.), point(0., 1.)),
        );
    }
    let big = painted(&big, 1., unit);

    let uploaded = |renderer: &WgpuHeadlessRenderer| renderer.core.fast_frame.paths.uploaded;
    let first = render(&mut renderer, &paths);
    let vertices: usize = paths.iter().map(|path| path.vertices.len()).sum();
    assert_eq!(uploaded(&renderer).bytes, vertices as u64 * 16);
    assert!(uploaded(&renderer).new_pool);

    // An unchanged frame, and the same triangles moved, upload no triangles.
    assert!(render(&mut renderer, &paths) == first);
    assert_eq!(uploaded(&renderer).bytes, 0);
    let moved: Vec<ScenePath> = shapes
        .iter()
        .zip(&paths)
        .map(|(shape, path)| ScenePath {
            color: path.color,
            ..painted(
                shape,
                1.5,
                unit.translate(point(ScaledPixels(9.25), ScaledPixels(3.5))),
            )
        })
        .collect();
    render(&mut renderer, &moved);
    assert_eq!(uploaded(&renderer).bytes, 0);
    let (instance_bytes, instance_writes) = renderer.core.fast_frame.instance_uploads;
    assert!(
        instance_bytes > 0 && instance_writes <= 2 * 4,
        "{instance_writes} writes"
    );

    // Triangles that do not fit turn the pool over; the first frame then
    // draws as it did, from the new pool.
    render(&mut renderer, std::slice::from_ref(&big));
    assert!(uploaded(&renderer).new_pool);
    assert!(render(&mut renderer, &paths) == first);
    let mut fresh = WgpuHeadlessRenderer::with_instance_texture(true).expect("renderer");
    assert!(render(&mut fresh, &paths) == first);
}
