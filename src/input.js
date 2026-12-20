// First-person input.
// Touch: left thumb = dynamic move stick (push fully forward to sprint), right thumb = swipe to look,
// buttons for fire (also swipe-to-look while held), aim, jump, crouch, grenade, reload.
// Desktop: WASD + mouse look (pointer lock), LMB fire, RMB aim, Space jump, C/Ctrl crouch,
// Shift sprint, G grenade (hold), B nuke (hold), R reload.
const DEAD = 0.15;

class Stick {
  constructor(el) {
    this.el = el; this.knob = el.querySelector('.knob');
    this.id = null; this.ox = 0; this.oy = 0; this.x = 0; this.y = 0; this.radius = 60;
  }
  start(e) {
    this.id = e.pointerId; this.ox = e.clientX; this.oy = e.clientY; this.x = this.y = 0;
    this.radius = Math.min(70, Math.max(45, Math.min(innerWidth, innerHeight) * 0.12));
    this.el.style.width = this.el.style.height = this.radius * 2 + 'px';
    this.el.style.left = (this.ox - this.radius) + 'px';
    this.el.style.top = (this.oy - this.radius) + 'px';
    this.el.classList.add('on');
    this.draw();
  }
  moveTo(e) {
    let dx = e.clientX - this.ox, dy = e.clientY - this.oy;
    const d = Math.hypot(dx, dy);
    if (d > this.radius) { dx *= this.radius / d; dy *= this.radius / d; }
    this.x = dx / this.radius; this.y = dy / this.radius;
    this.draw();
  }
  end() { this.id = null; this.x = this.y = 0; this.el.classList.remove('on'); }
  draw() { this.knob.style.transform = `translate(${this.x * this.radius}px, ${this.y * this.radius}px)`; }
  get mag() { return Math.hypot(this.x, this.y); }
}

