import { Component, createRef, type ReactNode } from 'react';

import { afterwards, animate, ENTER, LEAVE, ownAnimations } from './motion';

interface Props {
  /** The rows change for another reason than a download coming, going or moving: they jump. */
  still: boolean;
  children: ReactNode;
}

interface Place {
  element: HTMLElement;
  parent: HTMLElement;
  box: DOMRect;
}

const visible = ({ top, bottom }: DOMRect) => bottom > 0 && top < window.innerHeight;

/** Moves what carries a `data-row` inside it, known by that name in any list:
 *  a new one fades in, one that goes fades out and the others slide to their
 *  new place. A class, since only `getSnapshotBeforeUpdate` sees the page as it
 *  was, with what still moves on it. */
export class RowMotion extends Component<Props> {
  private root = createRef<HTMLDivElement>();

  private places(): Map<string, Place> {
    const rows = this.root.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [];
    return new Map(Array.from(rows, (element) => [element.dataset.row!, { element, parent: element.parentElement!, box: element.getBoundingClientRect() }]));
  }

  override getSnapshotBeforeUpdate(before: Props): Map<string, Place> | null {
    return before.still || this.props.still ? null : this.places();
  }

  override componentDidUpdate(_props: Props, _state: unknown, before: Map<string, Place> | null) {
    const root = this.root.current;
    if (!root || !before) return;
    const now = this.places();
    const moved = [...now].filter(([name, { box }]) => {
      const old = before.get(name)?.box;
      return old && Math.abs(old.top - box.top) >= 1;
    });
    const added = [...now.values()].filter(({ element, box }) => !before.has(element.dataset.row!) && visible(box));
    const removed = [...before].filter(([name, { box }]) => !now.has(name) && visible(box));

    for (const [name, { element }] of moved) {
      const from = before.get(name)!.box;
      ownAnimations(element).forEach((running) => running.cancel());
      const to = element.getBoundingClientRect();
      // One that comes from or goes far off the screen would only flash past.
      if (Math.abs(from.top - to.top) < window.innerHeight && (visible(from) || visible(to))) {
        animate(element, [{ transform: `translateY(${from.top - to.top}px)` }, { transform: 'none' }], ENTER);
      }
    }
    for (const { element } of added) {
      // At the end of the list nothing makes room for it.
      animate(element, [{ opacity: 0 }, { opacity: 1 }], moved.length > 0 ? ENTER : { ...ENTER, duration: LEAVE.duration });
    }
    for (const [, place] of removed) this.fadeOut(root, place);
  }

  /** React is done with the row: the element itself fades where it was, under the others. */
  private fadeOut(root: HTMLElement, { element, parent, box }: Place) {
    if (element.isConnected) return;
    const frame = root.getBoundingClientRect();
    const shell = parent.cloneNode(false) as HTMLElement;
    shell.inert = true;
    Object.assign(shell.style, {
      position: 'absolute',
      zIndex: '-1',
      top: `${box.top - frame.top}px`,
      left: `${box.left - frame.left}px`,
      width: `${box.width}px`,
      margin: '0'
    });
    element.removeAttribute('data-row');
    shell.append(element);
    root.append(shell);
    afterwards(animate(shell, [{ opacity: 1 }, { opacity: 0 }], { ...LEAVE, fill: 'forwards' }), () => shell.remove());
  }

  override render() {
    return (
      <div ref={this.root} className="dl-rows">
        {this.props.children}
      </div>
    );
  }
}
