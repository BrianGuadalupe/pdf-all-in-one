/** Moves an element of an array. */
export function move(list, from, to) {
  if (to < 0 || to >= list.length || from === to) return false;
  list.splice(to, 0, ...list.splice(from, 1));
  return true;
}

/** Drag and drop for a list whose children match `list`. Touch and keyboard users have the buttons. */
export function makeSortable(container, onMove) {
  let from = null;
  const index = e => Array.prototype.indexOf.call(container.children, e.target.closest('[draggable]'));
  const clear = () => container.querySelectorAll('.over').forEach(el => el.classList.remove('over'));
  container.addEventListener('dragstart', e => { from = index(e); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', ''); });
  container.addEventListener('dragover', e => {
    if (from === null) return;
    e.preventDefault(); clear();
    container.children[index(e)]?.classList.add('over');
  });
  container.addEventListener('drop', e => {
    if (from === null) return;
    e.preventDefault();
    const to = index(e), start = from;
    from = null; clear();
    if (to >= 0 && to !== start) onMove(start, to);
  });
  container.addEventListener('dragend', () => { from = null; clear(); });
}
