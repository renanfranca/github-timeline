# GitHub Timeline

A personal, chronological timeline of my public GitHub activity.

The static application uses VitePress and Vue. The feed opens with my newest public contributions across repositories, grouped by local calendar day in America/Sao_Paulo, with original links and English and Brazilian Portuguese interfaces. Search titles across the entire published history by submitting a search, or optionally combine it with a calendar period, activity type and repository. The grouped activity picker includes specific categories such as PRs accepted by other maintainers, reviews by outcome, and branch or tag creation and deletion. Stars and forks are excluded by default and can be selected explicitly. Older activities appear in batches of up to 30 as you scroll or choose Load more; the browser fetches only the monthly files needed for each batch. Rows with captured text can expand their PR or issue description, comment, commit message or release notes inline, and each repository name opens a card with its description, language, topics and stars; both load on demand. The intended public address is https://renanfranca.github.io/github-timeline/.

## Development

Use Node.js 24, npm and Linux with util-linux `flock` for snapshot transactions.

```sh
npm ci
npx playwright install --with-deps chromium
npm run docs:dev
npm run verify
```

The development server listens on loopback. The build lives in `docs/.vitepress/dist`. Tests exercise the real base-relative routes and controlled collection failures. Neither normal development nor CI needs a collector token.

The browser reads `data/manifest.json` and relevant `data/YYYY/YYYY-MM.json` files, plus `data/details/YYYY/YYYY-MM.json` and `data/repositories.json` when a row or card is first opened. These are generated from the validated content-addressed normalized dataset in `timeline-data/`. Storage version 4 retains complete relevant public source JSON records, without the `patch` diffs of `files` entries, and content-addressed indexes in Git; the site contains only the derived view. Bulk archive downloads and optional polling metadata are ignored. Durable source day ranges and manual exclusion hashes are versioned in the canonical manifest and omitted from public data. Daily sync collects eligible closed days independently by source and retains accepted history. Optional history settings control backward Search, independent legacy evidence recovery and the published date floor. Use `npm run --silent timeline:export -- --month YYYY-MM` for local period analysis (an LLM reading a day should start with [LLM_GUIDE.md](LLM_GUIDE.md)), and `npm run timeline:rebuild` to regenerate the view offline. Use `npm run timeline:migrate` once for a legacy dataset and `npm run timeline:remove -- --id LOGICAL_EVENT_ID` for a targeted removal from the timeline and supported analysis; originals remain in the acervo.

See [OPERATIONS.md](OPERATIONS.md) for collection, coverage, historical imports, publication, and recovery. A coherent validated snapshot can be published with its recorded coverage limits. GH Archive enrichment remains available through manual import.

## License

Original project code and documentation are licensed under the Apache License 2.0. See [LICENSE](LICENSE). Third-party dependencies and GitHub activity metadata remain subject to their respective licenses and terms. The build includes bundled dependency licenses in `THIRD-PARTY-NOTICES.txt` and the Inter font OFL in `Inter-LICENSE.txt`.
