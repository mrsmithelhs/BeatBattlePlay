/**
 * Pure BeatBlocks Open Studio portable workspace JSON codec (`beatblocks-workspace-v1`).
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads, zero eval.
 * Enforces <= 64 KB UTF-8 payload limits before parsing, prototype-pollution protection,
 * frozen-block allowlisting across all nested inputs/next chains, bounded traversal depth,
 * and zero PII/timestamp/host metadata.
 */

import {
  FROZEN_BLOCK_IDS,
  MAX_REPEAT_TIMES,
  MIN_REPEAT_TIMES,
  VALID_EFFECT_NAMES,
  VALID_EFFECT_VALUES,
  VALID_PLAY_DURATIONS,
  VALID_PLAY_SOUNDS,
  VALID_REST_DURATIONS,
  VALID_TRIGGER_IDS,
  VALID_TRIGGER_START_MODES,
} from './converter.js';

export const WORKSPACE_JSON_SCHEMA = 'beatblocks-workspace-v1';
export const WORKSPACE_JSON_MAX_BYTES = 65536;
export const WORKSPACE_MAX_BLOCK_NODES = 1000;
export const WORKSPACE_MAX_STATEMENT_DEPTH = 32;
export const WORKSPACE_MAX_CHAIN_DEPTH = 256;
export const WORKSPACE_DEFAULT_TITLE = 'Open Studio';
export const WORKSPACE_TITLE_MAX_CHARS = 64;

const ALLOWED_BLOCK_TYPES = new Set(Object.values(FROZEN_BLOCK_IDS));
const VALID_IMPORT_REST_DURATIONS = new Set([1, 2, 4, 8, 16]);
const STATEMENT_INPUT_BLOCK_TYPES = new Set([
  FROZEN_BLOCK_IDS.REPEAT,
  FROZEN_BLOCK_IDS.PLAY_TOGETHER,
  FROZEN_BLOCK_IDS.PLAY_IN_ORDER,
]);
const ALLOWED_ENVELOPE_KEYS = new Set(['schema', 'title', 'measures', 'workspace']);
const PROTOTYPE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const FORBIDDEN_METADATA_KEYS = new Set([
  'email',
  'student',
  'studentname',
  'roster',
  'user',
  'username',
  'ip',
  'ipaddress',
  'account',
  'phone',
  'address',
  'timestamp',
  'createdat',
  'updatedat',
  'startedat',
  'endedat',
  'date',
  'iso',
  'wallclock',
  'epochms',
  'host',
  'hostname',
  'hostpath',
  'filepath',
  'localpath',
]);

const UTF8_ENCODER = new TextEncoder();

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sanitizePrintableText(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function sanitizeWorkspaceTitle(rawTitle) {
  const cleaned = sanitizePrintableText(rawTitle, WORKSPACE_TITLE_MAX_CHARS);
  return cleaned || WORKSPACE_DEFAULT_TITLE;
}

function clampMeasures(rawMeasures, fallback = 1) {
  if (typeof rawMeasures === 'number' && Number.isFinite(rawMeasures)) {
    const intVal = Math.trunc(rawMeasures);
    if (intVal >= 1 && intVal <= 4) return intVal;
    return Math.min(4, Math.max(1, intVal));
  }
  return fallback;
}

function parseFiniteInt(raw) {
  if (typeof raw === 'number') {
    return Number.isInteger(raw) ? raw : null;
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw)) {
    const num = Number(raw);
    return Number.isSafeInteger(num) ? num : null;
  }
  return null;
}

function normalizeCoord(raw, fallback = null) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const clamped = Math.min(10000, Math.max(-10000, raw));
    return Math.round(clamped * 100) / 100;
  }
  return fallback;
}

function hasForbiddenKeysIterative(root) {
  const stack = [root];
  let visited = 0;
  while (stack.length > 0) {
    const curr = stack.pop();
    if (!curr || typeof curr !== 'object') continue;
    visited += 1;
    if (visited > WORKSPACE_MAX_BLOCK_NODES * 16) {
      return { unsafe: true, reason: 'node_limit_exceeded' };
    }
    if (Array.isArray(curr)) {
      for (let i = 0; i < curr.length; i += 1) {
        if (curr[i] && typeof curr[i] === 'object') {
          stack.push(curr[i]);
        }
      }
      continue;
    }
    const keys = Object.getOwnPropertyNames(curr);
    for (const key of keys) {
      if (PROTOTYPE_KEYS.has(key)) {
        return { unsafe: true, reason: 'unsafe_key' };
      }
      if (FORBIDDEN_METADATA_KEYS.has(key.toLowerCase())) {
        return { unsafe: true, reason: 'unsafe_metadata' };
      }
      const val = curr[key];
      if (val && typeof val === 'object') {
        stack.push(val);
      }
    }
  }
  return { unsafe: false, reason: null };
}

