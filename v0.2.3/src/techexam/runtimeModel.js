/**
 * Pure TechExam `/techexam/` runtime item parser, §6.1 workspace validator,
 * and non-authoritative preview hint evaluator.
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads,
 * and strictly zero bundled challenge targets.
 */

import { convertWorkspaceToProgram, FROZEN_BLOCK_IDS } from '../beatblocks/converter.js';
import { evaluateProgram, matchChallenge } from '../beatblocks/evaluator.js';
import { normalizeWorkspaceForBlockly } from '../beatblocks/ui/blocks.js';
import {
  DEFAULT_LANE_LABELS,
  DEFAULT_TEMPO_BPM,
  ERROR_CODES,
  FORBIDDEN_KEYS,
  MAX_BLOCK_NODES,
  MAX_CHAIN_DEPTH,
  MAX_MEASURES,
  MAX_NEUTRAL_PROGRAM_BYTES,
  MAX_STATEMENT_DEPTH,
  MAX_TEMPO_BPM,
  MAX_WORKSPACE_BYTES,
  MIN_MEASURES,
  MIN_TEMPO_BPM,
  OP_ID_PATTERN,
  PILOT_TOOLBOX_ALLOWLIST,
  PII_KEYS,
  RESULT_STATUSES,
} from './protocol.js';

const UTF8_ENCODER = new TextEncoder();
const PILOT_TOOLBOX_SET = new Set(PILOT_TOOLBOX_ALLOWLIST);
const VALID_SOUNDS = new Set(['kick', 'snare', 'hat']);
const SOUND_RANK = Object.freeze({ kick: 0, snare: 1, hat: 2 });
const FORBIDDEN_KEY_SET = new Set(FORBIDDEN_KEYS);
const PII_KEY_SET = new Set(PII_KEYS);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Iteratively checks an object tree for prototype-pollution keys, PII keys,
 * or circular references.
 */
function inspectObjectSafety(root) {
  const stack = [root];
  const seen = new WeakSet();

  while (stack.length > 0) {
    const curr = stack.pop();
    if (!curr || typeof curr !== 'object') continue;
    if (seen.has(curr)) {
      return { ok: false, reason: 'Circular reference in workspace JSON.' };
    }
    seen.add(curr);

    if (Array.isArray(curr)) {
      for (let i = 0; i < curr.length; i += 1) {
        const item = curr[i];
        if (item && typeof item === 'object') {
          stack.push(item);
        }
      }
      continue;
    }

    const keys = Object.getOwnPropertyNames(curr);
    for (const key of keys) {
      if (FORBIDDEN_KEY_SET.has(key)) {
        return { ok: false, reason: `Forbidden key "${key}" in workspace JSON.` };
      }
      if (PII_KEY_SET.has(key.toLowerCase())) {
        return { ok: false, reason: `Disallowed metadata key "${key}" in workspace JSON.` };
      }
      const val = curr[key];
      if (val && typeof val === 'object') {
        stack.push(val);
      }
    }
  }

  return { ok: true };
}

/**
 * Validates `workspaceJson` against `blockly-surface-protocol-v1` §6.1 limits:
 * - <= 65,536 UTF-8 bytes
 * - <= 1,000 block nodes
 * - statement depth <= 32
 * - chain depth <= 256
 * - rejects `__proto__`, `constructor`, `prototype`, and PII keys (`email`, `student`, `timestamp`)
 */
