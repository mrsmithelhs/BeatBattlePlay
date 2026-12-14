/**
 * Blockly Slice 1 block definitions, flat flyout builder, and unattached-block visual state.
 * Block type IDs and field/input names match `site/src/beatblocks/converter.js` strictly.
 */

import {
  BEATBLOCKS_BLOCK_COLORS,
  MAX_REPEAT_TIMES,
  MIN_REPEAT_TIMES,
  TRIGGER_IDS,
} from '../../config.js';
import { FROZEN_BLOCK_IDS } from '../converter.js';

export const UNATTACHED_DISABLED_REASON = 'bb_unattached';
export const DUPLICATE_TRIGGER_DISABLED_REASON = 'bb_duplicate_trigger';

const registeredByLib = new WeakMap();

export function refreshSoundLaneLabels(workspace) {
  if (!workspace || typeof workspace.getBlocksByType !== 'function') return;
  for (const block of workspace.getBlocksByType(FROZEN_BLOCK_IDS.PLAY_DRUM, false)) {
    const field = block?.getField?.('SOUND');
    if (!field) continue;
    field.getOptions?.(false);
    if (typeof field.setValue === 'function') {
      field.setValue(field.getValue(), false);
    }
    field.forceRerender?.();
  }
}

export function registerBeatBlocks(Blockly, strings, options = {}) {
  const getLaneLabels = typeof options?.getLaneLabels === 'function' ? options.getLaneLabels : null;
  let entry = registeredByLib.get(Blockly);
  if (entry) {
    entry.getLaneLabels = getLaneLabels;
    return;
  }
  entry = { getLaneLabels };
  registeredByLib.set(Blockly, entry);

  Blockly.Blocks[FROZEN_BLOCK_IDS.WHEN_RUN] = {
    init() {
      this.appendDummyInput().appendField(strings.blockWhenRun);
      this.setNextStatement(true, null);
      this.setColour(BEATBLOCKS_BLOCK_COLORS.whenRun);
      this.setDeletable(false);
    },
  };

  Blockly.Blocks[FROZEN_BLOCK_IDS.PLAY_DRUM] = {
    init() {
      const soundOptions = () => {
        const custom = entry.getLaneLabels?.();
        return [
          [(typeof custom?.kick === 'string' && custom.kick.trim()) || strings.soundOptionKick, 'kick'],
          [(typeof custom?.snare === 'string' && custom.snare.trim()) || strings.soundOptionSnare, 'snare'],
          [(typeof custom?.hat === 'string' && custom.hat.trim()) || strings.soundOptionHat, 'hat'],
        ];
      };
      const durOptions = [
        [strings.durPlay1, '1'],
        [strings.durPlay2, '2'],
        [strings.durPlay4, '4'],
      ];
      this.appendDummyInput()
        .appendField(strings.blockPlayPrefix)
        .appendField(new Blockly.FieldDropdown(soundOptions), 'SOUND')
        .appendField(strings.blockForLabel)
        .appendField(new Blockly.FieldDropdown(durOptions), 'DUR');
      this.setPreviousStatement(true, null);
      this.setNextStatement(true, null);
      this.setColour(BEATBLOCKS_BLOCK_COLORS.playDrum);
    },
  };

  Blockly.Blocks[FROZEN_BLOCK_IDS.REST] = {
    init() {
      const restOptions = [
        [strings.durRest1, '1'],
        [strings.durRest2, '2'],
        [strings.durRest4, '4'],
        [strings.durRest8, '8'],
        [strings.durRest16, '16'],
      ];
      this.appendDummyInput()
        .appendField(strings.blockRestPrefix)
        .appendField(new Blockly.FieldDropdown(restOptions), 'DUR');
      this.setPreviousStatement(true, null);
      this.setNextStatement(true, null);
      this.setColour(BEATBLOCKS_BLOCK_COLORS.rest);
    },
  };

  Blockly.Blocks[FROZEN_BLOCK_IDS.REPEAT] = {
    init() {
      this.appendDummyInput()
        .appendField(strings.blockRepeatPrefix)
        .appendField(
          new Blockly.FieldNumber(4, MIN_REPEAT_TIMES, MAX_REPEAT_TIMES, 1),
          'TIMES',
        )
        .appendField(strings.blockTimesSuffix);
      this.appendStatementInput('DO').setCheck(null).appendField(strings.blockDo);
      this.setPreviousStatement(true, null);
      this.setNextStatement(true, null);
      this.setColour(BEATBLOCKS_BLOCK_COLORS.repeat);
    },
  };

  Blockly.Blocks[FROZEN_BLOCK_IDS.PLAY_TOGETHER] = {
    init() {
      this.appendDummyInput().appendField(strings.blockPlayTogether);
      this.appendStatementInput('DO').setCheck(null);
      this.setPreviousStatement(true, null);
      this.setNextStatement(true, null);
      this.setColour(BEATBLOCKS_BLOCK_COLORS.playTogether);
    },
  };

  Blockly.Blocks[FROZEN_BLOCK_IDS.PLAY_IN_ORDER] = {
    init() {
      this.appendDummyInput().appendField(strings.blockPlayInOrder);
      this.appendStatementInput('DO').setCheck(null);
      this.setPreviousStatement(true, null);
      this.setNextStatement(true, null);
      this.setColour(BEATBLOCKS_BLOCK_COLORS.playInOrder);
    },
  };

  Blockly.Blocks[FROZEN_BLOCK_IDS.SET_EFFECT] = {
    init() {
      const effectOptions = [
        [strings.effectNameVolume, 'volume'],
        [strings.effectNameFilter, 'filter'],
        [strings.effectNameDelay, 'delay'],
      ];
      const valueOptionsByEffect = {
        volume: [
          [strings.effectValueFull, 'full'],
          [strings.effectValueMedium, 'medium'],
          [strings.effectValueLow, 'low'],
        ],
        filter: [
          [strings.effectValueOff, 'off'],
          [strings.effectValueMedium, 'medium'],
          [strings.effectValueLow, 'low'],
        ],
        delay: [
          [strings.effectValueOff, 'off'],
          [strings.effectValueHigh, 'high'],
          [strings.effectValueLow, 'low'],
        ],
      };
      const defaultValueByEffect = {
        volume: 'full',
        filter: 'off',
        delay: 'off',
      };

      const effectDropdown = new Blockly.FieldDropdown(effectOptions);
      const valueDropdown = new Blockly.FieldDropdown(function () {
        const block = this.getSourceBlock?.();
        const effectName =
          block?.bbPendingEffect_ ||
          block?.getFieldValue?.('EFFECT_NAME') ||
          'volume';
        return valueOptionsByEffect[effectName] ?? valueOptionsByEffect.volume;
      });

      effectDropdown.setValidator(function (newEffect) {
        if (!Object.hasOwn(valueOptionsByEffect, newEffect)) {
          return null;
        }
        const block = this.getSourceBlock?.();
        const prevEffect = this.getValue?.();
        const valueField = block?.getField?.('EFFECT_VALUE');
        if (block && valueField && newEffect !== prevEffect) {
          block.bbPendingEffect_ = newEffect;
          try {
            valueField.getOptions(false);
            const allowed = valueOptionsByEffect[newEffect].map(([, v]) => v);
            const defaultVal = defaultValueByEffect[newEffect];
            const eventsEnabled =
              typeof Blockly.Events?.isEnabled === 'function' ? Blockly.Events.isEnabled() : true;
            if (eventsEnabled && block.rendered) {
              valueField.setValue(defaultVal);
            } else if (!allowed.includes(valueField.getValue())) {
              valueField.setValue(defaultVal);
            }
          } finally {
            delete block.bbPendingEffect_;
          }
        }
        return newEffect;
      });

      this.appendDummyInput()
        .appendField(strings.blockSetEffectPrefix)
        .appendField(effectDropdown, 'EFFECT_NAME')
        .appendField(strings.blockSetEffectTo)
        .appendField(valueDropdown, 'EFFECT_VALUE');
      this.setPreviousStatement(true, null);
      this.setNextStatement(true, null);
      this.setColour(BEATBLOCKS_BLOCK_COLORS.setEffect);
    },
  };

  Blockly.Blocks[FROZEN_BLOCK_IDS.WHEN_TRIGGERED] = {
    init() {
      const triggerIdOptions = TRIGGER_IDS.map((id) => [id, id]);
      const startOptions = [
        [strings.triggerStartNextMeasure, 'next_measure'],
        [strings.triggerStartImmediately, 'immediately'],
      ];
      this.appendDummyInput()
        .appendField(strings.blockWhenTriggeredPrefix)
        .appendField(new Blockly.FieldDropdown(triggerIdOptions), 'TRIGGER_ID')
        .appendField(strings.blockWhenTriggeredMid)
        .appendField(new Blockly.FieldDropdown(startOptions), 'TRIGGER_START')
        .appendField(strings.blockWhenTriggeredDo);
      this.setNextStatement(true, null);
      this.setColour(BEATBLOCKS_BLOCK_COLORS.whenTriggered);
      this.setDeletable(true);
    },
  };
}

