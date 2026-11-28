import { run } from './run.ts';

const code = await run({ env: process.env });
// A code other than 0 ends the process at once: after a job overrun the handler still runs and would keep
// it open (docs/slices/P0-09.md, "After the review" 3).
if (code === 0) process.exitCode = 0;
else process.exit(code);
