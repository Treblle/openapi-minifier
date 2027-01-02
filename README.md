# Treblle - Runtime Intelligence Platform

[Website](http://treblle.com/) • [Documentation](https://docs.treblle.com/) • [Pricing](https://treblle.com/pricing)

Discover, Govern, and Secure APIs, Agents, and AI Across Any Cloud, Gateway or Technology.

---

## OpenAPI Minifier: OpenAPI specs for AI agents

[![Latest Version](https://img.shields.io/npm/v/openapi-minifier)](https://www.npmjs.com/package/openapi-minifier)
[![Total Downloads](https://img.shields.io/npm/dt/openapi-minifier)](https://www.npmjs.com/package/openapi-minifier)
[![MIT Licence](https://img.shields.io/npm/l/openapi-minifier)](LICENSE)

**Give AI agents your API without spending their context window on it.**

OpenAPI specifications are written for documentation tools, not for models. The Jira specification is about 567,000 tokens and the Stripe specification about 1.2 million. That is more than most models can read at once, and expensive on every request when it does fit. Much of it is examples, vendor extensions, repeated objects and formatting that a model does not need to make a correct call.

OpenAPI Minifier gives an agent only what it needs, in three ways:

| Approach | What the agent reads | On the Jira sample |
|----------|----------------------|--------------------|
| **Minify** | The whole specification, without the parts a model does not need | ~216,100 tokens, 62% fewer |
| **Select** | Only the operations you choose, by tag, path or operation id | ~3,600 tokens for one tag |
| **Look up on demand** | A short index of every operation, then each operation as it is needed, from the command line or over [MCP](#mcp-server) | ~10,800 tokens for the index, ~1,600 per operation on average |

In every case the output keeps what is needed to understand and call the API: paths, operations, parameters, request and response schemas, descriptions and security definitions. Every run reports its saving in tokens as well as bytes.

It runs entirely on your machine: no network requests, no telemetry, no account and no API key. See [Security and privacy](#security-and-privacy).

### What it saves in money

A model is billed for every token it reads, and an agent sends its whole context again on every request. One agent task of 30 requests against the Jira API, with **Claude Opus 5.5** at $4 per million input tokens and no prompt caching, costs this much for the specification alone:

| What the agent reads | Tokens per request | Cost of one task |
|----------------------|--------------------|------------------|
| The original specification | 567,078 | $68.05 |
| `min` preset | 422,322 | $50.68 |
| `balanced` preset | 219,166 | $26.30 |
| `max` preset | 216,087 | $25.93 |
| Look up on demand | 15,674 | **$1.88** |

"Look up on demand" means the agent never loads the specification. It reads the index once and then fetches only the operations it is about to call. The figures for the other samples, for prompt caching and for other models are in [What it costs](#what-it-costs).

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
npx openapi-minifier@2.1.0 input.json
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
Output:    /work/input.minified.json (966.3 KB, ~216,087 tokens)
Preset:    max
Reduction: 61.5% of bytes, 61.9% of tokens (estimated, o200k_base)

Removed
  Examples                     778
  Descriptions                   0
  Summaries                    474
  Tag descriptions              86
  Extensions                 1,096
  Deprecated paths               4
  Deprecated operations         13
  Unused components             13

Extracted to components
  Schemas                       11
  Parameters                   582
  Responses                  1,264
```

## Working with AI agents

Minifying is often not enough. The Jira sample is still about 216,000 tokens with the `max` preset, and the Stripe sample about 583,000. An agent rarely needs the whole API, so the tool can hand it a part instead. Everything in this section also applies the preset and flags described under [Presets](#presets).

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

On the Jira sample, `--include-tags "Issue comments" --preset max` keeps 6 of 487 operations and writes 16 KB, about 3,600 tokens.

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
| Jira | 474 | 44 KB | ~10,800 | ~216,100 tokens |
| Stripe | 564 | 51 KB | ~12,500 | ~583,200 tokens |
| OpenAPI Sample | 162 | 12 KB | ~2,900 | ~120,500 tokens |

### One operation

`--operation` prints a single operation as a minified, self-contained specification on standard output, with nothing else:

```bash
openapi-minifier jira.json --operation addComment --preset max
```

For the Jira sample that is 7.7 KB, about 1,700 tokens. An agent with a shell can read the index once and then ask for each operation it is about to call.

The output includes every schema the operation refers to, directly or indirectly. In an API whose schemas link to each other heavily this can be large: one Stripe operation reaches most of its schemas. The MCP server below limits the size of each reply instead.

### MCP server

`--mcp` starts a [Model Context Protocol](https://modelcontextprotocol.io) server on standard input and output. The agent then reads the specification in small pieces instead of loading it into its context.

```json
{
  "mcpServers": {
    "jira-api": {
      "command": "npx",
      "args": ["-y", "openapi-minifier@2.1.0", "/path/to/jira.json", "--mcp", "--preset", "max"]
    }
  }
}
```

| Tool | Returns |
|------|---------|
| `list_operations` | The index of operations, optionally for one `tag` |
| `search_operations` | The operations that best match a keyword `query`, as index lines. `limit` sets the maximum number of results |
| `get_operation` | One or more `operations` as a minified specification: parameters, request body, responses, schemas, servers and security |
| `get_schema` | Schemas by name, with the schemas they refer to |

- The preset and every minification flag apply to what the server returns. The `--include-*` options limit which operations it offers.
- A `get_operation` or `get_schema` reply aims to stay under about 40,000 characters, roughly 10,000 tokens. When an operation's schemas do not fit, those furthest from the operation are left out and named in a note, and the agent reads the ones it needs with `get_schema`. Schemas the operation refers to directly are always included.
- `list_operations` without a `tag` returns the whole index, which is not limited: about 45,000 characters for the Jira sample and 53,000 for Stripe. On a large API, `search_operations` is the smaller first step. It returns up to 20 matches, or up to 100 with `limit`.
- The input must be a file. Standard input is taken by the protocol.
- `--mcp` cannot be combined with `--output`, `--index`, `--json`, `--quiet` or `--operation`.

## Security and privacy

OpenAPI Minifier is a local file transformation. It reads one specification, writes one result and does nothing else, so your specification never leaves the machine it runs on.

| Question | Answer |
|----------|--------|
| Does it make network requests? | No. There is no networking code in the tool or in its dependencies. It works on a machine with no network access. |
| Does it send telemetry, analytics or crash reports? | No. |
| Does it check for updates? | No. |
| Does it need an account, API key or licence key? | No. It does not connect to Treblle or to any other service. |
| Does it call an AI model? | No. Minification is deterministic, and token counts come from a tokenizer table shipped inside the package. |
| Does it follow `$ref`s to other files or URLs? | No. References that point outside the document are left as they are and never opened, with or without `--validate`. |
| Which files does it read and write? | It reads the input file and writes the output file. It has no configuration file, no cache and no temporary files. With `-` and standard output it writes nothing to disk. |
| Which environment variables does it read? | Only `NO_COLOR`, `FORCE_COLOR` and `TERM`, to decide whether to colour the report. |
| Does it run other programs? | No. It starts no child processes and evaluates no code from the specification. |

### The MCP server

- `--mcp` speaks over standard input and output only. It opens no port and listens on no network interface.
- Its four tools are read-only. They return parts of the specification you started it with and cannot read other files, write files or run commands.
- The specification is loaded once at start-up and kept in memory.
- What the server returns is text from your specification, including its descriptions, and the agent reads it. Serve specifications you trust, as you would with any content placed in a model's context.

### Untrusted specifications

The parser treats the input as data:

- YAML is loaded with the JSON schema only, so custom tags cannot create objects or run code.
- YAML whose aliases expand exponentially (a "billion laughs" document) is rejected.
- A `__proto__` key is kept as an ordinary property and cannot change object prototypes.
- Description compaction and component naming run in linear time on hostile input.

These cases are covered by `test/security.test.ts`.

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
| `--keep-descriptions <mode>` | `all`, `compact`, `schema-only` or `none` | Set by preset |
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
  "minifiedSize": 1005787,
  "reductionPercentage": 60.88,
  "removedElements": {
    "examples": 778,
    "descriptions": 0,
    "summaries": 474,
    "tags": 86,
    "extensions": 1096,
    "deprecatedPaths": 4,
    "deprecatedOperations": 13,
    "extractedResponses": 1264,
    "extractedSchemas": 41,
    "extractedParameters": 581,
    "unusedComponents": 13
  },
  "originalTokens": 567078,
  "minifiedTokens": 219166,
  "tokenReductionPercentage": 61.35,
  "tokenizer": "o200k_base"
}
```

Sizes are in bytes. `input` and `output` are `"-"` for standard input and standard output. `--quiet` and `--json` cannot be combined.

The four token fields are left out with `--no-tokens`. When operations are filtered, the object also holds `"operations": { "total": 487, "kept": 6 }`.

## What it costs

The tables below turn the token counts of the three samples into money. They cover only the cost of the specification in the agent's context. The code the agent reads and the text it writes cost the same whichever way the specification is supplied, so they are left out.

### How the figures are calculated

- **Model:** Claude Opus 5.5 at Anthropic's list prices in December 2026: $4.00 per million input tokens, $0.20 per million tokens read from the prompt cache, and 1.25 times the input price for tokens written to it. [Other models](#other-models) are below.
- **One task:** 30 requests to the model. An agent sends its whole context on every request, so the specification is paid for 30 times.
- **Original, `min`, `balanced`, `max`:** the whole specification is in the prompt, as the original file or as the output of that preset. The token counts are those in [Tokens](#tokens).
- **Look up on demand:** the specification is not in the prompt. The agent reads the index (`--index`, or `list_operations` over [MCP](#mcp-server)) and then fetches three operations with `get_operation` and the `max` preset. An operation is counted at the average size of a `get_operation` reply, measured on every operation of each sample: 1,626 tokens for Jira, 3,200 for Stripe and 1,889 for the OpenAPI Sample. Replies stay under a size limit, so on Stripe an agent may also need `get_schema` for the schemas that were left out. That is not counted.
- **Whole API:** one task for every operation in the index, as when an agent implements or integrates an API one endpoint at a time: 474 tasks for Jira, 564 for Stripe and 162 for the OpenAPI Sample.
- **Tokens are estimates.** They are counted with `o200k_base`. Each model family has its own tokenizer, so the real bill differs by some percent. The ratios between the columns hold.

Without caching, one task costs `tokens × 30 × input price`. With caching, the first request writes the specification to the cache and the other 29 read it: `tokens × 1.25 × input price + tokens × 29 × cache read price`.

### One task

Without prompt caching:

| Sample | Original | `min` | `balanced` | `max` | Look up on demand |
|--------|----------|-------|------------|-------|-------------------|
| Jira | $68.05 | $50.68 | $26.30 | $25.93 | $1.88 |
| Stripe | Does not fit | $95.49 | $73.70 | $69.98 | $2.65 |
| OpenAPI Sample | $48.40 | $46.93 | $14.62 | $14.46 | $1.02 |

With prompt caching:

| Sample | Original | `min` | `balanced` | `max` | Look up on demand |
|--------|----------|-------|------------|-------|-------------------|
| Jira | $6.12 | $4.56 | $2.37 | $2.33 | $0.17 |
| Stripe | Does not fit | $8.59 | $6.63 | $6.30 | $0.24 |
| OpenAPI Sample | $4.36 | $4.22 | $1.32 | $1.30 | $0.09 |

The original Stripe specification is about 1.2 million tokens, more than the 1 million token context window of the model, so it cannot be sent at all.

The cached figures assume that the requests of a task follow each other within the cache lifetime of 5 minutes. After a longer pause the specification is written to the cache again.

### Whole API

One task for every operation. Without prompt caching:

| Sample | Tasks | Original | `min` | `balanced` | `max` | Look up on demand |
|--------|-------|----------|-------|------------|-------|-------------------|
| Jira | 474 | $32,255 | $24,022 | $12,466 | $12,291 | $892 |
| Stripe | 564 | Does not fit | $53,857 | $41,565 | $39,468 | $1,496 |
| OpenAPI Sample | 162 | $7,841 | $7,602 | $2,369 | $2,343 | $166 |

With prompt caching:

| Sample | Tasks | Original | `min` | `balanced` | `max` | Look up on demand |
|--------|-------|----------|-------|------------|-------|-------------------|
| Jira | 474 | $2,903 | $2,162 | $1,122 | $1,106 | $80 |
| Stripe | 564 | Does not fit | $4,847 | $3,741 | $3,552 | $135 |
| OpenAPI Sample | 162 | $706 | $684 | $213 | $211 | $15 |

What this shows:

- **`max` costs 52–70% less than the original specification**, the same as its saving in tokens.
- **Looking up on demand costs 97–98% less than the original**, because the agent pays for three operations instead of several hundred.
- **`min` saves little.** It only removes whitespace, which costs few tokens.
- **Prompt caching and minifying multiply.** Caching alone cuts the Jira bill by about 90%. Caching and looking up on demand together cut it from $32,255 to $80.

### Other models

One task on the Jira sample, without caching and with caching:

| Model | Input price per million tokens | Cache read price | Original | `max` | Look up on demand |
|-------|--------------------------------|------------------|----------|-------|-------------------|
| Claude Fable 5.2 | $8.00 | $0.20 | $136.10 / $8.96 | $51.86 / $3.41 | $3.76 / $0.25 |
| Claude Opus 5.5 | $4.00 | $0.20 | $68.05 / $6.12 | $25.93 / $2.33 | $1.88 / $0.17 |
| Claude Sonnet 5.5 | $2.00 | $0.10 | $34.02 / $3.06 | $12.97 / $1.17 | $0.94 / $0.08 |

For any other model, from any provider, multiply the uncached figures by its input price divided by $4.00. Prices change, so check the provider's current price list.

## Presets

A preset sets every minification option. Use flags to change individual values.

| Setting | `max` | `balanced` | `min` |
|---------|-------|------------|-------|
| `--keep-descriptions` | `compact` | `compact` | `all` |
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
| Reduction on the included samples | 62–73% | 61–72% | 24–50% |

Schema keyword cleanup and the removal of spec defaults, empty arrays and unused components are tied to the preset and have no flag of their own.

- **`max`** is the smallest output. Use it when the reader is an AI agent or LLM.
- **`balanced`** is the default. It also keeps limits such as `minLength` and `maximum`, which `max` removes.
- **`min`** changes no content. The reduction comes only from writing compact JSON.

### Why descriptions are kept

Descriptions often hold rules that appear nowhere else in a specification: that an amount is in cents, which code means what, how a date is written. No preset removes them. `max` and `balanced` only strip their formatting.

We tested this with a fictional API that no model has seen ([`samples/tarnholt-claims.json`](samples/tarnholt-claims.json)). AI agents wrote the request for 24 tasks, twice for each setup, and both runs scored the same:

| What the agent read | Tokens | Correct requests |
|---------------------|--------|------------------|
| No documentation | 0 | 4 of 24 |
| The original specification | 36,856 | 24 of 24 |
| `max` | 11,684 | 24 of 24 |
| `max` in version 2.0.2, which removed descriptions | 7,442 | 11 of 24 |

16 of the 24 tasks were written to depend on a description, so the last row shows what can go wrong and is not a typical error rate. The test used one model family.

Use `--keep-descriptions none` only when names and types explain the API on their own, or when the model already knows it. It makes the output much smaller: about 104,500 tokens for the Jira sample.

## What gets removed

### Controlled by flags

- **Descriptions** (`--keep-descriptions`)
  - `all` keeps every description unchanged.
  - `compact` keeps every description but strips Markdown and HTML formatting, including the addresses of links, and collapses whitespace. This is what `max` and `balanced` use.
  - `schema-only` keeps schema and response descriptions, compacted in the same way, and removes the rest, including those of parameters and operations.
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
  - `balanced` removes `pattern`, `title`, `default`, `readOnly`, `writeOnly` and `deprecated`.
  - `max` also removes `minLength`, `maxLength`, `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf`, `minItems`, `maxItems`, `uniqueItems`, `minProperties`, `maxProperties`, and `additionalProperties` when it is `true` or `false`.
  - `type`, `format`, `enum`, `required`, `nullable`, `properties`, `items`, composition keywords (`allOf`, `anyOf`, `oneOf`) and `additionalProperties` schemas are always kept.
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

Measured on the three public APIs in the [`samples`](samples) directory, with JSON output.

### Jira API (`samples/jira.json`, 2.5 MB)

| Preset | Output size | Reduction | Examples removed | Descriptions removed | Summaries removed | Extensions removed | Deprecated paths removed | Objects extracted |
|--------|-------------|-----------|------------------|----------------------|-------------------|--------------------|--------------------------|-------------------|
| `max` | 966 KB | 61.5% | 778 | 0 | 474 | 1,096 | 4 | 1,880 |
| `balanced` | 982 KB | 60.9% | 778 | 0 | 474 | 1,096 | 4 | 1,886 |
| `min` | 1.7 MB | 31.6% | 0 | 0 | 0 | 0 | 0 | 0 |

### Stripe API (`samples/stripe.json`, 6.7 MB)

| Preset | Output size | Reduction | Examples removed | Descriptions removed | Summaries removed | Extensions removed | Deprecated paths removed | Objects extracted |
|--------|-------------|-----------|------------------|----------------------|-------------------|--------------------|--------------------------|-------------------|
| `max` | 2.5 MB | 62.1% | 0 | 0 | 540 | 2,221 | 2 | 2,185 |
| `balanced` | 2.6 MB | 60.8% | 0 | 0 | 540 | 2,221 | 2 | 2,725 |
| `min` | 3.3 MB | 50.0% | 0 | 0 | 0 | 0 | 0 | 0 |

### OpenAPI Sample (`samples/openapi.yml`, 1.9 MB)

| Preset | Output size | Reduction | Examples removed | Descriptions removed | Summaries removed | Extensions removed | Deprecated paths removed | Objects extracted |
|--------|-------------|-----------|------------------|----------------------|-------------------|--------------------|--------------------------|-------------------|
| `max` | 537 KB | 72.5% | 174 | 0 | 162 | 945 | 0 | 301 |
| `balanced` | 542 KB | 72.3% | 174 | 0 | 162 | 945 | 0 | 301 |
| `min` | 1.4 MB | 24.0% | 0 | 0 | 0 | 0 | 0 | 0 |

### Tokens

The same runs, counted in tokens (`o200k_base`, estimated):

| Sample | Input tokens | `max` | `balanced` | `min` |
|--------|--------------|-------|------------|-------|
| Jira | 567,078 | 216,087 (61.9% fewer) | 219,166 (61.4%) | 422,322 (25.5%) |
| Stripe | 1,206,090 | 583,152 (51.6%) | 614,137 (49.1%) | 795,761 (34.0%) |
| OpenAPI Sample | 403,369 | 120,536 (70.1%) | 121,847 (69.8%) | 391,046 (3.1%) |

The saving in tokens is close to the saving in bytes when content is removed, and much smaller when only whitespace is. That is why `min` saves 24% of the bytes of the OpenAPI Sample but 3% of its tokens.

The `min` rows show what compact JSON saves on its own. For the OpenAPI Sample, which is a YAML file, that includes the conversion from YAML to JSON.

### Where the reduction comes from

Measured with the `max` preset on the same three samples. Each row shows how much larger the output gets when that single step is switched off and everything else stays on. The steps overlap, so the rows do not add up to the total.

| Step switched off | Jira (966 KB) | Stripe (2.5 MB) | OpenAPI Sample (537 KB) |
|-------------------|---------------|-----------------|-------------------------|
| Extensions (`--no-remove-extensions`) | +129 KB | +101 KB | +735 KB |
| Examples (`--keep-examples`) | +241 KB | 0 | +4 KB |
| Component extraction (all three `--no-extract-common-*`) | +106 KB | +262 KB | +26 KB |
| Description formatting (`--keep-descriptions all`) | +81 KB | +124 KB | +22 KB |
| Summaries (`--keep-summaries`) | +17 KB | +19 KB | +5 KB |
| Deprecated endpoints (`--no-remove-deprecated`) | +16 KB | +7 KB | 0 |

What this shows:

- **Extensions vary the most between APIs.** They account for 735 KB of the OpenAPI Sample, more than the other steps combined, and about 100–130 KB on the other two.
- **Extraction pays off most where schemas are inlined.** It saves 262 KB on Stripe and 26 KB on the OpenAPI Sample.
- **Stripping the formatting of descriptions saves 22–124 KB** without removing their text. Only link addresses are lost.

These options are off in every preset. Added on top of `max`, they change the output by:

| Flag | Jira | Stripe | OpenAPI Sample |
|------|------|--------|----------------|
| `--keep-descriptions none` | −543 KB | −1,048 KB | −276 KB |
| `--keep-descriptions schema-only` | −287 KB | −120 KB | −33 KB |
| `--remove-error-responses` | −108 KB | 0 | −2 KB |
| `--remove-encoding` | 0 | −65 KB | 0 |

Stripe describes its errors with a `default` response, which `--remove-error-responses` keeps, so the flag has no effect there. Removing descriptions saves the most and can also remove rules an agent needs: see [Why descriptions are kept](#why-descriptions-are-kept).

### JSON vs YAML output

JSON output is written without whitespace. YAML needs indentation for every nested level, so it is larger. With the `max` preset:

| Sample | JSON | YAML | YAML is larger by | JSON tokens | YAML tokens | More tokens in YAML |
|--------|------|------|-------------------|-------------|-------------|---------------------|
| Jira | 966 KB | 1.1 MB | 17% | 216,087 | 242,834 | 12% |
| Stripe | 2.5 MB | 3.9 MB | 53% | 583,152 | 675,749 | 16% |
| OpenAPI Sample | 537 KB | 674 KB | 26% | 120,536 | 138,684 | 15% |

The gap is smaller in tokens than in bytes, because indentation costs few tokens. Use the default JSON output when size matters.

## License

Copyright 2026, Treblle Inc. Licensed under the MIT license:
http://www.opensource.org/licenses/mit-license.php