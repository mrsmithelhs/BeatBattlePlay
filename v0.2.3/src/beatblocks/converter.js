/**
 * Pure Blockly Workspace JSON -> BeatBlocks `rhythm-program-v1` converter
 * and FNV-1a content-hash helpers.
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads, zero eval.
 */

import { EFFECT_TYPES, EFFECT_VALUES, TRIGGER_IDS, TRIGGER_START_MODES } from '../config.js';

export const SCHEMA_VERSION = 1;

export const FROZEN_BLOCK_IDS = Object.freeze({
  WHEN_RUN: 'bb_when_run',
  PLAY_DRUM: 'bb_play_drum',
  REST: 'bb_rest',
  REPEAT: 'bb_repeat',
  PLAY_TOGETHER: 'bb_play_together',
  PLAY_IN_ORDER: 'bb_play_in_order',
  SET_EFFECT: 'bb_set_effect',
  WHEN_TRIGGERED: 'bb_when_triggered',
});

export const VALID_PLAY_SOUNDS = new Set(['kick', 'snare', 'hat']);
export const VALID_PLAY_DURATIONS = new Set([1, 2, 4]);
// Includes 32/48 for Music Lab 2026 conformance and future slices; Slice 1 UI exposes 1, 2, 4, 8, 16.
export const VALID_REST_DURATIONS = new Set([1, 2, 4, 8, 16, 32, 48]);
export const VALID_EFFECT_NAMES = new Set(EFFECT_TYPES);
export const VALID_EFFECT_VALUES = Object.freeze({
  volume: new Set(EFFECT_VALUES.volume),
  filter: new Set(EFFECT_VALUES.filter),
  delay: new Set(EFFECT_VALUES.delay),
});
export const VALID_TRIGGER_IDS = new Set(TRIGGER_IDS);
export const VALID_TRIGGER_START_MODES = new Set(TRIGGER_START_MODES);
export const MIN_REPEAT_TIMES = 1;
export const MAX_REPEAT_TIMES = 16;

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const UTF8_ENCODER = new TextEncoder();

/**
 * Produces a deterministic JSON string with sorted object keys so
 * content hashes are invariant to property insertion order.
 */
function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map((item) => (item === undefined ? 'null' : stableStringify(item))).join(',') + ']';
  }
  const keys = Object.keys(value).sort();
  const entries = [];
  for (const key of keys) {
    if (value[key] === undefined) continue;
    entries.push(JSON.stringify(key) + ':' + stableStringify(value[key]));
  }
  return '{' + entries.join(',') + '}';
}

/**
 * Computes an FNV-1a 32-bit lowercase-hex digest of a JSON-serializable value.
 *
 * @param {unknown} value
 * @returns {string} 8-character lowercase hex digest
 */
export function hashProgramJson(value) {
  const bytes = UTF8_ENCODER.encode(stableStringify(value));
  let hash = FNV_OFFSET_BASIS;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, FNV_PRIME);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Computes an FNV-1a 32-bit lowercase-hex digest for a Blockly starter workspace JSON.
 *
 * @param {object} workspaceJson
 * @returns {string}
 */
export function hashStarterWorkspace(workspaceJson) {
  return hashProgramJson(workspaceJson);
}

function isBlockDisabled(block) {
  return Boolean(
    block &&
      (block.enabled === false ||
        (Array.isArray(block.disabledReasons) && block.disabledReasons.length > 0)),
  );
}

function readRequiredField(fields, name, blockId, blockType) {
  if (!fields || typeof fields !== 'object' || !Object.prototype.hasOwnProperty.call(fields, name) || fields[name] === undefined) {
    throw new Error(`Missing required field "${name}" on "${blockType}" block "${blockId ?? 'unknown'}"`);
  }
  return fields[name];
}

function readStatementStartBlock(inputs, name) {
  if (!inputs || typeof inputs !== 'object') return null;
  const input = inputs[name];
  if (input && typeof input === 'object' && input.block) {
    return input.block;
  }
  return null;
}

function toFiniteNumber(raw, label, blockId) {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      throw new Error(`Invalid numeric ${label} (${String(raw)}) on block "${blockId ?? 'unknown'}"`);
    }
    return raw;
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw)) {
    const num = Number(raw);
    if (Number.isSafeInteger(num)) {
      return num;
    }
  }
  throw new Error(`Invalid numeric ${label} (${String(raw)}) on block "${blockId ?? 'unknown'}"`);
}

