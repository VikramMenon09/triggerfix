const cabinet = document.querySelector('[data-cabinet]');
const keys = [...cabinet.querySelectorAll('.key')];
const relabel = cabinet.querySelector('[data-relabel]');
const relabelText = cabinet.querySelector('[data-relabel-text]');
const opens = cabinet.querySelector('[data-opens-label]');
const still = matchMedia('(prefers-reduced-motion: reduce)');
let renamed = false;
let picked = null;

// Break long names after a hyphen so they fit the tag.
const print = (el, name) => {
  el.replaceChildren(...name.split(/(?<=-)/).flatMap((part, i) => (i ? [document.createElement('wbr'), part] : [part])));
};
const nameOf = (key) => (renamed ? key.dataset.new : key.dataset.old);
const describe = () => {
  if (picked) opens.textContent = `${nameOf(picked)} opens: ${picked.dataset.does}`;
};
const replay = (el, cls) => {
  if (still.matches) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
};

for (const key of keys) {
  key.addEventListener('click', () => {
    picked?.setAttribute('aria-pressed', 'false');
    picked = key;
    key.setAttribute('aria-pressed', 'true');
    replay(key, 'swing');
    describe();
  });
}

relabel.addEventListener('click', () => {
  renamed = !renamed;
  relabel.setAttribute('aria-pressed', renamed);
  relabelText.textContent = renamed ? 'Put the old tags back' : 'Relabel the keys';
  describe();
  keys.forEach((key, i) => {
    const changes = key.dataset.old !== key.dataset.new;
    setTimeout(() => {
      print(key.querySelector('.insert span'), nameOf(key));
      if (!changes) return;
      replay(key, 'swing');
      replay(key, 'flip');
    }, still.matches ? 0 : i * 110);
  });
});

for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    const pre = button.parentElement.querySelector('pre');
    try {
      await navigator.clipboard.writeText(pre.textContent);
      button.textContent = 'Copied';
    } catch {
      getSelection().selectAllChildren(pre);
      button.textContent = 'Selected';
    }
    setTimeout(() => { button.textContent = 'Copy'; }, 1800);
  });
}
