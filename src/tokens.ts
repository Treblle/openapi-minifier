/** The encoding the estimates are made with. */
export const TOKENIZER = 'o200k_base';

// Encoding in pieces keeps memory flat on multi-megabyte documents. A token
// split at a boundary moves the total by a handful, which an estimate allows.
const CHUNK_SIZE = 1 << 20;

interface Encoder {
  encode(
    text: string,
    allowedSpecial?: string[] | 'all',
    disallowedSpecial?: string[] | 'all'
  ): number[];
}

let encoder: Promise<Encoder> | undefined;

// Loaded on demand: the vocabulary is a few megabytes and many runs never
// count tokens.
function loadEncoder(): Promise<Encoder> {
  encoder ??= (async (): Promise<Encoder> => {
    const [{ Tiktoken }, { default: ranks }] = await Promise.all([
      import('js-tiktoken/lite'),
      import('js-tiktoken/ranks/o200k_base'),
    ]);
    return new Tiktoken(ranks);
  })();
  return encoder;
}

/**
 * Estimates how many tokens a model reads `text` as, using the `o200k_base`
 * encoding. Every model family has its own tokenizer, so this is a guide to
 * relative size rather than an exact count for any one model.
 */
export async function countTokens(text: string): Promise<number> {
  const loaded = await loadEncoder();
  let total = 0;
  for (let start = 0; start < text.length; start += CHUNK_SIZE) {
    // Text that looks like a control token ("<|endoftext|>") is plain data here.
    total += loaded.encode(
      text.slice(start, start + CHUNK_SIZE),
      [],
      []
    ).length;
  }
  return total;
}
