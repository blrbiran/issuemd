import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { run } from "./cli.js";

const file = fileURLToPath(new URL("../fixtures/canonical-clean.md", import.meta.url));

test("--ids-only matches the full list's row IDs, including ranges and filters", async () => {
  for (const options of [[], ["--all"], ["--closed"], ["--status", "观察"]]) {
    const argv = ["list", file, "--json", ...options];
    const full = JSON.parse((await run(argv)).stdout);
    const result = await run([...argv, "--ids-only"]);
    expect(result.code).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      file,
      snapshot: full.snapshot,
      ids: full.issues.map(({ id }: { id: string }) => id),
    });
  }
});

test("--ids-only with no matches returns an empty array and exit 1", async () => {
  const result = await run(["list", file, "--status", "观察", "--priority", "P0", "--json", "--ids-only"]);
  expect(result.code).toBe(1);
  expect(JSON.parse(result.stdout)).toEqual({ file, snapshot: expect.stringMatching(/^[a-f0-9]{16}$/), ids: [] });
});

test("--ids-only requires --json", async () => {
  const result = await run(["list", file, "--ids-only"]);
  expect(result.code).toBe(2);
  expect(result.stderr).toContain("--ids-only requires --json");
  expect(result.stdout).toBe("");
});

for (const [flag, ...values] of [["--with-body"], ["--fields", "all"], ["--expand"]]) {
  test(`--ids-only conflicts with ${flag}`, async () => {
    const result = await run(["list", file, "--json", "--ids-only", flag, ...values]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("--ids-only cannot be combined");
    expect(result.stderr).toContain(flag);
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: false, code: 2, command: "list" });
  });
}

test("list --help advertises --ids-only in the usage line", async () => {
  const help = await run(["list", "--help"]);
  expect(help.stdout.split("\n")[0]).toContain("--ids-only");
});

// Assert the table's exact commands and evaluate the jq paths with JSON.parse.
const examples = [
  {
    command: "issuemd list F --json | jq -r '.issues[].id'",
    argv: ["list", file, "--json"],
    extract: (view: { issues: { id: string }[] }) => view.issues.map(({ id }) => id),
    expected: ["2", "3", "4"],
  },
  {
    command: "issuemd list F --json --ids-only | jq -r '.ids[]'",
    argv: ["list", file, "--json", "--ids-only"],
    extract: (view: { ids: string[] }) => view.ids,
    expected: ["2", "3", "4"],
  },
  {
    command: "issuemd show F ID --json | jq -r '.criteriaItems[]'",
    argv: ["show", file, "2", "--json"],
    extract: (view: { criteriaItems: string[] }) => view.criteriaItems,
    expected: ["重启后保持上次宽度。"],
  },
  {
    command: "issuemd list F --json --with-body | jq -r '.issues[] | \"\\(.id)\\t\\(.body.text | length)\"'",
    argv: ["list", file, "--json", "--with-body"],
    extract: (view: { issues: { id: string; body?: { text?: string } }[] }) =>
      view.issues.map(({ id, body }) => `${id}\t${[...(body?.text ?? "")].length}`),
    expected: ["2\t0", "3\t0", "4\t0"], // jq's `null | length` is 0.
  },
];

for (const { command, argv, extract, expected } of examples) {
  test(`reading.md example works: ${command}`, async () => {
    const result = await run(argv);
    expect(result.code).toBe(0);
    expect(extract(JSON.parse(result.stdout))).toEqual(expected);
    const reading = readFileSync(new URL("../skills/issuemd/references/reading.md", import.meta.url), "utf8");
    expect(reading.replace(/\\\|/g, "|").includes(`\`${command}\``)).toBe(true);
  });
}

test("adding --fields bodyText to the length pipeline reports positive text lengths", async () => {
  const reading = readFileSync(new URL("../skills/issuemd/references/reading.md", import.meta.url), "utf8");
  const command = examples[3]!.command.replace("--with-body", "--with-body --fields bodyText");
  expect(reading.replace(/\\\|/g, "|").includes(`\`${command}\``)).toBe(true);
  const result = await run(["list", file, "--json", "--with-body", "--fields", "bodyText"]);
  expect(result.code).toBe(0);
  const entries: { id: string; body: { text: string } }[] = JSON.parse(result.stdout).issues;
  expect(entries.map(({ id }) => id)).toEqual(["2", "3", "4"]);
  for (const { body } of entries) expect([...body.text].length).toBeGreaterThan(0);
});
