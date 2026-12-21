//! 사진 특징값(색 분포 + pHash)과 거리, 평균 연결 묶기. 액자 장면 판단용. 동기 CPU 작업.

use ::image::{RgbImage, imageops};
use fast_image_resize::{
    FilterType, PixelType, ResizeAlg, ResizeOptions, Resizer,
    images::{Image, ImageRef},
};

/// 색 분포 160칸(u16 LE) + pHash 8바이트.
pub const SIG_LEN: usize = 328;
pub type Signature = [u8; SIG_LEN];
/// 평균 거리가 이 값 이하인 묶음끼리 합침.
pub const SCENE_THRESHOLD: f64 = 0.46;

/// 색 분포 축소 한 변. 2x2 구역, 구역당 24x24.
const HIST_SIDE: u32 = 48;
const GRID: u32 = 2;
/// 색상 12 x 채도 3 + 무채색 밝기 4.
const BINS: usize = 40;
const HIST_BYTES: usize = BINS * (GRID * GRID) as usize * 2;
/// pHash 축소 한 변과 저주파 계수 범위.
const DCT_SIDE: usize = 32;
const DCT_LOW: usize = 8;
/// pHash 다른 비트 수 정규화 기준.
const PHASH_SCALE: f64 = 40.0;

/// 방향 보정 끝난 RGB 이미지의 특징값. 가로세로 비율 무시 축소.
pub fn compute(img: &RgbImage) -> Signature {
    let mut resizer = Resizer::new();
    let mut sig = [0u8; SIG_LEN];

    let small = fit(&mut resizer, img, HIST_SIDE);
    let total = f64::from(HIST_SIDE * HIST_SIDE);
    let mut counts = [0u32; BINS * (GRID * GRID) as usize];
    for (x, y, p) in small.enumerate_pixels() {
        let zone = (y * GRID / HIST_SIDE) * GRID + x * GRID / HIST_SIDE;
        counts[zone as usize * BINS + bin(p.0)] += 1;
    }
    for (i, &c) in counts.iter().enumerate() {
        let v = (f64::from(c) / total * 65535.0).round() as u16;
        sig[i * 2..i * 2 + 2].copy_from_slice(&v.to_le_bytes());
    }

    let gray = imageops::grayscale(&fit(&mut resizer, img, DCT_SIDE as u32));
    let px = |x: usize, y: usize| f64::from(gray.get_pixel(x as u32, y as u32).0[0]);
    let n = DCT_SIDE as f64;
    let mut coef = [0f64; DCT_LOW * DCT_LOW];
    for u in 0..DCT_LOW {
        for v in 0..DCT_LOW {
            let mut s = 0.0;
            for y in 0..DCT_SIDE {
                let cy = (((2 * y + 1) * u) as f64 * std::f64::consts::PI / (2.0 * n)).cos();
                for x in 0..DCT_SIDE {
                    let cx = (((2 * x + 1) * v) as f64 * std::f64::consts::PI / (2.0 * n)).cos();
                    s += px(x, y) * cy * cx;
                }
            }
            coef[u * DCT_LOW + v] = s;
        }
    }
    // DC 제외 63개의 중앙값 기준. 비트는 DC 포함 64개
    let mut rest = coef[1..].to_vec();
    rest.sort_by(f64::total_cmp);
    let median = rest[rest.len() / 2];
    for (i, &c) in coef.iter().enumerate() {
        if c > median {
            sig[HIST_BYTES + i / 8] |= 0x80 >> (i % 8);
        }
    }
    sig
}

/// 0(같음) ~ 1 정도. 색 분포 비겹침 60% + pHash 다른 비트 40%.
pub fn distance(a: &Signature, b: &Signature) -> f64 {
    let read = |s: &Signature, i: usize| u32::from(u16::from_le_bytes([s[i], s[i + 1]]));
    let overlap: u32 = (0..HIST_BYTES)
        .step_by(2)
        .map(|i| read(a, i).min(read(b, i)))
        .sum();
    // 반올림으로 합이 65535 를 조금 넘을 수 있음
    let hist = (1.0 - f64::from(overlap) / 65535.0).max(0.0);
    let bits: u32 = a[HIST_BYTES..]
        .iter()
        .zip(&b[HIST_BYTES..])
        .map(|(x, y)| (x ^ y).count_ones())
        .sum();
    0.6 * hist + 0.4 * (f64::from(bits) / PHASH_SCALE)
}

/// 평균 연결 묶기. 묶음 안은 입력 인덱스 오름차순, 묶음은 첫 인덱스 오름차순.
pub fn group(sigs: &[Signature], threshold: f64) -> Vec<Vec<usize>> {
    link(sigs.len(), |i, j| distance(&sigs[i], &sigs[j]), threshold)
}

