// Floating 3-Tab Glass Lens Dock + Horizontal Drag-to-Scrub Lens Gesture + Pull-to-Refresh
// Mirrors Android AgentoNavigation.kt (AgentoBottomNavigation) & HomeSurface pullRefresh.

import { createIconSvg } from './icons.js';

const TAB_ORDER = ['sessions', 'home', 'settings'];

export function createFloatingDockController({
  hostEl,
  navEl,
  lensEl,
  fabBtn,
  fabIconEl,
  onSelectTab,
  onContextAction,
}) {
  let activeTab = 'home';
  let activeIndex = 1;
  let keyboardOpen = false;
  let forcedHidden = false;

  // Drag-to-Scrub state
  let pointerId = null;
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let dragSlot = 1;
  let dragGrip = 0;
  let suppressClickUntil = 0;

  const tabs = [...navEl.querySelectorAll('.dock-tab')];

  function applyVisualSlot(slotFloat, highlightedIndex = Math.round(slotFloat)) {
    navEl.style.setProperty('--lens-slot', String(slotFloat));
    tabs.forEach((btn, idx) => {
      const selected = idx === highlightedIndex;
      btn.classList.toggle('active', selected);
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
    });
  }

  function setActiveTab(tabName) {
    const idx = TAB_ORDER.indexOf(tabName);
    if (idx < 0) return;
    activeTab = tabName;
    activeIndex = idx;
    dragging = false;
    pointerId = null;
    navEl.classList.remove('is-dragging');
    applyVisualSlot(idx, idx);
  }

  function setContextAction(spec) {
    if (!spec) {
      hostEl.dataset.hasAction = 'false';
      fabBtn.hidden = true;
      return;
    }
    hostEl.dataset.hasAction = 'true';
    fabBtn.hidden = false;
    fabBtn.setAttribute('aria-label', spec.label || '新建');
    fabBtn.setAttribute('title', spec.label || '新建');
    fabIconEl.replaceChildren(createIconSvg(spec.icon || 'new-chat', 22));
  }

  function updateVisibility() {
    hostEl.dataset.visible = (!keyboardOpen && !forcedHidden) ? 'true' : 'false';
  }

  function setHidden(hidden) {
    forcedHidden = Boolean(hidden);
    updateVisibility();
  }

  // Regular click handling
  tabs.forEach((btn) => {
    btn.addEventListener('click', (event) => {
      if (Date.now() < suppressClickUntil) {
        event.preventDefault();
        return;
      }
      const target = btn.dataset.navTarget;
      if (target) onSelectTab?.(target);
    });
  });

  fabBtn.addEventListener('click', () => {
    onContextAction?.();
  });

  // Android-style Drag-to-Scrub Lens Gesture:
  // Press inside the active lens pill and drag horizontally to scrub across the 3 tabs.
  navEl.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    const rect = navEl.getBoundingClientRect();
    const innerWidth = Math.max(1, rect.width - 8);
    const slotWidth = innerWidth / 3;
    const relX = event.clientX - rect.left - 4;
    const lensStart = activeIndex * slotWidth;
    const lensEnd = lensStart + slotWidth;

    if (relX < lensStart - 4 || relX > lensEnd + 4) return;
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    dragging = false;
    dragSlot = activeIndex;
    const pointerSlot = relX / slotWidth - 0.5;
    dragGrip = pointerSlot - activeIndex;
  });

  navEl.addEventListener('pointermove', (event) => {
    if (pointerId === null || event.pointerId !== pointerId) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (!dragging) {
      if (Math.abs(dx) < 8) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.3) {
        pointerId = null;
        return;
      }
      dragging = true;
      navEl.classList.add('is-dragging');
      try { navEl.setPointerCapture(pointerId); } catch {}
    }
    const rect = navEl.getBoundingClientRect();
    const innerWidth = Math.max(1, rect.width - 8);
    const slotWidth = innerWidth / 3;
    const relX = event.clientX - rect.left - 4;
    dragSlot = Math.max(0, Math.min(2, relX / slotWidth - 0.5 - dragGrip));
    applyVisualSlot(dragSlot, Math.round(dragSlot));
  });

  function finishDrag(cancelled) {
    if (pointerId === null) return;
    const wasDragging = dragging;
    pointerId = null;
    dragging = false;
    navEl.classList.remove('is-dragging');
    if (!wasDragging) return;
    suppressClickUntil = Date.now() + 260;
    const targetIdx = cancelled ? activeIndex : Math.max(0, Math.min(2, Math.round(dragSlot)));
    const targetTab = TAB_ORDER[targetIdx];
    applyVisualSlot(targetIdx, targetIdx);
    if (targetTab && targetTab !== activeTab) {
      onSelectTab?.(targetTab);
    }
  }

  navEl.addEventListener('pointerup', (e) => {
    if (e.pointerId === pointerId) finishDrag(false);
  });
  navEl.addEventListener('pointercancel', (e) => {
    if (e.pointerId === pointerId) finishDrag(true);
  });
  navEl.addEventListener('lostpointercapture', (e) => {
    if (e.pointerId === pointerId) finishDrag(true);
  });
  window.addEventListener('blur', () => {
    if (pointerId !== null || dragging) finishDrag(true);
  });

  // Mobile software keyboard detection via visualViewport.
  // Because index.html uses `interactive-widget=resizes-content`, window.innerHeight
  // shrinks together with visualViewport.height when the keyboard opens. Preserve the
  // non-keyboard baseline height across resizes unless viewport width changes (rotation)
  // or height grows past the current baseline.
  let baselineHeight = Math.max(window.innerHeight || 0, document.documentElement?.clientHeight || 0);
  let lastViewportWidth = window.innerWidth || 0;
  function handleViewportResize() {
    const vv = window.visualViewport;
    if (!vv) return;
    const curWidth = window.innerWidth || 0;
    const curHeight = Math.max(window.innerHeight || 0, document.documentElement?.clientHeight || 0);
    if (curWidth >= 1140) {
      baselineHeight = curHeight;
      lastViewportWidth = curWidth;
      keyboardOpen = false;
      updateVisibility();
      return;
    }
    if (Math.abs(curWidth - lastViewportWidth) > 40) {
      baselineHeight = curHeight;
      lastViewportWidth = curWidth;
    } else if (curHeight > baselineHeight) {
      baselineHeight = curHeight;
    }
    const shrink = Math.max(curHeight, baselineHeight) - vv.height;
    keyboardOpen = shrink > 140;
    updateVisibility();
  }

  window.visualViewport?.addEventListener('resize', handleViewportResize);
  window.addEventListener('resize', handleViewportResize);

  // Initial position
  applyVisualSlot(activeIndex, activeIndex);

  return {
    setActiveTab,
    setContextAction,
    setHidden,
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
