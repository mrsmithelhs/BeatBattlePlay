/**
 * Blockly Slice 1 block definitions, flat flyout builder, and unattached-block visual state.
 * Block type IDs and field/input names match `site/src/beatblocks/converter.js` strictly.
 */

import {
  BEATBLOCKS_BLOCK_COLORS,
  MAX_REPEAT_TIMES,
  MIN_REPEAT_TIMES,
} from '../../config.js';
import { FROZEN_BLOCK_IDS } from '../converter.js';

export const UNATTACHED_DISABLED_REASON = 'bb_unattached';

let registered = false;

export function registerBeatBlocks(Blockly, strings) {
  if (registered) return;
  registered = true;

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
      const soundOptions = [
        [strings.soundOptionKick, 'kick'],
        [strings.soundOptionSnare, 'snare'],
        [strings.soundOptionHat, 'hat'],
      ];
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
 * Marks blocks not reachable from `bb_when_run` as disabled with `bb_unattached`
 * so students see them greyed out and `converter.js` ignores them.
 */
export function syncAttachedBlockStates(Blockly, workspace, unattachedTooltip) {
  if (!workspace) return;

  const reachableIds = new Set();
  const whenRunBlocks = workspace.getBlocksByType(FROZEN_BLOCK_IDS.WHEN_RUN, false);

  function markReachable(block) {
    let curr = block;
    while (curr) {
      if (reachableIds.has(curr.id)) break;
      reachableIds.add(curr.id);
      if (Array.isArray(curr.inputList)) {
        for (const input of curr.inputList) {
          const child = input?.connection?.targetBlock?.();
          if (child) {
            markReachable(child);
          }
        }
      }
      curr = curr.getNextBlock();
    }
  }

  if (whenRunBlocks.length > 0) {
    markReachable(whenRunBlocks[0]);
  }

  const prevRecordUndo = Blockly.Events.getRecordUndo();
  Blockly.Events.setRecordUndo(false);
  try {
    for (const block of workspace.getAllBlocks(false)) {
      const isAttached = reachableIds.has(block.id);
      const hasReason =
        typeof block.hasDisabledReason === 'function'
          ? block.hasDisabledReason(UNATTACHED_DISABLED_REASON)
          : block.getDisabledReasons?.()?.has?.(UNATTACHED_DISABLED_REASON);

      if (isAttached) {
        if (hasReason) {
          block.setDisabledReason(false, UNATTACHED_DISABLED_REASON);
        }
        if (block.__bbUnattachedTooltip) {
          block.setTooltip('');
          block.__bbUnattachedTooltip = false;
        }
      } else {
        if (!hasReason) {
          block.setDisabledReason(true, UNATTACHED_DISABLED_REASON);
        }
        if (!block.__bbUnattachedTooltip) {
          block.setTooltip(unattachedTooltip);
          block.__bbUnattachedTooltip = true;
        }
      }
    }
  } finally {
    Blockly.Events.setRecordUndo(prevRecordUndo);
  }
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
