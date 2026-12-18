# IssueMD homepage and contribution handoff

## Version references

| Distribution | Verified version and source | Contributor documentation |
|---|---|---|
| Published npm package | `@blrbiran/issuemd@0.1.0`, tag `v0.1.0`, commit `57ff4a49f50ddb5b6904cfafdb01fa0c9996dbfc` | [npm registry record](https://registry.npmjs.org/@blrbiran%2Fissuemd/0.1.0) · [Tagged README and skill](https://github.com/blrbiran/issuemd/tree/v0.1.0) |
| Source build used in the homepage capture | `0.2.0` on macOS, recorded by `issuemd --version` | [Capture source revision](https://github.com/blrbiran/issuemd/commit/03946116d279ac7c23acb9599c10bd468f4bdfcf) · [Current source quickstart](../../README.md#example-issuesmd) |

The npm install was verified with Node.js 22. Use `npm ls -g @blrbiran/issuemd` for the global `0.1.0` install. Its CLI supports `--help`. The source build supports `--version` and the reviewed close shown on the homepage. The homepage and README use a temporary copy of `fixtures/example-issues.md`. The [JSON response](../assets/example-list.json) and [close preview](../assets/example-close-preview.txt) came from the source CLI. The macOS preview shows the closed record in `issues.archive.md` with the prose retained in the ledger appendix. The example also passed under the Windows archive policy, where the criteria record and body stayed in the ledger. Run the `next:` command from your own preview.

## Preview locally

From the repository root, serve the static files and open `http://127.0.0.1:8000/`.

```bash
python3 -m http.server 8000 --bind 127.0.0.1 --directory docs
```

To model a GitHub project path, serve the repository root and open `http://127.0.0.1:8000/docs/`. GitHub Pages will serve the contents of `docs/` at the configured project path.

## Publish after review

1. A repository maintainer merges the reviewed change into `main`. An administrator opens **Settings → Pages**, selects **Deploy from a branch**, then chooses `main` and `/docs`. The deployment uses the checked-in `.nojekyll`. [GitHub Pages publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
2. Verify the actual public page, its CSS and CLI evidence links, and the Contribution guide on `main`. GitHub reported Pages disabled and the default project URL returned 404 at handoff. Copy the URL from the successful Pages deployment to the repository’s **About → Website** field. Use that verified URL if adding a homepage link in the README in a follow-up.
3. Upload [the 1280 × 640 PNG](../assets/social-preview.png) in **Settings → General → Social preview**. [GitHub social preview settings](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/customizing-your-repositorys-social-media-preview)
4. Enable private vulnerability reporting, then confirm **Report a vulnerability** opens the private form as a signed-in contributor. Update the setup note in [SECURITY.md](../../SECURITY.md) after verification. [GitHub private reporting settings](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting/configure-for-a-repository)
5. Check the Bug report and Feature request forms in the issue chooser and the PR template on a new PR. Publish the drafts below and apply the labels if the maintainers approve them. Keep npm publishing, tagging, and GitHub releases in the separate release workflow.
6. Confirm the public page on a physical desktop and phone. If the team wants to verify the Studio integration end to end, register a test ledger, import an issue, and verify criterion review and evidence in Studio. Once Studio has a confirmed public entry point, add it to the section with `id="studio"` in the [homepage source](../index.html) and to the [README team acceptance section](../../README.md#team-acceptance-in-orca-studio).

## Issue drafts

### Start here with IssueMD

Try IssueMD on a temporary ledger first. The source quickstart reads issues as JSON, previews a close, and shows the reviewed command to apply that change. Check the published CLI section if you prefer the npm package. [Quickstart](https://github.com/blrbiran/issuemd#example-issuesmd) · [Published CLI](https://github.com/blrbiran/issuemd#install-the-published-cli)

If you want to contribute, pick an open issue or propose a small change. For CLI bugs, a short sanitized Markdown ledger and one reproducible command are the best starting point. [Contribution guide](https://github.com/blrbiran/issuemd/blob/main/CONTRIBUTING.md)

### Document the source quickstart for PowerShell

Suggested label `good first issue`

The source example uses Bash. Add a PowerShell version of the temporary-copy steps to the README so Windows contributors can run the same exercise with a source build. Use the existing fixture and preserve the original file. [Bash source example](https://github.com/blrbiran/issuemd#example-issuesmd)

Acceptance criteria

- A PowerShell user can build the CLI, copy the fixture, and get the three open issues as JSON.
- The close preview with `--keep-body` shows the move for issue #3 and the command to apply it.
- Record a real PowerShell run in the PR.

### Document how to read an issue ID with Node.js

Suggested label `good first issue`

The reading reference shows how to extract issue IDs with `jq`. Add one short recipe that uses the installed Node.js runtime to parse `issuemd list --json` and print one ID per line. Use `ids` so shared rows are handled. [Reading reference](https://github.com/blrbiran/issuemd/blob/main/skills/issuemd/references/reading.md)

Acceptance criteria

- The recipe prints the open IDs for the canonical fixture.
- A fixture with a shared row prints each represented ID on its own line.
- The example indicates the CLI version it was tested against and requires no npm dependencies.
