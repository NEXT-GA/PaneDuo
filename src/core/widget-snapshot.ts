// One in-memory sample per data source. Only visible consumers schedule reads.
export class WidgetSnapshot<T> {
  current?: { value: T; at: number };
  private pending?: Promise<T>;
  constructor(private readonly lifetime: number) {}

  read(load: () => Promise<T>, force = false): Promise<T> | undefined {
    if (this.pending) return this.pending;
    const age = this.current && Date.now() - this.current.at;
    if (!force && age !== undefined && age >= 0 && age < this.lifetime) return;
    const task = load().then(value => {
      if (this.pending === task) this.current = { value, at: Date.now() };
      return value;
    }).finally(() => {
      if (this.pending === task) this.pending = undefined;
    });
    this.pending = task;
    return task;
  }

  invalidate() {
    this.pending = undefined;
    this.current = undefined;
  }
}
