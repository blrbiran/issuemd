# Library API (0.2.0)

The 0.2.0 package exports `query`, `run`, and `VERSION`. If you use an earlier release, see the README at its [matching release tag](https://github.com/blrbiran/issuemd/tags). The parser, checker, and other low-level exports from 0.1.0 became internal in 0.2.0.

`query` returns a typed JSON document for `list`, `show`, `counts`, `check`, or `find`. Use `run` for writes and for flags outside `query`’s typed options. It accepts the CLI argument array and returns `{ code, stdout, stderr }`.

For example, after closing issue `1` in the [README walkthrough](../README.md#quickstart-from-source), this TypeScript code lists the closed issues and runs the ledger check. It assumes `issues.md` is in your process’s working directory and the 0.2.0 package is available to your project.

```ts
import { query, run } from "@blrbiran/issuemd";

const listed = await query("list", "issues.md", { closed: true });
if (listed.ok) {
  for (const issue of listed.data.issues) {
    console.log(issue.id, issue.summary);
  }
} else {
  console.error(listed.stderr);
}

const checked = await run(["check", "issues.md"]);
console.log(checked.code, checked.stdout);
```

A result with `query().ok` set to `true` contains a document. Check `code` for the command’s outcome. For example, `query("check", "issues.md")` can return a full validation report with exit code `3`. Relative paths resolve from the caller’s working directory. Pass file paths for input because the library rejects stdin. Writes can block the event loop while waiting for the ledger lock. [Public declarations](../api/issuemd.d.ts.snap) · [Concurrency reference](../skills/issuemd/references/concurrency.md)
