
# S3 3tz Clipper 🛰️
### Cloud-Optimized, Multi-Threaded 3D Tiles with 3tz index Clipping Tool

`s3-3tz-clipper` is a Rust-based command-line interface (CLI) for clipping 3D Tiles (`.3tz`) and I3S (`.spk`, `.slpk`) archives directly over S3, **or from a local filesystem path**. Operating on any size dataset, it requires **zero local storage overhead** for the source file, using  HTTP range requests (or positional reads, locally) to stream only the required tiles based on a GeoJSON polygon.

The application features multi-threaded, concurrent S3 downloads, parallel CPU-side decompression, recursive parsing of external nested tilesets, and compliance with the Maxar `.3tz` specification (incorporating the sorted 24-byte binary index `@3dtilesIndex1@`) and the ESRI `.spk` specification (`1.6+`)

---

## 🛠️ Features

*   **Zero-Download Remote Reads**: Streams `.3tz`, `.spk` files directly from any S3 bucket. No local download of the source dataset is ever required.
*   **Named AWS Profiles**: `--profile <NAME>` (or the `AWS_PROFILE` environment variable) signs requests with a specific profile's credentials and region.
*   **Local Filesystem Sources**: Omit `--bucket` to clip an archive already on disk, using the exact same pipeline (positional reads in place of HTTP range requests) - no need to stage it in a bucket first.
*   **Multi-Threaded Parallel Fetching**: Spawns concurrent background workers to stream and decompress multiple tiles simultaneously from S3
*   **Parallel Decompression**: Offloads decompression to CPU cores in parallel (`flate2`/`zlib-rs` and `zstd`) on a dedicated blocking pool, so decoding never stalls the in-flight S3 fetches sharing the async runtime. Archive writing - and the Zstandard re-compression it performs - runs off-runtime for the same reason.
*   **Recursive Tileset Resolution**: Recursively resolves and filters nested external tilesets (`.json` files pointing to other `.json` files), ensuring all levels of detail are correctly mapped and clipped.
*   **Sound I3S Tree Traversal**: The I3S LOD tree is *not* a strict spatial containment hierarchy - a parent's bounding sphere does not always bound its children's. Traversal therefore descends through **every** node regardless of whether it intersects, gating only whether a node is *kept*. Culling a subtree at the first non-intersecting node is faster but silently drops descendants that do intersect.
*   **Standard & S2 Bounding Volume Support**:
    *   ✅ **Geographic `region`**: Full, exact support for WGS84 bounding volumes.
    *   ✅ **S2 Cells**: Full, exact support for `3DTILES_bounding_volume_S2` cell tokens.
    *   ⚠️ **oriented `box` / `sphere`**: Safely defaults to keeping the tiles to prevent accidental data loss.
*   **`.3tz` Compliance**: Automatically generates a sorted, 24-byte record binary search index (`@3dtilesIndex1@`) as the first entry inside the output archive, and patches the ZIP Local File Headers and Central Directory CRC-32 checksums.
* ESRI I3S (`1.6+`) support for `.spk` and `.slpk` files
*   **UNIX Pipeline-Ready**: Accepts clipping boundaries piped directly into standard input (`stdin`).

---

## 📦 Prerequisites

This environment is can be instantiated vai via `mamba` / `conda-forge`.

### 1. Install the Rust Compiler Toolchain
Install the Rust compiler and package manager (`cargo`) from `conda-forge`. To cross-compile for an AMD64 Linux target from a macOS Apple Silicon host, install the pre-compiled standard library package for `gnu` Linux.
Install `zig` (used as the cross-linker) and `cargo-zigbuild`:
```bash
mamba install -c conda-forge rust rust-std-x86_64-unknown-linux-gnu cargo-zigbuild 
```
---

## 🚀 Compilation

Compile the project for either your native host environment or cross-compile it for target environments:

### Compile Natively (macOS Apple Silicon)
```bash
cargo build --release --target aarch64-apple-darwin
```
*The compiled binary will be placed at: `target/aarch64-apple-darwin/release/s3-3tz-clipper`*

