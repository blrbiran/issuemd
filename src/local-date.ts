/** Today's date for written stamps and frames, pinned by a test hook. @internal */


export function localDate(): string {
  // Test hook (round 36 T10): pin the date so crash-and-retry runs compare
  // byte for byte. Inert unless ISSUEMD_TEST_HOOKS=1.
  const pinned = process.env.ISSUEMD_TEST_HOOKS === "1" ? process.env.ISSUEMD_TEST_DATE : undefined;
  if (pinned && /^\d{4}-\d{2}-\d{2}$/.test(pinned)) return pinned;
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