export function validateWorkspacePayload(workspaceJson) {
  if (!isPlainObject(workspaceJson)) {
    return {
      ok: false,
      code: ERROR_CODES.INVALID_WORKSPACE,
      message: 'Workspace payload must be a plain JSON object.',
    };
  }

  const safety = inspectObjectSafety(workspaceJson);
  if (!safety.ok) {
    return {
      ok: false,
      code: ERROR_CODES.INVALID_WORKSPACE,
      message: safety.reason,
    };
  }

  let serialized;
  try {
    serialized = JSON.stringify(workspaceJson);
  } catch {
    return {
      ok: false,
      code: ERROR_CODES.INVALID_WORKSPACE,
      message: 'Workspace payload is not JSON-serializable.',
    };
  }

  const bytes = UTF8_ENCODER.encode(serialized).length;
  if (bytes > MAX_WORKSPACE_BYTES) {
    return {
      ok: false,
      code: ERROR_CODES.OVERSIZED_PAYLOAD,
      message: `Workspace exceeds ${MAX_WORKSPACE_BYTES} UTF-8 bytes (${bytes} bytes).`,
    };
  }

  if (!isPlainObject(workspaceJson.blocks) || !Array.isArray(workspaceJson.blocks.blocks)) {
    return {
      ok: false,
      code: ERROR_CODES.INVALID_WORKSPACE,
      message: 'Workspace JSON is missing blocks.blocks array.',
    };
  }

  let blockCount = 0;
  let maxStatementDepth = 0;
  let maxChainDepth = 0;
  const visitedBlocks = new Set();
  const stack = [];

  for (const topBlock of workspaceJson.blocks.blocks) {
    if (!isPlainObject(topBlock)) {
      return {
        ok: false,
        code: ERROR_CODES.INVALID_WORKSPACE,
        message: 'Top-level workspace block entry must be an object.',
      };
    }
    stack.push({ block: topBlock, statementDepth: 0, chainDepth: 1 });
  }

  while (stack.length > 0) {
    const { block, statementDepth, chainDepth } = stack.pop();
    if (!isPlainObject(block)) {
      return {
        ok: false,
        code: ERROR_CODES.INVALID_WORKSPACE,
        message: 'Block node must be an object.',
      };
    }
    if (visitedBlocks.has(block)) {
      return {
        ok: false,
        code: ERROR_CODES.INVALID_WORKSPACE,
        message: 'Cyclic block reference in workspace JSON.',
      };
    }
    visitedBlocks.add(block);

    blockCount += 1;
    if (blockCount > MAX_BLOCK_NODES) {
      return {
        ok: false,
        code: ERROR_CODES.OVERSIZED_PAYLOAD,
        message: `Workspace exceeds ${MAX_BLOCK_NODES} block nodes.`,
      };
    }
    if (statementDepth > MAX_STATEMENT_DEPTH) {
      return {
        ok: false,
        code: ERROR_CODES.INVALID_WORKSPACE,
        message: `Workspace statement nesting exceeds ${MAX_STATEMENT_DEPTH}.`,
      };
    }
    if (chainDepth > MAX_CHAIN_DEPTH) {
      return {
        ok: false,
        code: ERROR_CODES.INVALID_WORKSPACE,
        message: `Workspace chain length exceeds ${MAX_CHAIN_DEPTH}.`,
      };
    }

    if (statementDepth > maxStatementDepth) maxStatementDepth = statementDepth;
    if (chainDepth > maxChainDepth) maxChainDepth = chainDepth;

    if (block.next !== undefined && block.next !== null) {
      if (!isPlainObject(block.next)) {
        return {
          ok: false,
          code: ERROR_CODES.INVALID_WORKSPACE,
          message: 'Invalid block.next structure in workspace JSON.',
        };
      }
      if (block.next.block !== undefined && block.next.block !== null) {
        stack.push({
          block: block.next.block,
          statementDepth,
          chainDepth: chainDepth + 1,
        });
      }
    }

    if (block.inputs !== undefined && block.inputs !== null) {
      if (!isPlainObject(block.inputs)) {
        return {
          ok: false,
          code: ERROR_CODES.INVALID_WORKSPACE,
          message: 'Invalid block.inputs structure in workspace JSON.',
        };
      }
      for (const inputVal of Object.values(block.inputs)) {
        if (!isPlainObject(inputVal)) continue;
        if (inputVal.block !== undefined && inputVal.block !== null) {
          stack.push({
            block: inputVal.block,
            statementDepth: statementDepth + 1,
            chainDepth: 1,
          });
        }
        if (inputVal.shadow !== undefined && inputVal.shadow !== null) {
          stack.push({
            block: inputVal.shadow,
            statementDepth: statementDepth + 1,
            chainDepth: 1,
          });
        }
      }
    }
  }

  return {
    ok: true,
    bytes,
    blockCount,
    maxStatementDepth,
    maxChainDepth,
  };
}

