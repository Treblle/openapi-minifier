import { describe, expect, it } from 'vitest';
import { compactDescription } from '../src/description.js';

describe('compactDescription', () => {
  it.each([
    ['Returns items where count < 10 and price > 5'],
    ['Type is List<String>'],
    ['Use /users/<id> to fetch a user'],
    ['-1 means unlimited'],
    ['1.2.3 is the minimum version'],
    ['1.5 seconds by default'],
    ['Matches *.json or *.yaml files'],
    ['Use a * b * c'],
    ['2*3*4 is 24'],
    ['See #/components/schemas/Pet'],
  ])('leaves %j unchanged', (text) => {
    expect(compactDescription(text)).toBe(text);
  });

  it.each([
    ['**Bold** and *italic* text', 'Bold and italic text'],
    ['Use `GET /pets` here', 'Use GET /pets here'],
    [
      'See [the docs](https://example.com/docs) for more',
      'See the docs for more',
    ],
    ['# Heading\n\nBody text', 'Heading Body text'],
    ['<p>First</p><p>Second <b>bold</b></p>', 'First Second bold'],
    ['Line one<br/>Line two', 'Line one Line two'],
    ['<a href="https://example.com">link</a>', 'link'],
    ['  lots   of\n\n whitespace\t', 'lots of whitespace'],
  ])('compacts %j', (input, expected) => {
    expect(compactDescription(input)).toBe(expected);
  });

  it('keeps list markers so items stay separated', () => {
    expect(compactDescription('Options:\n- one\n- two\n1. three')).toBe(
      'Options: - one - two 1. three'
    );
  });
});
