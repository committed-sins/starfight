// Prints the weekly test codes. Run it only on your own computer; the secret must never be committed.
//   node tools/testcode.mjs               asks for the secret (input stays hidden)
//   node tools/testcode.mjs --weeks 8     also lists the next 8 weeks
//   node tools/testcode.mjs --new-secret  creates a random secret for STARFIGHT_TEST_SECRET
// The secret can also come from the environment variable STARFIGHT_TEST_SECRET.
import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline';
import { codeFor, isoWeek, MIN_SECRET } from './weekcode.mjs';

const args = process.argv.slice(2);
if (args.includes('--new-secret')) {
  console.log(randomBytes(24).toString('base64url'));
  process.exit(0);
}
const weeks = Math.max(1, Math.min(52, Number(args[args.indexOf('--weeks') + 1]) || 4));

function askHidden(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl.stdoutMuted = false;
    rl._writeToOutput = (s) => { if (!rl.stdoutMuted || s.includes('\n')) rl.output.write(rl.stdoutMuted ? '\n' : s); };
    rl.question(question, (answer) => { rl.close(); resolve(answer); });
    rl.stdoutMuted = true;
  });
}

const secret = process.env.STARFIGHT_TEST_SECRET || await askHidden('Geheimnis: ');
if (secret.length < MIN_SECRET) {
  console.error(`Das Geheimnis muss mindestens ${MIN_SECRET} Zeichen lang sein.`);
  process.exit(1);
}
const fmt = (d) => d.toLocaleDateString('de-AT', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' });
console.log('\nTestcodes (Woche beginnt Montag 0:00 Uhr, Wiener Zeit):');
for (let i = 0; i < weeks; i++) {
  const w = isoWeek(new Date(Date.now() + i * 7 * 864e5));
  console.log(`  ${w.id}  ${fmt(w.monday)} – ${fmt(w.sunday)}   ${codeFor(secret, w.id)}${i === 0 ? '   ← diese Woche' : ''}`);
}