### Cross-Compile for Linux AMD64
```bash
cargo zigbuild --release --target x86_64-unknown-linux-gnu
```
*The compiled statically linked binary will be placed at: `target/x86_64-unknown-linux-gnu/release/s3-3tz-clipper`*

---

## Performance CI

Each integration CI build clips the [Paris Martyrs Gaussian-splat dataset](https://github.com/graffkevin/isard-data/tree/16930fb4bfad4acd668bb0cb4d79b59aa89692a5/splats/martyrs) with the previous and current release binaries on the same runner. The baseline is the PR base, the pre-push commit on `main`, or the first parent for a manual run. The [fixture notice](tests/fixtures/martyrs.NOTICE.txt) records attribution and repackaging terms.

The benchmark uses a synthetic 4× local indexed `.3tz` (about 1 GB), a fixed Paris polygon and 20 workers. Four copies of the same tileset have distinct payload paths, so each invocation processes 3,080 GLBs rather than 770, without downloading more data or changing the geographic extent. Its box bounds are kept conservatively, so it measures full-archive clipping throughput, not spatial rejection or S3 latency. After one warm-up per binary, CI reports three alternating measurements and the median in the Actions summary. The dataset download and output checks are outside the timed interval. Timing is report-only; missing or changed GLBs, broken manifest references, or an unreadable archive fail the build.

To reproduce with Node 24, `unzip`, and a Zstandard-capable `bsdtar` on `PATH`:

```bash
node tests/fixtures/prepare-martyrs.mjs --large
node tests/benchmark-martyrs.mjs target/perf-fixtures/martyrs-4x.3tz /path/to/previous-clipper /path/to/current-clipper 3080
```

CI also isolates spatial pruning with Project PLATEAU's [2025 Okayama City, Kita Ward LOD2 building tileset](https://assets.cms.plateau.reearth.io/assets/85/287c2c-3aef-4d97-873f-ce323360dfda/33100_okayama-shi_city_2025_citygml_1_op_bldg_3dtiles_33101_kita-ku_lod2/tileset.json). It downloads only the SHA-256-pinned manifest. A rectangle from (133.90° E, 34.65° N) to (133.93° E, 34.68° N) keeps 317 of its 6,155 region-bounded tiles. The [driver](examples/region_pruning.rs) times only the production tileset filter, including disposal of pruned branches, not JSON parsing, input cloning, payload reads, or ZIP writing. Each invocation verifies both the filtered manifest references and the fetch list against the expected selection. After warm-up, six alternating pairs of 20-filter batches are reported without a timing threshold.

To reproduce, build the same driver against both revisions (copy it into the baseline's `examples/` first), then run:

```bash
cargo build --release --locked --example region_pruning
node tests/benchmark-region-pruning.mjs /path/to/previous/target/release/examples/region_pruning target/release/examples/region_pruning
```

### Optional Manchester, New Hampshire fixture (Cesium OSM Buildings)

A statewide clip exceeds ion's [25 km² Asset Depot limit](https://cesium.com/learn/ion/rest-api/#archive-clip-requirements). The [Manchester export request](tests/fixtures/manchester-nh-ion-request.json) selects about 21.8 km² around downtown from asset `96188` (© OpenStreetMap contributors). In ion **Clips → Create clip**, select Cesium OSM Buildings, choose **3D Tiles**, and set the rectangle west/south/east/north to `-71.491, 42.975, -71.435, 43.018` degrees. Alternatively, the JSON is a request body for `POST https://api.cesium.com/v1/archives` (radians, requires `archives:write`). Submit only once; it consumes clip quota. The read-only CI token is not used.

The indexed Zstandard fixture from ion archive `366425` is at `s3://grid-partner-share/mesh/fixtures/Manchester.3tz`. With read access, download it once:

```bash
aws s3 cp s3://grid-partner-share/mesh/fixtures/Manchester.3tz Manchester.3tz
node tests/benchmark-manchester.mjs Manchester.3tz /path/to/previous-clipper /path/to/current-clipper
```

The runner checks the SHA-256, then clips the unchanged archive to the same [downtown polygon](tests/fixtures/manchester-nh-downtown.geojson) with both binaries. It verifies identical retained tile paths and unchanged payload bytes. Median times measure local clipping, not the download or S3 range reads. For a manual CI run, set `MANCHESTER_FIXTURE_URL` to a fresh presigned HTTPS GET URL for this object and select **manchester**. No ion token or public bucket access is required.

### Optional hosted GPM payload check

Trusted pushes to `main` and manual builds can sample Maxar's Port Canaveral GPM v1.2 evaluation tileset (Cesium ion asset `2772481`, [provider credit and demo](https://github.com/CesiumGS/cesium/blob/main/packages/sandcastle/gallery/3d-tiles-nga-gpm-visualization/main.js)). Configure an asset-scoped, read-only `CESIUM_ION_TOKEN` repository secret. PRs do not receive it; unconfigured builds skip the live check. No asset is committed, cached, uploaded, or mirrored.

The check finds one explicit GLB or b3dm containing `NGA_gpm_local`, logs its SHA-256 to identify upstream changes, and places its bytes in two synthetic region-bounded tiles. Both binaries must drop the outside reference and payload and preserve the inside payload byte-for-byte. This tests metadata preservation, not positional accuracy. Timings include CLI startup and local clipping, not the network or validation; they are not a city-scale throughput measurement. To run locally with the token in the environment:

```bash
node tests/benchmark-gpm.mjs /path/to/previous-clipper /path/to/current-clipper
```

For offline harness validation, set `GPM_SAMPLE_FILE` to a local GPM-bearing GLB or b3dm instead.

## 💻 Usage

```text
s3-3tz-clipper [OPTIONS] [--bucket <BUCKET> | --root <DIR>] (--key <KEY> | --package <KEY>) --geojson <GEOJSON> --output <OUTPUT>
```

| Flag | Argument | Description |
|---|---|---|
| `-b`, `--bucket` | `<BUCKET>` | Raw name of the S3 bucket (do not prefix with `s3://`). **Omit to read from the local filesystem instead** - see `--root`. |
| `--root` | `<DIR>` | *(Optional)* Base directory for local-filesystem reads. Only meaningful when `--bucket` is omitted; `--key`/`--package` are resolved relative to it. Defaults to the current directory. Mutually exclusive with `--bucket`. |
| `-k`, `--key` | `<KEY>` | Full path to a single `.3tz`/`.slpk`/`.spk` archive within the bucket (do not start with `/`). Mutually exclusive with `--package`. |
| `--package` | `<KEY>` | Full path to a *package* tileset.json - a bare (non-archive) JSON file whose `root.children` each reference their own separate archive via `content.uri` (as OWT/Vricon multi-content packages do). Every referenced archive is clipped independently and written under `--output` at the same relative path as its `content.uri`; the package's own tileset.json is rewritten alongside it with each surviving child's (and the root's) `region` shrunk to match. Mutually exclusive with `--key`. |
| `-g`, `--geojson` | `<GEOJSON>` | Path to the GeoJSON boundary file, or **`-`** to read from `stdin`. |
| `-o`, `--output` | `<OUTPUT>` | Output file path in `--key` mode, or output **directory** in `--package` mode. A local archive or package manifest cannot be its own output, even via a symlink or hardlink. Each archive replaces its destination atomically after its index is finalized. A missing or unreadable root `tileset.json` fails the archive and leaves any existing destination intact; nested tilesets remain best effort. |
| `-p`, `--progress` | | *(Optional)* Show an interactive progress bar. |
| `-c`, `--concurrency` | `<NUM>` | *(Optional)* Max concurrent S3 downloads within a single archive's tile fetches. Defaults to `20`. |
| `--archive-concurrency` | `<NUM>` | *(Optional, `--package` mode only)* Max archives clipped in parallel. Defaults to `4`. Each archive additionally uses up to `--concurrency` connections of its own, so total in-flight connections can reach `archive-concurrency * concurrency`. |
| `--max-entry-size` | `<MiB>` | *(Optional)* Maximum **decompressed** size accepted for a single archive entry. Defaults to `256`. Entries above it are skipped with an error rather than silently truncated, so raise this if a dataset has legitimately huge tiles. It is a zip-bomb guard, not a format limit; peak memory scales with `max-entry-size * concurrency`. |
| `--profile` | `<NAME>` | *(Optional)* Named profile from `~/.aws/config`/`~/.aws/credentials` to sign requests with, overriding the `AWS_PROFILE` environment variable (still honored when this is omitted). Only meaningful alongside `--bucket`, and without `--no-sign-request`. |
| `--region` | `<REGION>` | *(Optional)* Region to sign requests for, overriding `AWS_REGION` and the profile's own `region`. |
| `--endpoint-url` | `<URL>` | *(Optional)* S3 endpoint to send requests to, overriding the `AWS_S3_ENDPOINT`/`AWS_ENDPOINT_URL` environment variables. A bare host is assumed to be `https://`. |
| `-d`, `--debug` | | *(Optional)* Print verbose debugging logs. |

---

## 💡 Examples

### Example 1: Standard File-Based Clipping
Clips the dataset using a local GeoJSON file, displaying an interactive progress bar with 30 concurrent S3 connection workers:
```bash
./target/release/s3-3tz-clipper \
  --bucket "mybucket" \
  --key "3dtiles11.3dtiles.3tz" \
  --geojson "~/myboundary.geojson" \
  --output "~/myboundary.3tz" \
  --progress \
  --concurrency 20
```

### Example 2: Piping GeoJSON from standard input (`stdin`)
Integrates directly with UNIX pipes by passing `-` as the `--geojson` argument:
```bash
cat ~/myboundary.geojson | ./target/release/s3-3tz-clipper \
  --bucket "mybucket" \
  --key "3dtiles11.3dtiles.3tz" \
  --geojson "-" \
  --output "~/myboundary.3tz" \
  --progress
```

### Example 3: Clipping an Archive Already on Disk
Omit `--bucket` to read from the local filesystem. `--key` is resolved relative to `--root`
(or the current directory if `--root` is omitted):
```bash
./target/release/s3-3tz-clipper \
  --root "/data/tilesets" \
  --key "3dtiles11.3dtiles.3tz" \
  --geojson "~/myboundary.geojson" \
  --output "~/myboundary.3tz" \
  --progress
```
An absolute `--key` works too, in which case `--root` can be left off entirely:
```bash
./target/release/s3-3tz-clipper \
  --key "/data/tilesets/3dtiles11.3dtiles.3tz" \
  --geojson "-" \
  --output "~/myboundary.3tz" < ~/myboundary.geojson
```

### Example 4: Clipping a Package Tileset
Follows `product_package_88e0c/vricon_ste_refined/tileset.json`'s `root.children` out to each of its own per-layer archives (e.g. `terrain.3tz`, `vectors/Aeronautic/HelipadPnt.3tz`, ...), clips up to 8 of them at a time, and mirrors the same relative directory layout - plus a rewritten `tileset.json` - under `--output`:
```bash
./target/release/s3-3tz-clipper \
  --bucket "mybucket" \
  --package "owt/product_package_88e0c/vricon_ste_refined/tileset.json" \
  --geojson "~/myboundary.geojson" \
  --output "~/clipped_88e0c/" \
  --archive-concurrency 8 \
  --progress
```

### Example 5: Selecting an AWS Profile
Signs requests with the credentials (and region) of a named profile instead of the default chain:
```bash
./target/release/s3-3tz-clipper \
  --profile "nrl" \
  --bucket "vantor-jvt-terrain" \
  --package "Pendleton/.../3d_terrain_pack_refined/tileset.json" \
  --geojson "~/myboundary.geojson" \
  --output "/u02/tmp_exports/pendleton" \
  --archive-concurrency 4 \
  --concurrency 10
```
Equivalent to exporting `AWS_PROFILE=nrl` in the environment; `--profile` wins if both are set.

Naming a profile - by either route - makes that profile's credentials take precedence over
`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`/`AWS_SESSION_TOKEN` already present in the
environment, which the SDK's default chain would otherwise consult first. This matters when
the tool is launched as a subprocess that inherits or copies its parent's environment
(`subprocess.run(env={**os.environ, "AWS_PROFILE": "nrl"})`): without it, the ambient
credentials sign every request while the named profile contributes nothing but a region.
botocore applies the same rule, so this matches what the AWS CLI and boto3 do with the same
configuration. A profile that cannot supply credentials of its own (one that sets only a
region, say) still falls back to the normal chain. Run with `--debug` to see which provider
won - look for `loaded credentials provider=`.

Profiles that authenticate through `credential_process`, static keys, `source_profile`
role assumption, or web identity all work. **AWS SSO profiles do not** - the `sso` feature of
`aws-config` is left out of the build to keep the binary small; add it to `Cargo.toml` if you
need one.

### Example 6: A Bucket in Another Partition (GovCloud)
`--profile` selects credentials **and** that profile's region, but the endpoint is a separate
setting - and `AWS_S3_ENDPOINT`/`AWS_ENDPOINT_URL` are usually set once for a whole
deployment. If the environment pins the commercial endpoint while the profile signs for
GovCloud, every request reaches the wrong cloud carrying the right signature, and S3 answers:

```text
AuthorizationHeaderMalformed: the region 'us-gov-west-1' is wrong; expecting 'us-east-1'
```

The message names only the region, which is misleading - there the *endpoint* is what is
wrong. Point it at the bucket's own partition:
```bash
./target/release/s3-3tz-clipper \
  --profile "nrl" \
  --endpoint-url "https://s3.us-gov-west-1.amazonaws.com" \
  --bucket "vantor-jvt-terrain" \
  --package "Pendleton/.../3d_terrain_pack_refined/tileset.json" \
  --geojson "-" \
  --output "/u02/tmp_exports/pendleton"
```
A profile can carry the endpoint instead of the command line:
```ini
[profile nrl]
region = us-gov-west-1
endpoint_url = https://s3.us-gov-west-1.amazonaws.com
```
but `AWS_S3_ENDPOINT`/`AWS_ENDPOINT_URL` outrank it (as endpoint environment variables outrank
profile settings throughout the AWS tooling), so a profile endpoint only takes effect if those
variables are cleared for the process - by a launcher that pops them from the environment it
passes down, say. `--endpoint-url` outranks everything and needs no such cooperation.

The tool checks this before the first request and warns when the endpoint's partition and the
signing region's partition disagree, naming the endpoint to pass. That check only sees
endpoints from `--endpoint-url` or the environment; one coming from a profile is invisible to
it, and a wrong one there surfaces as the `[HINT]` after S3 rejects the request. It never overrides the
environment on its own - `--endpoint-url` (or clearing the variables for that process) is the
only thing that changes where requests go. Endpoints that are not AWS at all (MinIO, Ceph,
OVH) are left alone entirely.

---
## 💡 Environment

### To configure for custom certificate bundles, use:
```
CUSTOM_CA_BUNDLE=/path/to/enterprise-ca.pem  
AWS_CA_BUNDLE=/path/to/enterprise-ca.pem
``` 
both the reqwest anonymous client and the standard aws-sdk-s3 client will automatically mount the custom TLS certificates 

### To configure for a custom s3 endpoint use:
```bash
AWS_S3_ENDPOINT=/path/to/custom/aws-s3-endpoint
```

### To sign with a named AWS profile use:
```bash
AWS_PROFILE=nrl
```
equivalent to `--profile nrl`, which takes precedence if both are given.

**Precedence**, highest first:

| Setting | Order |
|---|---|
| Region | `--region` → `AWS_REGION` → the selected profile's `region` → instance metadata |
| Endpoint | `--endpoint-url` → `AWS_S3_ENDPOINT` → `AWS_ENDPOINT_URL` → the region's own endpoint |
| Credentials | the selected profile → environment keys → instance metadata |