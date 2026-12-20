// The stationary icon strip is clipped under a moving glass lens. Rim optics and
// spring motion adapted from ragent-app/Foresightnine (d4166154) and Ragent Mobile.
import { createIconSvg } from './icons.js';

const TAB_ORDER = ['sessions', 'home', 'settings'];
const clamp = (slot) => Math.max(0, Math.min(TAB_ORDER.length - 1, slot));
const DESKTOP_WIDTH = 1140;

// A neutral red/green pixel leaves the source untouched. Confine refraction to
// the outer ten pixels of the rounded button. Build only when its size changes.
function rimMap(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(2 * width);
  canvas.height = Math.ceil(2 * height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const map = ctx.createImageData(canvas.width, canvas.height);
  const radius = height / 2;
  const half = (width - height) / 2;
  for (let row = 0, k = 0; row < canvas.height; row++) {
    const dy = height * ((row + 0.5) / canvas.height - 0.5);
    for (let col = 0; col < canvas.width; col++, k += 4) {
      const dx = width * ((col + 0.5) / canvas.width - 0.5);
      const u = dx - Math.max(-half, Math.min(dx, half));
      const distance = Math.hypot(u, dy);
      const t = Math.min(1, Math.max(0, (distance - radius + 10) / 10));
      const bend = 127 * t * t * (3 - 2 * t) / (distance || 1);
      map.data[k] = 127.5 - u * bend;
      map.data[k + 1] = 127.5 - dy * bend;
      map.data[k + 3] = 255;
    }
  }
  ctx.putImageData(map, 0, 0);
  return canvas.toDataURL();
}

function mountLens(nav, lens, tabs) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const filters = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  filters.setAttribute('aria-hidden', 'true');
  filters.setAttribute('width', '0');
  filters.setAttribute('height', '0');
  filters.classList.add('dock-optics');
  filters.innerHTML = '<defs>' + [['rgDockGlass', 8], ['rgDockInk', 4]].map(([id, strength]) =>
    `<filter id="${id}" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
       <feImage x="0" y="0" preserveAspectRatio="none" result="edge"/>
       <feDisplacementMap in="SourceGraphic" in2="edge" scale="${strength}" xChannelSelector="R" yChannelSelector="G"/>
     </filter>`
  ).join('') + '</defs>';

  const ink = document.createElement('span');
  ink.className = 'dock-symbols';
  ink.setAttribute('aria-hidden', 'true');
  for (const tab of tabs) {
    const cell = document.createElement('span');
    const name = tab.querySelector('.dock-tab-icon').dataset.icon;
    cell.appendChild(createIconSvg(name, name === 'home' ? 27 : 24));
    ink.appendChild(cell);
  }
  const refractor = document.createElement('span');
  const inner = ink.cloneNode(true);
  refractor.className = 'dock-refraction';
  refractor.appendChild(inner);
  lens.replaceChildren(refractor);
  nav.append(filters, ink);

  let width = 0, height = 0, inset = 0;
  let position = 1, goal = 1, speed = 0;
  let lift = 0, liftSpeed = 0, frame = 0, last = 0;
  let pressed = false;

  function paint() {
    if (!width) return;
    const slot = clamp(position);
    // Expand evenly in both axes on hold. At each end both arcs have one center.
    const travel = Math.min(1, 4 * Math.min(slot, tabs.length - 1 - slot));
    const stretch = reduced.matches ? 0 : travel * Math.min(0.09, Math.abs(speed) * 0.006);
    const growth = reduced.matches ? 0 : lift * inset * 0.42;
    const sx = 1 + 2 * growth / width + stretch;
    const sy = 1 + 2 * growth / height - stretch * 0.6;
    const cx = (slot + 0.5) * width;
    const radius = height * sy / 2;
    const cap = width * sx / 2 - radius;
    const top = height / 2 - radius;
    const outside = `M-16 -16 H${width * tabs.length + 16} V${height + 16} H-16 Z`;
    const edge = `M${cx - cap} ${top} h${2 * cap} a${radius} ${radius} 0 0 1 0 ${2 * radius} h${-2 * cap} a${radius} ${radius} 0 0 1 0 ${-2 * radius} Z`;
    ink.style.clipPath = `path(evenodd, "${outside} ${edge}")`;
    lens.style.borderRadius = `${radius / sx}px / ${height / 2}px`;
    lens.style.transform = `translate3d(${slot * width}px,0,0) scale(${sx},${sy})`;
    // Cancel the lens transform so the symbols stay put as the lens crosses.
    inner.style.transform = `translateX(${width / 2}px) scale(${1 / sx},${1 / sy}) translateX(${-cx}px)`;
    inner.style.setProperty('--dock-zoom', String(1 + lift * 0.09));
    nav.toggleAttribute('data-crossing', Math.abs(slot - Math.round(slot)) > 0.22);
  }

  function measure() {
    const rect = nav.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(nav).paddingLeft);
    const nextWidth = (rect.width - 2 * pad) / tabs.length;
    const nextHeight = rect.height - 2 * pad;
    if (nextWidth <= 0 || nextHeight <= 0) return;
    if (pad === inset && width === nextWidth && height === nextHeight) return;
    inset = pad;
    width = nextWidth;
    height = nextHeight;
    nav.style.setProperty('--dock-strip', `${width * tabs.length}px`);
    lens.style.width = `${width}px`;
    if (typeof SVGFEImageElement !== 'undefined') {
      // Optional optics. Canvas readback can be unavailable in a private webview.
      try {
        const data = rimMap(width, height);
        if (data) {
          for (const img of filters.querySelectorAll('feImage')) {
            img.setAttribute('width', width);
            img.setAttribute('height', height);
            img.setAttribute('href', data);
          }
          nav.setAttribute('data-optics', '');
        }
      } catch {
        nav.removeAttribute('data-optics');
      }
    }
    paint();
    nav.classList.add('has-lens');
  }

  function tick(now) {
    frame = 0;
    const targetLift = pressed && !reduced.matches ? 1 : 0;
    // Small substeps keep the spring stable after a slow frame.
    let elapsed = Math.min(0.04, (now - last) / 1000);
    last = now;
    while (elapsed > 0) {
      const dt = Math.min(1 / 240, elapsed);
      speed += dt * ((goal - position) * 625 - 40 * speed);
      liftSpeed += dt * ((targetLift - lift) * 900 - 40 * liftSpeed);
      position += dt * speed;
      lift += dt * liftSpeed;
      elapsed -= dt;
    }
    const still = Math.abs(goal - position) + Math.abs(targetLift - lift) < 0.001
      && Math.abs(speed) + Math.abs(liftSpeed) < 0.02;
    if (reduced.matches || still) {
      position = goal;
      lift = targetLift;
      speed = liftSpeed = 0;
    } else {
      frame = requestAnimationFrame(tick);
    }
    paint();
  }

  function move(slot, down = false, follow = false) {
    pressed = down;
    goal = clamp(slot);
    nav.toggleAttribute('data-pressed', down);
    if (follow) {
      position = goal;
      speed = 0;
      paint();
    }
    if (reduced.matches || !width) {
      cancelAnimationFrame(frame);
      tick(performance.now());
    } else if (!frame && !follow) {
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }

  if (typeof ResizeObserver === 'function') new ResizeObserver(measure).observe(nav);
  window.addEventListener('resize', measure);
  measure();
  return { move, measure };
}

