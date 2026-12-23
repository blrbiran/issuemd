import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/cli.js";
import { archiveWrites, canonical, printedToken, tempDir } from "../kit.js";
import { legacyCriteriaMoved } from "../legacy-archive.js";

// Round 30: `--archived` reads a body as if none of its rounds had moved,
// whether the issue is open or closed, for the whole body and for one label.

const root = tempDir("issuemd-unmoved-body-");
const ok = async (args: string[]) => {
  const result = await run(args);
  expect(result.code, result.stderr).toBe(0);
  return result;
};
let serial = 0;
type Shape = "record" | "legacy" | "kept";

/** #2 with three dated rounds, all but the newest `keep` moved to the archive file. */
async function rounds(keep = 1, texts = ["first round", "second round", "third round"]) {
  const dir = join(root, String(++serial));
  mkdirSync(dir);
  const file = join(dir, "x.md");
  writeFileSync(file, canonical);
  for (const [at, text] of texts.entries()) {
    const round = join(dir, `${at}.txt`);
    writeFileSync(round, `**复核记录（2026-12-0${at + 1}）**：${text}\n`);
    await ok(["body", file, "2", "--append", "--body-file", round]);
  }
  const unmoved = (await ok(["show", file, "2", "--body-only"])).stdout;
  const args = ["body", file, "2", "--to-archive", "--keep-latest", String(keep)];
  await ok([...args, "--if-unchanged", printedToken((await ok([...args, "--dry-run"])).stderr)]);
  return { file, archive: join(dir, "x.archive.md"), unmoved };
}
async function close(file: string, shape: Shape = "record") {
  if (shape === "legacy") process.env.ISSUEMD_TEST_CLOSED_RECORDS = "off";
  try { await ok(["close", file, "2", "--status", "已修", "--criteria-from-body", ...(shape === "kept" ? ["--keep-body"] : [])]); }
  finally { delete process.env.ISSUEMD_TEST_CLOSED_RECORDS; }
}
const END = "<!-- issuemd:archive:end -->\n";
/** Remove the evidence frame holding `text`. */
const drop = (archive: string, text: string) => {
  const raw = readFileSync(archive, "utf8");
  const start = raw.lastIndexOf("\n### ", raw.indexOf(text)) + 1;
  expect(raw.slice(start).split("\n")[1]).toContain("kind=evidence");
  const end = raw.indexOf(END, start) + END.length;
  writeFileSync(archive, raw.slice(0, start) + raw.slice(end).replace(/^\n/u, ""));
};
const lineOf = (path: string, text: string) => readFileSync(path, "utf8").split("\n").findIndex((line) => line.includes(text)) + 1;
const LABEL = (day: number) => `复核记录（2026-12-0${day}）`;
const suite = test.skipIf(!archiveWrites);

