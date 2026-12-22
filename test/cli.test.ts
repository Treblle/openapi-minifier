import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { PassThrough } from 'stream';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXIT_FAILURE, EXIT_OK, EXIT_USAGE, run } from '../src/run.js';
import { baseSpec, operation } from './helpers.js';

interface Result {
  code: number;
  stdout: string;
  stderr: string;
}

async function cliWithStdin(stdin: string, ...argv: string[]): Promise<Result> {
  let stdout = '';
  let stderr = '';
  const code = await run(argv, {
    out: (line) => (stdout += `${line}\n`),
    err: (line) => (stderr += `${line}\n`),
    write: (text) => void (stdout += text),
    readStdin: async () => stdin,
  });
  return { code, stdout: stdout.trimEnd(), stderr: stderr.trimEnd() };
}

const cli = (...argv: string[]): Promise<Result> => cliWithStdin('', ...argv);

describe('cli', () => {
  let dir: string;
  let input: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'openapi-minifier-'));
    input = join(dir, 'api.json');
    const spec = baseSpec({
      paths: { '/pets': { get: operation({ summary: 'List pets' }) } },
    });
    await writeFile(input, JSON.stringify(spec, null, 2));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('writes the output and prints a plain-text report', async () => {
    const { code, stdout, stderr } = await cli(input);
    expect(code).toBe(EXIT_OK);
    expect(stderr).toBe('');
    expect(stdout).toContain(`Output:    ${join(dir, 'api.minified.json')}`);
    expect(stdout).toMatch(/Summaries\s+1$/m);
    // ASCII only: no colour codes, emoji or box drawing in logs.
    expect(stdout).toMatch(/^[\x20-\x7e\n]*$/);

    const written = JSON.parse(
      await readFile(join(dir, 'api.minified.json'), 'utf-8')
    );
    expect(written.paths['/pets'].get.summary).toBeUndefined();
  });

  it('prints nothing with --quiet', async () => {
    const { code, stdout, stderr } = await cli(input, '--quiet');
    expect(code).toBe(EXIT_OK);
    expect(stdout).toBe('');
    expect(stderr).toBe('');
  });

  it('prints a single JSON object with --json', async () => {
    const output = join(dir, 'out.yaml');
    const { code, stdout } = await cli(input, '--json', '-o', output);
    expect(code).toBe(EXIT_OK);
    const report = JSON.parse(stdout);
    expect(report).toMatchObject({
      input,
      output,
      format: 'yaml',
      preset: 'balanced',
      validated: false,
    });
    expect(report.originalSize).toBeGreaterThan(report.minifiedSize);
    expect(report.removedElements.summaries).toBe(1);
  });

  it('exits 2 on invalid arguments', async () => {
    for (const argv of [
      [],
      [input, '--bogus'],
      [input, '--preset', 'tiny'],
      [input, '--quiet', '--json'],
    ]) {
      const { code, stdout, stderr } = await cli(...argv);
      expect(code).toBe(EXIT_USAGE);
      expect(stdout).toBe('');
      expect(stderr).toMatch(/^error: /);
    }
  });

  it('exits 1 and writes nothing when the input is unusable', async () => {
    const missing = await cli(join(dir, 'missing.json'), '--json');
    expect(missing.code).toBe(EXIT_FAILURE);
    expect(missing.stdout).toBe('');
    expect(missing.stderr).toMatch(/^error: /);

    const broken = join(dir, 'broken.json');
    await writeFile(broken, JSON.stringify({ openapi: '3.0.3', info: {} }));
    const invalid = await cli(broken, '--validate');
    expect(invalid.code).toBe(EXIT_FAILURE);
    await expect(readFile(join(dir, 'broken.minified.json'))).rejects.toThrow();
  });

  it('prints help and version to standard output', async () => {
    const help = await cli('--help');
    expect(help.code).toBe(EXIT_OK);
    expect(help.stdout).toContain('Usage: openapi-minifier');
    const version = await cli('--version');
    expect(version.stdout).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('pipes standard input to standard output', async () => {
    const source = await readFile(input, 'utf-8');
    const { code, stdout, stderr } = await cliWithStdin(source, '-');
    expect(code).toBe(EXIT_OK);
    expect(JSON.parse(stdout).paths['/pets'].get.summary).toBeUndefined();
    // The report moves to standard error so it cannot corrupt the output.
    expect(stderr).toContain('Input:     standard input');
    expect(stderr).toContain('Output:    standard output');
  });

  it('detects YAML on standard input', async () => {
    const yaml = 'openapi: 3.0.3\ninfo: {title: T, version: "1"}\npaths: {}\n';
    const { code, stdout, stderr } = await cliWithStdin(
      yaml,
      '-',
      '--format',
      'yaml',
      '--quiet'
    );
    expect(code).toBe(EXIT_OK);
    expect(stdout).toContain('openapi: 3.0.3');
    expect(stderr).toBe('');
  });

  it('writes a file to standard output with -o - and reports JSON on stderr', async () => {
    const { code, stdout, stderr } = await cli(input, '-o', '-', '--json');
    expect(code).toBe(EXIT_OK);
    expect(JSON.parse(stdout).openapi).toBe('3.0.3');
    expect(JSON.parse(stderr)).toMatchObject({ input, output: '-' });
  });

  it('writes standard input to a file when --output is given', async () => {
    const output = join(dir, 'from-stdin.json');
    const source = await readFile(input, 'utf-8');
    const { code, stdout } = await cliWithStdin(
      source,
      '-',
      '-o',
      output,
      '-q'
    );
    expect(code).toBe(EXIT_OK);
    expect(stdout).toBe('');
    expect(JSON.parse(await readFile(output, 'utf-8')).openapi).toBe('3.0.3');
  });

  it('fails on empty standard input', async () => {
    const { code, stdout, stderr } = await cliWithStdin('', '-');
    expect(code).toBe(EXIT_FAILURE);
    expect(stdout).toBe('');
    expect(stderr).toMatch(/^error: No input received/);
  });

  describe('tokens, filters, index and MCP', () => {
    let api: string;

    beforeEach(async () => {
      api = join(dir, 'shop.json');
      const spec = baseSpec({
        info: { title: 'Shop', version: '1' },
        paths: {
          '/pets': {
            get: operation({
              operationId: 'listPets',
              summary: 'List pets',
              tags: ['pets'],
            }),
            post: operation({ operationId: 'createPet', tags: ['pets'] }),
          },
          '/orders': {
            get: operation({ operationId: 'listOrders', tags: ['orders'] }),
          },
        },
      });
      await writeFile(api, JSON.stringify(spec, null, 2));
    });

    it('reports estimated token counts', async () => {
      const text = await cli(api);
      expect(text.stdout).toMatch(/^Input: .*, ~\d+ tokens\)$/m);
      expect(text.stdout).toMatch(
        /^Reduction: [\d.]+% of bytes, [\d.]+% of tokens \(estimated, o200k_base\)$/m
      );

      const report = JSON.parse((await cli(api, '--json')).stdout);
      expect(report.tokenizer).toBe('o200k_base');
      expect(report.originalTokens).toBeGreaterThan(report.minifiedTokens);
      expect(report.minifiedTokens).toBeGreaterThan(0);
    });

    it('leaves token counts out with --no-tokens', async () => {
      const text = await cli(api, '--no-tokens');
      expect(text.stdout).not.toContain('tokens');
      expect(text.stdout).toMatch(/^Reduction: [\d.]+%$/m);
      const report = JSON.parse(
        (await cli(api, '--no-tokens', '--json')).stdout
      );
      expect(report.originalTokens).toBeUndefined();
    });

    it('keeps only the selected operations', async () => {
      const output = join(dir, 'out.json');
      const { code, stdout } = await cli(
        api,
        '--include-tags',
        'pets,orders',
        '--include-operations',
        'listPets',
        '--include-operations',
        'GET /orders',
        '-o',
        output
      );
      expect(code).toBe(EXIT_OK);
      expect(stdout).toMatch(/^Selected: {2}2 of 3 operations$/m);
      const written = JSON.parse(await readFile(output, 'utf-8'));
      expect(written.paths).toEqual({
        '/pets': { get: expect.anything() },
        '/orders': { get: expect.anything() },
      });

      const report = JSON.parse(
        (await cli(api, '--include-paths', '/pets', '--json')).stdout
      );
      expect(report.operations).toEqual({ total: 3, kept: 2 });
    });

    it('fails when a filter matches nothing', async () => {
      const { code, stderr } = await cli(api, '--include-tags', 'cats');
      expect(code).toBe(EXIT_FAILURE);
      expect(stderr).toBe('error: No operation matches the tag "cats"');
      await expect(readFile(join(dir, 'shop.minified.json'))).rejects.toThrow();
    });

    it('prints one operation to standard output with --operation', async () => {
      const { code, stdout, stderr } = await cli(
        api,
        '--operation',
        'createPet'
      );
      expect(code).toBe(EXIT_OK);
      expect(stderr).toBe('');
      expect(JSON.parse(stdout).paths).toEqual({
        '/pets': { post: expect.anything() },
      });
    });

    it('prints an index with --index', async () => {
      const { code, stdout, stderr } = await cli(
        api,
        '--index',
        '--include-tags',
        'pets'
      );
      expect(code).toBe(EXIT_OK);
      expect(stderr).toBe('');
      expect(stdout).toBe(
        [
          '# Shop 1: 2 operations',
          '# METHOD path<TAB>operationId<TAB>summary',
          '',
          '## pets',
          'GET /pets\tlistPets\tList pets',
          'POST /pets\tcreatePet',
        ].join('\n')
      );

      const file = join(dir, 'index.txt');
      const saved = await cli(api, '--index', '-o', file);
      expect(saved.stdout).toMatch(
        /^Index: .*index\.txt \(3 operations, \d+ B, ~\d+ tokens\)$/
      );
      expect(await readFile(file, 'utf-8')).toContain(
        'GET /orders\tlistOrders'
      );
    });

    it('rejects options that do not go together', async () => {
      for (const argv of [
        ['--index', '--json'],
        ['--index', '--mcp'],
        ['--mcp', '-o', 'x.json'],
        ['--mcp', '--operation', 'listPets'],
      ]) {
        const { code, stderr } = await cli(api, ...argv);
        expect(code).toBe(EXIT_USAGE);
        expect(stderr).toContain('cannot combine');
      }
      expect((await cli('-', '--mcp')).code).toBe(EXIT_USAGE);
    });

    it('serves the specification over MCP with --mcp', async () => {
      const input = new PassThrough();
      const output = new PassThrough();
      let written = '';
      output.on('data', (chunk) => (written += chunk));
      let stdout = '';

      const running = run([api, '--mcp', '--include-tags', 'pets'], {
        out: (line) => (stdout += line),
        err: (line) => (stdout += line),
        write: (text) => void (stdout += text),
        readStdin: async () => '',
        mcp: { input, output },
      });
      input.end(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'list_operations' },
        })}\n`
      );
      expect(await running).toBe(EXIT_OK);
      // Only protocol messages may reach the client.
      expect(stdout).toBe('');
      const text = JSON.parse(written).result.content[0].text;
      expect(text).toContain('GET /pets\tlistPets\tList pets');
      expect(text).not.toContain('/orders');
    });
  });
});
