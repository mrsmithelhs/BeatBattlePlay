/**
 * Pure BeatBlocks `rhythm-program-v1` tree-walker evaluator and challenge matcher.
 *
 * Pure ES module: zero DOM, zero Web Audio, zero wall-clock reads, zero codegen, zero eval.
 * Note on `play_together`: when parallel branches emit identical `(step, sound)` with
 * differing active effects, deduplicated audio/timeline output resolves last-traversed wins
 * while `rawEvents` preserves both conformance hits.
 */

import {
  DEFAULT_EFFECT_STATE,
  EFFECT_VALUES,
  MAX_STEPS,
  TRIGGER_IDS,
  TRIGGER_START_MODES,
} from '../config.js';

export const DEFAULT_MAX_STEPS = MAX_STEPS;
export const DEFAULT_MAX_NODE_VISITS = 100_000;
export const MAX_FUNCTION_INLINE_DEPTH = 4;

const VALID_TRIGGER_ID_SET = new Set(TRIGGER_IDS);
const VALID_TRIGGER_START_SET = new Set(TRIGGER_START_MODES);

function cloneEffects(eff) {
  return {
    volume: eff?.volume ?? DEFAULT_EFFECT_STATE.volume,
    filter: eff?.filter ?? DEFAULT_EFFECT_STATE.filter,
    delay: eff?.delay ?? DEFAULT_EFFECT_STATE.delay,
  };
}

const BEATBATTLE_SOUND_ORDER = Object.freeze({
  kick: 0,
  snare: 1,
  hat: 2,
});

function compareStringsAsc(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function compareBeatBattleSound(a, b) {
  const rankA = Object.prototype.hasOwnProperty.call(BEATBATTLE_SOUND_ORDER, a)
    ? BEATBATTLE_SOUND_ORDER[a]
    : 3;
  const rankB = Object.prototype.hasOwnProperty.call(BEATBATTLE_SOUND_ORDER, b)
    ? BEATBATTLE_SOUND_ORDER[b]
    : 3;
  if (rankA !== rankB) return rankA - rankB;
  return compareStringsAsc(a, b);
}

function compareSpanKind(a, b) {
  if (a === b) return 0;
  if (a === 'rest') return 1;
  if (b === 'rest') return -1;
  return compareBeatBattleSound(a, b);
}

function countNodeList(nodes) {
  let placed = 0;
  let musicLab = 0;

  if (!Array.isArray(nodes)) {
    return { placed, musicLab };
  }

  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    placed += 1;
    musicLab += 1;

    if (node.type === 'repeat' || node.type === 'sequential' || node.type === 'define') {
      const inner = countNodeList(node.body);
      placed += inner.placed;
      musicLab += inner.musicLab;
    } else if (node.type === 'together' && Array.isArray(node.branches)) {
      for (const branch of node.branches) {
        const inner = countNodeList(branch);
        placed += inner.placed;
        musicLab += inner.musicLab;
        if (Array.isArray(branch) && branch.length >= 2) {
          musicLab += 1;
        }
      }
    }
  }

  return { placed, musicLab };
}

function getNodeBlockId(node) {
  if (!node || typeof node !== 'object') return null;
  if (typeof node.blockId === 'string' && node.blockId.length > 0) return node.blockId;
  if (typeof node._blockId === 'string' && node._blockId.length > 0) return node._blockId;
  return null;
}