for (const shape of ["record", "legacy", "kept"] as const) {
  suite(`the whole archived body reads the same open, closed (${shape}) and reopened`, async () => {
    const { file, unmoved } = await rounds();
    const read = async () => (await ok(["show", file, "2", "--archived"])).stdout;
    expect(await read()).toBe(unmoved);
    await close(file, shape);
    const closed = await ok(["show", file, "2", "--archived"]);
    expect(closed.stdout).toBe(unmoved);
    expect(closed.stderr.match(/expanded from x\.archive\.md frame L\d+/gu)).toHaveLength(1);
    // The pointer block itself stays readable.
    expect((await ok(["show", file, "2", "--body-only"])).stdout).toContain("**外移记录**");
    await ok(["reopen", file, "2"]);
    expect(await read()).toBe(unmoved);
  });

  suite(`--label finds a moved round with --archived, open and closed (${shape})`, async () => {
    const { file, archive } = await rounds();
    const wanted = [`**${LABEL(1)}**：first round`];
    for (const closed of [false, true]) {
      if (closed) await close(file, shape);
      const text = await ok(["show", file, "2", "--label", LABEL(1), "--archived"]);
      expect(text.stdout.trimEnd().split("\n")[0]).toContain("first round");
      expect(text.stderr).toContain(`x.archive.md:L${lineOf(archive, "first round")}`);
      const json = JSON.parse((await ok(["show", file, "2", "--label", LABEL(1), "--archived", "--json"])).stdout);
      expect(json.paragraphLines[0].startsWith(wanted[0]!)).toBe(true);
      expect(json.archivedIncomplete).toBeUndefined();

      // Without --archived it is a miss that says where the round is, not another round.
      const miss = await run(["show", file, "2", "--label", LABEL(1)]);
      expect(miss.code).toBe(1);
      expect(miss.stderr).toContain(`issuemd show ${file} 2 --label '${LABEL(1)}' --archived`);
      expect(miss.stderr).not.toContain("did you mean");
      const envelope = JSON.parse((await run(["show", file, "2", "--label", LABEL(1), "--json"])).stdout);
      expect(envelope).toMatchObject({ ok: false, code: 1, movedToArchive: true });
      expect(envelope.suggestion).toBeUndefined();
      // The round that stayed needs no flag.
      expect((await ok(["show", file, "2", "--label", LABEL(3)])).stdout).toContain("third round");
    }
  });
}

suite("a label in no round is an ordinary miss, with every round among the candidates under --archived", async () => {
  const { file } = await rounds();
  await close(file);
  const plain = JSON.parse((await run(["show", file, "2", "--label", "复核记录（2026-12-09）", "--json"])).stdout);
  expect(plain.movedToArchive).toBeUndefined();
  expect(plain.suggestion).toBe(LABEL(3));
  const full = JSON.parse((await run(["show", file, "2", "--label", "没有这个", "--archived", "--json"])).stdout);
  for (const day of [1, 2, 3]) expect(full.candidates).toContain(LABEL(day));
});

suite("--occurrence counts the moved copies, and past the copies left in place it says so", async () => {
  const { file, archive } = await rounds(1);
  for (const closed of [false, true]) {
    if (closed) await close(file);
    const pointer = await run(["show", file, "2", "--label", LABEL(1), "--occurrence", "1"]);
    expect(pointer.code).toBe(1);
    expect(pointer.stderr).toContain(`--label '${LABEL(1)}' --occurrence 1 --archived`);
    const beyond = await run(["show", file, "2", "--label", LABEL(1), "--occurrence", "2"]);
    expect(beyond.code).toBe(2);
    expect(beyond.stderr).toContain("--occurrence 2 is out of range");
    expect(beyond.stderr).toContain("occurs 1 time in #2 (x.archive.md:L");
    expect((await run(["show", file, "2", "--label", LABEL(1), "--occurrence", "2", "--archived"])).code).toBe(2);
    expect((await ok(["show", file, "2", "--label", LABEL(1), "--occurrence", "1", "--archived"])).stdout).toContain("first round");
  }
  expect(readFileSync(archive, "utf8")).toContain("first round");
});

suite("a lost round: the whole body is refused, a readable label is not", async () => {
  const { file, archive } = await rounds();
  drop(archive, "first round");
  for (const shape of [undefined, "record"] as const) {
    if (shape) {
      // Closing would refuse a body that lost evidence: close first, lose it after.
      const again = await rounds();
      await close(again.file, shape);
      drop(again.archive, "first round");
      await refused(again.file);
    } else await refused(file);
  }
  async function refused(path: string) {
    const whole = await run(["show", path, "2", "--archived"]);
    expect(whole.code).toBe(3);
    expect(whole.stdout).toBe("");
    expect(whole.stderr).toContain("no archive frame for evidence 2");
    expect(whole.stderr).toContain(`issuemd check ${path}`);
    expect(whole.stderr).toContain(`issuemd show ${path} 2 --body-only`);
    const kept = await ok(["show", path, "2", "--label", LABEL(3), "--archived"]);
    expect(kept.stdout).toContain("third round");
    expect(kept.stderr).toContain("no archive frame for evidence 2");
    expect(JSON.parse((await ok(["show", path, "2", "--label", LABEL(3), "--archived", "--json"])).stdout).archivedIncomplete).toContain("no archive frame");
    for (const args of [["--label", LABEL(1)], ["--label", LABEL(3), "--occurrence", "1"]]) {
      const failed = await run(["show", path, "2", ...args, "--archived"]);
      expect(failed.code).toBe(3);
      expect(failed.stdout).toBe("");
      expect(failed.stderr).toContain("no archive frame for evidence 2");
    }
    const miss = await run(["show", path, "2", "--label", LABEL(1)]);
    expect(miss.code).toBe(1);
    expect(miss.stderr).toContain("no archive frame for evidence 2");
  }
});