const FLYOUT_TEMPLATES = Object.freeze({
  [FROZEN_BLOCK_IDS.PLAY_DRUM]: [
    { kind: 'block', type: FROZEN_BLOCK_IDS.PLAY_DRUM, fields: { SOUND: 'kick', DUR: '4' } },
    { kind: 'block', type: FROZEN_BLOCK_IDS.PLAY_DRUM, fields: { SOUND: 'snare', DUR: '4' } },
    { kind: 'block', type: FROZEN_BLOCK_IDS.PLAY_DRUM, fields: { SOUND: 'hat', DUR: '2' } },
  ],
  [FROZEN_BLOCK_IDS.REST]: [
    { kind: 'block', type: FROZEN_BLOCK_IDS.REST, fields: { DUR: '4' } },
  ],
  [FROZEN_BLOCK_IDS.REPEAT]: [
    { kind: 'block', type: FROZEN_BLOCK_IDS.REPEAT, fields: { TIMES: 4 } },
  ],
  [FROZEN_BLOCK_IDS.PLAY_TOGETHER]: [
    { kind: 'block', type: FROZEN_BLOCK_IDS.PLAY_TOGETHER },
  ],
  [FROZEN_BLOCK_IDS.PLAY_IN_ORDER]: [
    { kind: 'block', type: FROZEN_BLOCK_IDS.PLAY_IN_ORDER },
  ],
  [FROZEN_BLOCK_IDS.SET_EFFECT]: [
    {
      kind: 'block',
      type: FROZEN_BLOCK_IDS.SET_EFFECT,
      fields: { EFFECT_NAME: 'volume', EFFECT_VALUE: 'full' },
    },
  ],
  [FROZEN_BLOCK_IDS.WHEN_TRIGGERED]: [
    {
      kind: 'block',
      type: FROZEN_BLOCK_IDS.WHEN_TRIGGERED,
      fields: { TRIGGER_ID: '1', TRIGGER_START: 'next_measure' },
    },
  ],
});