function evaluateSequence(nodes, functionsByName, { maxSteps, maxNodeVisits, maxFunctionDepth }) {
  const state = {
    rawEvents: [],
    rawSpans: [],
    rawEffectPins: [],
    effectEvents: [],
    effectState: cloneEffects(DEFAULT_EFFECT_STATE),
    overflow: null,
    stopped: false,
    hasRepeat: false,
    maxRepeatDepth: 0,
    hasPlaySequential: false,
    hasPlaySequentialInTogether: false,
    visits: 0,
  };

  function execSequence(nodeList, startStep, callStack, repeatDepth = 0, togetherDepth = 0) {
    let cursor = startStep;
    if (!Array.isArray(nodeList)) return cursor;

    for (const node of nodeList) {
      if (state.stopped) break;
      if (!node || typeof node !== 'object') continue;
      state.visits += 1;
      if (state.visits > maxNodeVisits) {
        state.stopped = true;
        state.overflow = {
          blockId: getNodeBlockId(node),
          step: cursor,
          reason: 'visit_budget',
        };
        return cursor;
      }

      switch (node.type) {
        case 'play': {
          const dur = Number(node.dur);
          if (!Number.isFinite(dur) || dur < 0) {
            throw new Error(`Invalid play duration: ${String(node.dur)}`);
          }
          if (cursor + dur > maxSteps) {
            state.stopped = true;
            state.overflow = { blockId: getNodeBlockId(node), step: cursor, reason: 'max_steps' };
            return cursor;
          }
          const snapshotEffects = cloneEffects(state.effectState);
          state.rawEvents.push({
            step: cursor,
            sound: String(node.sound),
            dur,
            effects: snapshotEffects,
          });
          state.rawSpans.push({
            step: cursor,
            duration: dur,
            kind: String(node.sound),
            blockId: getNodeBlockId(node),
            effects: cloneEffects(snapshotEffects),
          });
          cursor += dur;
          break;
        }

        case 'setEffect': {
          const effect = String(node.effect ?? '');
          const value = String(node.value ?? '');
          if (!Object.hasOwn(EFFECT_VALUES, effect) || !EFFECT_VALUES[effect].includes(value)) {
            throw new Error(
              `Invalid effect "${effect}=${value}" on block "${getNodeBlockId(node) ?? 'unknown'}"`,
            );
          }
          state.effectState[effect] = value;
          const blockId = getNodeBlockId(node);
          state.effectEvents.push({
            when: cursor,
            effect,
            value,
            blockId,
          });
          state.rawEffectPins.push({
            step: cursor,
            effect,
            value,
            blockId,
            inLoop: repeatDepth > 0,
          });
          break;
        }

        case 'rest': {
          const dur = Number(node.dur);
          if (!Number.isFinite(dur) || dur < 0) {
            throw new Error(`Invalid rest duration: ${String(node.dur)}`);
          }
          if (cursor + dur > maxSteps) {
            state.stopped = true;
            state.overflow = { blockId: getNodeBlockId(node), step: cursor, reason: 'max_steps' };
            return cursor;
          }
          state.rawSpans.push({
            step: cursor,
            duration: dur,
            kind: 'rest',
            blockId: getNodeBlockId(node),
          });
          cursor += dur;
          break;
        }

        case 'repeat': {
          const times = Math.max(0, Math.trunc(Number(node.times ?? 0)));
          const body = Array.isArray(node.body) ? node.body : [];
          if (times === 0 || body.length === 0) {
            break;
          }
          const eventsBefore = state.rawEvents.length;
          const nextRepeatDepth = times > 1 ? repeatDepth + 1 : repeatDepth;
          for (let i = 0; i < times; i++) {
            state.visits += 1;
            if (state.visits > maxNodeVisits) {
              state.stopped = true;
              state.overflow = {
                blockId: getNodeBlockId(node),
                step: cursor,
                reason: 'visit_budget',
              };
              return cursor;
            }
            cursor = execSequence(body, cursor, callStack, nextRepeatDepth, togetherDepth);
            if (state.stopped) return cursor;
          }
          if (times > 1 && state.rawEvents.length > eventsBefore) {
            state.hasRepeat = true;
            if (nextRepeatDepth > state.maxRepeatDepth) {
              state.maxRepeatDepth = nextRepeatDepth;
            }
          }
          break;
        }

        case 'sequential': {
          const body = Array.isArray(node.body) ? node.body : [];
          if (body.length === 0) {
            break;
          }
          const eventsBefore = state.rawEvents.length;
          cursor = execSequence(body, cursor, callStack, repeatDepth, togetherDepth);
          if (!state.stopped && state.rawEvents.length > eventsBefore) {
            state.hasPlaySequential = true;
            if (togetherDepth > 0) {
              state.hasPlaySequentialInTogether = true;
            }
          }
          break;
        }

        case 'together': {
          const branches = Array.isArray(node.branches) ? node.branches : [];
          let maxBranchEnd = cursor;
          for (const branch of branches) {
            const branchEnd = execSequence(branch, cursor, callStack, repeatDepth, togetherDepth + 1);
            if (state.stopped) return branchEnd;
            if (branchEnd > maxBranchEnd) {
              maxBranchEnd = branchEnd;
            }
          }
          cursor = maxBranchEnd;
          break;
        }

        case 'call': {
          const fnName = String(node.name ?? '');
          const fnNode = functionsByName.get(fnName);
          if (!fnNode) break;
          if (callStack.includes(fnName)) {
            throw new Error(`Recursive function call detected: "${fnName}"`);
          }
          if (callStack.length >= maxFunctionDepth) {
            throw new Error(
              `Function call depth exceeds MAX_FUNCTION_INLINE_DEPTH (${maxFunctionDepth}) at "${fnName}"`,
            );
          }
          cursor = execSequence(fnNode.body, cursor, [...callStack, fnName], repeatDepth, togetherDepth);
          break;
        }

        case 'define':
          break;

        default:
          throw new Error(`Unknown program node type: "${String(node.type)}"`);
      }
    }

    return cursor;
  }

  const endStep = execSequence(nodes, 0, []);

  // 1. TechExam conformance event stream (unmerged, sorted step -> sound asc -> dur asc).
  const conformanceEvents = state.rawEvents
    .map((ev) => ({ step: ev.step, sound: ev.sound, dur: ev.dur }))
    .sort((a, b) => {
      if (a.step !== b.step) return a.step - b.step;
      const s = compareStringsAsc(a.sound, b.sound);
      if (s !== 0) return s;
      return a.dur - b.dur;
    });

  // 2. BeatBattle-canonical event list (deduped (step, sound), sorted step -> kick, snare, hat).
  const eventMap = new Map();
  for (const ev of state.rawEvents) {
    const key = `${ev.step}\0${ev.sound}`;
    const existing = eventMap.get(key);
    if (!existing) {
      eventMap.set(key, {
        step: ev.step,
        sound: ev.sound,
        effects: cloneEffects(ev.effects),
      });
    } else {
      existing.effects = cloneEffects(ev.effects);
    }
  }
  const events = Array.from(eventMap.values()).sort((a, b) => {
    if (a.step !== b.step) return a.step - b.step;
    return compareBeatBattleSound(a.sound, b.sound);
  });

  // 3. Timeline/playback spans (merged by (step, kind), preserving all contributing blockIds).
  const spanMap = new Map();
  for (const raw of state.rawSpans) {
    const key = `${raw.step}\0${raw.kind}`;
    let span = spanMap.get(key);
    if (!span) {
      span = {
        step: raw.step,
        duration: raw.duration,
        kind: raw.kind,
        blockIds: [],
        ...(raw.kind !== 'rest' ? { effects: cloneEffects(raw.effects) } : {}),
      };
      spanMap.set(key, span);
    } else {
      if (raw.duration > span.duration) {
        span.duration = raw.duration;
      }
      if (raw.kind !== 'rest') {
        span.effects = cloneEffects(raw.effects);
      }
    }
    if (raw.blockId && !span.blockIds.includes(raw.blockId)) {
      span.blockIds.push(raw.blockId);
    }
  }
  const spans = Array.from(spanMap.values()).sort((a, b) => {
    if (a.step !== b.step) return a.step - b.step;
    return compareSpanKind(a.kind, b.kind);
  });

  const seenPins = new Set();
  const effectPins = [];
  for (const pin of state.rawEffectPins) {
    const pinKey = `${pin.step}\0${pin.effect}\0${pin.value}\0${pin.blockId ?? ''}`;
    if (!seenPins.has(pinKey)) {
      seenPins.add(pinKey);
      effectPins.push(pin);
    }
  }

  const length = endStep;
  const measures = Math.max(1, Math.ceil(length / 16));

  return {
    conformanceEvents,
    endStep,
    events,
    length,
    measures,
    spans,
    effectPins,
    effectEvents: state.effectEvents,
    overflow: state.overflow,
    hasRepeat: state.hasRepeat,
    maxRepeatDepth: state.maxRepeatDepth,
    hasPlaySequential: state.hasPlaySequential,
    hasPlaySequentialInTogether: state.hasPlaySequentialInTogether,
  };
}

