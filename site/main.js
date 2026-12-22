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
    // The button's aria-label hides its text from screen readers, so say the result here.
    const status = document.getElementById('copy-status');
    status.textContent = button.textContent === 'Copied' ? 'Copied' : 'Text selected. Press Command or Control C to copy.';
    setTimeout(() => { button.textContent = 'Copy'; status.textContent = ''; }, 1800);
  });
}