/// 평균 거리가 가장 작은 묶음 쌍을 `threshold` 이하인 동안 합침.
/// 같은 값이면 나중 쌍 선택.
fn link(n: usize, d: impl Fn(usize, usize) -> f64, threshold: f64) -> Vec<Vec<usize>> {
    let mut members: Vec<Vec<usize>> = (0..n).map(|i| vec![i]).collect();
    let mut alive = vec![true; n];
    // 묶음 쌍 사이 모든 거리의 합. 칸 번호는 묶음 자리(합치면 앞 자리에 남김)
    let mut sum: Vec<Vec<f64>> = (0..n)
        .map(|i| {
            (0..n)
                .map(|j| if i == j { 0.0 } else { d(i.min(j), i.max(j)) })
                .collect()
        })
        .collect();
    loop {
        let mut best = threshold;
        let mut pair = None;
        for i in (0..n).filter(|&i| alive[i]) {
            for j in (i + 1..n).filter(|&j| alive[j]) {
                let avg = sum[i][j] / (members[i].len() * members[j].len()) as f64;
                if avg <= best {
                    best = avg;
                    pair = Some((i, j));
                }
            }
        }
        let Some((i, j)) = pair else { break };
        let moved = std::mem::take(&mut members[j]);
        members[i].extend(moved);
        members[i].sort_unstable();
        alive[j] = false;
        for k in (0..n).filter(|&k| alive[k] && k != i) {
            let v = sum[i][k] + sum[j][k];
            sum[i][k] = v;
            sum[k][i] = v;
        }
    }
    let mut out: Vec<Vec<usize>> = members.into_iter().filter(|m| !m.is_empty()).collect();
    out.sort_unstable_by_key(|m| m[0]);
    out
}

/// HSV 칸. 채도 낮거나 어두우면 밝기 4칸, 아니면 색상 12 x 채도 3.
fn bin([r, g, b]: [u8; 3]) -> usize {
    let (r, g, b) = (
        f64::from(r) / 255.0,
        f64::from(g) / 255.0,
        f64::from(b) / 255.0,
    );
    let max = r.max(g).max(b);
    let d = max - r.min(g).min(b);
    let h = if d == 0.0 {
        0.0
    } else if max == r {
        ((g - b) / d + 6.0) % 6.0
    } else if max == g {
        (b - r) / d + 2.0
    } else {
        (r - g) / d + 4.0
    } / 6.0;
    let s = if max == 0.0 { 0.0 } else { d / max };
    let v = max;
    if s < 0.12 || v < 0.15 {
        36 + ((v * 4.0).floor() as usize).min(3)
    } else {
        ((h * 12.0).floor() as usize).min(11) * 3 + (((s - 0.12) / 0.3).floor() as usize).min(2)
    }
}

/// 비율 무시, 정확히 `side` x `side` 로 Lanczos3 축소.
/// 유효한 `RgbImage` 버퍼라 실패 없음. 만약의 실패는 검은 화면 취급.
fn fit(resizer: &mut Resizer, src: &RgbImage, side: u32) -> RgbImage {
    let mut dst = Image::new(side, side, PixelType::U8x3);
    let opts = ResizeOptions::new().resize_alg(ResizeAlg::Convolution(FilterType::Lanczos3));
    let ok = ImageRef::new(src.width(), src.height(), src.as_raw(), PixelType::U8x3)
        .is_ok_and(|s| resizer.resize(&s, &mut dst, &opts).is_ok());
    if !ok {
        tracing::warn!("signature resize failed");
        return RgbImage::new(side, side);
    }
    RgbImage::from_raw(side, side, dst.into_vec()).unwrap_or_else(|| RgbImage::new(side, side))
}

#[cfg(test)]
mod tests {
    use ::image::{RgbImage, imageops::FilterType};

    use super::*;

    fn solid(w: u32, h: u32, rgb: [u8; 3]) -> RgbImage {
        RgbImage::from_pixel(w, h, ::image::Rgb(rgb))
    }

    /// 왼쪽 절반 a, 오른쪽 절반 b. 200x200.
    fn halves(a: [u8; 3], b: [u8; 3]) -> RgbImage {
        RgbImage::from_fn(200, 200, |x, _| ::image::Rgb(if x < 100 { a } else { b }))
    }

    /// 25px 칸 8x8 에 두 색을 고정 난수로 배치. 200x200.
    /// 대칭이 없어 저주파 계수가 모두 구조에서 나옴(부동소수점 잡음 계수 없음).
    fn blocks(seed: u32, a: [u8; 3], b: [u8; 3]) -> RgbImage {
        let mut s = seed;
        let mut cells = [false; 64];
        for c in &mut cells {
            s = s.wrapping_mul(1_103_515_245).wrapping_add(12_345);
            *c = (s >> 16) & 1 == 1;
        }
        RgbImage::from_fn(200, 200, |x, y| {
            ::image::Rgb(if cells[(y / 25 * 8 + x / 25) as usize] {
                a
            } else {
                b
            })
        })
    }

    /// 두 색을 채널마다 같은 양만큼 밝기 이동. 회색조도 같은 양 이동이라 pHash 불변.
    fn shade(a: [u8; 3], b: [u8; 3], delta: i16) -> RgbImage {
        let mv = |c: [u8; 3]| c.map(|v| (i16::from(v) + delta) as u8);
        blocks(7, mv(a), mv(b))
    }

