/**
 * Drag from a menu to a drawing. Letting go does the same as clicking there with the tool in hand, so every view keeps a single way of placing things.
 * Touch keeps scrolling the menu: there, tap the item and then the place.
 */
export function carry(otherEvent: React.PointerEvent<HTMLElement>, pick: () => void, drop: () => void): void {
  if (otherEvent.button !== 0 || otherEvent.pointerType === 'touch') {
    return;
  }

  const [x, y] = [otherEvent.clientX, otherEvent.clientY];
  const source = otherEvent.currentTarget;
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
  const key = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      cancel();
    }
  };
  const move = (event: PointerEvent): void => {
    if (!ghost) {
      if (Math.hypot(event.clientX - x, event.clientY - y) < 6) {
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

    ghost.style.transform = `translate(${event.clientX + 12}px, ${event.clientY + 12}px)`;
  };
  const up = (event: PointerEvent): void => {
    finish();

    if (!ghost) {
      return;
    }

    const place = document.elementFromPoint(event.clientX, event.clientY);

    if (!place?.closest('[data-drop]')) {
      drop();

      return;
    }

    const send = (type: string, buttons: number): boolean => place.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: event.pointerId, pointerType: event.pointerType, isPrimary: true, clientX: event.clientX, clientY: event.clientY, screenX: event.screenX, screenY: event.screenY, button: type === 'pointermove' ? -1 : 0, buttons }));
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