/**
 * Converts a single Blockly block object into a `rhythm-program-v1` AST node.
 */
function convertBlock(block) {
  if (!block || typeof block !== 'object') {
    throw new Error('Expected a Blockly block object.');
  }
  const blockId = typeof block.id === 'string' && block.id.length > 0 ? block.id : null;
  const fields = block.fields ?? {};
  const inputs = block.inputs ?? {};

  switch (block.type) {
    case FROZEN_BLOCK_IDS.PLAY_DRUM: {
      const sound = String(readRequiredField(fields, 'SOUND', blockId, block.type));
      if (!VALID_PLAY_SOUNDS.has(sound)) {
        throw new Error(`Invalid drum sound "${sound}" on block "${blockId ?? 'unknown'}"`);
      }
      const dur = toFiniteNumber(readRequiredField(fields, 'DUR', blockId, block.type), 'duration', blockId);
      if (!VALID_PLAY_DURATIONS.has(dur)) {
        throw new Error(`Invalid drum duration "${dur}" on block "${blockId ?? 'unknown'}"`);
      }
      return { type: 'play', sound, dur, blockId };
    }

    case FROZEN_BLOCK_IDS.REST: {
      const dur = toFiniteNumber(readRequiredField(fields, 'DUR', blockId, block.type), 'rest duration', blockId);
      if (!VALID_REST_DURATIONS.has(dur)) {
        throw new Error(`Invalid rest duration "${dur}" on block "${blockId ?? 'unknown'}"`);
      }
      return { type: 'rest', dur, blockId };
    }

    case FROZEN_BLOCK_IDS.REPEAT: {
      const rawTimes = toFiniteNumber(readRequiredField(fields, 'TIMES', blockId, block.type), 'repeat times', blockId);
      if (!Number.isInteger(rawTimes) || rawTimes < MIN_REPEAT_TIMES || rawTimes > MAX_REPEAT_TIMES) {
        throw new Error(
          `Invalid repeat times "${rawTimes}" on block "${blockId ?? 'unknown'}" (must be an integer ${MIN_REPEAT_TIMES}..${MAX_REPEAT_TIMES})`,
        );
      }
      const bodyStart = readStatementStartBlock(inputs, 'DO');
      return {
        type: 'repeat',
        times: rawTimes,
        body: convertChain(bodyStart),
        blockId,
      };
    }

    case FROZEN_BLOCK_IDS.PLAY_TOGETHER: {
      // Music Lab rule: each direct child block stacked inside `play together`
      // becomes its own 1-element branch `[childNode]`. A `bb_play_in_order`
      // child converts to a `sequential` node inside its `[seqNode]` branch.
      const firstChild = readStatementStartBlock(inputs, 'DO');
      const branches = [];
      let current = firstChild;
      while (current) {
        if (!isBlockDisabled(current)) {
          branches.push([convertBlock(current)]);
        }
        current = current.next?.block ?? null;
      }
      return {
        type: 'together',
        branches,
        blockId,
      };
    }

    case FROZEN_BLOCK_IDS.PLAY_IN_ORDER: {
      const bodyStart = readStatementStartBlock(inputs, 'DO');
      return {
        type: 'sequential',
        body: convertChain(bodyStart),
        blockId,
      };
    }

    case FROZEN_BLOCK_IDS.SET_EFFECT: {
      const effect = String(readRequiredField(fields, 'EFFECT_NAME', blockId, block.type));
      if (!VALID_EFFECT_NAMES.has(effect)) {
        throw new Error(`Invalid effect name "${effect}" on block "${blockId ?? 'unknown'}"`);
      }
      const value = String(readRequiredField(fields, 'EFFECT_VALUE', blockId, block.type));
      const allowedValues = VALID_EFFECT_VALUES[effect];
      if (!allowedValues || !allowedValues.has(value)) {
        throw new Error(
          `Invalid effect value "${value}" for "${effect}" on block "${blockId ?? 'unknown'}"`,
        );
      }
      return {
        type: 'setEffect',
        effect,
        value,
        blockId,
      };
    }

    case 'procedures_defnoreturn': {
      const name = String(readRequiredField(fields, 'NAME', blockId, block.type)).trim();
      const bodyStart = readStatementStartBlock(inputs, 'STACK');
      return {
        type: 'define',
        name,
        body: convertChain(bodyStart),
        blockId,
      };
    }

    case 'procedures_callnoreturn': {
      const rawName = block.extraState?.name ?? fields.NAME;
      if (typeof rawName !== 'string' || rawName.trim() === '') {
        throw new Error(`Missing required procedure name on "${block.type}" block "${blockId ?? 'unknown'}"`);
      }
      return {
        type: 'call',
        name: rawName.trim(),
        blockId,
      };
    }

    default:
      throw new Error(`Unsupported block type "${String(block.type)}" on block "${blockId ?? 'unknown'}"`);
  }
}

