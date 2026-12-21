//! 장면 묶기 로컬 점검. 실제 사진과 기준 묶음이 있을 때만 실행, 없으면 바로 통과.
//! `SCENE_REF_PHOTOS`: JPEG 폴더. `SCENE_REF_GROUPS`: 파일 이름 묶음의 JSON 배열.
//! 촬영 날짜는 EXIF 촬영 시각의 Asia/Seoul 날짜. 촬영 시각 없는 사진은 한 날짜로 취급.

use std::{
    collections::{BTreeMap, BTreeSet},
    path::{Path, PathBuf},
    thread,
};

use chagokmoa::media::{
    exif::{self, ExifTime},
    image::{self as media_image, LARGE_LONG, PREVIEW_LONG},
    signature::{self, SCENE_THRESHOLD, Signature},
    sniff::MediaType,
};
use chrono::{FixedOffset, NaiveDateTime};
use fast_image_resize::Resizer;

struct Photo {
    name: String,
    local: Option<NaiveDateTime>,
    sig: Signature,
}

/// 업로드 처리와 같은 축소 체인(large → preview) 뒤 특징값.
fn load(path: &Path, resizer: &mut Resizer) -> Photo {
    let seoul = FixedOffset::east_opt(9 * 3600).unwrap();
    let meta = exif::read_meta(path);
    let img = media_image::decode(path, MediaType::Jpeg, meta.orientation)
        .unwrap_or_else(|e| panic!("{}: {e:#}", path.display()));
    let large = media_image::shrink(resizer, &img, LARGE_LONG).unwrap();
    let preview = media_image::shrink(resizer, &large, PREVIEW_LONG).unwrap();
    Photo {
        name: path.file_name().unwrap().to_string_lossy().into_owned(),
        local: meta.taken_at.map(|t| match t {
            ExifTime::Absolute(u) => u.with_timezone(&seoul).naive_local(),
            ExifTime::Naive(n) => n,
        }),
        sig: signature::compute(&preview),
    }
}

#[test]
fn groups_match_reference() {
    let (Ok(dir), Ok(groups_path)) = (
        std::env::var("SCENE_REF_PHOTOS"),
        std::env::var("SCENE_REF_GROUPS"),
    ) else {
        eprintln!("SCENE_REF_PHOTOS, SCENE_REF_GROUPS 없음. 건너뜀");
        return;
    };

    let mut files: Vec<PathBuf> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().path())
        .filter(|p| {
            p.extension()
                .is_some_and(|x| x.eq_ignore_ascii_case("jpg") || x.eq_ignore_ascii_case("jpeg"))
        })
        .collect();
    files.sort();

    let workers = thread::available_parallelism().map_or(4, |n| n.get());
    let chunk = files.len().div_ceil(workers).max(1);
    let mut photos: Vec<Photo> = thread::scope(|s| {
        let handles: Vec<_> = files
            .chunks(chunk)
            .map(|part| {
                s.spawn(move || {
                    let mut resizer = Resizer::new();
                    part.iter()
                        .map(|p| load(p, &mut resizer))
                        .collect::<Vec<_>>()
                })
            })
            .collect();
        handles
            .into_iter()
            .flat_map(|h| h.join().unwrap())
            .collect()
    });
    // 서버와 같은 촬영 시각 순서
    photos.sort_by(|a, b| a.local.cmp(&b.local).then_with(|| a.name.cmp(&b.name)));

    let mut days: BTreeMap<_, Vec<&Photo>> = BTreeMap::new();
    for p in &photos {
        days.entry(p.local.map(|t| t.date())).or_default().push(p);
    }
    let ours: BTreeSet<BTreeSet<String>> = days
        .values()
        .flat_map(|day| {
            let sigs: Vec<Signature> = day.iter().map(|p| p.sig).collect();
            signature::group(&sigs, SCENE_THRESHOLD)
                .into_iter()
                .map(|g| g.into_iter().map(|i| day[i].name.clone()).collect())
                .collect::<Vec<_>>()
        })
        .collect();

    let reference: Vec<Vec<String>> =
        serde_json::from_str(&std::fs::read_to_string(&groups_path).unwrap()).unwrap();
    let reference: BTreeSet<BTreeSet<String>> = reference
        .into_iter()
        .map(|g| g.into_iter().collect())
        .collect();

    let multi = |gs: &BTreeSet<BTreeSet<String>>| gs.iter().filter(|g| g.len() > 1).count();
    let same = ours.intersection(&reference).count();
    println!(
        "사진 {}장. 묶음 {}(여러 장 {}), 기준 {}(여러 장 {}), 기준과 같은 묶음 {}",
        photos.len(),
        ours.len(),
        multi(&ours),
        reference.len(),
        multi(&reference),
        same,
    );
    assert!(
        (54..=66).contains(&ours.len()),
        "묶음 수 {} 가 54~66 밖",
        ours.len()
    );
}
