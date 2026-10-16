export function mapInteractions(svg: SVGSVGElement, host: HTMLElement) {
  const hint = document.createElement('div'); hint.className = 'audience-map-tooltip'; hint.setAttribute('role', 'tooltip'); hint.hidden = true;
  host.append(hint);
  const show = (path: SVGPathElement, x: number, y: number) => {
    hint.textContent = path.getAttribute('aria-label'); hint.hidden = false;
    const bounds = host.getBoundingClientRect();
    hint.style.left = `${Math.max(8, Math.min(x - bounds.left + 12, bounds.width - hint.offsetWidth - 8))}px`;
    hint.style.top = `${Math.max(8, Math.min(y - bounds.top + 12, bounds.height - hint.offsetHeight - 8))}px`;
  };
  svg.onpointermove = event => {
    const path = event.target instanceof SVGPathElement ? event.target : null;
    if (path) show(path, event.clientX, event.clientY); else hint.hidden = true;
  };
  svg.onpointerleave = () => { hint.hidden = true; };
  svg.addEventListener('focusin', event => {
    if (!(event.target instanceof SVGPathElement)) return;
    const bounds = event.target.getBoundingClientRect(); show(event.target, bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  });
  svg.addEventListener('focusout', () => { hint.hidden = true; });
  const group = svg.querySelector('g');
  if (group) {
    const box = group.getBBox(), padding = Math.max(box.width, box.height) * .01;
    if (box.width && box.height) svg.setAttribute('viewBox', `${box.x - padding} ${box.y - padding} ${box.width + padding * 2} ${box.height + padding * 2}`);
  }
}
