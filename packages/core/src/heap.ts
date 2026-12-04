// heap.ts — binary min-heap over parallel number[] keys and values.
// 0-indexed compact layout: heap[0] is the root (smallest element).
// Comparator: (key, value) pair — lower key wins; tie-break by lower value,
// which keeps pops deterministic for equal keys.

export interface HeapItem {
  key: number;
  value: number;
}

export class MinHeap {
  keys: number[] = [];
  values: number[] = [];
  size: number = 0;

  push(key: number, value: number): void {
    this.keys.push(key);
    this.values.push(value);
    this.size++;
    this.siftUp(this.size - 1); // 0-based position of the new element
  }

  pop(): { key: number; value: number } | undefined {
    if (this.size === 0) return undefined;

    const topKey = this.keys[0];
    const topValue = this.values[0];
    if (topKey === undefined || topValue === undefined) return undefined;

    // Move the last element to the root, then sift it down.
    const lastIdx = this.size - 1;
    if (this.size === 1) {
      this.keys.pop();
      this.values.pop();
      this.size = 0;
      return { key: topKey, value: topValue };
    }

    const lastKey = this.keys[lastIdx];
    const lastValue = this.values[lastIdx];
    if (lastKey === undefined || lastValue === undefined) return undefined;

    this.keys[0] = lastKey;
    this.values[0] = lastValue;
    this.keys.pop();
    this.values.pop();
    this.size--;

    this.siftDown(0);
    return { key: topKey, value: topValue };
  }

  /** Smallest (key, value) pair at the root, or undefined when empty. */
  peek(): { key: number; value: number } | undefined {
    if (this.size === 0) return undefined;
    const topKey = this.keys[0];
    const topValue = this.values[0];
    if (topKey === undefined || topValue === undefined) return undefined;
    return { key: topKey, value: topValue };
  }

  /** Smallest key currently in the heap (Infinity when empty). */
  peekKey(): number {
    const head = this.peek();
    return head === undefined ? Infinity : head.key;
  }

  private siftUp(idx: number): void {
    while (idx > 0) {
      const parentIdx = (idx - 1) >> 1; // floor((idx-1)/2)
      const key = this.keys[idx];
      const parentKey = this.keys[parentIdx];
      if (key === undefined || parentKey === undefined) break;
      if (
        key < parentKey ||
        (key === parentKey && this.betterValue(idx, parentIdx))
      ) {
        this.swap(idx, parentIdx);
        idx = parentIdx;
      } else {
        break;
      }
    }
  }

  private siftDown(idx: number): void {
    const lastIdx = this.size - 1;
    while (true) {
      let smallest = idx;
      const left = 2 * idx + 1;
      const right = 2 * idx + 2;

      if (left <= lastIdx && this.less(left, smallest)) {
        smallest = left;
      }
      if (right <= lastIdx && this.less(right, smallest)) {
        smallest = right;
      }

      if (smallest !== idx) {
        this.swap(idx, smallest);
        idx = smallest;
      } else {
        break;
      }
    }
  }

  // True when (keys[a], values[a]) orders strictly before (keys[b], values[b]).
  private less(a: number, b: number): boolean {
    const ka = this.keys[a];
    const kb = this.keys[b];
    if (ka === undefined || kb === undefined) return false;
    if (ka < kb) return true;
    if (ka > kb) return false;
    const va = this.values[a];
    const vb = this.values[b];
    if (va === undefined || vb === undefined) return false;
    return va < vb;
  }

  private betterValue(a: number, b: number): boolean {
    const va = this.values[a];
    const vb = this.values[b];
    if (va === undefined || vb === undefined) return false;
    return va < vb;
  }

  private swap(a: number, b: number): void {
    const ka = this.keys[a];
    const kb = this.keys[b];
    const va = this.values[a];
    const vb = this.values[b];
    if (ka === undefined || kb === undefined || va === undefined || vb === undefined) return;
    this.keys[a] = kb;
    this.keys[b] = ka;
    this.values[a] = vb;
    this.values[b] = va;
  }
}