export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.touchMode = matchMedia('(pointer: coarse)').matches;
    this.moveStick = new Stick(document.getElementById('stickMove'));
    this.keys = new Set();
    this.look = { dx: 0, dy: 0 };
    this.lookPointers = new Map();   // pointerId -> last x,y
    this.fireHeld = false; this.firePointer = null;
    this.adsToggle = false; this.mouseAds = false;
    this.grenadeHeld = false;
    this.nukeHeld = false;
    this.events = [];
    this.sensitivity = Number(localStorage.getItem('sf-sens')) || 1;
    const layer = document.getElementById('touchLayer');

    // --- touch: move stick (left) and look (right) ---
    layer.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') return;
      this.setTouchMode(true);
      e.preventDefault();
      if (e.clientX < innerWidth * 0.4 && this.moveStick.id === null) this.moveStick.start(e);
      else this.lookPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      layer.setPointerCapture(e.pointerId);
    }, { passive: false });
    layer.addEventListener('pointermove', (e) => {
      if (e.pointerId === this.moveStick.id) this.moveStick.moveTo(e);
      else this.trackLook(e);
    });
    const end = (e) => {
      if (e.pointerId === this.moveStick.id) this.moveStick.end();
      this.lookPointers.delete(e.pointerId);
    };
    layer.addEventListener('pointerup', end);
    layer.addEventListener('pointercancel', end);

    // --- touch buttons ---
    const btn = (id, down, up) => {
      const el = document.getElementById(id);
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation();
        el.setPointerCapture(e.pointerId); el.classList.add('pressed');
        down(e);
      });
      const fin = (e) => { el.classList.remove('pressed'); up?.(e); };
      el.addEventListener('pointerup', fin);
      el.addEventListener('pointercancel', fin);
      return el;
    };
    // Fire button: hold to shoot, drag on it to keep aiming
    const fireEl = btn('btnFire', (e) => { this.fireHeld = true; this.firePointer = e.pointerId; this.lookPointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); },
      (e) => { this.fireHeld = false; this.lookPointers.delete(e.pointerId); });
    fireEl.addEventListener('pointermove', (e) => this.trackLook(e));
    const fire2 = btn('btnFire2', () => { this.fireHeld = true; }, () => { this.fireHeld = false; });
    fire2.addEventListener('pointermove', () => {});
    btn('btnAds', () => { this.adsToggle = !this.adsToggle; });
    btn('btnJump', () => this.events.push({ type: 'jump' }));
    btn('btnCrouch', () => this.events.push({ type: 'crouch' }));
    btn('btnReload', () => this.events.push({ type: 'reload' }));
    btn('btnGrenade', () => { this.grenadeHeld = true; }, () => { if (this.grenadeHeld) this.events.push({ type: 'grenade' }); this.grenadeHeld = false; });
    btn('btnNuke', () => { this.nukeHeld = true; }, () => { if (this.nukeHeld) this.events.push({ type: 'nuke' }); this.nukeHeld = false; });

    // --- desktop ---
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'Space') { this.events.push({ type: 'jump' }); e.preventDefault(); }
      if (e.code === 'KeyR') this.events.push({ type: 'reload' });
      if (e.code === 'KeyC' || e.code === 'ControlLeft') this.events.push({ type: 'crouch' });
      if (e.code === 'KeyG' || e.code === 'KeyQ') this.grenadeHeld = true;
      if (e.code === 'KeyB') this.nukeHeld = true;
    });
    addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if ((e.code === 'KeyG' || e.code === 'KeyQ') && this.grenadeHeld) { this.grenadeHeld = false; this.events.push({ type: 'grenade' }); }
      if (e.code === 'KeyB' && this.nukeHeld) { this.nukeHeld = false; this.events.push({ type: 'nuke' }); }
    });
    layer.addEventListener('mousedown', (e) => {
      this.setTouchMode(false);
      if (document.pointerLockElement !== layer) { layer.requestPointerLock?.(); return; }
      if (e.button === 0) this.fireHeld = true;
      if (e.button === 2) this.mouseAds = true;
    });
    addEventListener('mouseup', (e) => {
      if (this.touchMode) return;
      if (e.button === 0) this.fireHeld = false;
      if (e.button === 2) this.mouseAds = false;
    });
    addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === layer) { this.look.dx += e.movementX * 0.0022 * this.sensitivity; this.look.dy += e.movementY * 0.0022 * this.sensitivity; }
    });
    document.addEventListener('pointerlockchange', () => {
      document.body.classList.toggle('locked', document.pointerLockElement === layer);
      if (!document.pointerLockElement) { this.fireHeld = false; this.mouseAds = false; }
    });
    layer.addEventListener('contextmenu', (e) => e.preventDefault());
    this.layer = layer;
    this.setTouchMode(this.touchMode);
  }

  trackLook(e) {
    const last = this.lookPointers.get(e.pointerId);
    if (!last) return;
    const k = (2.6 / Math.max(innerWidth, 1)) * this.sensitivity; // ~150° per full screen swipe
    this.look.dx += (e.clientX - last.x) * k;
    this.look.dy += (e.clientY - last.y) * k;
    last.x = e.clientX; last.y = e.clientY;
  }

  setTouchMode(on) {
    this.touchMode = on;
    document.body.classList.toggle('touch', on);
  }

  // local movement: x = strafe right, y = forward; plus sprint flag
  moveLocal() {
    if (this.moveStick.id !== null) {
      const s = this.moveStick, m = s.mag;
      if (m < DEAD) return { x: 0, y: 0, sprint: false };
      const k = Math.min(1, (m - DEAD) / (1 - DEAD)) / m;
      return { x: s.x * k, y: -s.y * k, sprint: s.y < -0.92 && Math.abs(s.x) < 0.45 };
    }
    let x = 0, y = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) y += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) y -= 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    const l = Math.hypot(x, y) || 1;
    return { x: x / l, y: y / l, sprint: (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight')) && y > 0 };
  }

  get ads() { return this.touchMode ? this.adsToggle : this.mouseAds; }

  takeLook() { const l = { ...this.look }; this.look.dx = this.look.dy = 0; return l; }
  drain() { const e = this.events; this.events = []; return e; }
  releaseAll() { this.fireHeld = false; this.grenadeHeld = false; this.nukeHeld = false; this.adsToggle = false; this.lookPointers.clear(); this.moveStick.end(); }
}
