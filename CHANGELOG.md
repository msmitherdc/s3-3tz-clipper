# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.1.2](https://github.com/msmitherdc/s3-3tz-clipper/compare/v1.1.1...v1.1.2) - 2026-12-24

### Other

- Merge pull request #61 from msmitherdc/dependabot/cargo/rustls-0.23.47
- Merge pull request #60 from msmitherdc/dependabot/cargo/zip-9.9.0
- Merge pull request #59 from msmitherdc/dependabot/cargo/geo-0.34.0
- *(deps)* Bump geo from 0.33.1 to 0.34.0

## [1.1.1](https://github.com/msmitherdc/s3-3tz-clipper/compare/v1.1.0...v1.1.1) - 2026-11-29

### Fixed

- protect clipped archives and bound fetch work

### Other

- Merge pull request #53 from msmitherdc/dependabot/cargo/crc32fast-1.5.5
- Merge pull request #47 from msmitherdc/dependabot/cargo/tokio-1.54.1
- remove unavailable test
- *(deps)* Bump crc32fast from 1.5.2 to 1.5.6
- Merge pull request #54 from msmitherdc/dependabot/cargo/zip-9.5.1
- *(deps)* Bump zip from 9.0.5 to 9.7.3
- *(deps)* Bump flate2 from 1.1.10 to 1.1.11
- benchmark the public Manchester fixture on integration builds
- benchmark the indexed Manchester S3 fixture without repacking
- benchmark the Manchester OSM Buildings export on demand
- test clipping with an externally hosted GPM payload
- measure selective region pruning on Okayama city tiles
- quadruple the Paris clip workload per invocation
- compare clipping throughput on the Paris splat fixture
- Bump tokio from 1.53.3 to 1.54.1
- require Python 3.14 and add CRC check to AGENTS.md
- update dependencies to clear RustSec advisories
- add AGENTS.md with coding, testing, and PR conventions

## [1.1.0](https://github.com/msmitherdc/s3-3tz-clipper/compare/v1.0.13...v1.1.0) - 2026-08-23

### Added

- add --endpoint-url and --region overrides

## [1.0.13](https://github.com/msmitherdc/s3-3tz-clipper/compare/v1.0.12...v1.0.13) - 2026-08-23

### Other

- update Cargo.lock dependencies

## [1.0.11](https://github.com/msmitherdc/s3-3tz-clipper/compare/v1.0.10...v1.0.11) - 2026-07-25

### Other

- bump actions off the deprecated Node 20 runtime