export function createFloatingDockController({
  hostEl,
  navEl,
  lensEl,
  fabBtn,
  fabIconEl,
  onSelectTab,
  onContextAction,
}) {
  const shell = hostEl.closest('.app-shell');
  const tabs = [...navEl.querySelectorAll('.dock-tab')];
  const lens = mountLens(navEl, lensEl, tabs);
  let activeIndex = 1;
  let forcedHidden = false;
  let keyboardOpen = false;
  let press = null;
  let suppressClickUntil = 0;

  function cancel() {
    if (!press) return;
    const { pointerId } = press;
    press = null;
    if (pointerId != null && navEl.hasPointerCapture?.(pointerId)) navEl.releasePointerCapture(pointerId);
    lens.move(activeIndex);
    suppressClickUntil = performance.now() + 460;
  }

  function setActiveTab(tabName) {
    const index = TAB_ORDER.indexOf(tabName);
    if (index < 0) return;
    // Shell updates unrelated to navigation must not interrupt a long press.
    if (press && (activeIndex !== index || hostEl.inert || shell?.inert)) cancel();
    activeIndex = index;
    tabs.forEach((button, i) => {
      const selected = index === i;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    if (!press) {
      lens.measure();
      lens.move(index);
    }
  }

  function setContextAction(spec) {
    hostEl.dataset.hasAction = String(Boolean(spec));
    fabBtn.hidden = !spec;
    if (!spec) return;
    fabBtn.setAttribute('aria-label', spec.label || '新建');
    fabBtn.setAttribute('title', spec.label || '新建');
    fabIconEl.replaceChildren(createIconSvg(spec.icon || 'new-chat', 22));
  }

  function updateVisibility() {
    const visible = !keyboardOpen && !forcedHidden;
    hostEl.dataset.visible = String(visible);
    if (shell) shell.dataset.keyboardOpen = String(keyboardOpen);
    const hidden = !visible || window.innerWidth >= DESKTOP_WIDTH
      || shell?.dataset.chatOpen === 'true' || shell?.dataset.subpage === 'true';
    if (hidden) cancel();
    hostEl.inert = hidden;
    hostEl.setAttribute('aria-hidden', String(hidden));
  }

  function select(index) {
    lens.move(index);
    if (index !== activeIndex) onSelectTab?.(TAB_ORDER[index]);
  }

  function begin(point, touch) {
    const rect = tabs[0].getBoundingClientRect();
    if (!rect.width || hostEl.inert || shell?.inert) return;
    const slot = clamp(Math.floor((point.clientX - rect.left) / rect.width));
    press = {
      pointerId: touch ? null : point.pointerId,
      touchId: touch ? point.identifier : null,
      x: point.clientX, y: point.clientY,
      pitch: rect.width, start: slot, slot, dragging: false,
    };
    suppressClickUntil = 0;
    lens.move(slot, true);
  }

  function drag(point) {
    const dx = point.clientX - press.x;
    const dy = point.clientY - press.y;
    if (!press.dragging && Math.abs(dy) > 17 && Math.abs(dy) > Math.abs(dx) * 1.45) {
      cancel();
      return;
    }
    if (!press.dragging && Math.abs(dx) < 4) return;
    press.dragging = true;
    press.slot = clamp(press.start + dx / press.pitch);
    lens.move(press.slot, true, true);
  }

  function finish(point) {
    const rect = navEl.getBoundingClientRect();
    if (point.clientX < rect.left - 56 || point.clientX > rect.right + 56
        || point.clientY < rect.top - 56 || point.clientY > rect.bottom + 56
        || hostEl.inert || shell?.inert) {
      cancel();
      return;
    }
    drag(point);
    if (!press) return;
    const index = Math.round(press.slot);
    press = null;
    suppressClickUntil = performance.now() + 460;
    select(index);
  }

  // Native touches survive Android long presses that drop pointer capture.
  // A pointerdown can precede touchstart. Only one stream owns the press.
  navEl.addEventListener('touchstart', (event) => {
    if (event.cancelable) event.preventDefault();
    if (event.touches.length !== 1) return cancel();
    begin(event.touches[0], true);
  }, { passive: false });
  function onTouch(event) {
    if (press?.touchId == null) return;
    if (event.cancelable) event.preventDefault();
    if (event.touches.length > 1 || event.type === 'touchcancel') return cancel();
    const point = Array.from(event.changedTouches).find((t) => t.identifier === press.touchId);
    if (!point) return;
    if (event.type === 'touchend') finish(point);
    else drag(point);
  }
  for (const type of ['touchmove', 'touchend', 'touchcancel']) {
    navEl.addEventListener(type, onTouch, { passive: false });
  }
  window.addEventListener('pointerdown', (event) => {
    if (press && (!event.isPrimary || !navEl.contains(event.target))) cancel();
  }, true);
  navEl.addEventListener('pointerdown', (event) => {
    if (press || !event.isPrimary || event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey) return;
    begin(event, false);
    if (press && event.pointerType !== 'touch') navEl.setPointerCapture?.(event.pointerId);
  });
  window.addEventListener('pointermove', (event) => {
    if (press?.pointerId === event.pointerId) drag(event);
  }, true);
  window.addEventListener('pointerup', (event) => {
    if (press?.pointerId === event.pointerId) finish(event);
  }, true);
  function interrupt(event) {
    if (press?.pointerId === event.pointerId) cancel();
  }
  window.addEventListener('pointercancel', interrupt, true);
  navEl.addEventListener('lostpointercapture', interrupt);
  window.addEventListener('blur', cancel);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancel();
  });
  for (const type of ['contextmenu', 'dragstart', 'selectstart']) {
    navEl.addEventListener(type, (event) => event.preventDefault());
  }
  tabs.forEach((button, index) => {
    button.addEventListener('click', (event) => {
      if (event.detail > 0 && performance.now() < suppressClickUntil) {
        event.preventDefault();
        return;
      }
      select(index);
    });
  });
  navEl.addEventListener('keydown', (event) => {
    const from = tabs.indexOf(event.target);
    if (from < 0) return;
    const count = tabs.length;
    const index = {
      ArrowLeft: (from + count - 1) % count,
      ArrowRight: (from + 1) % count,
      Home: 0,
      End: count - 1,
    }[event.key];
    if (!Number.isInteger(index)) return;
    event.preventDefault();
    select(index);
    tabs[index].focus({ preventScroll: true });
  });
  fabBtn.addEventListener('click', () => onContextAction?.());

  // With interactive-widget=resizes-content both viewports can shrink, so
  // remember the height before the editor focused. Ignore pinch zoom.
  let baseline = window.innerHeight;
  let lastWidth = window.innerWidth;
  function handleViewportResize() {
    const viewport = window.visualViewport;
    const width = window.innerWidth;
    const height = Math.max(window.innerHeight, document.documentElement.clientHeight);
    if (Math.abs(width - lastWidth) > 40 || width >= DESKTOP_WIDTH) {
      baseline = height;
      lastWidth = width;
      cancel();
    }
    const editing = document.activeElement?.matches('textarea, input, [contenteditable="true"]');
    if (!editing && !keyboardOpen) baseline = height;
    baseline = Math.max(baseline, height);
    const visibleHeight = viewport && viewport.scale <= 1.01 ? viewport.height : height;
    keyboardOpen = width < DESKTOP_WIDTH && (Boolean(editing) || keyboardOpen)
      && (baseline - visibleHeight > 140 || navigator.virtualKeyboard?.boundingRect.height > 0);
    updateVisibility();
  }
  window.visualViewport?.addEventListener('resize', handleViewportResize);
  window.addEventListener('resize', handleViewportResize);
  navigator.virtualKeyboard?.addEventListener('geometrychange', handleViewportResize);
  document.addEventListener('focusin', handleViewportResize);
  document.addEventListener('focusout', () => requestAnimationFrame(handleViewportResize));

  setActiveTab('home');
  handleViewportResize();
  return {
    setActiveTab,
    setContextAction,
    setHidden(hidden) {
      forcedHidden = Boolean(hidden);
      updateVisibility();
    },
    setKeyboardOpen(flag) {
      keyboardOpen = Boolean(flag);
      updateVisibility();
    },
  };
}

