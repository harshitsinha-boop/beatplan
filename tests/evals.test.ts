import { describe, expect, it } from 'vitest';
import { auc } from '@/evals/run';

describe('auc', () => {
  it('is 1 for perfect ranking, 0.5 for ties, 0 for inverted', () => {
    expect(auc([1, 2, 3, 4], [0, 0, 1, 1])).toBe(1);
    expect(auc([1, 1, 1, 1], [0, 1, 0, 1])).toBe(0.5);
    expect(auc([4, 3, 2, 1], [0, 0, 1, 1])).toBe(0);
  });
});