    fn phash_bits(a: &Signature, b: &Signature) -> u32 {
        a[HIST_BYTES..]
            .iter()
            .zip(&b[HIST_BYTES..])
            .map(|(x, y)| (x ^ y).count_ones())
            .sum()
    }

    // 채도 약 0.57(채도 칸 1의 가운데). 밝기 이동과 축소 경계 번짐에도 같은 칸
    const RED: ([u8; 3], [u8; 3]) = ([200, 86, 86], [140, 60, 60]);
    const BLUE: ([u8; 3], [u8; 3]) = ([86, 86, 200], [60, 60, 140]);

    fn bins(s: &Signature) -> Vec<u16> {
        s[..HIST_BYTES]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&c| u16::from_le_bytes(c))
            .collect()
    }

    #[test]
    fn same_image_is_zero() {
        let s = compute(&solid(300, 200, [200, 40, 40]));
        assert_eq!(distance(&s, &s), 0.0);
    }

    #[test]
    fn phash_follows_structure() {
        let (a, b) = RED;
        let base = compute(&blocks(7, a, b));
        // DC 는 항상 중앙값보다 큼. 첫 pHash 바이트의 최상위 비트
        assert_eq!(base[HIST_BYTES] & 0x80, 0x80);
        assert!(base[HIST_BYTES..].iter().any(|&x| x != 0xff));
        // 같은 두 색, 다른 배치
        let other = compute(&blocks(11, a, b));
        assert!(
            phash_bits(&base, &other) >= 16,
            "{}",
            phash_bits(&base, &other)
        );
        // 같은 배치, 밝기만 이동
        for delta in [-5, 5] {
            assert_eq!(phash_bits(&base, &compute(&shade(a, b, delta))), 0);
        }
    }

    #[test]
    fn size_does_not_matter() {
        let a = compute(&halves([200, 40, 40], [40, 40, 200]));
        let b = compute(&::image::imageops::resize(
            &halves([200, 40, 40], [40, 40, 200]),
            640,
            480,
            FilterType::Triangle,
        ));
        assert!(distance(&a, &b) < 0.05, "{}", distance(&a, &b));
    }

    #[test]
    fn different_colors_are_far() {
        let a = compute(&solid(200, 200, [200, 40, 40]));
        let b = compute(&solid(200, 200, [40, 40, 200]));
        assert!(distance(&a, &b) > 0.5);
    }

    #[test]
    fn histogram_sums_to_one() {
        let s = compute(&halves([200, 40, 40], [90, 160, 30]));
        let sum: u32 = bins(&s).iter().map(|&b| u32::from(b)).sum();
        assert!(sum.abs_diff(65535) <= 160, "{sum}");
    }

    #[test]
    fn gray_pixels_use_gray_bins() {
        let s = compute(&solid(120, 90, [128, 128, 128]));
        for (i, &b) in bins(&s).iter().enumerate() {
            // 구역마다 칸 36 + min(3, floor(0.502 * 4)) = 38
            if i % 40 == 38 {
                assert_eq!(b, 16384, "bin {i}");
            } else {
                assert_eq!(b, 0, "bin {i}");
            }
        }
    }

    #[test]
    fn group_merges_only_below_threshold() {
        // 같은 배치에 밝기만 다른 빨강 3장, 파랑 2장. pHash 는 모두 같아 색 분포와 기준값만 시험
        let (r, b) = (RED, BLUE);
        let sigs = [
            compute(&shade(r.0, r.1, 0)),
            compute(&shade(r.0, r.1, 5)),
            compute(&shade(r.0, r.1, -5)),
            compute(&shade(b.0, b.1, 0)),
            compute(&shade(b.0, b.1, 5)),
        ];
        assert!(distance(&sigs[0], &sigs[2]) < 0.05);
        assert_eq!(
            group(&sigs, SCENE_THRESHOLD),
            vec![vec![0, 1, 2], vec![3, 4]]
        );
    }

    #[test]
    fn group_uses_average_link() {
        // A-B 0.3, B-C 0.35, A-C 0.9. 단일 연결이면 한 묶음, 평균 연결이면 (A,B) 와 C 의 평균 0.625
        let d = |i: usize, j: usize| match (i.min(j), i.max(j)) {
            (0, 1) => 0.3,
            (1, 2) => 0.35,
            _ => 0.9,
        };
        assert_eq!(link(3, d, 0.46), vec![vec![0, 1], vec![2]]);
    }

    #[test]
    fn link_tie_takes_later_pair() {
        let d = |i: usize, j: usize| match (i.min(j), i.max(j)) {
            (0, 1) | (1, 2) => 0.3,
            _ => 0.9,
        };
        assert_eq!(link(3, d, 0.46), vec![vec![0], vec![1, 2]]);
    }

    #[test]
    fn group_of_empty_is_empty() {
        assert!(group(&[], 0.46).is_empty());
    }
}
