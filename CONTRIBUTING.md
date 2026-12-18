# Contributing to IssueMD

Start with an existing issue or open one for a bug or a feature idea. For a bug, include the exact command, IssueMD version or source commit, Node.js version, operating system, and expected and actual results. Use the smallest `issues.md` file that reproduces it and include any needed companion archive. Remove private data before attaching files or output. [GitHub issues](https://github.com/blrbiran/issuemd/issues) · [Security reporting](SECURITY.md)

## Develop locally

Install Git, Node.js 22 or later with npm, and [Bun](https://bun.sh/docs/installation). CI uses Node.js 24 and Bun 1.3.14, and replays the golden corpus on Node.js 22, the oldest supported. `npm test` checks for Bun before building. IssueMD uses `bun:test`; Vitest cannot run these tests. From the root of a clone, run the checks that apply to your change.

```bash
npm ci
npm run typecheck
npm run build
npm test
npm run golden
```

Run the golden corpus on macOS or Linux. Use `node dist/bin/issuemd.js` to try the source build against a temporary copy of a fixture. See the CI workflow for the platform and growth checks. [CI workflow](.github/workflows/ci.yml) · [Example issues.md](README.md#example-issuesmd)

## Submit a change

Open a pull request against `main`. Link the related issue, describe the behavior or documentation change, and include the commands you ran and their results. Include a focused regression test when behavior changes and existing tests miss the case. For homepage changes, include a desktop and a narrow mobile render. [Code of conduct](CODE_OF_CONDUCT.md) · [Homepage preview instructions](docs/handoff/oss-homepage.md#preview-locally)