/**
 * Validates `workspaceJson`, converts to `rhythm-program-v1`, and enforces
 * the 32,768-byte UTF-8 `neutralProgram` cap.
 */
export function buildNeutralProgramForSubmit(workspaceJson) {
  const wsCheck = validateWorkspacePayload(workspaceJson);
  if (!wsCheck.ok) {
    return wsCheck;
  }

  let neutralProgram;
  try {
    neutralProgram = convertWorkspaceToProgram(workspaceJson);
  } catch (err) {
    return {
      ok: false,
      code: ERROR_CODES.INVALID_WORKSPACE,
      message: err instanceof Error ? err.message : String(err),
    };
  }

  const programBytes = UTF8_ENCODER.encode(JSON.stringify(neutralProgram)).length;
  if (programBytes > MAX_NEUTRAL_PROGRAM_BYTES) {
    return {
      ok: false,
      code: ERROR_CODES.OVERSIZED_PAYLOAD,
      message: `Converted program exceeds ${MAX_NEUTRAL_PROGRAM_BYTES} UTF-8 bytes (${programBytes} bytes).`,
    };
  }

  return {
    ok: true,
    neutralProgram,
    workspaceBytes: wsCheck.bytes,
    programBytes,
  };
}

export function normalizeLaneLabels(rawLabels) {
  const src = isPlainObject(rawLabels) ? rawLabels : {};
  return Object.freeze({
    kick:
      typeof src.kick === 'string' && src.kick.trim()
        ? src.kick.trim()
        : DEFAULT_LANE_LABELS.kick,
    snare:
      typeof src.snare === 'string' && src.snare.trim()
        ? src.snare.trim()
        : DEFAULT_LANE_LABELS.snare,
    hat:
      typeof src.hat === 'string' && src.hat.trim()
        ? src.hat.trim()
        : DEFAULT_LANE_LABELS.hat,
  });
}

function ensureStarterHasWhenRun(workspaceJson) {
  const normalized = normalizeWorkspaceForBlockly(workspaceJson);
  const topBlocks = normalized?.blocks?.blocks;
  if (Array.isArray(topBlocks) && !topBlocks.some((b) => b && b.type === FROZEN_BLOCK_IDS.WHEN_RUN)) {
    topBlocks.unshift({
      type: FROZEN_BLOCK_IDS.WHEN_RUN,
      id: 'te_start_when_run',
      x: 24,
      y: 24,
    });
  }
  return normalized;
}

/**
 * Validates and normalizes an incoming `TE_ITEM_LOAD` payload.
 */