function convertChain(startBlock) {
  const nodes = [];
  let current = startBlock;
  while (current) {
    if (!isBlockDisabled(current)) {
      nodes.push(convertBlock(current));
    }
    current = current.next?.block ?? null;
  }
  return nodes;
}

/**
 * Converts a Blockly workspace JSON object into a `rhythm-program-v1` program tree.
 * Rejects Blockly XML. Ignores disabled blocks (`enabled: false` or non-empty `disabledReasons`)
 * and unattached top-level blocks other than `bb_when_run`, up to 4 unique `bb_when_triggered`
 * hats (`1`..`4`), and zero-parameter `procedures_defnoreturn`.
 *
 * @param {object} workspaceJson
 * @returns {{ schemaVersion: 1, program: Array<object>, triggers?: Array<object> }}
 */
export function convertWorkspaceToProgram(workspaceJson) {
  if (typeof workspaceJson === 'string') {
    if (workspaceJson.trimStart().startsWith('<')) {
      throw new Error('Blockly XML is not supported; pass Blockly workspace JSON.');
    }
    throw new Error('Expected Blockly workspace JSON object, received string.');
  }
  if (!workspaceJson || typeof workspaceJson !== 'object') {
    return { schemaVersion: SCHEMA_VERSION, program: [] };
  }

  const topBlocks = Array.isArray(workspaceJson.blocks?.blocks)
    ? workspaceJson.blocks.blocks
    : [];

  const program = [];
  const triggers = [];
  const seenTriggerIds = new Set();

  for (const topBlock of topBlocks) {
    if (
      topBlock &&
      !isBlockDisabled(topBlock) &&
      topBlock.type === 'procedures_defnoreturn'
    ) {
      program.push(convertBlock(topBlock));
    }
  }

  const whenRun = topBlocks.find((b) => b && b.type === FROZEN_BLOCK_IDS.WHEN_RUN);
  if (whenRun && !isBlockDisabled(whenRun)) {
    const startBlock = whenRun.next?.block ?? null;
    if (startBlock) {
      program.push(...convertChain(startBlock));
    }
  }

  for (const topBlock of topBlocks) {
    if (!topBlock || topBlock.type !== FROZEN_BLOCK_IDS.WHEN_TRIGGERED || isBlockDisabled(topBlock)) {
      continue;
    }
    const blockId = typeof topBlock.id === 'string' && topBlock.id.length > 0 ? topBlock.id : null;
    const fields = topBlock.fields ?? {};
    const id = String(readRequiredField(fields, 'TRIGGER_ID', blockId, topBlock.type));
    if (!VALID_TRIGGER_IDS.has(id)) {
      throw new Error(`Invalid trigger ID "${id}" on block "${blockId ?? 'unknown'}"`);
    }
    const startMode = String(readRequiredField(fields, 'TRIGGER_START', blockId, topBlock.type));
    if (!VALID_TRIGGER_START_MODES.has(startMode)) {
      throw new Error(`Invalid trigger start mode "${startMode}" on block "${blockId ?? 'unknown'}"`);
    }
    if (seenTriggerIds.has(id)) {
      continue;
    }
    seenTriggerIds.add(id);
    const startBlock = topBlock.next?.block ?? null;
    triggers.push({
      type: 'whenTriggered',
      id,
      startMode,
      body: startBlock ? convertChain(startBlock) : [],
      blockId,
    });
  }

  triggers.sort((a, b) => Number(a.id) - Number(b.id));

  return {
    schemaVersion: SCHEMA_VERSION,
    program,
    ...(triggers.length > 0 ? { triggers } : {}),
  };
}
