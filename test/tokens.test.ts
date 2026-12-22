import { describe, expect, it } from 'vitest';
import { countTokens } from '../src/tokens.js';

describe('countTokens', () => {
  it('counts tokens', async () => {
    expect(await countTokens('')).toBe(0);
    expect(await countTokens('hello world')).toBe(2);
  });

  it('treats text that looks like a control token as data', async () => {
    expect(await countTokens('<|endoftext|>')).toBeGreaterThan(1);
  });

  it('counts a document larger than one chunk', async () => {
    const text = 'hello world '.repeat(200_000);
    const tokens = await countTokens(text);
    expect(tokens).toBeGreaterThan(399_000);
    expect(tokens).toBeLessThan(401_000);
  });
});