export function parseItemLoadPayload(raw) {
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      code: ERROR_CODES.MALFORMED,
      message: 'TE_ITEM_LOAD payload must be an object.',
    };
  }

  const itemId = typeof raw.itemId === 'string' ? raw.itemId.trim() : '';
  if (!itemId) {
    return {
      ok: false,
      code: ERROR_CODES.MALFORMED,
      message: 'TE_ITEM_LOAD requires a non-empty itemId.',
    };
  }

  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (!title) {
    return {
      ok: false,
      code: ERROR_CODES.MALFORMED,
      message: 'TE_ITEM_LOAD requires a non-empty title.',
    };
  }

  if (typeof raw.prompt !== 'string') {
    return {
      ok: false,
      code: ERROR_CODES.MALFORMED,
      message: 'TE_ITEM_LOAD requires a string prompt.',
    };
  }

  const rawConstraints = isPlainObject(raw.constraints) ? raw.constraints : {};
  const constraints = Object.freeze({
    requiresRepeat: Boolean(rawConstraints.requiresRepeat),
    effectsAllowed: Boolean(rawConstraints.effectsAllowed),
    triggersAllowed: Boolean(rawConstraints.triggersAllowed),
  });

  if (!Array.isArray(raw.toolboxBlocks)) {
    return {
      ok: false,
      code: ERROR_CODES.MALFORMED,
      message: 'TE_ITEM_LOAD requires a toolboxBlocks array.',
    };
  }

  const toolboxBlocks = [];
  const seenBlocks = new Set();
  for (const entry of raw.toolboxBlocks) {
    if (typeof entry !== 'string') continue;
    if (!PILOT_TOOLBOX_SET.has(entry) || seenBlocks.has(entry)) continue;
    seenBlocks.add(entry);
    toolboxBlocks.push(entry);
  }
  if (toolboxBlocks.length === 0) {
    return {
      ok: false,
      code: ERROR_CODES.MALFORMED,
      message: 'TE_ITEM_LOAD toolboxBlocks must include at least one allowed pilot block.',
    };
  }

  const starterValidation = validateWorkspacePayload(raw.starterWorkspace);
  if (!starterValidation.ok) {
    return starterValidation;
  }
  const starterWorkspace = ensureStarterHasWhenRun(raw.starterWorkspace);

  if (!isPlainObject(raw.target)) {
    return {
      ok: false,
      code: ERROR_CODES.MALFORMED,
      message: 'TE_ITEM_LOAD requires a target object.',
    };
  }

  const measures = raw.target.measures;
  if (!Number.isInteger(measures) || measures < MIN_MEASURES || measures > MAX_MEASURES) {
    return {
      ok: false,
      code: ERROR_CODES.MALFORMED,
      message: `TE_ITEM_LOAD target.measures must be an integer in ${MIN_MEASURES}..${MAX_MEASURES}.`,
    };
  }

  if (!Array.isArray(raw.target.events)) {
    return {
      ok: false,
      code: ERROR_CODES.MALFORMED,
      message: 'TE_ITEM_LOAD requires target.events array.',
    };
  }

  const maxStep = measures * 16;
  const events = [];
  for (const ev of raw.target.events) {
    if (
      !isPlainObject(ev) ||
      !Number.isInteger(ev.step) ||
      ev.step < 0 ||
      ev.step >= maxStep ||
      typeof ev.sound !== 'string' ||
      !VALID_SOUNDS.has(ev.sound)
    ) {
      return {
        ok: false,
        code: ERROR_CODES.MALFORMED,
        message: 'TE_ITEM_LOAD target.events entries must have integer step in range and valid sound.',
      };
    }
    // Strip/ignore any `dur` or `duration` property: v1 targets are 1-step onset markers.
    events.push({ step: ev.step, sound: ev.sound });
  }
  events.sort((a, b) => {
    if (a.step !== b.step) return a.step - b.step;
    return (SOUND_RANK[a.sound] ?? 9) - (SOUND_RANK[b.sound] ?? 9);
  });

  let tempoBpm = DEFAULT_TEMPO_BPM;
  if (raw.tempoBpm !== undefined && raw.tempoBpm !== null) {
    if (!Number.isInteger(raw.tempoBpm) || raw.tempoBpm < MIN_TEMPO_BPM || raw.tempoBpm > MAX_TEMPO_BPM) {
      return {
        ok: false,
        code: ERROR_CODES.MALFORMED,
        message: `TE_ITEM_LOAD tempoBpm must be an integer in ${MIN_TEMPO_BPM}..${MAX_TEMPO_BPM}.`,
      };
    }
    tempoBpm = raw.tempoBpm;
  }

  const laneLabels = normalizeLaneLabels(raw.laneLabels);

  return {
    ok: true,
    item: Object.freeze({
      itemId,
      title,
      prompt: raw.prompt,
      toolboxBlocks: Object.freeze(toolboxBlocks),
      starterWorkspace,
      target: Object.freeze({
        measures,
        events: Object.freeze(events),
      }),
      tempoBpm,
      laneLabels,
      constraints,
    }),
  };
}

/**
 * Validates an incoming `TE_REQUEST_SUBMIT` message against the loaded `itemId`
 * and §6.1 `opId` format.
 */
