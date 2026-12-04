// heap.ts — binary min-heap over parallel number[] keys and values.
// Compact indexing: heap[i] has key at keys[i] and value at values[i].
// The smallest element is always at heap[1] (index 0 is unused for simplicity).
// Comparator: (key, value) pair — lower key wins; tie-break by lower value.

export interface HeapItem {
  key: number;
  value: number;
}

export class MinHeap {
  // 1-indexed heap; index 0 is unused
  keys: number[] = [ ];
  values: number[] = [ ];
  size: number = 0;

  push(key: number, value: number): void {
    this.keys.push(key);
    this.values.push(value);
    this.size++;
    this.siftUp(this.size - 1); // zero-based position of new element
  }

  pop(): { key: number; value: number } | undefined {
    if (this.size === 0) return undefined;

    const topKey = this.keys[0];
    const topValue = this.values[0];

    // Move last element to root
    const lastIdx = this.size - 1;
    if (this.size === 1) {
      this.keys.pop();
      this.values.pop();
      this.size = 0;
      return { key: topKey, value: topValue };
    }

    this.keys[0] = this.keys[lastIdx];
    this.values[0] = this.values[lastIdx];
    this.keys.pop();
    this.values.pop();
    this.size--;

    this.siftDown(0);
    return { key: topKey, value: topValue };
  }

  private siftUp(idx: number): void {
    while (idx > 0) {
      const parentIdx = (idx - 1) >> 1; // floor((idx-1)/2)
      if (this.keys[idx] < this.keys[parentIdx] ||
          (this.keys[idx] === this.keys[parentIdx] && this.values[idx] < this.values[parentIdx])) {
        [this.keys[idx], this.keys[parentIdx]] = [this.keys[parentIdx], this.keys[idx]];
        [this.values[idx], this.values[parentIdx]] = [this.values[parentIdx], this.values[idx]];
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

      if (left <= lastIdx &&
          (this.keys[left] < this.keys[smallest] ||
           (this.keys[left] === this.keys[smallest] && this.values[left] < this.values[smallest]))) {
        smallest = left;
      }

      if (right <= lastIdx &&
          (this.keys[right] < this.keys[smallest] ||
           (this.keys[right] === this.keys[smallest] && this.values[right] < this.values[smallest]))) {
        smallest = right;
      }

      if (smallest !== idx) {
        [this.keys[idx], this.keys[smallest]] = [this.keys[smallest], this.keys[idx]];
        [this.values[idx], this.values[smallest]] = [this.values[smallest], this.values[idx]];
        idx = smallest;
      } else {
        break;
      }
    }
  }
}