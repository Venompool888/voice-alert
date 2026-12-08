import fs from 'node:fs';
import { runAlertWorker } from './engine.mjs';

const args = process.argv.slice(2);
const idx = args.indexOf('--payload-file');
if (idx === -1 || !args[idx + 1]) {
  process.exit(2);
}

const payloadFile = args[idx + 1];
let payload;
try {
  payload = JSON.parse(fs.readFileSync(payloadFile, 'utf8'));
} finally {
  try {
    fs.unlinkSync(payloadFile);
  } catch {}
}

await runAlertWorker(payload);
