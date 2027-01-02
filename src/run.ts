import { readFile, writeFile } from 'fs/promises';
import { createRequire } from 'module';
import { extname, resolve } from 'path';
import type { Readable, Writable } from 'stream';
import { parseArgs, type ParseArgsConfig } from 'util';
import { minifyOpenAPI } from './minifier.js';
import {
  filterSpec,
  formatIndex,
  isFilterActive,
  listOperations,
  type OperationFilter,
} from './operations.js';
import { parseOpenAPI } from './parser.js';
import { PRESET_NAMES, resolveOptions } from './presets.js';
import { TOKENIZER, countTokens } from './tokens.js';
import type {
  MinificationOptions,
  MinificationResult,
  Preset,
} from './types.js';

type Format = 'json' | 'yaml';

const { version } = createRequire(import.meta.url)('../package.json') as {
  version: string;
};

// Each flag overrides the value its preset would otherwise set, and can be
// turned off with a --no- prefix (e.g. --no-remove-deprecated).
const BOOLEAN_FLAGS: Array<
  [flag: string, option: keyof MinificationOptions, description: string]
> = [
  ['keep-examples', 'keepExamples', 'Keep example values'],
  ['keep-summaries', 'keepSummaries', 'Keep summary fields'],
  ['keep-tags', 'keepTags', 'Keep tag descriptions'],
  [
    'remove-deprecated',
    'removeDeprecated',
    'Remove deprecated paths and operations',
  ],
  [
    'extract-common-responses',
    'extractCommonResponses',
    'Extract repeated responses to components/responses',
  ],
  [
    'extract-common-schemas',
    'extractCommonSchemas',
    'Extract repeated schemas to components/schemas',
  ],
  [
    'extract-common-parameters',
    'extractCommonParameters',
    'Extract repeated parameters to components/parameters',
  ],
  [
    'remove-extensions',
    'removeExtensions',
    'Remove x-* specification extensions',
  ],
  [
    'remove-encoding',
    'removeEncoding',
    'Remove encoding blocks from request bodies',
  ],
  [
    'remove-error-responses',
    'removeErrorResponses',
    'Remove 4xx/5xx responses from operations',
  ],
];

// Options that take a list: repeat the option or separate values with commas.
const LIST_FLAGS = [
  'include-tags',
  'include-paths',
  'include-operations',
  'operation',
];

const DESCRIPTION_MODES = ['all', 'compact', 'schema-only', 'none'];
const FORMATS = ['json', 'yaml', 'yml'];

const HELP = `Usage: openapi-minifier [options] <input>

Minify OpenAPI v3 specifications by removing redundant information not relevant to AI Agents and LLMs

Arguments:
  input                        Input OpenAPI file (JSON or YAML), or - to read standard input

Options:
  -V, --version                output the version number
  -o, --output <file>          Output file path, or - to write to standard output
  --preset <preset>            Minification preset (choices: ${PRESET_NAMES.map((name) => `"${name}"`).join(', ')}, default: "balanced")
  --keep-descriptions <mode>   Description handling (default: set by preset) (choices: ${DESCRIPTION_MODES.map((mode) => `"${mode}"`).join(', ')})
${BOOLEAN_FLAGS.map(
  ([flag, , description]) =>
    `  ${`--${flag}`.padEnd(29)}${description} (default: set by preset)`
).join('\n')}
  --include-tags <tags>        Keep only operations with one of these tags
  --include-paths <paths>      Keep only operations on these paths (* matches within a segment, ** across segments)
  --include-operations <ids>   Keep only these operations, by operationId or "METHOD /path"
  --operation <id>             Print just this operation as a self-contained specification
                               (short for --include-operations <id> --output - --quiet)
  --index                      Print a one-line-per-operation index instead of the specification
  --mcp                        Serve the specification to AI agents as a Model Context Protocol server on stdio
  --no-tokens                  Do not estimate token counts
  --validate                   Validate the input specification before minifying (default: false)
  --format <format>            Output format (default: from the output file extension, otherwise json) (choices: ${FORMATS.map((format) => `"${format}"`).join(', ')})
  -q, --quiet                  Print nothing on success
  --json                       Print the result as a single JSON object instead of the text report
  -h, --help                   display help for command

Every on/off option also accepts a --no- prefix to override a preset, e.g. --no-remove-deprecated
The --include-* options and --operation take several values, separated by commas or by repeating the option.
An operation must satisfy every kind of --include-* option that is given.

Exit codes:
  0  The minified file was written
  1  The input could not be read, parsed, validated or written
  2  Invalid command-line arguments

The report is written to standard output and errors to standard error.
When the specification itself goes to standard output, the report moves to
standard error. Input from standard input is written to standard output
unless --output is given.
Color is only used on a terminal and is disabled by NO_COLOR.
`;

