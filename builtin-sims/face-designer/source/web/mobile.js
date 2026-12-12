
/* Mobile layer. Canvases marked data-drag pass vertical swipes to the page on touch screens
until the reader switches on drag mode, so the page can always be scrolled. */
(function () {
const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
document.querySelectorAll('canvas[data-drag]').forEach((cv) => {
if (!coarse) {
cv.classList.add('drag');
return;
}
const btn = document.createElement('button');
btn.type = 'button';
btn.className = 'm-touch';
let on = false;
const set = (v) => {
on = v;
cv.classList.toggle('drag', on);
cv.style.touchAction = on ? 'none' : 'pan-y';
btn.classList.toggle('on', on);
btn.setAttribute('aria-pressed', String(on));
btn.textContent = on ? 'Drag on · tap to scroll' : 'Tap to drag';
};
set(false);
btn.addEventListener('click', () => set(!on));
cv.parentElement.appendChild(btn);
});
window.addEventListener('error', (e) => {
if (document.querySelector('.m-err')) return;
const box = document.createElement('div');
box.className = 'm-err';
box.textContent = `Something went wrong: ${e.message}`;
document.body.appendChild(box);
});
})();
