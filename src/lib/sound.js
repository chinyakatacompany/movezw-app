let audioCtx = null;

function getAudioContext() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
    if (!Ctx) return null;
    audioCtx = new Ctx();
  }
  return audioCtx;
}

// Browsers block audio playback until the page has had a user gesture.
// Notification chimes fire from realtime DB events with no gesture of their
// own, so unlock (resume) the shared AudioContext on the first tap/keypress
// anywhere in the app — call this once near app startup.
export function unlockAudioOnFirstGesture() {
  const unlock = () => {
    getAudioContext()?.resume().catch(() => {});
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  };
  window.addEventListener("pointerdown", unlock, { once: true });
  window.addEventListener("keydown", unlock, { once: true });
}

// Short two-tone chime for incoming notifications — synthesized via Web
// Audio so no audio asset needs to be bundled/loaded.
export async function playNotificationChime() {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    // Scheduling oscillators against a still-suspended context produces no
    // audible sound at all (no error either) — resume() must be awaited
    // before scheduling starts, not fired-and-forgotten, or a chime that
    // arrives before the page's first tap/keypress plays silently.
    if (ctx.state === "suspended") await ctx.resume();
    const now = ctx.currentTime;
    [880, 1175].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const start = now + i * 0.12;
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(0.2, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.24);
    });
  } catch (_) {
    // Web Audio unsupported/blocked — the visual toast (and, for background
    // push, the OS notification's own sound) still gets the alert across.
  }
}

let fleetRingtoneTimer = null;
let fleetRingtoneNodes = [];

export function stopFleetJobRingtone() {
  if (fleetRingtoneTimer) window.clearTimeout(fleetRingtoneTimer);
  fleetRingtoneTimer = null;
  fleetRingtoneNodes.forEach((node) => { try { node.stop(); } catch {} });
  fleetRingtoneNodes = [];
}

// A longer, more prominent alert for fleet bidding opportunities. Device
// media volume and OS focus settings still control the final audible level.
export async function playFleetJobRingtone() {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    if (ctx.state === "suspended") await ctx.resume();
    stopFleetJobRingtone();
    const now = ctx.currentTime;
    const pattern = [
      [1046, 0.00, 0.38], [1318, 0.44, 0.38], [1568, 0.88, 0.62],
      [1046, 1.72, 0.38], [1318, 2.16, 0.38], [1568, 2.60, 0.62],
      [1318, 3.42, 0.38], [1568, 3.86, 0.38], [1760, 4.30, 0.85],
      [1318, 5.35, 0.38], [1568, 5.79, 0.38], [1760, 6.23, 0.85],
    ];
    // Repeat the full alert three times (~23 seconds). A user can stop it
    // from the Available Jobs page; device volume remains under OS control.
    for (let cycle = 0; cycle < 3; cycle += 1) {
      pattern.forEach(([frequency, offset, duration]) => {
        const start = now + cycle * 7.6 + offset;
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        oscillator.type = "triangle";
        oscillator.frequency.setValueAtTime(frequency, start);
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.linearRampToValueAtTime(0.72, start + 0.025);
        gain.gain.setValueAtTime(0.72, start + duration * 0.72);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
        oscillator.connect(gain).connect(ctx.destination);
        oscillator.start(start);
        oscillator.stop(start + duration + 0.02);
        fleetRingtoneNodes.push(oscillator);
      });
    }
    fleetRingtoneTimer = window.setTimeout(() => {
      fleetRingtoneNodes = [];
      fleetRingtoneTimer = null;
    }, 23000);
  } catch (_) {
    stopFleetJobRingtone();
  }
}

// Incoming in-app calls use the prominent long fleet alert.
export function playIncomingCallRingtone() {
  return playFleetJobRingtone();
}
