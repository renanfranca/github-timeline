# GitHub Timeline

A personal, chronological timeline of my public GitHub activity.

The static application uses VitePress and Vue. It displays public activity across repositories with local calendar periods in America/Sao_Paulo, original links, English and Brazilian Portuguese. The intended public address is https://renanfranca.github.io/github-timeline/.

## Development

Use Node.js 24, npm and Linux with util-linux `flock` for snapshot transactions.

```sh
npm ci
npx playwright install --with-deps chromium
npm run docs:dev
npm run verify
```

The development server listens on loopback. The build lives in `docs/.vitepress/dist`. Tests exercise the real base-relative routes and controlled collection failures. Neither normal development nor CI needs a collector token.

The browser reads `data/manifest.json` and relevant `data/YYYY/YYYY-MM.json` files. These are generated from the validated content-addressed normalized dataset in `timeline-data/`. Raw inputs and optional polling metadata are ignored. Durable source checkpoints and manual exclusion hashes are versioned in the canonical manifest and omitted from the public data. Sync resumes with a 48-hour overlap and retains already accepted history. Use `npm run timeline:migrate` once for a legacy dataset and `npm run timeline:remove -- --id LOGICAL_EVENT_ID` for a targeted removal.

See [OPERATIONS.md](OPERATIONS.md) for collection, coverage, historical imports, publication, and recovery. The first release is gated on independently verified real November 2026 GH Archive data and REST reconciliation.

## License

Original project code and documentation are licensed under the Apache License 2.0. See [LICENSE](LICENSE). Third-party dependencies and GitHub activity metadata remain subject to their respective licenses and terms. The build includes bundled dependency licenses in `THIRD-PARTY-NOTICES.txt` and the Inter font OFL in `Inter-LICENSE.txt`.
