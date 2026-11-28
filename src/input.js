// Touch-first input: dynamic twin virtual joysticks + action buttons.
// Falls back to keyboard + mouse on desktop.
const DEAD = 0.18;

class Stick {
  constructor(el) {
    this.el = el; this.knob = el.querySelector('.knob');
    this.id = null; this.ox = 0; this.oy = 0; this.x = 0; this.y = 0; this.t0 = 0; this.maxTravel = 0;
    this.radius = 60;
  }
  start(e) {
    this.id = e.pointerId; this.ox = e.clientX; this.oy = e.clientY; this.x = this.y = 0;
    this.t0 = performance.now(); this.maxTravel = 0;
    this.radius = Math.min(70, Math.max(45, Math.min(innerWidth, innerHeight) * 0.11));
    this.el.style.width = this.el.style.height = this.radius * 2 + 'px';
    this.el.style.left = (this.ox - this.radius) + 'px';
    this.el.style.top = (this.oy - this.radius) + 'px';
    this.el.classList.add('on');
    this.drawKnob();
  }
  moveTo(e) {
    let dx = e.clientX - this.ox, dy = e.clientY - this.oy;
    const d = Math.hypot(dx, dy);
    this.maxTravel = Math.max(this.maxTravel, d);
    if (d > this.radius) { dx *= this.radius / d; dy *= this.radius / d; }
    this.x = dx / this.radius; this.y = dy / this.radius;
    this.drawKnob();
  }
  end() { this.id = null; this.x = this.y = 0; this.el.classList.remove('on'); }
  drawKnob() { this.knob.style.transform = `translate(${this.x * this.radius}px, ${this.y * this.radius}px)`; }
  get mag() { return Math.hypot(this.x, this.y); }
}

export class Input {
  constructor() {
    this.touchMode = matchMedia('(pointer: coarse)').matches;
    this.moveStick = new Stick(document.getElementById('stickMove'));
    this.aimStick = new Stick(document.getElementById('stickAim'));
    this.grenadeStick = new Stick(document.getElementById('stickGrenade'));
    this.keys = new Set();
    this.mouse = { x: 0, y: 0, down: false, right: false, inside: false };
    this.events = [];
    this.aimHoldDelay = 0;
    const layer = document.getElementById('touchLayer');

    layer.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      this.setTouchMode(true);
      e.preventDefault();
      const left = e.clientX < innerWidth * 0.45;
      const s = left ? this.moveStick : this.aimStick;
      if (s.id === null) { s.start(e); layer.setPointerCapture(e.pointerId); }
    }, { passive: false });

    const btnG = document.getElementById('btnGrenade');
    btnG.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (this.grenadeStick.id !== null) return;
      this.grenadeStick.start(e);
      btnG.setPointerCapture(e.pointerId);
    });
    btnG.addEventListener('pointermove', (e) => { if (e.pointerId === this.grenadeStick.id) this.grenadeStick.moveTo(e); });
    const gEnd = (e) => {
      if (e.pointerId !== this.grenadeStick.id) return;
      const s = this.grenadeStick;
      if (s.mag > 0.25) this.events.push({ type: 'grenade', x: s.x, y: s.y });
      s.end();
    };
    btnG.addEventListener('pointerup', gEnd);
    btnG.addEventListener('pointercancel', (e) => { if (e.pointerId === this.grenadeStick.id) this.grenadeStick.end(); });

    document.getElementById('btnReload').addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation(); this.events.push({ type: 'reload' });
    });

    layer.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.moveStick.id) this.moveStick.moveTo(e);
      else if (e.pointerId === this.aimStick.id) this.aimStick.moveTo(e);
    });
    const end = (e) => {
      if (e.pointerId === this.moveStick.id) this.moveStick.end();
      else if (e.pointerId === this.aimStick.id) {
        const s = this.aimStick;
        if (performance.now() - s.t0 < 220 && s.maxTravel < 12) this.events.push({ type: 'quickfire' });
        s.end();
      }
    };
    layer.addEventListener('pointerup', end);
    layer.addEventListener('pointercancel', end);

    // desktop
    addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (e.code === 'KeyR') this.events.push({ type: 'reload' });
    });
    addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'KeyG' || e.code === 'KeyQ') this.events.push({ type: 'grenadeMouse' });
    });
    layer.addEventListener('mousemove', (e) => { this.mouse.x = e.clientX; this.mouse.y = e.clientY; this.mouse.inside = true; });
    layer.addEventListener('mousedown', (e) => {
      this.setTouchMode(false);
      if (e.button === 0) this.mouse.down = true;
      if (e.button === 2) this.mouse.right = true;
    });
    addEventListener('mouseup', (e) => {
      if (e.button === 0) this.mouse.down = false;
      if (e.button === 2) { this.mouse.right = false; this.events.push({ type: 'grenadeMouse' }); }
    });
    layer.addEventListener('contextmenu', (e) => e.preventDefault());
    this.setTouchMode(this.touchMode);
  }

  setTouchMode(on) {
    this.touchMode = on;
    document.body.classList.toggle('touch', on);
  }

  // Movement vector in screen space (x right, y down), length 0..1
  moveVector() {
    if (this.moveStick.id !== null) {
      const s = this.moveStick, m = s.mag;
      if (m < DEAD) return { x: 0, y: 0 };
      const k = Math.min(1, (m - DEAD) / (1 - DEAD)) / m;
      return { x: s.x * k, y: s.y * k };
    }
    let x = 0, y = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) y -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) y += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    const l = Math.hypot(x, y) || 1;
    return { x: x / l, y: y / l };
  }

  // Touch aim (screen space) or null when not aiming
  aimVector() {
    const s = this.aimStick;
    if (s.id === null || s.mag < 0.3) return null;
    return { x: s.x / s.mag, y: s.y / s.mag };
  }

  grenadeAiming() {
    if (this.grenadeStick.id !== null) return { x: this.grenadeStick.x, y: this.grenadeStick.y, touch: true };
    if (!this.touchMode && (this.keys.has('KeyG') || this.keys.has('KeyQ') || this.mouse.right)) return { mouse: true };
    return null;
  }

  firing() { return this.touchMode ? this.aimVector() !== null : this.mouse.down; }

  drain() { const e = this.events; this.events = []; return e; }
}
