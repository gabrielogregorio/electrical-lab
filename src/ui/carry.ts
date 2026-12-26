/**
 * Drag from a menu to a drawing. Letting go does the same as clicking there with the tool in hand, so every view keeps a single way of placing things.
 * Touch keeps scrolling the menu: there, tap the item and then the place.
 */
export function carry(e: React.PointerEvent<HTMLElement>, pick: () => void, drop: () => void): void {
  if (e.button !== 0 || e.pointerType === 'touch') {
    return;
  }

  const [x, y] = [e.clientX, e.clientY];
  const source = e.currentTarget;
  let ghost: HTMLElement | null = null;

  const finish = (): void => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', cancel);
    window.removeEventListener('keydown', key, true);
    ghost?.remove();
    document.body.classList.remove('carrying');
  };
  const cancel = (): void => {
    finish();

    if (ghost) {
      drop();
    }
  };
  const key = (k: KeyboardEvent): void => {
    if (k.key === 'Escape') {
      k.stopPropagation();
      cancel();
    }
  };
  const move = (m: PointerEvent): void => {
    if (!ghost) {
      if (Math.hypot(m.clientX - x, m.clientY - y) < 6) {
        return;
      }

      const icon = source.querySelector('.icon, canvas');
      ghost = document.createElement('div');
      ghost.className = 'carried';

      if (icon instanceof HTMLCanvasElement) {
        const copy = document.createElement('canvas');
        copy.width = icon.width;
        copy.height = icon.height;
        copy.getContext('2d')!.drawImage(icon, 0, 0);
        ghost.append(copy);
      } else if (icon) {
        ghost.append(icon.cloneNode(true));
      }

      document.body.append(ghost);
      document.body.classList.add('carrying');
      pick();
    }

    ghost.style.transform = `translate(${m.clientX + 12}px, ${m.clientY + 12}px)`;
  };
  const up = (u: PointerEvent): void => {
    finish();

    if (!ghost) {
      return;
    }

    const place = document.elementFromPoint(u.clientX, u.clientY);

    if (!place?.closest('[data-drop]')) {
      drop();

      return;
    }

    const send = (type: string, buttons: number): boolean => place.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: u.pointerId, pointerType: u.pointerType, isPrimary: true, clientX: u.clientX, clientY: u.clientY, screenX: u.screenX, screenY: u.screenY, button: type === 'pointermove' ? -1 : 0, buttons }));
    send('pointermove', 0);
    // The view redraws its preview at the last position before receiving the click.
    window.setTimeout(() => {
      send('pointerdown', 1);
      send('pointerup', 0);
      drop();
    }, 40);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', cancel);
  window.addEventListener('keydown', key, true);
}
