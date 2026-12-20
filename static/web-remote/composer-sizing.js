// Measure the text at the *destination* width independently of the spring.
// Reading scrollHeight from the animated textarea makes a short edit stay tall.
export function measureComposer(mirror, text, { frame, viewport, controls, expanded = false }) {
  mirror.textContent = text.endsWith('\n') ? text + '\u200b' : text;
  mirror.style.maxWidth = Math.max(1, frame - controls) + 'px';
  const height = Math.min(144, Math.max(24, mirror.offsetHeight));
  const tall = height > 26 || expanded;
  const width = tall ? frame
    : Math.min(frame, Math.max(viewport * .8, mirror.offsetWidth + controls + 12));
  return { height, width: Math.ceil(width), tall };
}
