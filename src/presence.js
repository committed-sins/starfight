// Tells the server that this page is open, so it can count different players (see tools/monitor.mjs).
// The id is random, says nothing about the player and is replaced every day.
const KEY = 'sf-visit';
const EVERY = 60000;
let memoryId = null;

export function visitId() {
  const day = new Date().toDateString();
  try {
    const v = JSON.parse(localStorage.getItem(KEY));
    if (v?.day === day && /^[a-f0-9]{16}$/.test(v.id)) return v.id;
  } catch { /* unreadable: make a new one */ }
  const id = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
  try { localStorage.setItem(KEY, JSON.stringify({ day, id })); return id; } catch { return (memoryId ||= id); }
}

let lost = null, off = false;
async function report() {
  if (off || document.hidden) return;
  const sent = lost;
  try {
    const res = await fetch('presence', { method: 'POST', body: JSON.stringify({ id: visitId(), lost: sent || undefined }) });
    if (res.status === 404 || res.status === 405) off = true; // plain static web server
    if (res.ok && lost === sent) lost = null;
  } catch { /* offline: the next report tries again */ }
}

// a lost multiplayer connection; delivered as soon as the server answers again
export function reportLost(info) { lost = info; setTimeout(report, 3000); }

export function startPresence() {
  report();
  setInterval(report, EVERY);
  document.addEventListener('visibilitychange', report);
}
