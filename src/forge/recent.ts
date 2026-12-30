export class Recent<V> {
  private readonly all = new Map<string, { value: V; weight: number }>();
  private total = 0;

  constructor(private readonly most: number) {}

  get(key: string): V | undefined {
    const known = this.all.get(key);
    if (known) {
      this.all.delete(key);
      this.all.set(key, known);
    }
    return known?.value;
  }

  set(key: string, value: V, weight: number): V {
    this.drop(key);
    if (weight > this.most) return value;
    this.all.set(key, { value, weight });
    this.total += weight;
    for (const old of this.all.keys()) {
      if (this.total <= this.most) break;
      this.drop(old);
    }
    return value;
  }

  private drop(key: string): void {
    this.total -= this.all.get(key)?.weight ?? 0;
    this.all.delete(key);
  }
}