function validateAndSanitizeFields(blockType, rawFields) {
  if (rawFields !== undefined && !isPlainObject(rawFields)) {
    return { ok: false, errorCode: 'invalid_block_fields' };
  }
  const fields = rawFields ?? {};

  switch (blockType) {
    case FROZEN_BLOCK_IDS.PLAY_DRUM: {
      const sound = fields.SOUND;
      if (typeof sound !== 'string' || !VALID_PLAY_SOUNDS.has(sound)) {
        return { ok: false, errorCode: 'invalid_block_fields' };
      }
      const dur = parseFiniteInt(fields.DUR);
      if (dur === null || !VALID_PLAY_DURATIONS.has(dur)) {
        return { ok: false, errorCode: 'invalid_block_fields' };
      }
      return { ok: true, fields: { SOUND: sound, DUR: String(dur) } };
    }

    case FROZEN_BLOCK_IDS.REST: {
      const dur = parseFiniteInt(fields.DUR);
      if (dur === null || !VALID_IMPORT_REST_DURATIONS.has(dur)) {
        return { ok: false, errorCode: 'invalid_block_fields' };
      }
      return { ok: true, fields: { DUR: String(dur) } };
    }

    case FROZEN_BLOCK_IDS.REPEAT: {
      const times = parseFiniteInt(fields.TIMES);
      if (times === null || times < MIN_REPEAT_TIMES || times > MAX_REPEAT_TIMES) {
        return { ok: false, errorCode: 'invalid_block_fields' };
      }
      return { ok: true, fields: { TIMES: times } };
    }

    case FROZEN_BLOCK_IDS.SET_EFFECT: {
      const effectName = fields.EFFECT_NAME;
      const effectValue = fields.EFFECT_VALUE;
      if (
        typeof effectName !== 'string' ||
        !VALID_EFFECT_NAMES.has(effectName) ||
        typeof effectValue !== 'string' ||
        !VALID_EFFECT_VALUES[effectName]?.has(effectValue)
      ) {
        return { ok: false, errorCode: 'invalid_block_fields' };
      }
      return { ok: true, fields: { EFFECT_NAME: effectName, EFFECT_VALUE: effectValue } };
    }

    case FROZEN_BLOCK_IDS.WHEN_TRIGGERED: {
      const triggerId = fields.TRIGGER_ID;
      const triggerStart = fields.TRIGGER_START;
      if (
        typeof triggerId !== 'string' ||
        !VALID_TRIGGER_IDS.has(triggerId) ||
        typeof triggerStart !== 'string' ||
        !VALID_TRIGGER_START_MODES.has(triggerStart)
      ) {
        return { ok: false, errorCode: 'invalid_block_fields' };
      }
      return { ok: true, fields: { TRIGGER_ID: triggerId, TRIGGER_START: triggerStart } };
    }

    case FROZEN_BLOCK_IDS.WHEN_RUN:
    case FROZEN_BLOCK_IDS.PLAY_TOGETHER:
    case FROZEN_BLOCK_IDS.PLAY_IN_ORDER:
      return { ok: true, fields: null };

    default:
      return { ok: false, errorCode: 'unknown_block_type' };
  }
}

