import type { MinificationOptions, Preset } from './types.js';

export const PRESET_NAMES: readonly Preset[] = ['max', 'balanced', 'min'];

type PresetOptions = Required<Omit<MinificationOptions, 'preset' | 'validate'>>;

// Descriptions often hold rules that appear nowhere else in a specification,
// such as units, code lists and date formats. No preset removes them: that
// takes an explicit keepDescriptions of `schema-only` or `none`.
const PRESETS: Record<Preset, PresetOptions> = {
  max: {
    keepExamples: false,
    keepDescriptions: 'compact',
    keepSummaries: false,
    keepTags: false,
    removeDeprecated: true,
    extractCommonResponses: true,
    extractCommonSchemas: true,
    extractCommonParameters: true,
    removeExtensions: true,
    removeEncoding: false,
    removeErrorResponses: false,
  },
  balanced: {
    keepExamples: false,
    keepDescriptions: 'compact',
    keepSummaries: false,
    keepTags: false,
    removeDeprecated: true,
    extractCommonResponses: true,
    extractCommonSchemas: true,
    extractCommonParameters: true,
    removeExtensions: true,
    removeEncoding: false,
    removeErrorResponses: false,
  },
  min: {
    keepExamples: true,
    keepDescriptions: 'all',
    keepSummaries: true,
    keepTags: true,
    removeDeprecated: false,
    extractCommonResponses: false,
    extractCommonSchemas: false,
    extractCommonParameters: false,
    removeExtensions: false,
    removeEncoding: false,
    removeErrorResponses: false,
  },
};

/**
 * Builds the full option set for a preset. Any option given in `overrides`
 * wins over the preset's value; undefined entries are ignored.
 */
export function resolveOptions(
  preset: Preset = 'balanced',
  overrides: Partial<MinificationOptions> = {}
): MinificationOptions {
  const base = Object.prototype.hasOwnProperty.call(PRESETS, preset)
    ? PRESETS[preset]
    : undefined;
  if (!base) {
    throw new Error(
      `Unknown preset "${preset}". Use one of: ${PRESET_NAMES.join(', ')}`
    );
  }

  const options: MinificationOptions = { ...base, validate: false, preset };
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined && key !== '__proto__') {
      (options as unknown as Record<string, unknown>)[key] = value;
    }
  }
  return options;
}
