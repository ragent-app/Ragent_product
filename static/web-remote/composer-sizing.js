// Measure the text at the *destination* width independently of the spring.
// Reading scrollHeight from the animated textarea makes a short edit stay tall.
export function measureComposer(mirror, text, { frame, viewport, controls, stackedControls = controls, expanded = false }) {
  mirror.textContent = text.endsWith('\n') ? text + '\u200b' : text;
  mirror.style.maxWidth = Math.max(1, frame - controls) + 'px';
  const tall = expanded || mirror.offsetHeight > 26;
  // Decide to stack at the inline limit, then measure the actual document
  // above the controls. Using the wider result to decide would oscillate.
  if (tall && stackedControls !== controls) {
    mirror.style.maxWidth = Math.max(1, frame - stackedControls) + 'px';
  }
  const height = Math.min(144, Math.max(24, mirror.offsetHeight));
  const width = tall ? frame
    : Math.min(frame, Math.max(viewport * .8, mirror.offsetWidth + controls + 12));
  return { height, width: Math.ceil(width), tall };
}