export function parseRequestSubmitPayload(raw, activeItemId) {
  const rawOpId = typeof raw?.opId === 'string' ? raw.opId : undefined;
  if (!isPlainObject(raw) || typeof raw.opId !== 'string' || !OP_ID_PATTERN.test(raw.opId)) {
    return {
      ok: false,
      code: ERROR_CODES.MALFORMED,
      opId: rawOpId,
      message: 'TE_REQUEST_SUBMIT requires a valid opId (12-64 alphanumeric/_/- chars).',
    };
  }
  if (typeof raw.itemId !== 'string' || raw.itemId !== activeItemId) {
    return {
      ok: false,
      code: ERROR_CODES.ITEM_MISMATCH,
      opId: raw.opId,
      message: `TE_REQUEST_SUBMIT itemId "${String(raw.itemId)}" does not match active item "${String(activeItemId)}".`,
    };
  }
  return {
    ok: true,
    opId: raw.opId,
    itemId: raw.itemId,
  };
}

/**
 * Validates an incoming `TE_RESULT` message from TechExam.
 */
export function parseResultPayload(raw, activeItemId) {
  const rawOpId = typeof raw?.opId === 'string' ? raw.opId : undefined;
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      code: ERROR_CODES.MALFORMED,
      opId: rawOpId,
      message: 'TE_RESULT payload must be an object.',
    };
  }
  if (typeof raw.itemId !== 'string' || raw.itemId !== activeItemId) {
    return {
      ok: false,
      code: ERROR_CODES.ITEM_MISMATCH,
      opId: rawOpId,
      message: `TE_RESULT itemId "${String(raw.itemId)}" does not match active item "${String(activeItemId)}".`,
    };
  }
  if (typeof raw.opId !== 'string' || !OP_ID_PATTERN.test(raw.opId)) {
    return {
      ok: false,
      code: ERROR_CODES.MALFORMED,
      opId: rawOpId,
      message: 'TE_RESULT requires a valid opId.',
    };
  }
  if (typeof raw.status !== 'string' || !RESULT_STATUSES.includes(raw.status)) {
    return {
      ok: false,
      code: ERROR_CODES.MALFORMED,
      opId: raw.opId,
      message: `TE_RESULT has invalid status "${String(raw.status)}".`,
    };
  }

  const rawDetails = isPlainObject(raw.details) ? raw.details : {};
  const toCount = (val) => (Number.isFinite(Number(val)) && Number(val) >= 0 ? Math.trunc(Number(val)) : 0);
  const constraintWarnings = Array.isArray(rawDetails.constraintWarnings)
    ? rawDetails.constraintWarnings.filter((w) => typeof w === 'string' && w.trim()).map((w) => w.trim())
    : [];

  return {
    ok: true,
    result: {
      opId: raw.opId,
      itemId: raw.itemId,
      status: raw.status,
      summary: typeof raw.summary === 'string' ? raw.summary : '',
      details: {
        matchedEvents: toCount(rawDetails.matchedEvents),
        targetEvents: toCount(rawDetails.targetEvents),
        missingEvents: toCount(rawDetails.missingEvents),
        extraEvents: toCount(rawDetails.extraEvents),
        constraintWarnings,
      },
    },
  };
}

/**
 * Evaluates the workspace locally for timeline visualization, audio scheduling,
 * and non-authoritative preview hints. Official grading comes strictly from `TE_RESULT`.
 */
export function evaluatePracticeHint(workspaceJson, item) {
  try {
    const program = convertWorkspaceToProgram(workspaceJson);
    const evalResult = evaluateProgram(program);
    const overflow = evalResult.overflow
      ? {
          reason: evalResult.overflow.reason === 'visit_budget' ? 'visit_budget' : 'max_steps',
          blockId: evalResult.overflow.blockId ?? null,
          step: evalResult.overflow.step ?? 0,
        }
      : null;
    const hintMatch = item?.target
      ? matchChallenge(evalResult, {
          target: item.target,
          requiresRepeat: Boolean(item.constraints?.requiresRepeat),
        })
      : null;

    return {
      ok: true,
      program,
      evalResult,
      overflow,
      hintMatch,
    };
  } catch (err) {
    return {
      ok: false,
      program: null,
      evalResult: null,
      overflow: null,
      hintMatch: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