class UsageError extends Error {}

type CliValues = Record<string, string | boolean | string[] | undefined>;

function parseCli(argv: string[]): { input?: string; values: CliValues } {
  const options: NonNullable<ParseArgsConfig['options']> = {
    help: { type: 'boolean', short: 'h' },
    version: { type: 'boolean', short: 'V' },
    output: { type: 'string', short: 'o' },
    preset: { type: 'string' },
    'keep-descriptions': { type: 'string' },
    validate: { type: 'boolean' },
    format: { type: 'string' },
    quiet: { type: 'boolean', short: 'q' },
    json: { type: 'boolean' },
    index: { type: 'boolean' },
    mcp: { type: 'boolean' },
    'no-tokens': { type: 'boolean' },
  };
  for (const flag of LIST_FLAGS) {
    options[flag] = { type: 'string', multiple: true };
  }
  for (const [flag] of BOOLEAN_FLAGS) {
    options[flag] = { type: 'boolean' };
    options[`no-${flag}`] = { type: 'boolean' };
  }

  let parsed;
  try {
    parsed = parseArgs({ args: argv, options, allowPositionals: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // parseArgs appends a hint about positionals to unknown-option errors.
    throw new UsageError(message.split('. To specify')[0]);
  }
  const values = parsed.values as CliValues;

  if (values.help || values.version) return { values };

  const choice = (name: string, allowed: readonly string[]): void => {
    const value = values[name];
    if (value !== undefined && !allowed.includes(value as string)) {
      throw new UsageError(
        `option '--${name}' argument '${String(value)}' is invalid. Allowed choices are ${allowed.join(', ')}.`
      );
    }
  };
  choice('preset', PRESET_NAMES);
  choice('keep-descriptions', DESCRIPTION_MODES);
  choice('format', FORMATS);

  for (const [flag] of BOOLEAN_FLAGS) {
    if (values[flag] && values[`no-${flag}`]) {
      throw new UsageError(`cannot combine --${flag} and --no-${flag}`);
    }
  }

  if (values.quiet && values.json) {
    throw new UsageError('cannot combine --quiet and --json');
  }

  const exclusive = (name: string, others: string[]): void => {
    if (!values[name]) return;
    const clash = others.find((other) => values[other] !== undefined);
    if (clash) throw new UsageError(`cannot combine --${name} and --${clash}`);
  };
  exclusive('index', ['mcp', 'json', 'format', 'operation']);
  exclusive('mcp', ['output', 'json', 'quiet', 'operation']);
  if (values.mcp && parsed.positionals[0] === STDIO) {
    throw new UsageError(
      'cannot read the specification from standard input with --mcp'
    );
  }

  if (parsed.positionals.length === 0) {
    throw new UsageError("missing required argument 'input'");
  }
  if (parsed.positionals.length > 1) {
    throw new UsageError(
      `too many arguments. Expected 1 argument but got ${parsed.positionals.length}.`
    );
  }
  return { input: parsed.positionals[0], values };
}

/**
 * Text taken from the input file can end up in error messages. Control
 * characters are dropped so it cannot drive the terminal with escape codes.
 */
function printable(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');
}

/** Stands for standard input as the input and standard output as the output. */
const STDIO = '-';

export const EXIT_OK = 0;
export const EXIT_FAILURE = 1;
export const EXIT_USAGE = 2;

/** Where the CLI writes. Injected so the command can be tested in-process. */
export interface CliIO {
  /** Writes one line to standard output. */
  out(line: string): void;
  /** Writes one line to standard error. */
  err(line: string): void;
  /** Writes text to standard output as it is, for the specification itself. */
  write(text: string): void | Promise<void>;
  /** Reads all of standard input. */
  readStdin(): Promise<string>;
  /** Whether standard error accepts ANSI color. */
  errColor?: boolean;
  /** The streams the --mcp server talks over. */
  mcp?: { input: Readable; output: Writable };
}

/** Runs the CLI with the given arguments and returns the process exit code. */
export async function run(argv: string[], io: CliIO): Promise<number> {
  const fail = (message: string): void => {
    const label = io.errColor ? '\x1b[31merror:\x1b[39m' : 'error:';
    io.err(`${label} ${printable(message)}`);
  };

  let input: string | undefined;
  let cliOptions: CliValues;
  try {
    ({ input, values: cliOptions } = parseCli(argv));
  } catch (error) {
    fail((error as Error).message);
    io.err('Run with --help to see the available options.');
    return EXIT_USAGE;
  }

  if (cliOptions.help) {
    io.out(HELP);
    return EXIT_OK;
  }
  if (cliOptions.version || input === undefined) {
    io.out(version);
    return EXIT_OK;
  }

  try {
    const fromStdin = input === STDIO;
    const single = listValue(cliOptions, 'operation');
    const filter: OperationFilter = {
      tags: listValue(cliOptions, 'include-tags'),
      paths: listValue(cliOptions, 'include-paths'),
      operations: [...listValue(cliOptions, 'include-operations'), ...single],
    };
    const indexMode = cliOptions.index === true;
    // Standard input has no path to derive an output file name from, and an
    // index or a single operation is meant to be read, not stored.
    const output =
      (cliOptions.output as string | undefined) ??
      (fromStdin || indexMode || single.length > 0 ? STDIO : undefined);
    const toStdout = output === STDIO;
    const quiet =
      cliOptions.quiet === true ||
      (single.length > 0 && toStdout && !cliOptions.json);
    const withTokens = cliOptions['no-tokens'] !== true;

    const inputPath = fromStdin ? 'standard input' : resolve(input);
    const outputFormat = resolveOutputFormat(
      cliOptions.format as string | undefined,
      toStdout ? undefined : output
    );
    const outputPath = toStdout
      ? 'standard output'
      : output !== undefined
        ? resolve(output)
        : getDefaultOutputPath(inputPath, outputFormat);
    const options = buildOptions(cliOptions);

    let inputContent: string;
    if (fromStdin) {
      inputContent = await io.readStdin();
      if (inputContent.trim() === '') {
        throw new Error('No input received on standard input');
      }
    } else {
      inputContent = await readFile(inputPath, 'utf-8').catch(
        (error: NodeJS.ErrnoException) => {
          throw new Error(
            error.code === 'ENOENT'
              ? `Input file not found: ${inputPath}`
              : `Cannot read input file ${inputPath}: ${error.message}`,
            { cause: error }
          );
        }
      );
    }
    const inputFormat = fromStdin
      ? sniffFormat(inputContent)
      : (formatFromPath(inputPath) ?? 'json');

    if (options.validate) {
      // Loaded on demand: the validator pulls in dependencies most runs never need.
      const { validateOpenAPI } = await import('./validator.js');
      await validateOpenAPI(inputContent, inputFormat);
    }

    const emit = async (content: string): Promise<void> => {
      if (toStdout) {
        await io.write(content.endsWith('\n') ? content : `${content}\n`);
        return;
      }
      await writeFile(outputPath, content).catch((error: Error) => {
        throw new Error(
          `Cannot write output file ${outputPath}: ${error.message}`,
          { cause: error }
        );
      });
    };

    if (cliOptions.mcp || indexMode) {
      let spec = parseOpenAPI(inputContent, inputFormat);
      if (isFilterActive(filter)) spec = filterSpec(spec, filter).spec;

      if (cliOptions.mcp) {
        if (!io.mcp) throw new Error('--mcp needs standard input and output');
        // Loaded on demand: only this mode needs the server.
        const { createMcpHandler, serveMcp } = await import('./mcp.js');
        await serveMcp(
          createMcpHandler({ spec, options, format: outputFormat, version }),
          io.mcp.input,
          io.mcp.output
        );
        return EXIT_OK;
      }

      // Deprecated operations are left out when the preset would remove them.
      const operations = listOperations(spec).filter(
        (operation) => !(options.removeDeprecated && operation.deprecated)
      );
      const index = formatIndex(spec, operations);
      await emit(index);
      if (!toStdout && !quiet) {
        const tokens = withTokens
          ? `, ~${count(await countTokens(index))} tokens`
          : '';
        io.out(
          printable(
            `Index: ${outputPath} (${count(operations.length)} operations, ${formatBytes(Buffer.byteLength(index, 'utf-8'))}${tokens})`
          )
        );
      }
      return EXIT_OK;
    }

    const { minifiedContent, stats } = await minifyOpenAPI(
      inputContent,
      inputFormat,
      options,
      outputFormat,
      filter
    );
    await emit(minifiedContent);

    // Nothing reads the estimate when nothing is printed.
    const tokens =
      withTokens && !quiet
        ? await tokenStats(inputContent, minifiedContent)
        : undefined;

    // The report must not end up inside a specification written to stdout.
    const report = toStdout ? io.err : io.out;

    if (cliOptions.json) {
      report(
        JSON.stringify(
          {
            input: fromStdin ? STDIO : inputPath,
            output: toStdout ? STDIO : outputPath,
            format: outputFormat,
            preset: options.preset,
            validated: options.validate,
            ...stats,
            reductionPercentage: Number(stats.reductionPercentage.toFixed(2)),
            ...tokens,
          },
          null,
          2
        )
      );
    } else if (!quiet) {
      const lines = textReport(inputPath, outputPath, options, stats, tokens);
      for (const line of lines) report(printable(line));
    }
    return EXIT_OK;
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
    return EXIT_FAILURE;
  }
}

interface TokenStats {
  originalTokens: number;
  minifiedTokens: number;
  tokenReductionPercentage: number;
  tokenizer: string;
}

async function tokenStats(
  original: string,
  minified: string
): Promise<TokenStats> {
  const originalTokens = await countTokens(original);
  const minifiedTokens = await countTokens(minified);
  return {
    originalTokens,
    minifiedTokens,
    tokenReductionPercentage:
      originalTokens === 0
        ? 0
        : Number(
            (
              ((originalTokens - minifiedTokens) / originalTokens) *
              100
            ).toFixed(2)
          ),
    tokenizer: TOKENIZER,
  };
}

const count = (value: number): string => value.toLocaleString('en-US');

/** Reads a list option: repeated, comma-separated, or both. */
function listValue(cliOptions: CliValues, name: string): string[] {
  const raw = cliOptions[name];
  if (!Array.isArray(raw)) return [];
  return raw
    .flatMap((value) => value.split(','))
    .map((value) => value.trim())
    .filter(Boolean);
}

function textReport(
  inputPath: string,
  outputPath: string,
  options: MinificationOptions,
  stats: MinificationResult,
  tokens: TokenStats | undefined
): string[] {
  const removed = stats.removedElements;
  const row = (label: string, value: number): string =>
    `  ${label.padEnd(24)}${count(value).padStart(8)}`;
  const size = (bytes: number, tokenCount: number | undefined): string =>
    tokenCount === undefined
      ? formatBytes(bytes)
      : `${formatBytes(bytes)}, ~${count(tokenCount)} tokens`;
  const { operations } = stats;

  return [
    `Input:     ${inputPath} (${size(stats.originalSize, tokens?.originalTokens)})`,
    `Output:    ${outputPath} (${size(stats.minifiedSize, tokens?.minifiedTokens)})`,
    `Preset:    ${options.preset}`,
    ...(options.validate ? ['Validated: yes'] : []),
    ...(operations
      ? [
          `Selected:  ${count(operations.kept)} of ${count(operations.total)} operations`,
        ]
      : []),
    tokens
      ? `Reduction: ${stats.reductionPercentage.toFixed(1)}% of bytes, ${tokens.tokenReductionPercentage.toFixed(1)}% of tokens (estimated, ${tokens.tokenizer})`
      : `Reduction: ${stats.reductionPercentage.toFixed(1)}%`,
    '',
    'Removed',
    row('Examples', removed.examples),
    row('Descriptions', removed.descriptions),
    row('Summaries', removed.summaries),
    row('Tag descriptions', removed.tags),
    row('Extensions', removed.extensions),
    row('Deprecated paths', removed.deprecatedPaths),
    row('Deprecated operations', removed.deprecatedOperations),
    row('Unused components', removed.unusedComponents),
    '',
    'Extracted to components',
    row('Schemas', removed.extractedSchemas),
    row('Parameters', removed.extractedParameters),
    row('Responses', removed.extractedResponses),
  ];
}

/** Starts from the preset and applies only the flags the user actually passed. */
function buildOptions(cliOptions: CliValues): MinificationOptions {
  const overrides: Partial<MinificationOptions> = {
    keepDescriptions: cliOptions['keep-descriptions'] as
      MinificationOptions['keepDescriptions'] | undefined,
    validate: cliOptions.validate === true,
  };
  for (const [flag, option] of BOOLEAN_FLAGS) {
    if (cliOptions[flag]) {
      (overrides as Record<string, unknown>)[option] = true;
    } else if (cliOptions[`no-${flag}`]) {
      (overrides as Record<string, unknown>)[option] = false;
    }
  }
  return resolveOptions(
    (cliOptions.preset as Preset | undefined) ?? 'balanced',
    overrides
  );
}

/** Standard input carries no file extension, so the format is read off the content. */
function sniffFormat(content: string): Format {
  return /^[\s\uFEFF]*[{[]/.test(content) ? 'json' : 'yaml';
}

function formatFromPath(filePath: string): Format | undefined {
  const ext = extname(filePath).toLowerCase();
  if (ext === '.yaml' || ext === '.yml') return 'yaml';
  if (ext === '.json') return 'json';
  return undefined;
}

function resolveOutputFormat(
  format: string | undefined,
  outputPath: string | undefined
): Format {
  if (format) return format === 'json' ? 'json' : 'yaml';
  return (outputPath && formatFromPath(outputPath)) || 'json';
}

function getDefaultOutputPath(inputPath: string, format: Format): string {
  const baseName = inputPath.replace(/\.(json|yaml|yml)$/i, '');
  return `${baseName}.minified.${format}`;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(
    sizes.length - 1,
    Math.floor(Math.log(bytes) / Math.log(k))
  );
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}
