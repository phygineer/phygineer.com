/*
 * The bar between two panes: drag it to change the width of the outer one, drag it far to fold that
 * pane away, double-click it for the usual width. With the keyboard: arrows, and Enter to fold.
 */
const STEP = 16;

/**
 * side     'left' when the pane it sizes is on its left, 'right' when it is on its right
 * get      () => the width now, in pixels
 * set      (width, done) shows a width; `done` is false while the bar is still being dragged
 * limits   () => [narrowest, widest]
 * reset    () => back to the usual width
 * fold     () => put the pane away
 */
export function createDivider({ side, label, get, set, limits, reset, fold }) {
  const bar = document.createElement('div');
  bar.className = 'os-divider';
  bar.tabIndex = 0;
  bar.title = 'Drag to resize';
  for (const [name, value] of Object.entries({ role: 'separator', 'aria-orientation': 'vertical', 'aria-label': label })) bar.setAttribute(name, value);
  const outward = side === 'left' ? 1 : -1;
  const tell = () => {
    const [min, max] = limits();
    for (const [name, value] of [['valuemin', min], ['valuemax', max], ['valuenow', get()]]) bar.setAttribute(`aria-${name}`, String(Math.round(value)));
  };
  const put = (width, done) => {
    const [min, max] = limits();
    set(Math.round(Math.max(min, Math.min(max, width))), done);
    tell();
  };

  let drag = null; // { x, width, folded }
  bar.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    event.preventDefault();
    bar.focus({ preventScroll: true });
    bar.setPointerCapture(event.pointerId);
    document.documentElement.classList.add('is-resizing'); // Or an app's frame under the pointer would take it.
    drag = { x: event.clientX, width: get(), folded: false };
    bar.classList.add('is-dragging');
  });
  bar.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const width = drag.width + (event.clientX - drag.x) * outward;
    drag.folded = width < limits()[0] / 2;
    bar.classList.toggle('is-folding', drag.folded);
    put(width, false);
  });
  const end = (event) => {
    if (!drag) return;
    const { folded, width } = drag;
    drag = null;
    bar.classList.remove('is-dragging', 'is-folding');
    document.documentElement.classList.remove('is-resizing');
    if (folded && event.type === 'pointerup') {
      put(width, true); // It comes back as wide as it was.
      fold();
    } else put(get(), true);
  };
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', end);
  bar.addEventListener('lostpointercapture', end); // After pointerup this does nothing.
  bar.addEventListener('dblclick', () => { reset(); tell(); });
  bar.addEventListener('keydown', (event) => {
    const move = { ArrowRight: STEP, ArrowLeft: -STEP }[event.key];
    if (move) put(get() + move * outward, true);
    else if (event.key === 'Enter') fold();
    else return;
    event.preventDefault();
  });
  bar.addEventListener('focus', tell);
  return bar;
}
