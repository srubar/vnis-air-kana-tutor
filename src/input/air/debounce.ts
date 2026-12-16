// Debounce: a new pen state must hold for N consecutive frames before it is accepted, so
// a one-frame flicker of the detector never cuts a stroke in two or starts a stray one.

export class Debouncer {
  state = false;
  private candidate = false;
  private count = 0;

  constructor(private readonly frames: () => number) {}

  update(raw: boolean): boolean {
    if (raw === this.state) {
      this.count = 0;
      return this.state;
    }
    if (raw !== this.candidate || this.count === 0) {
      this.candidate = raw;
      this.count = 0;
    }
    this.count++;
    if (this.count >= this.frames()) {
      this.state = raw;
      this.count = 0;
    }
    return this.state;
  }

  /** Forces a state (hand lost: the pen goes up at once). */
  force(state: boolean): void {
    this.state = state;
    this.count = 0;
  }
}
