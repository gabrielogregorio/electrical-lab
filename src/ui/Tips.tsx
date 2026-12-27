import { useEffect, useRef } from 'react';

/** One floating explanation for everything that carries `data-tip`. */
export function Tips(): React.ReactNode {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const box = ref.current!;
    let timer = 0;
    let owner: Element | null = null;
    const hide = (): void => {
      window.clearTimeout(timer);
      owner = null;

      if (box.matches(':popover-open')) {
        box.hidePopover();
      }
    };
    const show = (el: Element): void => {
      if (!el.isConnected) {
        return;
      }

      box.textContent = el.getAttribute('data-tip');
      // The top layer puts it above open dialogs too.
      box.showPopover();
      const bounds = el.getBoundingClientRect();
      const offsetWidth = box.offsetWidth;
      const offsetHeight = box.offsetHeight;
      const under = bounds.bottom + 8 + offsetHeight < window.innerHeight;
      box.style.left = `${Math.min(Math.max(bounds.left + bounds.width / 2 - offsetWidth / 2, 8), window.innerWidth - offsetWidth - 8)}px`;
      box.style.top = `${under ? bounds.bottom + 8 : Math.max(bounds.top - offsetHeight - 8, 8)}px`;
    };
    const enter = (event: Event): void => {
      const el = (event.target as Element).closest?.('[data-tip]') ?? null;

      if (el !== owner) {
        hide();
        owner = el;

        if (el?.getAttribute('data-tip')) {
          timer = window.setTimeout(() => show(el), 380);
        }
      }
    };
    const key = (event: KeyboardEvent): void => {
      if (event.key !== 'Tab') {
        hide();
      }
    };
    document.addEventListener('pointerover', enter);
    document.addEventListener('focusin', enter);
    document.addEventListener('pointerdown', hide);
    document.addEventListener('keydown', key);

    return () => {
      hide();
      document.removeEventListener('pointerover', enter);
      document.removeEventListener('focusin', enter);
      document.removeEventListener('pointerdown', hide);
      document.removeEventListener('keydown', key);
    };
  }, []);

  return <div ref={ref} popover="manual" role="tooltip" className="tip" />;
}