/**
 * Evaluates a `rhythm-program-v1` program tree deterministically.
 *
 * @param {{ schemaVersion?: number, program?: Array<object>, triggers?: Array<object> } | Array<object>} programTree
 * @param {{ maxSteps?: number, maxNodeVisits?: number, maxFunctionDepth?: number }} [options]
 */
export function evaluateProgram(programTree, options = {}) {
  const maxSteps =
    typeof options.maxSteps === 'number' && Number.isFinite(options.maxSteps)
      ? options.maxSteps
      : DEFAULT_MAX_STEPS;
  const maxNodeVisits =
    typeof options.maxNodeVisits === 'number' && Number.isFinite(options.maxNodeVisits)
      ? options.maxNodeVisits
      : DEFAULT_MAX_NODE_VISITS;
  const maxFunctionDepth =
    typeof options.maxFunctionDepth === 'number' && Number.isFinite(options.maxFunctionDepth)
      ? options.maxFunctionDepth
      : MAX_FUNCTION_INLINE_DEPTH;

  const rootNodes = Array.isArray(programTree)
    ? programTree
    : Array.isArray(programTree?.program)
      ? programTree.program
      : [];

  const counts = countNodeList(rootNodes);
  const functionsByName = new Map();
  const mainNodes = [];
  const rawTriggerNodes = Array.isArray(programTree?.triggers) ? [...programTree.triggers] : [];

  for (const node of rootNodes) {
    if (!node || typeof node !== 'object') continue;
    if (node.type === 'define') {
      if (typeof node.name === 'string' && node.name.length > 0) {
        functionsByName.set(node.name, node);
      }
    } else if (node.type === 'whenTriggered') {
      rawTriggerNodes.push(node);
    } else {
      mainNodes.push(node);
    }
  }

  const evalOptions = { maxSteps, maxNodeVisits, maxFunctionDepth };
  const mainResult = evaluateSequence(mainNodes, functionsByName, evalOptions);

  const seenTriggerIds = new Set();
  const triggers = [];
  for (const trigNode of rawTriggerNodes) {
    if (!trigNode || typeof trigNode !== 'object') continue;
    const id = String(trigNode.id ?? '');
    if (!VALID_TRIGGER_ID_SET.has(id)) {
      throw new Error(`Invalid trigger ID "${id}" on block "${getNodeBlockId(trigNode) ?? 'unknown'}"`);
    }
    const startMode = String(trigNode.startMode ?? 'next_measure');
    if (!VALID_TRIGGER_START_SET.has(startMode)) {
      throw new Error(
        `Invalid trigger startMode "${startMode}" on block "${getNodeBlockId(trigNode) ?? 'unknown'}"`,
      );
    }
    if (seenTriggerIds.has(id)) continue;
    seenTriggerIds.add(id);

    const trigResult = evaluateSequence(
      Array.isArray(trigNode.body) ? trigNode.body : [],
      functionsByName,
      evalOptions,
    );
    triggers.push({
      id,
      startMode,
      measures: trigResult.measures,
      length: trigResult.length,
      events: trigResult.events,
      spans: trigResult.spans,
      effectPins: trigResult.effectPins,
      effectEvents: trigResult.effectEvents,
      overflow: trigResult.overflow,
      blockId: getNodeBlockId(trigNode),
      hasRepeat: trigResult.hasRepeat,
      maxRepeatDepth: trigResult.maxRepeatDepth,
      hasPlaySequential: trigResult.hasPlaySequential,
      hasPlaySequentialInTogether: trigResult.hasPlaySequentialInTogether,
    });
  }
  triggers.sort((a, b) => Number(a.id) - Number(b.id));

  return {
    ...mainResult,
    placedBlockCount: counts.placed,
    musicLabBlockCount: counts.musicLab,
    triggers,
  };
}

function eventsEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].step !== b[i].step || a[i].sound !== b[i].sound) {
      return false;
    }
  }
  return true;
}

function eventsEffectsEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ea = cloneEffects(a[i]?.effects);
    const eb = cloneEffects(b[i]?.effects);
    if (ea.volume !== eb.volume || ea.filter !== eb.filter || ea.delay !== eb.delay) {
      return false;
    }
  }
  return true;
}

/**
 * Checks whether an evaluated program matches a BeatBlocks challenge.
 *
 * @param {ReturnType<typeof evaluateProgram>} evalResult
 * @param {{
 *   target: { events: Array<{step:number,sound:string,effects?:object}>, measures: number },
 *   matchEffects?: boolean,
 *   requiresRepeat?: boolean,
 *   requiresNestedRepeat?: boolean,
 *   requiresPlaySequential?: boolean,
 * }} challenge
 * @returns {{ matched: boolean, reason: string }}
 */
export function matchChallenge(evalResult, challenge) {
  if (!evalResult || !challenge || !challenge.target) {
    return { matched: false, reason: 'invalid_input' };
  }
  if (evalResult.overflow) {
    return { matched: false, reason: 'overflow' };
  }
  if (!eventsEqual(evalResult.events, challenge.target.events)) {
    return { matched: false, reason: 'events_mismatch' };
  }
  if (evalResult.measures !== challenge.target.measures) {
    return { matched: false, reason: 'measures_mismatch' };
  }
  if (challenge.matchEffects && !eventsEffectsEqual(evalResult.events, challenge.target.events)) {
    return { matched: false, reason: 'effects_mismatch' };
  }
  if ((challenge.requiresRepeat || challenge.requiresNestedRepeat) && !evalResult.hasRepeat) {
    return { matched: false, reason: 'repeat_required' };
  }
  if (challenge.requiresNestedRepeat && (evalResult.maxRepeatDepth ?? 0) < 2) {
    return { matched: false, reason: 'nested_repeat_required' };
  }
  if (challenge.requiresPlaySequential && !evalResult.hasPlaySequentialInTogether) {
    return { matched: false, reason: 'sequential_required' };
  }
  if (challenge.matchTriggers || Array.isArray(challenge.target?.triggers)) {
    const targetTriggers = Array.isArray(challenge.target?.triggers)
      ? [...challenge.target.triggers].sort((a, b) => Number(a.id) - Number(b.id))
      : [];
    const actualTriggers = Array.isArray(evalResult.triggers)
      ? [...evalResult.triggers].sort((a, b) => Number(a.id) - Number(b.id))
      : [];

    if (actualTriggers.some((t) => Boolean(t?.overflow))) {
      return { matched: false, reason: 'overflow' };
    }
    if (actualTriggers.length !== targetTriggers.length) {
      return { matched: false, reason: 'triggers_mismatch' };
    }
    for (let i = 0; i < targetTriggers.length; i++) {
      if (String(actualTriggers[i]?.id) !== String(targetTriggers[i]?.id)) {
        return { matched: false, reason: 'triggers_mismatch' };
      }
    }
    for (let i = 0; i < targetTriggers.length; i++) {
      const targetTrig = targetTriggers[i];
      const actualTrig = actualTriggers[i];
      if (targetTrig.startMode && actualTrig.startMode !== targetTrig.startMode) {
        return { matched: false, reason: 'trigger_mode_mismatch' };
      }
      if (!eventsEqual(actualTrig.events, targetTrig.events)) {
        return { matched: false, reason: 'trigger_events_mismatch' };
      }
      if (targetTrig.measures !== undefined && actualTrig.measures !== targetTrig.measures) {
        return { matched: false, reason: 'trigger_events_mismatch' };
      }
      if (
        (challenge.matchEffects || targetTrig.matchEffects) &&
        !eventsEffectsEqual(actualTrig.events, targetTrig.events)
      ) {
        return { matched: false, reason: 'trigger_effects_mismatch' };
      }
    }
  }
  return { matched: true, reason: 'matched' };
}
