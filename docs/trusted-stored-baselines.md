# Trusted stored baseline selection

A checksum stored beside a candidate-authored baseline does not establish approval. For PR comparison, select baseline bytes from an immutable commit approved by repository policy, normally the protected base revision. Do not load a baseline directory, route matrix, readiness policy or executable configuration selected by the candidate.

## Git extraction reference implementation

Run the following in a trusted checkout/job after fetching the approved commit. The script itself must come from a trusted revision. The approved SHA must come from trusted event metadata or a reviewed release record, not PR-controlled configuration. The destination must be a fresh directory with an existing parent, outside generated report directories.

```sh
bash scripts/extract-approved-baseline.sh trusted-repo "$APPROVED_SHA" viewportable/baselines project "$RUNNER_TEMP/approved-baselines"
viewportable compare "$CANDIDATE_URL" --config trusted-project-config.json --baseline-dir "$RUNNER_TEMP/approved-baselines"
```

Use `single` instead of `project` for a single-page baseline. The extractor accepts only a full commit SHA and an ordinary committed blob. It does not execute candidate code, follow a committed symlink, use the working-tree baseline, or accept local Git replace refs. It prints the selected commit, blob and SHA-256 digest for the job log. The engine continues to validate schema, route coverage, viewport matrix and capture provenance.

## Required execution boundary

- The comparison job must not execute candidate build scripts, load candidate configuration, or share writable storage with candidate code. Deploy the candidate separately and provide a URL through a trusted deployment mechanism.
- Keep the runner, Git object database, extractor, CLI, config and outputs under trusted control. Pin dependencies and Action revisions. The helper cannot enforce repository protection or determine who approved a SHA.
- Use minimal read permissions for comparison. Do not use a privileged pull_request_target workflow to execute PR code. Keep any privileged publication isolated and validate evidence.
- Intentional baseline changes require a separate reviewed approval workflow. Never refresh automatically to make a failing candidate pass.
- The SHA-256 digest is integrity evidence, not a signature. V3 minimizes raw DOM identifiers but does not anonymize captures or reports. Cryptographic approval attestations and stronger privacy controls remain separate work.

This is a reference workflow building block, not a new CLI contract or a guarantee that arbitrary candidate-controlled CI is trusted.
