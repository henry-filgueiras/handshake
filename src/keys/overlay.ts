/**
 * Keylight's visible half: a quiet strip of key caps along the bottom of the
 * instrument, showing what the registry (keylight.ts) says can be done now.
 *
 * Hidden unless asked for: `?` pins it, holding Shift reveals it for as long
 * as Shift is held (once the Observatory is open), and the ⌨ button in the
 * Observatory toggles it. Every cap is also a button, so the same commands
 * are reachable by touch.
 *
 * It draws only what `Keylight.resolve()` returns. It has no knowledge of
 * the session, so it cannot show anything the registry does not expose.
 */
import { keyCap, type CommandView, type Keylight } from './keylight';

const NOTICE_MS = 1800;

export class KeylightOverlay {
  pinned = false;
  private peeking = false;
  private shift = false;
  private signature = '';
  private notice: { text: string; until: number } | null = null;
  private flashUntil = 0;

  constructor(
    private readonly root: HTMLElement,
    private readonly keys: Keylight,
    /** A name for the present situation ("Ghost twin"), shown at the left of the strip. */
    private readonly title: () => string,
  ) {
    root.hidden = true;
    root.addEventListener('click', (e) => {
      const chip = (e.target as HTMLElement).closest<HTMLElement>('[data-id]');
      if (!chip) return;
      const result = this.keys.invoke(chip.dataset.id as string);
      if (result.handled && !result.ran) this.say(result.reason);
      chip.blur();
    });
    const previous = keys.onInvoke;
    keys.onInvoke = (id, ok) => {
      previous?.(id, ok);
      this.flashUntil = performance.now() + 500;
      this.signature = '';
    };
  }

  get visible(): boolean {
    return this.pinned || this.peeking;
  }

  toggle(): void {
    this.pinned = !this.pinned;
    this.signature = '';
    this.refresh();
  }

  /** Shift is being held (or was let go). `reveal` says whether holding it should show the strip. */
  setShift(held: boolean, reveal: boolean): void {
    this.shift = held;
    this.peeking = held && reveal;
    this.signature = '';
    this.refresh();
  }

  /** One line of feedback, e.g. why a key did nothing. Shown only while the strip is visible. */
  say(text: string): void {
    this.notice = { text, until: performance.now() + NOTICE_MS };
    this.signature = '';
  }

  /** Call every frame; redraws only when what it would show has changed. */
  refresh(): void {
    if (!this.visible) {
      if (!this.root.hidden) {
        this.root.hidden = true;
        this.signature = '';
      }
      return;
    }
    const now = performance.now();
    if (this.notice && now > this.notice.until) this.notice = null;
    const commands = this.keys.resolve().filter((c) => !c.shadowed && c.keys.length > 0);
    const signature = JSON.stringify([this.title(), this.shift, this.notice?.text, commands.map((c) => [c.id, c.label, c.available, c.reason, c.preview, c.recent || now < this.flashUntil ? c.recent : false])]);
    if (signature === this.signature) return;
    this.signature = signature;
    this.root.hidden = false;
    this.root.classList.toggle('shift', this.shift);
    const groups: { name: string; items: CommandView[] }[] = [];
    for (const c of commands) {
      let group = groups.find((g) => g.name === c.group);
      if (!group) groups.push((group = { name: c.group, items: [] }));
      group.items.push(c);
    }
    const esc = (s: string): string => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch] as string);
    const chip = (c: CommandView): string => {
      const shifted = c.keys.some((k) => k.startsWith('Shift+'));
      const caps = c.keys
        .slice(0, 2)
        .map((k) => `<kbd>${esc(keyCap(k))}</kbd>`)
        .join('');
      const title = c.available ? (c.preview ?? '') : `Not now: ${c.reason ?? ''}`;
      return `<button type="button" class="kl-chip${c.available ? '' : ' off'}${c.recent ? ' recent' : ''}${shifted ? ' shifted' : ''}" data-id="${esc(c.id)}" title="${esc(title)}"${c.available ? '' : ' aria-disabled="true"'}>${caps}<span>${esc(c.label)}</span>${c.available && c.preview ? `<small>${esc(c.preview)}</small>` : ''}</button>`;
    };
    this.root.innerHTML =
      `<div class="kl-title">${esc(this.title())}${this.notice ? `<span class="kl-notice">${esc(this.notice.text)}</span>` : ''}</div>` +
      groups.map((g) => `<div class="kl-group" data-group="${esc(g.name)}">${g.items.map(chip).join('')}</div>`).join('');
  }
}