/**
 * Builds a flat flyout toolbox definition (no category tree) for the challenge's allowed blocks.
 */
export function buildFlatFlyoutToolbox(blockTypes) {
  const contents = [];
  const seen = new Set();
  for (const type of blockTypes) {
    if (seen.has(type)) continue;
    seen.add(type);
    const items = FLYOUT_TEMPLATES[type];
    if (items) {
      for (const item of items) {
        contents.push({ ...item, fields: item.fields ? { ...item.fields } : undefined });
      }
    }
  }
  return {
    kind: 'flyoutToolbox',
    contents,
  };
}

/**
 * Marks blocks not reachable from `bb_when_run` or active `bb_when_triggered` (first per `1..4`)
 * as disabled with `bb_unattached`, and duplicate same-number `bb_when_triggered` chains
 * as disabled with `bb_duplicate_trigger`, so students see clear feedback and `converter.js` ignores them.
 */
export function syncAttachedBlockStates(
  Blockly,
  workspace,
  unattachedTooltip,
  duplicateTriggerTooltip = '',
) {
  if (!workspace) return { duplicateTriggerIds: [] };

  const reachableIds = new Set();
  const duplicateChainIds = new Set();
  const duplicateTriggerIds = new Set();
  const seenTriggerIds = new Set();

  const whenRunBlocks = workspace.getBlocksByType(FROZEN_BLOCK_IDS.WHEN_RUN, false);
  const whenTriggeredBlocks =
    typeof workspace.getTopBlocks === 'function'
      ? workspace.getTopBlocks(true).filter((b) => b?.type === FROZEN_BLOCK_IDS.WHEN_TRIGGERED)
      : workspace
          .getBlocksByType(FROZEN_BLOCK_IDS.WHEN_TRIGGERED, false)
          .filter((b) => b?.type === FROZEN_BLOCK_IDS.WHEN_TRIGGERED);

  function markChain(block, targetSet) {
    let curr = block;
    while (curr) {
      if (targetSet.has(curr.id)) break;
      targetSet.add(curr.id);
      if (Array.isArray(curr.inputList)) {
        for (const input of curr.inputList) {
          const child = input?.connection?.targetBlock?.();
          if (child) {
            markChain(child, targetSet);
          }
        }
      }
      curr = curr.getNextBlock();
    }
  }

  if (whenRunBlocks.length > 0) {
    markChain(whenRunBlocks[0], reachableIds);
  }

  for (const trigHat of whenTriggeredBlocks) {
    const manualDisabled =
      typeof trigHat.getDisabledReasons === 'function' &&
      [...trigHat.getDisabledReasons()].some(
        (reason) =>
          reason !== DUPLICATE_TRIGGER_DISABLED_REASON && reason !== UNATTACHED_DISABLED_REASON,
      );
    if (manualDisabled) {
      markChain(trigHat, reachableIds);
      continue;
    }
    const trigId = String(trigHat.getFieldValue?.('TRIGGER_ID') ?? '1');
    if (!seenTriggerIds.has(trigId)) {
      seenTriggerIds.add(trigId);
      markChain(trigHat, reachableIds);
    } else {
      duplicateTriggerIds.add(trigId);
      markChain(trigHat, duplicateChainIds);
    }
  }

  const prevRecordUndo = Blockly.Events.getRecordUndo();
  Blockly.Events.setRecordUndo(false);
  try {
    for (const block of workspace.getAllBlocks(false)) {
      const isAttached = reachableIds.has(block.id);
      const isDuplicate = !isAttached && duplicateChainIds.has(block.id);

      const hasUnattached =
        typeof block.hasDisabledReason === 'function'
          ? block.hasDisabledReason(UNATTACHED_DISABLED_REASON)
          : block.getDisabledReasons?.()?.has?.(UNATTACHED_DISABLED_REASON);
      const hasDup =
        typeof block.hasDisabledReason === 'function'
          ? block.hasDisabledReason(DUPLICATE_TRIGGER_DISABLED_REASON)
          : block.getDisabledReasons?.()?.has?.(DUPLICATE_TRIGGER_DISABLED_REASON);

      if (isAttached) {
        if (hasUnattached) block.setDisabledReason(false, UNATTACHED_DISABLED_REASON);
        if (hasDup) block.setDisabledReason(false, DUPLICATE_TRIGGER_DISABLED_REASON);
        if (block.__bbUnattachedTooltip || block.__bbDuplicateTooltip) {
          block.setTooltip('');
          block.__bbUnattachedTooltip = false;
          block.__bbDuplicateTooltip = false;
        }
      } else if (isDuplicate) {
        if (hasUnattached) block.setDisabledReason(false, UNATTACHED_DISABLED_REASON);
        if (!hasDup) block.setDisabledReason(true, DUPLICATE_TRIGGER_DISABLED_REASON);
        if (!block.__bbDuplicateTooltip) {
          block.setTooltip(duplicateTriggerTooltip || unattachedTooltip);
          block.__bbDuplicateTooltip = true;
          block.__bbUnattachedTooltip = false;
        }
      } else {
        if (hasDup) block.setDisabledReason(false, DUPLICATE_TRIGGER_DISABLED_REASON);
        if (!hasUnattached) block.setDisabledReason(true, UNATTACHED_DISABLED_REASON);
        if (!block.__bbUnattachedTooltip) {
          block.setTooltip(unattachedTooltip);
          block.__bbUnattachedTooltip = true;
          block.__bbDuplicateTooltip = false;
        }
      }
    }
  } finally {
    Blockly.Events.setRecordUndo(prevRecordUndo);
  }

  return {
    duplicateTriggerIds: [...duplicateTriggerIds].sort((a, b) => Number(a) - Number(b)),
  };
}

