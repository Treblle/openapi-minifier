const BLOCK_TAGS =
  'p|br|div|li|ul|ol|tr|td|th|table|thead|tbody|h[1-6]|hr|pre|blockquote|dl|dt|dd';
const INLINE_TAGS =
  'a|b|i|u|s|em|strong|code|span|small|sup|sub|img|tt|kbd|var';

// Only known HTML tags are stripped, so text such as "a < b and c > d" or
// "List<String>" is left alone.
const BLOCK_TAG_RE = new RegExp(`</?(?:${BLOCK_TAGS})(?:\\s[^<>]*)?/?>`, 'gi');
const INLINE_TAG_RE = new RegExp(
  `</?(?:${INLINE_TAGS})(?:\\s[^<>]*)?/?>`,
  'gi'
);

/**
 * Shrinks a description by dropping markup that carries no meaning for a
 * reader of plain text. List markers and numbering are kept: they separate
 * items once newlines are collapsed.
 */
export function compactDescription(description: string): string {
  return (
    description
      .replace(BLOCK_TAG_RE, ' ')
      .replace(INLINE_TAG_RE, '')
      .replace(/```[\w-]*/g, ' ') // code fences
      // links and images -> text. The text may not contain "[" and the URL is
      // length-capped: both keep matching linear on hostile input.
      .replace(/!?\[([^[\]\n]+)\]\([^)\s]{1,2048}(?:\s+"[^"\n]*")?\)/g, '$1')
      .replace(/\*\*(?=\S)([^*\n]+?)(?<=\S)\*\*/g, '$1') // bold
      .replace(/(?<![\w*])\*(?=[^\s*])([^*\n]+?)(?<=\S)\*(?![\w*])/g, '$1') // italic
      .replace(/`([^`\n]+)`/g, '$1') // inline code
      .replace(/^[ \t]*#{1,6}[ \t]+/gm, '') // headings
      .replace(/\s+/g, ' ')
      .trim()
  );
}

const STATUS_TEXT: Record<string, string> = {
  '200': 'Success',
  '201': 'Created',
  '202': 'Accepted',
  '204': 'No Content',
  '301': 'Moved Permanently',
  '302': 'Found',
  '304': 'Not Modified',
  '400': 'Bad Request',
  '401': 'Unauthorized',
  '403': 'Forbidden',
  '404': 'Not Found',
  '405': 'Method Not Allowed',
  '409': 'Conflict',
  '410': 'Gone',
  '412': 'Precondition Failed',
  '413': 'Payload Too Large',
  '415': 'Unsupported Media Type',
  '422': 'Unprocessable Entity',
  '429': 'Too Many Requests',
  '500': 'Internal Server Error',
  '502': 'Bad Gateway',
  '503': 'Service Unavailable',
  '504': 'Gateway Timeout',
  default: 'Error',
};

/** Standard reason phrase for a status code, or undefined when there is none. */
export function statusText(statusCode: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(STATUS_TEXT, statusCode)
    ? STATUS_TEXT[statusCode]
    : undefined;
}

/** Shortest sensible stand-in for a response description, which the spec requires. */
export function minimalResponseDescription(
  statusCode: string | undefined
): string {
  return (statusCode !== undefined && statusText(statusCode)) || 'Response';
}
