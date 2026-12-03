# Browser-captured test baselines

These synthetic fixtures were captured with the actual CLI and Chromium 153.0.8010.12 (Playwright 1.63.0), Linux x64, Ubuntu 26.04 hosted runner, DPR 1, widths 390 and 768, height 900, wait 0. Capture source: commit aea81b373b41f20a05d12553df93b6a656051be9, [CI run 47085357789](https://github.com/viewportable/engine/actions/runs/47085357789), [original artifact](https://github.com/viewportable/engine/actions/runs/47085357789/artifacts/15709485328). The files were recovered byte-for-byte from that job's capture log and verified against its SHA-256 output.

The Action acceptance consumes these committed captures with the reference server absent. Separate dynamic acceptance still exercises baseline update and atomicity.

## Explicit regeneration (maintainer only)

Use the matching Linux environment and locked dependencies. Run from the repository root after `npm ci --ignore-scripts`, `npm run build` and `npx playwright install --with-deps chromium`.

In a separate terminal, start the synthetic reference:

```sh
node scripts/stored-action-fixture.mjs 4174
```

Then capture both fixtures explicitly:

```sh
node dist/cli.mjs baseline update http://127.0.0.1:4174/ --widths 390,768 --height 900 --wait 0 --baseline-dir viewportable/test-baselines --json
mkdir -p .viewportable
printf '%s\n' '{"configVersion":1,"url":"http://127.0.0.1:4174/","routes":["/","/settings"],"widths":[390,768],"height":900,"wait":0,"baseline":{"directory":"viewportable/project-test-baselines"}}' > .viewportable/test-baseline-config.json
node dist/cli.mjs baseline update --config .viewportable/test-baseline-config.json --json
sha256sum viewportable/test-baselines/chromium.json viewportable/project-test-baselines/chromium.project.json > viewportable/test-baseline-fixtures.sha256
```

Stop the reference server. Review the baseline diff, environment and fixture changes before committing. Never regenerate automatically to make a candidate pass. The checksum detects accidental changes; it is not a signature or proof of trusted approval. Full rendering provenance remains a separate release gate.
