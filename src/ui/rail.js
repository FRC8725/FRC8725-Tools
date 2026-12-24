/** Sidebar activation and focus contract. Copy verbatim to every app. */
export function mountRailInteraction(rail, setNavOpen, { signal } = {}) {
  let observer;
  let generation = 0;
  const cancel = () => { generation += 1; observer?.disconnect(); };
  const onClick = event => {
    const control = event.target.closest?.('a, button, [role="button"], [role="link"], [tabindex]');
    if (!control || !rail.contains(control)) return;
    cancel();
    if (event.detail === 0) {
      if (control.matches('a')) setNavOpen(false);
      return;
    }
    const current = generation;
    // Capture delegation also covers handlers that stop propagation. Wait until
    // product handlers have moved focus, opened a popup or updated the DOM.
    setTimeout(() => {
      if (signal?.aborted || current !== generation) return;
      const release = () => {
        if (control.getAttribute('aria-expanded') === 'true'
          || document.querySelector('[aria-modal="true"], dialog[open]')) return;
        observer?.disconnect();
        // The hamburger controls the mobile menu itself.
        if (!control.matches('[data-nav-toggle]')) setNavOpen(false);
        // A dialog restores its trigger first. Only release focus still inside
        // this rail; never blur a dialog, page heading or another focus target.
        if (rail.contains(document.activeElement)) document.activeElement?.blur();
      };
      observer = new MutationObserver(release);
      observer.observe(document.body, {
        childList: true, subtree: true, attributes: true,
        attributeFilter: ['aria-expanded', 'aria-modal', 'open'],
      });
      release();
    }, 0);
  };
  rail.addEventListener('click', onClick, { capture: true, signal });
  const destroy = () => {
    cancel();
    rail.removeEventListener('click', onClick, true);
  };
  signal?.addEventListener('abort', destroy, { once: true });
  return { destroy };
}