/**
 * Returns a deep-cloned workspace JSON with numeric `DUR` fields coerced to strings
 * so Blockly `FieldDropdown` options (`'1'`, `'2'`, `'4'`, `'8'`, `'16'`) match
 * `challenges.js` starter/reference JSONs (`DUR: 4`) without warnings.
 */
export function normalizeWorkspaceForBlockly(workspaceJson) {
  if (!workspaceJson || typeof workspaceJson !== 'object') return workspaceJson;
  const clone = structuredClone(workspaceJson);

  function visitBlock(block) {
    if (!block || typeof block !== 'object') return;
    if (
      (block.type === FROZEN_BLOCK_IDS.PLAY_DRUM || block.type === FROZEN_BLOCK_IDS.REST) &&
      block.fields &&
      typeof block.fields.DUR === 'number'
    ) {
      block.fields.DUR = String(block.fields.DUR);
    }
    if (
      block.type === FROZEN_BLOCK_IDS.SET_EFFECT &&
      block.fields &&
      typeof block.fields === 'object'
    ) {
      const { EFFECT_NAME, EFFECT_VALUE, ...rest } = block.fields;
      const ordered = {};
      if (EFFECT_NAME !== undefined) ordered.EFFECT_NAME = String(EFFECT_NAME);
      if (EFFECT_VALUE !== undefined) ordered.EFFECT_VALUE = String(EFFECT_VALUE);
      block.fields = { ...ordered, ...rest };
    }
    if (
      block.type === FROZEN_BLOCK_IDS.WHEN_TRIGGERED &&
      block.fields &&
      typeof block.fields === 'object'
    ) {
      if (block.fields.TRIGGER_ID !== undefined) {
        block.fields.TRIGGER_ID = String(block.fields.TRIGGER_ID);
      }
      if (block.fields.TRIGGER_START !== undefined) {
        block.fields.TRIGGER_START = String(block.fields.TRIGGER_START);
      }
    }
    if (block.inputs && typeof block.inputs === 'object') {
      for (const input of Object.values(block.inputs)) {
        if (input?.block) visitBlock(input.block);
        if (input?.shadow) visitBlock(input.shadow);
      }
    }
    if (block.next?.block) {
      visitBlock(block.next.block);
    }
  }

  if (Array.isArray(clone.blocks?.blocks)) {
    for (const top of clone.blocks.blocks) {
      visitBlock(top);
    }
  }
  return clone;
}

/**
 * Ensures at least one `bb_when_run` anchor exists on the workspace.
 */
export function ensureWhenRunBlock(workspace) {
  if (!workspace) return null;
  const existing = workspace.getBlocksByType(FROZEN_BLOCK_IDS.WHEN_RUN, false);
  if (existing.length > 0) {
    const anchor = existing[0];
    anchor.setDeletable(false);
    return anchor;
  }
  const block = workspace.newBlock(FROZEN_BLOCK_IDS.WHEN_RUN);
  block.setDeletable(false);
  block.initSvg?.();
  block.render?.();
  block.moveBy(24, 24);
  return block;
}
