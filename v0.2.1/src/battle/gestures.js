/**
 * BeatBattle Pointer & Keyboard Gesture Controller.
 *
 * Handles:
 * - Click/tap on cell -> toggle add / mute / draft cancel
 * - Pointer drag left/right with `setPointerCapture` (8 px / half-cell threshold) -> slide 1 step
 * - Nudge Left / Right buttons for the focused cell
 * - Full keyboard path: Arrows, Space, Shift+Left/Right, R (revert), Enter (Lock In / Rematch)
 */

import { DEFAULT_GRID_STEPS } from '../config.js';
import { moveGridCursor } from './gridModel.js';

const DRAG_THRESHOLD_PX = 8;

function isTextOrInputElement(target) {
  if (!target || typeof target.closest !== 'function') return false;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"]'));
}

export function attachBattleGestures({
  gridRowsEl,
  nudgeLeftBtn,
  nudgeRightBtn,
  gridView,
  getState,
  onCursorChange,
  onToggleCell,
  onSlideNote,
  onRevert,
  onLockIn,
  onRematch,
  onTogglePause = null,
  onInspectGrid = null,
  onArmToken = null,
  doc = typeof globalThis.document !== 'undefined' ? globalThis.document : null,
}) {
  let dragState = null;

  function resolveCellButton(target) {
    if (!target || typeof target.closest !== 'function') return null;
    return target.closest('button.bt-cell[data-lane][data-step]');
  }

  function handlePointerDown(e) {
    const btn = resolveCellButton(e.target);
    if (!btn) return;
    if (e.button !== undefined && e.button !== 0) return;

    const lane = btn.dataset.lane;
    const step = Number(btn.dataset.step);
    if (!Number.isInteger(step)) return;

    onCursorChange({ lane, step });
    gridView.setHoverStep(step);

    const { snapshot, model } = getState();
    if (snapshot?.paused) return;
    const canSlide =
      snapshot?.phase === 'planning' &&
      !snapshot?.locked?.A &&
      !snapshot?.submissionInFlight &&
      Boolean(model?.cells?.[lane]?.[step]?.hasYours);

    dragState = {
      pointerId: e.pointerId,
      btn,
      lane,
      step,
      startX: e.clientX,
      canSlide,
      isSlideDrag: false,
      direction: 0,
      targetStep: null,
    };

    if (typeof btn.setPointerCapture === 'function' && e.pointerId !== undefined) {
      try {
        btn.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointer events without active pointerId
      }
    }
  }

  function handlePointerMove(e) {
    const hoverBtn = resolveCellButton(e.target);
    if (!dragState) {
      if (hoverBtn) {
        const s = Number(hoverBtn.dataset.step);
        if (Number.isInteger(s)) gridView.setHoverStep(s);
      }
      return;
    }
    if (e.pointerId !== dragState.pointerId || !dragState.canSlide) return;

    const dx = e.clientX - dragState.startX;
    const rect = dragState.btn.getBoundingClientRect?.();
    const threshold = rect && rect.width > 0 ? Math.min(DRAG_THRESHOLD_PX, rect.width * 0.5) : DRAG_THRESHOLD_PX;

    if (Math.abs(dx) >= threshold) {
      const direction = dx < 0 ? -1 : 1;
      const targetStep = dragState.step + direction;
      dragState.isSlideDrag = true;
      dragState.direction = direction;
      if (targetStep >= 0 && targetStep < DEFAULT_GRID_STEPS) {
        dragState.targetStep = targetStep;
        gridView.setDropTarget(dragState.lane, targetStep);
      } else {
        dragState.targetStep = null;
        gridView.clearDropTarget();
      }
    } else if (dragState.isSlideDrag) {
      dragState.isSlideDrag = false;
      dragState.targetStep = null;
      gridView.clearDropTarget();
    }
  }

  function handlePointerUp(e) {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const current = dragState;
    dragState = null;

    if (
      typeof current.btn.hasPointerCapture === 'function' &&
      current.btn.hasPointerCapture(current.pointerId)
    ) {
      try {
        current.btn.releasePointerCapture(current.pointerId);
      } catch {
        // Ignore already released
      }
    }
    gridView.clearDropTarget();

    if (current.isSlideDrag) {
      if (current.targetStep !== null) {
        const res = onSlideNote(current.lane, current.step, current.direction);
        if (res?.ok) {
          onCursorChange({ lane: current.lane, step: current.targetStep });
        }
      }
      return;
    }

    const hasCoords =
      typeof e.clientX === 'number' &&
      typeof e.clientY === 'number' &&
      (e.clientX !== 0 || e.clientY !== 0);
    if (hasCoords && typeof doc?.elementFromPoint === 'function') {
      const upCell = resolveCellButton(doc.elementFromPoint(e.clientX, e.clientY));
      if (upCell !== current.btn) return;
    } else if (e.target) {
      const upCell = resolveCellButton(e.target);
      if (upCell && upCell !== current.btn) return;
    }
    onToggleCell(current.lane, current.step);
  }

  function handleGridClick(e) {
    if (e.detail !== 0) return;
    const { snapshot } = getState();
    if (snapshot?.paused) return;
    const btn = resolveCellButton(e.target);
    if (!btn) return;
    const lane = btn.dataset.lane;
    const step = Number(btn.dataset.step);
    if (!Number.isInteger(step)) return;
    onCursorChange({ lane, step });
    onToggleCell(lane, step);
  }

  function handlePointerCancel(e) {
    if (!dragState || (e.pointerId !== undefined && e.pointerId !== dragState.pointerId)) return;
    dragState = null;
    gridView.clearDropTarget();
  }

  function handlePointerLeave() {
    if (!dragState) {
      gridView.setHoverStep(null);
    }
  }

  function handleFocusIn(e) {
    const btn = resolveCellButton(e.target);
    if (!btn) return;
    const lane = btn.dataset.lane;
    const step = Number(btn.dataset.step);
    if (Number.isInteger(step)) {
      onCursorChange({ lane, step });
    }
  }

  function handleNudge(direction) {
    const { cursor } = getState();
    if (!cursor) return;
    const res = onSlideNote(cursor.lane, cursor.step, direction);
    if (res?.ok) {
      const nextStep = cursor.step + direction;
      onCursorChange({ lane: cursor.lane, step: nextStep });
      gridView.focusCell(cursor.lane, nextStep);
    }
  }

  function handleNudgeLeft() {
    handleNudge(-1);
  }

  function handleNudgeRight() {
    handleNudge(1);
  }

  function handleKeyDown(e) {
    if (e.defaultPrevented) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isTextOrInputElement(e.target)) return;
    if (doc?.querySelector?.('.bt-modal-overlay:not([hidden])')) return;
    if (e.target?.closest?.('.bt-opening-popover, .bt-opponent-popover, .bt-opp-popover, .bb-help-menu, .bb-tut-root')) return;

    const { snapshot, cursor, endDismissed } = getState();
    const phase = snapshot?.phase ?? 'idle';
    const isPaused = Boolean(snapshot?.paused);
    const inGrid = Boolean(resolveCellButton(e.target));

    if ((e.key === '1' || e.key === '2') && !e.shiftKey) {
      if (e.repeat) return;
      if (
        phase === 'planning' &&
        !isPaused &&
        !snapshot?.locked?.A &&
        snapshot?.tokensEnabled !== false
      ) {
        e.preventDefault();
        onArmToken?.(e.key === '1' ? 'accent' : 'shield');
      }
      return;
    }

    if ((e.key === 'p' || e.key === 'P') && !e.shiftKey) {
      if (e.repeat) return;
      if (snapshot?.active && (phase === 'opening' || phase === 'planning' || phase === 'reveal')) {
        e.preventDefault();
        onTogglePause?.();
      }
      return;
    }

    if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      if (e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        if (phase === 'planning' && !isPaused && cursor) {
          e.preventDefault();
          const dir = e.key === 'ArrowLeft' ? -1 : 1;
          const res = onSlideNote(cursor.lane, cursor.step, dir);
          if (res?.ok) {
            const nextStep = cursor.step + dir;
            onCursorChange({ lane: cursor.lane, step: nextStep });
            gridView.focusCell(cursor.lane, nextStep);
          }
        }
        return;
      }

      if (inGrid || e.target === doc?.body) {
        e.preventDefault();
        const dirMap = {
          ArrowUp: 'up',
          ArrowDown: 'down',
          ArrowLeft: 'left',
          ArrowRight: 'right',
        };
        const nextCursor = moveGridCursor(cursor, dirMap[e.key]);
        onCursorChange(nextCursor);
        gridView.focusCell(nextCursor.lane, nextCursor.step);
      }
      return;
    }

    if (e.code === 'Space' || e.key === ' ') {
      if (e.repeat) return;
      if (inGrid && cursor && !isPaused) {
        e.preventDefault();
        onToggleCell(cursor.lane, cursor.step);
      }
      return;
    }

    if (e.key === 'Escape') {
      if (phase === 'planning' && !isPaused && onArmToken?.(null, { onlyIfArmed: true })) {
        e.preventDefault();
        return;
      }
      if (phase === 'match_over' && !endDismissed) {
        e.preventDefault();
        onInspectGrid?.();
      }
      return;
    }

    if (e.key === 'r' || e.key === 'R') {
      if (phase === 'planning' && !isPaused) {
        e.preventDefault();
        onRevert();
      }
      return;
    }

    if (e.key === 'Enter') {
      if (e.repeat) return;
      if (phase === 'match_over' && !endDismissed) {
        const onRematchBtn = Boolean(e.target?.closest?.('#btRematchBtn'));
        if (onRematchBtn) {
          return;
        }
        const onOtherControl = Boolean(
          e.target?.closest?.('button, a[href]'),
        );
        if (!onOtherControl) {
          e.preventDefault();
          onRematch();
        }
        return;
      }

      if (phase === 'planning' && !isPaused) {
        const onOtherControl = Boolean(
          e.target?.closest?.('button:not(.bt-cell):not(#btLockInBtn), a[href], .bt-verdict-cell'),
        );
        if (!onOtherControl) {
          e.preventDefault();
          onLockIn();
        }
      }
    }
  }

  gridRowsEl.addEventListener('pointerdown', handlePointerDown);
  gridRowsEl.addEventListener('pointermove', handlePointerMove);
  gridRowsEl.addEventListener('pointerup', handlePointerUp);
  gridRowsEl.addEventListener('pointercancel', handlePointerCancel);
  gridRowsEl.addEventListener('pointerleave', handlePointerLeave);
  gridRowsEl.addEventListener('click', handleGridClick);
  gridRowsEl.addEventListener('focusin', handleFocusIn);
  nudgeLeftBtn?.addEventListener('click', handleNudgeLeft);
  nudgeRightBtn?.addEventListener('click', handleNudgeRight);
  doc?.addEventListener('keydown', handleKeyDown);

  return function detach() {
    gridRowsEl.removeEventListener('pointerdown', handlePointerDown);
    gridRowsEl.removeEventListener('pointermove', handlePointerMove);
    gridRowsEl.removeEventListener('pointerup', handlePointerUp);
    gridRowsEl.removeEventListener('pointercancel', handlePointerCancel);
    gridRowsEl.removeEventListener('pointerleave', handlePointerLeave);
    gridRowsEl.removeEventListener('click', handleGridClick);
    gridRowsEl.removeEventListener('focusin', handleFocusIn);
    nudgeLeftBtn?.removeEventListener('click', handleNudgeLeft);
    nudgeRightBtn?.removeEventListener('click', handleNudgeRight);
    doc?.removeEventListener('keydown', handleKeyDown);
  };
}