function sanitizeBlockTreeIterative(rawWorkspace) {
  if (!isPlainObject(rawWorkspace)) {
    return { ok: false, errorCode: 'invalid_workspace' };
  }
  const rawBlocksContainer = rawWorkspace.blocks;
  if (rawBlocksContainer !== undefined && !isPlainObject(rawBlocksContainer)) {
    return { ok: false, errorCode: 'invalid_workspace' };
  }
  const rawBlockList =
    rawBlocksContainer === undefined
      ? []
      : rawBlocksContainer.blocks === undefined
        ? []
        : rawBlocksContainer.blocks;
  if (!Array.isArray(rawBlockList)) {
    return { ok: false, errorCode: 'invalid_workspace' };
  }

  const sanitizedTopBlocks = [];
  const languageVersion = Number.isInteger(rawBlocksContainer?.languageVersion)
    ? rawBlocksContainer.languageVersion
    : 0;

  let nodeCount = 0;
  let whenRunCount = 0;
  const worklist = [];

  for (let i = rawBlockList.length - 1; i >= 0; i -= 1) {
    worklist.push({
      rawBlock: rawBlockList[i],
      assign: (cleanBlock) => {
        sanitizedTopBlocks[i] = cleanBlock;
      },
      isTopLevel: true,
      statementDepth: 0,
      chainDepth: 0,
    });
  }

  while (worklist.length > 0) {
    const task = worklist.pop();
    const { rawBlock, assign, isTopLevel, statementDepth, chainDepth } = task;

    if (statementDepth > WORKSPACE_MAX_STATEMENT_DEPTH || chainDepth > WORKSPACE_MAX_CHAIN_DEPTH) {
      return { ok: false, errorCode: 'nesting_limit_exceeded' };
    }

    if (!isPlainObject(rawBlock)) {
      return { ok: false, errorCode: 'invalid_block' };
    }

    nodeCount += 1;
    if (nodeCount > WORKSPACE_MAX_BLOCK_NODES) {
      return { ok: false, errorCode: 'node_limit_exceeded' };
    }

    if (typeof rawBlock.type !== 'string' || !ALLOWED_BLOCK_TYPES.has(rawBlock.type)) {
      return { ok: false, errorCode: 'unknown_block_type' };
    }

    if (rawBlock.type === FROZEN_BLOCK_IDS.WHEN_RUN) {
      if (!isTopLevel) {
        return { ok: false, errorCode: 'invalid_block' };
      }
      whenRunCount += 1;
      if (whenRunCount > 1) {
        return { ok: false, errorCode: 'invalid_block' };
      }
    }

    if (rawBlock.type === FROZEN_BLOCK_IDS.WHEN_TRIGGERED && !isTopLevel) {
      return { ok: false, errorCode: 'invalid_block' };
    }

    const fieldCheck = validateAndSanitizeFields(rawBlock.type, rawBlock.fields);
    if (!fieldCheck.ok) {
      return { ok: false, errorCode: fieldCheck.errorCode };
    }

    const cleanBlock = {
      type: rawBlock.type,
      id: `bb_imp_${nodeCount}`,
    };

    if (isTopLevel) {
      cleanBlock.x = normalizeCoord(rawBlock.x, 24);
      cleanBlock.y = normalizeCoord(rawBlock.y, 24);
    } else {
      const x = normalizeCoord(rawBlock.x, null);
      const y = normalizeCoord(rawBlock.y, null);
      if (x !== null) cleanBlock.x = x;
      if (y !== null) cleanBlock.y = y;
    }

    if (fieldCheck.fields) {
      cleanBlock.fields = fieldCheck.fields;
    }

    if (typeof rawBlock.collapsed === 'boolean') {
      cleanBlock.collapsed = rawBlock.collapsed;
    }

    if (rawBlock.inputs !== undefined) {
      if (!isPlainObject(rawBlock.inputs)) {
        return { ok: false, errorCode: 'invalid_block' };
      }
      const inputNames = Object.keys(rawBlock.inputs);
      if (inputNames.length > 0 && !STATEMENT_INPUT_BLOCK_TYPES.has(rawBlock.type)) {
        return { ok: false, errorCode: 'invalid_block' };
      }
      const cleanInputs = {};
      for (const inputName of inputNames) {
        if (inputName !== 'DO') {
          return { ok: false, errorCode: 'invalid_block' };
        }
        const rawInput = rawBlock.inputs[inputName];
        if (!isPlainObject(rawInput)) {
          return { ok: false, errorCode: 'invalid_block' };
        }
        if (rawInput.shadow !== undefined) {
          const shadowType = rawInput.shadow?.type;
          return {
            ok: false,
            errorCode:
              typeof shadowType === 'string' && !ALLOWED_BLOCK_TYPES.has(shadowType)
                ? 'unknown_block_type'
                : 'invalid_block',
          };
        }
        const cleanInput = {};
        if (rawInput.block !== undefined) {
          worklist.push({
            rawBlock: rawInput.block,
            assign: (childClean) => {
              cleanInput.block = childClean;
            },
            isTopLevel: false,
            statementDepth: statementDepth + 1,
            chainDepth: 0,
          });
        }
        cleanInputs[inputName] = cleanInput;
      }
      if (Object.keys(cleanInputs).length > 0) {
        cleanBlock.inputs = cleanInputs;
      }
    }

    if (rawBlock.next !== undefined) {
      if (!isPlainObject(rawBlock.next)) {
        return { ok: false, errorCode: 'invalid_block' };
      }
      if (rawBlock.next.shadow !== undefined) {
        const shadowType = rawBlock.next.shadow?.type;
        return {
          ok: false,
          errorCode:
            typeof shadowType === 'string' && !ALLOWED_BLOCK_TYPES.has(shadowType)
              ? 'unknown_block_type'
              : 'invalid_block',
        };
      }
      const cleanNext = {};
      if (rawBlock.next.block !== undefined) {
        worklist.push({
          rawBlock: rawBlock.next.block,
          assign: (nextClean) => {
            cleanNext.block = nextClean;
          },
          isTopLevel: false,
          statementDepth,
          chainDepth: chainDepth + 1,
        });
      }
      if (rawBlock.next.block !== undefined) {
        cleanBlock.next = cleanNext;
      }
    }

    assign(cleanBlock);
  }

  return {
    ok: true,
    workspace: {
      blocks: {
        languageVersion,
        blocks: sanitizedTopBlocks,
      },
    },
  };
}