suite("lost evidence does not hide where a legacy row's original criteria are", async () => {
  const { file, archive } = await rounds();
  await close(file, "legacy");
  legacyCriteriaMoved(file, "2");
  drop(archive, "first round");
  const whole = await run(["show", file, "2", "--archived"]);
  expect(whole.code).toBe(3);
  expect(whole.stdout).toBe("");
  expect(whole.stderr).toContain(`issuemd show ${file} 2 --json`);
  expect(JSON.parse((await ok(["show", file, "2", "--json"])).stdout).criteriaItems.length).toBeGreaterThan(0);
});

suite("stdin says a path is needed, and still reads a round that did not move", async () => {
  const { file } = await rounds();
  const piped = async (args: string[]) => {
    const child = Bun.spawn(["bun", "run", "bin/issuemd.ts", ...args], { stdin: Bun.file(file), stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    return { code, stdout, stderr };
  };
  const whole = await piped(["show", "-", "2", "--archived"]);
  expect(whole.code).toBe(3);
  expect(whole.stderr).toContain("pass the ledger's path");
  expect(whole.stderr).not.toContain("W278");
  const kept = await piped(["show", "-", "2", "--label", LABEL(3), "--archived"]);
  expect(kept.code).toBe(0);
  expect(kept.stdout).toContain("third round");
  const miss = await piped(["show", "-", "2", "--label", LABEL(1)]);
  expect(miss.code).toBe(1);
  expect(miss.stderr).toContain("pass the ledger's path");
});

for (const shape of ["record", "kept"] as const) {
  suite(`show --json lists a closed issue's moved rounds (${shape})`, async () => {
    const { file, archive } = await rounds();
    const before = JSON.parse((await ok(["show", file, "2", "--json"])).stdout).archivedEvidence;
    expect(before).toHaveLength(1);
    await close(file, shape);
    const after = JSON.parse((await ok(["show", file, "2", "--json"])).stdout).archivedEvidence;
    const place = shape === "kept" ? { line: lineOf(file, "kind=evidence key=2") }
      : { payloadLine: readFileSync(archive, "utf8").split("\n").findIndex((line) => line.startsWith("<!-- issuemd:archived kind=evidence")) + 1 };
    const { line: _line, ...frame } = before[0];
    expect(after).toEqual([{ ...frame, ...place }]);
  });
}

suite("a label with one moved copy and one in place is counted over both", async () => {
  const { file } = await rounds(1);
  writeFileSync(file, readFileSync(file, "utf8").replace(LABEL(3), LABEL(1)));
  for (const closed of [false, true]) {
    if (closed) await close(file);
    expect((await ok(["show", file, "2", "--label", LABEL(1)])).stdout).toContain("third round");
    const beyond = await run(["show", file, "2", "--label", LABEL(1), "--occurrence", "2"]);
    expect(beyond.code).toBe(1);
    expect(beyond.stderr).toContain("occurs 2 times in #2 counting its moved rounds");
    // The second copy is the one in place, so nothing says it was moved.
    expect(beyond.stderr).toMatch(/occurrence 2 is at (?:x\.archive\.md:)?L\d+; read it: /u);
    expect(JSON.parse((await run(["show", file, "2", "--label", LABEL(1), "--occurrence", "2", "--json"])).stdout).movedToArchive).toBeUndefined();
    const third = await run(["show", file, "2", "--label", LABEL(1), "--occurrence", "3"]);
    expect(third.code).toBe(2);
    expect(third.stderr).toContain("occurs 2 times in #2");
    expect((await ok(["show", file, "2", "--label", LABEL(1), "--occurrence", "1", "--archived"])).stdout).toContain("first round");
    expect((await ok(["show", file, "2", "--label", LABEL(1), "--occurrence", "2", "--archived"])).stdout).toContain("third round");
    const { labelOccurrences } = JSON.parse((await ok(["show", file, "2", "--label", LABEL(1), "--archived", "--json"])).stdout);
    const frame = { archiveFile: "x.archive.md", payloadLine: expect.any(Number) };
    expect(labelOccurrences).toEqual(closed ? [frame, frame] : [frame, lineOf(file, "third round")]);
  }
});

suite("a pointer without its label line is not read past, open or kept closed", async () => {
  for (const closed of [false, true]) {
    const { file } = await rounds();
    if (closed) await close(file, "kept");
    writeFileSync(file, readFileSync(file, "utf8").replace(/^\*\*外移记录\*\*.*\n/mu, "\n"));
    const whole = await run(["show", file, "2", "--archived"]);
    expect(whole.code).toBe(3);
    expect(whole.stdout).toBe("");
    expect(whole.stderr).toContain("has no **外移记录** line above it; put it back by hand");
    // `check` has no W278 for a kept body's marker without a label: do not send the reader there.
    expect(whole.stderr).not.toContain("see W278");
  }
});

suite("a CRLF ledger prints its moved rounds with its own line ends", async () => {
  const { file, unmoved } = await rounds();
  await close(file);
  writeFileSync(file, readFileSync(file, "utf8").replaceAll("\n", "\r\n"));
  expect((await ok(["show", file, "2", "--archived"])).stdout).toBe(unmoved.replaceAll("\n", "\r\n"));
});

suite("a readable moved round is named as moved even when another one is lost", async () => {
  const { file, archive } = await rounds(3);
  // Text between the rounds gives each its own pointer block.
  writeFileSync(file, readFileSync(file, "utf8").replace(`**${LABEL(2)}**`, `**说明**：中间\n\n**${LABEL(2)}**`));
  const args = ["body", file, "2", "--to-archive", "--keep-latest", "1"];
  await ok([...args, "--if-unchanged", printedToken((await ok([...args, "--dry-run"])).stderr)]);
  expect(readFileSync(file, "utf8").match(/kind=evidence/gu)).toHaveLength(2);
  drop(archive, "first round");
  const miss = await run(["show", file, "2", "--label", LABEL(2)]);
  expect(miss.code).toBe(1);
  expect(miss.stderr).toContain(`--label '${LABEL(2)}' --archived`);
  expect(miss.stderr).not.toContain("did you mean");
  expect(miss.stderr).toContain("were not searched");
  expect((await ok(["show", file, "2", "--label", LABEL(2), "--archived"])).stdout).toContain("second round");
});

suite("the printed command takes a label that starts with a dash", async () => {
  const { file } = await rounds(3);
  writeFileSync(file, readFileSync(file, "utf8").replace(LABEL(1), "-复核记录"));
  const move = ["body", file, "2", "--to-archive", "--block=-复核记录"];
  await ok([...move, "--if-unchanged", printedToken((await ok([...move, "--dry-run"])).stderr)]);
  const miss = await run(["show", file, "2", "--label=-复核记录"]);
  expect(miss.stderr).toContain(`issuemd show ${file} 2 --label='-复核记录' --archived`);
  expect((await ok(["show", file, "2", "--label=-复核记录", "--archived"])).stdout).toContain("first round");
});
