#[allow(dead_code)]
#[path = "../src/clip.rs"]
mod clip;

use serde_json::Value;
use std::{env, fs, hint::black_box, time::{Duration, Instant}};

fn collect(tile: &Value, uris: &mut Vec<String>) {
    uris.push(tile["content"]["uri"].as_str().unwrap().to_owned());
    if let Some(children) = tile["children"].as_array() {
        for child in children { collect(child, uris); }
    }
}

fn main() {
    let bytes = fs::read(env::args_os().nth(1).expect("expected Okayama tileset path")).unwrap();
    let source: Value = serde_json::from_slice(&bytes).unwrap();
    let polygon = clip::parse_geojson_polygon(r#"{"type":"Polygon","coordinates":[[[133.9,34.65],[133.93,34.65],[133.93,34.68],[133.9,34.68],[133.9,34.65]]]}"#).unwrap();
    let mut total = Duration::ZERO;
    for _ in 0..20 {
        let input = source.clone();
        let mut kept = Vec::new();
        let start = Instant::now();
        let clipped = black_box(clip::filter_tileset(input, "tileset.json", &polygon, &mut kept));
        total += start.elapsed();

        let mut refs = Vec::new();
        collect(&clipped["root"], &mut refs);
        assert_eq!(refs, kept);
        kept.sort_unstable();
        assert_eq!(kept.len(), 317);
        // Independent rectangle-overlap selection over all 6,155 source regions.
        assert_eq!(format!("{:x}", md5::compute(kept.join("\n"))), "232e872de200731a1fb12cdd560e42e5");
    }
    println!("{}", total.as_secs_f64() * 1000.0 / 20.0);
}
