# Treblle - API Intelligence Platform

[![Treblle API Intelligence](https://github.com/user-attachments/assets/b268ae9e-7c8a-4ade-95da-b4ac6fce6eea)](https://treblle.com)

[Website](http://treblle.com/) • [Documentation](https://docs.treblle.com/) • [Pricing](https://treblle.com/pricing)


Treblle is an API intelligence platform that helps developers, teams and organizations understand their APIs from a single integration point.

***

## OpenAPI Minifier: OpenAPI specs sized for AI agents

[![Latest Version](https://img.shields.io/npm/v/openapi-minifier)](https://www.npmjs.com/package/openapi-minifier)
[![Total Downloads](https://img.shields.io/npm/dt/openapi-minifier)](https://www.npmjs.com/package/openapi-minifier)
[![MIT Licence](https://img.shields.io/npm/l/openapi-minifier)](LICENSE)

**Give AI agents your API without spending their context window on it.**

OpenAPI specifications are written for documentation tools, not for models. The Jira specification is about 567,000 tokens and the Stripe specification about 1.2 million. That is more than most models can read at once, and expensive on every request when it does fit. Most of it is examples, long descriptions and vendor extensions that a model does not need to make a correct call.

OpenAPI Minifier gives an agent only what it needs, in three ways:

| Approach | What the agent reads | On the Jira sample |
|----------|----------------------|--------------------|
| **Minify** | The whole specification, without the parts a model does not need | ~101,500 tokens, 82% fewer |
| **Select** | Only the operations you choose, by tag, path or operation id | ~1,700 tokens for one tag |
| **Look up on demand** | A short index of every operation, then each operation as it is needed, from the command line or over [MCP](#mcp-server) | ~10,800 tokens for the index, ~700 per operation |

In every case the output keeps what is needed to understand and call the API: paths, operations, parameters, request and response schemas, and security definitions. Every run reports its saving in tokens as well as bytes.

### Which one to use

- **The agent uses most of the API, and the minified specification fits its context:** minify with `--preset max` and put the result in the prompt.
- **The agent works on one area of the API:** select that area with `--include-tags`, `--include-paths` or `--include-operations`.
- **The agent can run shell commands:** let it read `--index` once, then `--operation <id>` for each call it makes.
- **The agent supports the Model Context Protocol:** run `--mcp` and it searches and reads the specification through tools.

Details are in [Working with AI agents](#working-with-ai-agents).

## Requirements

- Node.js 18.3 or later
- An OpenAPI 3.0 or 3.1 specification in JSON or YAML. Swagger 2.0 is not supported.

## Installation

```bash
npm install -g openapi-minifier
```

Or run it without installing:

```bash
npx openapi-minifier input.json
```

## Quick start

```bash
# Writes input.minified.json next to the input, using the balanced preset
openapi-minifier input.json

# Smallest output, intended for AI agents and LLMs
openapi-minifier input.json --preset max

# Choose the output file; its extension selects the format
openapi-minifier input.yaml -o output.yaml

# Read standard input and write standard output
curl -s https://example.com/openapi.json | openapi-minifier - --preset max > minified.json

# Keep only part of the API
openapi-minifier input.json --include-tags "Issue comments"

# List every operation, then print the one you need
openapi-minifier input.json --index
openapi-minifier input.json --operation addComment

# Serve the specification to an agent over the Model Context Protocol
openapi-minifier input.json --mcp
```

The tool prints a short plain-text report:

```
Input:     /work/input.json (2.5 MB, ~567,078 tokens)
Output:    /work/input.minified.json (413.2 KB, ~101,548 tokens)
Preset:    max
Reduction: 83.5% of bytes, 82.1% of tokens (estimated, o200k_base)

Removed
  Examples                     778
  Descriptions               5,800
  Summaries                    474
  Tag descriptions              86
  Extensions                 1,096
  Deprecated paths               4
  Deprecated operations         13
  Unused components             13

Extracted to components
  Schemas                       11
  Parameters                   691
  Responses                    573
```

Token counts are estimates. See [Token counts](#token-counts).

## Working with AI agents

Minifying is often not enough. The Jira sample is still about 100,000 tokens with the `max` preset, and the Stripe sample about 380,000. An agent rarely needs the whole API, so the tool can hand it a part instead. Everything in this section also applies the preset and flags described under [Presets](#presets).

### Select operations

```bash
# Every operation tagged "Issue comments" or "Issues"
openapi-minifier jira.json --include-tags "Issue comments,Issues"

# Every operation below a path
openapi-minifier jira.json --include-paths "/rest/api/3/issue/**"

# Named operations, by operationId or by method and path
openapi-minifier jira.json --include-operations addComment --include-operations "GET /rest/api/3/myself"
```

- Give several values by repeating an option or separating them with commas.
- Values of one option are alternatives. Different options combine: with `--include-tags` and `--include-paths` together, an operation must match both.
- Tags are compared without regard to case. In a path, `*` matches within one segment and `**` matches across segments. Quote paths that contain them.
- A value that matches no operation is an error (exit code `1`), so a typo does not produce an empty file.
- The output keeps only what the selected operations need: unreferenced components, unused security schemes, unused OAuth scopes, unused top-level tags and all webhooks are removed.

On the Jira sample, `--include-tags "Issue comments" --preset max` keeps 6 of 487 operations and writes 6.6 KB, about 1,700 tokens.

### Index of operations

`--index` prints one line per operation, grouped by tag, instead of the specification:

```
# The Jira Cloud platform REST API 1001.0.0-SNAPSHOT: 474 operations
# METHOD path<TAB>operationId<TAB>summary

## Announcement banner
GET /rest/api/3/announcementBanner	getBanner	Get announcement banner configuration
PUT /rest/api/3/announcementBanner	setBanner	Update announcement banner configuration
```

- The index goes to standard output, or to a file with `--output`.
- An operation without a summary shows the first sentence of its description.
- The `--include-*` options apply. Deprecated operations are left out unless the preset keeps them (`--no-remove-deprecated`).

| Sample | Operations | Index size | Index tokens | Full specification, `max` preset |
|--------|------------|------------|--------------|----------------------------------|
| Jira | 474 | 44 KB | ~10,800 | ~101,500 tokens |
| Stripe | 564 | 51 KB | ~12,500 | ~379,400 tokens |
| OpenAPI Sample | 162 | 12 KB | ~2,900 | ~64,000 tokens |

### One operation

`--operation` prints a single operation as a minified, self-contained specification on standard output, with nothing else:

```bash
openapi-minifier jira.json --operation addComment --preset max
```

For the Jira sample that is 2.8 KB, about 700 tokens. An agent with a shell can read the index once and then ask for each operation it is about to call.

The output includes every schema the operation refers to, directly or indirectly. In an API whose schemas link to each other heavily this can be large: one Stripe operation reaches most of its schemas. The MCP server below limits the size of each reply instead.

### MCP server

`--mcp` starts a [Model Context Protocol](https://modelcontextprotocol.io) server on standard input and output. The agent then reads the specification in small pieces instead of loading it into its context.

```json
{
  "mcpServers": {
    "jira-api": {
      "command": "npx",
      "args": ["-y", "openapi-minifier", "/path/to/jira.json", "--mcp", "--preset", "max"]
    }
  }
}
```

| Tool | Returns |
|------|---------|
| `list_operations` | The index of operations, optionally for one `tag` |
| `search_operations` | The operations that best match a keyword `query`, as index lines |
| `get_operation` | One or more `operations` as a minified specification: parameters, request body, responses, schemas, servers and security |
| `get_schema` | Schemas by name, with the schemas they refer to |

- The preset and every minification flag apply to what the server returns. The `--include-*` options limit which operations it offers.
- A reply aims to stay under about 40,000 characters, roughly 10,000 tokens. When an operation's schemas do not fit, those furthest from the operation are left out and named in a note, and the agent reads the ones it needs with `get_schema`. Schemas the operation refers to directly are always included.
- The input must be a file. Standard input is taken by the protocol.
- `--mcp` cannot be combined with `--output`, `--index`, `--json`, `--quiet` or `--operation`.

## Usage

```
openapi-minifier [options] <input>
```

### Input and output

- **Input format** is taken from the file extension: `.yaml` and `.yml` are parsed as YAML, anything else as JSON.
- **Standard input** is read when the input is `-`. Its format is detected from the content: text that starts with `{` or `[` is parsed as JSON, anything else as YAML.
- **Output format** follows `--format`, then the extension of `--output`, and defaults to JSON.
- **Output path** defaults to `<input>.minified.<format>` in the same directory as the input. An existing file at the output path is overwritten.
- **Standard output** receives the specification with `-o -`, and by default when the input is standard input or `--operation` is used. The report then moves to standard error.
- **JSON output** is written without whitespace. See [JSON vs YAML output](#json-vs-yaml-output) for the size difference.
- **`--index`** writes its text to standard output, or to the file given with `--output`. `--format` does not apply to it.
- **`--mcp`** writes no file. Standard input and output carry the protocol.
- **`$ref` values** are never followed outside the document. External files and URLs are left as they are.

### Options

| Option | Description | Default |
|--------|-------------|---------|
| `-o, --output <file>` | Output file path, or `-` for standard output | `<input>.minified.<format>`, or standard output when reading standard input |
| `--preset <preset>` | `max`, `balanced` or `min` | `balanced` |
| `--format <format>` | `json`, `yaml` or `yml` | From the `--output` extension, otherwise `json` |
| `--include-tags <tags>` | Keep only operations that have one of these tags | All operations |
| `--include-paths <paths>` | Keep only operations on these paths. `*` matches within a segment, `**` across segments | All operations |
| `--include-operations <ids>` | Keep only these operations, by `operationId` or `"METHOD /path"` | All operations |
| `--operation <id>` | Print just this operation to standard output. Short for `--include-operations <id> --output - --quiet` | |
| `--index` | Print a one-line-per-operation index instead of the specification | Off |
| `--mcp` | Serve the specification as a Model Context Protocol server on standard input and output | Off |
| `--no-tokens` | Do not estimate token counts | Token counts are reported |
| `--validate` | Validate the input before minifying | Off |
| `--keep-descriptions <mode>` | `all`, `schema-only` or `none` | Set by preset |
| `--keep-examples` | Keep `example` and `examples` values | Set by preset |
| `--keep-summaries` | Keep `summary` fields | Set by preset |
| `--keep-tags` | Keep tag descriptions | Set by preset |
| `--remove-deprecated` | Remove deprecated operations | Set by preset |
| `--extract-common-schemas` | Move repeated inline schemas to `components/schemas` | Set by preset |
| `--extract-common-parameters` | Move repeated parameters to `components/parameters` | Set by preset |
| `--extract-common-responses` | Move repeated responses to `components/responses` | Set by preset |
| `--remove-extensions` | Remove `x-*` specification extensions | Set by preset |
| `--remove-encoding` | Remove `encoding` blocks from media types | Off in every preset |
| `--remove-error-responses` | Remove 4xx and 5xx responses | Off in every preset |
| `-q, --quiet` | Print nothing on success | Off |
| `--json` | Print the result as a single JSON object instead of the text report | Off |
| `-V, --version` | Print the version number | |
| `-h, --help` | Print help | |

Every on/off option also accepts a `--no-` prefix, for example `--no-remove-deprecated`. A flag you pass always wins over the preset. Passing both forms of the same flag is an error.

```bash
# Balanced, but keep examples and deprecated endpoints, and validate first
openapi-minifier input.json \
  --output output.json \
  --preset balanced \
  --keep-examples \
  --no-remove-deprecated \
  --validate

# Maximum reduction, but keep x-* extensions and drop error responses
openapi-minifier input.json --preset max --no-remove-extensions --remove-error-responses
```

### Exit codes

| Code | Meaning |
|------|---------|
| `0` | The output was written, or the `--mcp` server ended because its input closed |
| `1` | The input could not be read, parsed, validated or written |
| `2` | Invalid command-line arguments |

No output file is written when the exit code is not `0`.

### Use in CI/CD

The CLI is non-interactive and safe to run in pipelines:

- The report goes to standard output and errors go to standard error, each error as a single `error: ...` line.
- Use `-` as the input to read standard input and `-o -` to write the specification to standard output. In that case the report, including `--json`, goes to standard error, so standard output holds only the specification.
- Output is plain ASCII text. Color is used only for the error label, only on a terminal, and is disabled by `NO_COLOR`.
- `--quiet` prints nothing on success, so the exit code is the only signal.
- `--json` prints one JSON object to standard output for scripts to read.

```bash
# Fail the job if the specification is invalid, stay silent otherwise
openapi-minifier openapi.yaml --validate --quiet -o dist/openapi.min.json

# Read the result in a script
openapi-minifier openapi.yaml --json -o dist/openapi.min.json | jq .reductionPercentage

# Pipe a specification through without touching the file system
git show main:openapi.yaml | openapi-minifier - --preset max --quiet | gzip > openapi.min.json.gz
```

```json
{
  "input": "/work/openapi.yaml",
  "output": "/work/dist/openapi.min.json",
  "format": "json",
  "preset": "balanced",
  "validated": false,
  "originalSize": 2570764,
  "minifiedSize": 701514,
  "reductionPercentage": 72.71,
  "removedElements": {
    "examples": 778,
    "descriptions": 1458,
    "summaries": 474,
    "tags": 86,
    "extensions": 1096,
    "deprecatedPaths": 4,
    "deprecatedOperations": 13,
    "extractedResponses": 1264,
    "extractedSchemas": 41,
    "extractedParameters": 686,
    "unusedComponents": 13
  },
  "originalTokens": 567078,
  "minifiedTokens": 157905,
  "tokenReductionPercentage": 72.15,
  "tokenizer": "o200k_base"
}
```

Sizes are in bytes. `input` and `output` are `"-"` for standard input and standard output. `--quiet` and `--json` cannot be combined.

The four token fields are left out with `--no-tokens`. When operations are filtered, the object also holds `"operations": { "total": 487, "kept": 6 }`.

## Token counts

The report shows the size of the input and the output in tokens, next to the size in bytes. The two are not the same: compact JSON removes whitespace, which costs few tokens, so the saving in tokens is usually smaller than the saving in bytes. The [results](#results) show both.

- Counts use the `o200k_base` encoding. Every model family has its own tokenizer, so treat the number as an estimate of relative size, not an exact count for your model.
- Counting adds up to about a second on a multi-megabyte specification. `--no-tokens` skips it, and so does `--quiet`.

## Presets

A preset sets every minification option. Use flags to change individual values.

| Setting | `max` | `balanced` | `min` |
|---------|-------|------------|-------|
| `--keep-descriptions` | `none` | `schema-only` | `all` |
| `--keep-examples` | Off | Off | On |
| `--keep-summaries` | Off | Off | On |
| `--keep-tags` | Off | Off | On |
| `--remove-deprecated` | On | On | Off |
| `--extract-common-schemas` | On | On | Off |
| `--extract-common-parameters` | On | On | Off |
| `--extract-common-responses` | On | On | Off |
| `--remove-extensions` | On | On | Off |
| `--remove-encoding` | Off | Off | Off |
| `--remove-error-responses` | Off | Off | Off |
| Schema keyword cleanup | Extended | Basic | None |
| Spec defaults, empty arrays, unused components | Removed | Removed | Kept |
| Reduction on the included samples | 78–87% | 63–74% | 24–50% |

Schema keyword cleanup and the removal of spec defaults, empty arrays and unused components are tied to the preset and have no flag of their own.

- **`max`** is the smallest output. Use it when the reader is an AI agent or LLM.
- **`balanced`** keeps schema and response descriptions, so field meanings survive. This is the default.
- **`min`** changes no content. The reduction comes only from writing compact JSON.

## What gets removed

### Controlled by flags

- **Descriptions** (`--keep-descriptions`)
  - `all` keeps every description unchanged.
  - `schema-only` keeps schema and response descriptions and removes the rest. The kept descriptions are compacted: Markdown and HTML formatting is stripped and whitespace is collapsed.
  - `none` removes all descriptions. Response descriptions are required by the specification, so they are replaced with a short status text such as `Success` or `Not Found`.
- **Examples** (`--keep-examples`): `example` and `examples` on parameters, headers, media types and schemas, and `components/examples`.
- **Summaries** (`--keep-summaries`): `summary` on operations, path items and `info`.
- **Tags** (`--keep-tags`): each entry in the top-level `tags` list is reduced to its `name`. Tags on operations are not affected.
- **Deprecated operations** (`--remove-deprecated`): operations marked `deprecated: true`, and any path left without operations. Unused components are then removed as well. Deprecated parameters and schema properties are kept.
- **Extensions** (`--remove-extensions`): vendor `x-*` fields.
- **Repeated objects** (`--extract-common-*`): identical inline schemas, parameters and responses are replaced by a `$ref` to a single component, but only where that makes the file smaller.
- **Encoding** (`--remove-encoding`): `encoding` blocks on media types.
- **Error responses** (`--remove-error-responses`): 4xx and 5xx responses, on operations that also define a 1xx, 2xx or 3xx response. The `default` response is kept.

### Controlled by the preset

These apply with `max` and `balanced` and are not applied with `min`.

- **Schema keywords**
  - `balanced` removes `format`, `pattern`, `title`, `default`, `readOnly`, `writeOnly` and `deprecated`.
  - `max` also removes `minLength`, `maxLength`, `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf`, `minItems`, `maxItems`, `uniqueItems`, `minProperties`, `maxProperties`, and `additionalProperties` when it is `true` or `false`.
  - `type`, `enum`, `required`, `nullable`, `properties`, `items`, composition keywords (`allOf`, `anyOf`, `oneOf`) and `additionalProperties` schemas are always kept.
- **Spec defaults**: fields set to the value the specification already implies, such as `required: false`, `deprecated: false`, and the default `style` and `explode` of a parameter.
- **Empty values**: empty `parameters`, `tags`, `servers` and `required` arrays, and empty descriptions.
- **Unused components**: schemas, parameters, responses and other components that nothing refers to.

### What is never touched

Only OpenAPI keywords are changed. Schema properties that happen to share a name with a keyword (`title`, `summary`, `format`, and so on) are left alone, and so is data inside `enum`, `default`, `const` and kept examples.

## Validation

`--validate` checks the input before anything is minified:

1. The document is validated against the official OpenAPI 3.0 or 3.1 JSON Schema.
2. Every `$ref` that points inside the document must resolve.

References to other files or URLs are never opened. If validation fails, the tool reports the first errors, exits with code `1` and writes no output.

Without `--validate`, the tool only checks that the document has `openapi`, `info` and `paths` fields.

## Programmatic use

The package also exports its functions, with TypeScript types included.

```ts
import { readFile, writeFile } from 'node:fs/promises';
import { minifyOpenAPI, resolveOptions } from 'openapi-minifier';

const input = await readFile('openapi.json', 'utf-8');

// Start from a preset and override individual options
const options = resolveOptions('max', { keepSummaries: true });

const { minifiedContent, stats } = await minifyOpenAPI(
  input,
  'json', // input format: 'json' | 'yaml'
  options,
  'json' // output format, defaults to the input format
);

await writeFile('openapi.min.json', minifiedContent);
console.log(`${stats.reductionPercentage.toFixed(1)}% smaller`);
```

`stats` holds `originalSize`, `minifiedSize`, `reductionPercentage` and `removedElements`, the same counts the CLI prints.

`minifyOpenAPI` takes an operation filter as a fifth argument, and the functions behind the other features are exported too:

```ts
import {
  countTokens,
  filterSpec,
  formatIndex,
  listOperations,
  minifyOpenAPI,
  parseOpenAPI,
  resolveOptions,
} from 'openapi-minifier';

// Minify only the operations with a tag
const { minifiedContent } = await minifyOpenAPI(
  input,
  'json',
  resolveOptions('max'),
  'json',
  { tags: ['Issue comments'] } // also: paths, operations
);

// Estimated tokens (o200k_base)
const tokens = await countTokens(minifiedContent);

// A text index of every operation
const spec = parseOpenAPI(input, 'json');
const index = formatIndex(spec, listOperations(spec));

// The same selection on a parsed document. The result shares nodes with `spec`.
const { spec: comments } = filterSpec(spec, { tags: ['Issue comments'] });
```

`createMcpHandler` and `serveMcp` run the MCP server from your own process.

## Results

Measured on the three specifications in the [`samples`](samples) directory, with JSON output.

### Jira API (`samples/jira.json`, 2.5 MB)

| Preset | Output size | Reduction | Examples removed | Descriptions removed | Summaries removed | Extensions removed | Deprecated paths removed | Objects extracted |
|--------|-------------|-----------|------------------|----------------------|-------------------|--------------------|--------------------------|-------------------|
| `max` | 413 KB | 83.5% | 778 | 5,800 | 474 | 1,096 | 4 | 1,275 |
| `balanced` | 685 KB | 72.7% | 778 | 1,458 | 474 | 1,096 | 4 | 1,991 |
| `min` | 1.7 MB | 31.6% | 0 | 0 | 0 | 0 | 0 | 0 |

### Stripe API (`samples/stripe.json`, 6.7 MB)

| Preset | Output size | Reduction | Examples removed | Descriptions removed | Summaries removed | Extensions removed | Deprecated paths removed | Objects extracted |
|--------|-------------|-----------|------------------|----------------------|-------------------|--------------------|--------------------------|-------------------|
| `max` | 1.5 MB | 77.6% | 0 | 10,907 | 540 | 2,221 | 2 | 2,263 |
| `balanced` | 2.5 MB | 62.8% | 0 | 1,494 | 540 | 2,221 | 2 | 2,798 |
| `min` | 3.3 MB | 50.0% | 0 | 0 | 0 | 0 | 0 | 0 |

### OpenAPI Sample (`samples/openapi.yml`, 1.9 MB)

| Preset | Output size | Reduction | Examples removed | Descriptions removed | Summaries removed | Extensions removed | Deprecated paths removed | Objects extracted |
|--------|-------------|-----------|------------------|----------------------|-------------------|--------------------|--------------------------|-------------------|
| `max` | 261 KB | 86.7% | 174 | 3,795 | 162 | 945 | 0 | 405 |
| `balanced` | 508 KB | 74.0% | 174 | 527 | 162 | 945 | 0 | 384 |
| `min` | 1.4 MB | 24.0% | 0 | 0 | 0 | 0 | 0 | 0 |

### Tokens

The same runs, counted in tokens (`o200k_base`, estimated):

| Sample | Input tokens | `max` | `balanced` | `min` |
|--------|--------------|-------|------------|-------|
| Jira | 567,078 | 101,548 (82.1% fewer) | 157,905 (72.2%) | 422,322 (25.5%) |
| Stripe | 1,206,090 | 379,389 (68.5%) | 587,648 (51.3%) | 795,761 (34.0%) |
| OpenAPI Sample | 403,369 | 64,013 (84.1%) | 114,663 (71.6%) | 391,046 (3.1%) |

The saving in tokens is close to the saving in bytes when content is removed, and much smaller when only whitespace is. That is why `min` saves 24% of the bytes of the OpenAPI Sample but 3% of its tokens.

The `min` rows show what compact JSON saves on its own. For the OpenAPI Sample, which is a YAML file, that includes the conversion from YAML to JSON.

### Where the reduction comes from

Measured with the `max` preset on the same three samples. Each row shows how much larger the output gets when that single step is switched off and everything else stays on. The steps overlap, so the rows do not add up to the total.

| Step switched off | Jira (413 KB) | Stripe (1.5 MB) | OpenAPI Sample (261 KB) |
|-------------------|---------------|-----------------|-------------------------|
| Descriptions (`--keep-descriptions all`) | +623 KB | +1,172 KB | +298 KB |
| Examples (`--keep-examples`) | +234 KB | 0 | +4 KB |
| Extensions (`--no-remove-extensions`) | +129 KB | +101 KB | +735 KB |
| Component extraction (all three `--no-extract-common-*`) | +34 KB | +133 KB | +9 KB |
| Summaries (`--keep-summaries`) | +17 KB | +19 KB | +5 KB |
| Deprecated endpoints (`--no-remove-deprecated`) | +7 KB | +4 KB | 0 |

What this shows:

- **Descriptions are the largest saving on Jira and Stripe**, which is why `max` (no descriptions) is so much smaller than `balanced` (schema descriptions kept).
- **Extensions vary the most between APIs.** They account for 735 KB of the OpenAPI Sample, more than the other steps combined, and about 100–130 KB on the other two.
- **Extraction pays off most where schemas are inlined.** It saves 133 KB on Stripe and 9 KB on the OpenAPI Sample.

The two opt-in flags, added on top of `max`:

| Flag | Jira | Stripe | OpenAPI Sample |
|------|------|--------|----------------|
| `--remove-error-responses` | −56 KB (358 KB, 85.8%) | 0 | −1 KB |
| `--remove-encoding` | 0 | −65 KB | 0 |

Stripe describes its errors with a `default` response, which `--remove-error-responses` keeps, so the flag has no effect there.

### JSON vs YAML output

JSON output is written without whitespace. YAML needs indentation for every nested level, so it is larger. With the `max` preset:

| Sample | JSON | YAML | YAML is larger by | JSON tokens | YAML tokens | More tokens in YAML |
|--------|------|------|-------------------|-------------|-------------|---------------------|
| Jira | 413 KB | 546 KB | 32% | 101,548 | 122,141 | 20% |
| Stripe | 1.5 MB | 2.8 MB | 84% | 379,389 | 463,126 | 22% |
| OpenAPI Sample | 261 KB | 373 KB | 43% | 64,013 | 79,968 | 25% |

The gap is smaller in tokens than in bytes, because indentation costs few tokens. Use the default JSON output when size matters.

## Development

```bash
npm install
npm run build      # compile to dist/
npm test           # run the test suite
npm run lint
npm run typecheck
```

## Support

If you have problems of any kind feel free to reach out via <https://treblle.com> or email support@treblle.com and we'll do our best to help you out.

## License

Copyright 2025, Treblle Inc. Licensed under the MIT license:
http://www.opensource.org/licenses/mit-license.php
