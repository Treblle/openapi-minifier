#!/usr/bin/env node

import { text } from 'stream/consumers';
import { run } from './run.js';

const env = process.env;
const errColor =
  !env.NO_COLOR &&
  env.TERM !== 'dumb' &&
  (env.FORCE_COLOR !== undefined
    ? env.FORCE_COLOR !== '0' && env.FORCE_COLOR !== 'false'
    : process.stderr.isTTY === true);

// A reader that stops early (e.g. `| head`) closes the pipe. That is not an error.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EPIPE') process.exit(0);
  throw error;
});

process.exitCode = await run(process.argv.slice(2), {
  out: (line) => console.log(line),
  err: (line) => console.error(line),
  write: (content) =>
    new Promise<void>((done, failed) => {
      process.stdout.write(content, (error) =>
        error ? failed(error) : done()
      );
    }),
  readStdin: () => text(process.stdin),
  mcp: { input: process.stdin, output: process.stdout },
  errColor,
});
