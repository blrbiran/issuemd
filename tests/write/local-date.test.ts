// Round 75 (Task 10 prerequisite): the real-clock path of `localDate` was
// never exercised — every other test pins the date through the hook. A
// regression there (wrong zero padding, local vs UTC components) would reach
// production unnoticed.
import { describe, expect, test } from "bun:test";
import { localDate } from "../../src/local-date.js";

const env = (date: string | undefined, hooks: string | undefined) => {
  const saved = [process.env.ISSUEMD_TEST_HOOKS, process.env.ISSUEMD_TEST_DATE] as const;
  const restore = () => {
    if (saved[0] === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
    else process.env.ISSUEMD_TEST_HOOKS = saved[0];
    if (saved[1] === undefined) delete process.env.ISSUEMD_TEST_DATE;
    else process.env.ISSUEMD_TEST_DATE = saved[1];
  };
  if (hooks === undefined) delete process.env.ISSUEMD_TEST_HOOKS;
  else process.env.ISSUEMD_TEST_HOOKS = hooks;
  if (date === undefined) delete process.env.ISSUEMD_TEST_DATE;
  else process.env.ISSUEMD_TEST_DATE = date;
  return restore;
};

describe("localDate", () => {
  test("with the hooks off, it reads the local clock and zero-pads month and day", () => {
    const restore = env("2025-02-03", undefined);
    try {
      const now = new Date();
      const pad = (value: number) => String(value).padStart(2, "0");
      const expected = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      expect(localDate()).toBe(expected);
    } finally {
      restore();
    }
  });

  test("the hooks being on matters, not just the date", () => {
    const restore = env("2025-02-03", "0");
    try {
      expect(localDate()).not.toBe("2025-02-03");
    } finally {
      restore();
    }
  });

  test("a malformed pinned date falls back to the clock", () => {
    const restore = env("2025-2-3", "1");
    try {
      expect(localDate()).not.toBe("2025-2-3");
      expect(localDate()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    } finally {
      restore();
    }
  });

  test("a pinned date is used verbatim", () => {
    const restore = env("2025-02-03", "1");
    try {
      expect(localDate()).toBe("2025-02-03");
    } finally {
      restore();
    }
  });
});