/**
 * Exports a BeatBlocks Open Studio workspace as formatted portable JSON (`beatblocks-workspace-v1`),
 * stripping any PII, timestamps, or host metadata.
 *
 * @param {{ title?: string, measures?: number, workspaceJson: object }} params
 * @returns {string}
 */
export function exportBeatBlocksWorkspaceJson({ title, measures, workspaceJson }) {
  const safeTitle = sanitizeWorkspaceTitle(title);
  const safeMeasures = clampMeasures(measures, 1);
  const sanitized = sanitizeBlockTreeIterative(workspaceJson);
  if (!sanitized.ok) {
    throw new Error(`Cannot export invalid workspace JSON (${sanitized.errorCode}).`);
  }
  const workspace = sanitized.workspace;

  const payload = {
    schema: WORKSPACE_JSON_SCHEMA,
    title: safeTitle,
    measures: safeMeasures,
    workspace,
  };

  const pretty = JSON.stringify(payload, null, 2);
  if (UTF8_ENCODER.encode(pretty).length <= WORKSPACE_JSON_MAX_BYTES) {
    return pretty;
  }
  const compact = JSON.stringify(payload);
  if (UTF8_ENCODER.encode(compact).length <= WORKSPACE_JSON_MAX_BYTES) {
    return compact;
  }
  throw new Error('Workspace JSON exceeds 64 KB export limit.');
}

/**
 * Suggests a safe `.beatblocks.json` filename from an Open Studio title.
 *
 * @param {string} title
 * @returns {string}
 */
export function suggestWorkspaceExportFilename(title) {
  const cleaned = sanitizeWorkspaceTitle(title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${cleaned || 'open-studio'}.beatblocks.json`;
}

/**
 * Strictly validates and imports a `beatblocks-workspace-v1` JSON string.
 * Enforces <= 64 KB raw byte limit before JSON.parse, prototype-pollution protection,
 * schema version, 1..4 measures, and FROZEN_BLOCK_IDS validation across all nested blocks.
 *
 * @param {unknown} rawText
 * @returns {{ ok: true, data: { schema: string, title: string, measures: number, workspace: object } } | { ok: false, errorCode: string }}
 */
export function importBeatBlocksWorkspaceJson(rawText) {
  if (typeof rawText !== 'string' || rawText.trim() === '') {
    return { ok: false, errorCode: 'empty_input' };
  }

  // Enforce <= 64 KB UTF-8 limit BEFORE JSON.parse.
  if (
    rawText.length > WORKSPACE_JSON_MAX_BYTES ||
    UTF8_ENCODER.encode(rawText).length > WORKSPACE_JSON_MAX_BYTES
  ) {
    return { ok: false, errorCode: 'file_too_large' };
  }

  let hasPrototypeKeyInReviver = false;
  let parsed;
  try {
    parsed = JSON.parse(rawText, (key, value) => {
      if (PROTOTYPE_KEYS.has(key)) {
        hasPrototypeKeyInReviver = true;
      }
      return value;
    });
  } catch {
    return { ok: false, errorCode: 'invalid_json' };
  }

  if (hasPrototypeKeyInReviver) {
    return { ok: false, errorCode: 'unsafe_key' };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, errorCode: 'invalid_object' };
  }

  const keyAudit = hasForbiddenKeysIterative(parsed);
  if (keyAudit.unsafe) {
    return { ok: false, errorCode: keyAudit.reason };
  }

  for (const topKey of Object.getOwnPropertyNames(parsed)) {
    if (!ALLOWED_ENVELOPE_KEYS.has(topKey)) {
      return { ok: false, errorCode: 'unexpected_keys' };
    }
  }

  if (parsed.schema !== WORKSPACE_JSON_SCHEMA) {
    return { ok: false, errorCode: 'invalid_schema' };
  }

  if (
    typeof parsed.measures !== 'number' ||
    !Number.isInteger(parsed.measures) ||
    parsed.measures < 1 ||
    parsed.measures > 4
  ) {
    return { ok: false, errorCode: 'invalid_measures' };
  }

  const sanitizedWorkspace = sanitizeBlockTreeIterative(parsed.workspace);
  if (!sanitizedWorkspace.ok) {
    return { ok: false, errorCode: sanitizedWorkspace.errorCode };
  }

  const title = sanitizeWorkspaceTitle(parsed.title);

  return {
    ok: true,
    data: {
      schema: WORKSPACE_JSON_SCHEMA,
      title,
      measures: parsed.measures,
      workspace: sanitizedWorkspace.workspace,
    },
  };
}
