#!/usr/bin/env node
import { runForBin } from "../src/cli.js";

/** At most 48 KiB per UTF-8 write; never split a surrogate pair. */
function* batches(parts: Iterable<string>): Iterable<string> {
  const limit = 16 * 1024;
  let batch = "";
  for (let part of parts) {
    while (batch.length + part.length > limit) {
      let end = limit - batch.length;
      const last = part.charCodeAt(end - 1);
      if (last >= 0xd800 && last <= 0xdbff) end--;
      yield batch + part.slice(0, end);
      part = part.slice(end);
      batch = "";
    }
    batch += part;
  }
  if (batch) yield batch;
}

/**
 * A write error that means the reader is gone. A piped stdout is a socket on
 * macOS, where a write after the reader closed fails with ENOTCONN, not EPIPE.
 */
const readerGone = (error?: NodeJS.ErrnoException | null) => error?.code === "EPIPE" || error?.code === "ENOTCONN";

const result = await runForBin(process.argv.slice(2));
const stdout = process.stdout;
let stderr = result.stderr;
function writeStderr() {
  if (stderr) process.stderr.write(stderr);
  stderr = "";
}
if (result.stdout || result.stdoutChunks) {
  // Readers such as `head` may close the pipe before the entire result is written.
  stdout.on("error", (error: NodeJS.ErrnoException) => {
    if (!readerGone(error)) throw error;
  });
  if (result.stdoutChunks) {
    for (const chunk of batches(result.stdoutChunks)) {
      // Wait for each batch's write callback before producing any more output.
      const pending = new Promise<boolean>((resolve, reject) => {
        stdout.write(chunk, (error?: NodeJS.ErrnoException | null) => {
          if (readerGone(error)) resolve(false);
          else if (error) reject(error);
          else resolve(true);
        });
      });
      // Like the single-write path, submit the note without waiting for the
      // consumer to drain stdout; it may be waiting for this diagnostic.
      writeStderr();
      if (!(await pending)) break;
    }
  } else {
    stdout.write(result.rawStdout || result.stdout.endsWith("\n") ? result.stdout : result.stdout + "\n");
  }
}
writeStderr();
process.exitCode = result.code;
