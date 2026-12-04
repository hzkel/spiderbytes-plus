// Reads a JSON list of email texts on stdin and prints what parser.js makes of each, for the parity test.
import { parseSpiderBytes } from '../../parser.js';
let input = '';
process.stdin.on('data', d => { input += d; });
process.stdin.on('end', () => {
  const texts = JSON.parse(input);
  process.stdout.write(JSON.stringify(texts.map(t => parseSpiderBytes(t))));
});
