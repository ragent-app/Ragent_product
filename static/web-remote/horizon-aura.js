// Phase is retained for the shell's state model. The glow itself is a quiet,
// fixed layer behind chat content, with no GPU loop or recurring callbacks.
const PHASES = new Set(['idle', 'connecting', 'running', 'listening', 'waiting', 'completed', 'error']);

export function mountHorizonAura(containerEl) {
  if (!containerEl) return { setPhase() {}, destroy() {} };
  const glow = document.createElement('div');
  glow.className = 'horizon-aura-glow';
  containerEl.replaceChildren(glow);

  function setPhase(phase) {
    if (glow.parentNode !== containerEl) return;
    const next = PHASES.has(phase) ? phase : 'idle';
    if (next !== containerEl.dataset.phase) containerEl.dataset.phase = next;
  }

  setPhase(containerEl.dataset.phase);
  return { setPhase, destroy: () => glow.remove() };
}