// Damped Mobile Pull-to-Refresh helper
export function bindPullToRefresh(scrollEl, indicatorEl, onRefresh) {
  if (!scrollEl || !indicatorEl || typeof onRefresh !== 'function') return;
  let startY = 0;
  let pulling = false;
  let triggered = false;
  let busy = false;

  scrollEl.addEventListener('touchstart', (e) => {
    if (busy || scrollEl.scrollTop > 2 || e.touches.length !== 1) return;
    startY = e.touches[0].clientY;
    pulling = true;
    triggered = false;
  }, { passive: true });

  scrollEl.addEventListener('touchmove', (e) => {
    if (!pulling || busy) return;
    const dy = e.touches[0].clientY - startY;
    if (dy <= 6 || scrollEl.scrollTop > 2) {
      indicatorEl.classList.remove('visible');
      triggered = false;
      return;
    }
    if (dy > 58) {
      indicatorEl.classList.add('visible');
      triggered = true;
    }
  }, { passive: true });

  async function endPull() {
    if (!pulling) return;
    pulling = false;
    if (!triggered || busy) {
      indicatorEl.classList.remove('visible');
      return;
    }
    busy = true;
    try {
      await onRefresh();
    } finally {
      setTimeout(() => {
        indicatorEl.classList.remove('visible');
        busy = false;
      }, 260);
    }
  }

  scrollEl.addEventListener('touchend', () => { void endPull(); }, { passive: true });
  scrollEl.addEventListener('touchcancel', () => {
    pulling = false;
    triggered = false;
    indicatorEl.classList.remove('visible');
  }, { passive: true });
}
