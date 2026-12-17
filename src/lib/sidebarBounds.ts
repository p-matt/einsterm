export const LEFT_MIN_WIDTH = 165;
export const LEFT_DEFAULT_WIDTH = 220;
export const LEFT_MAX_ABS_WIDTH = 320;
export const LEFT_MAX_RATIO = 0.25;

export const RIGHT_MIN_WIDTH = 240;
export const RIGHT_DEFAULT_WIDTH = 380;
export const RIGHT_MAX_RATIO_SMALL = 0.45;
export const RIGHT_MAX_RATIO_LARGE = 0.6;
export const RIGHT_RATIO_MIN_VP = 1000;
export const RIGHT_RATIO_MAX_VP = 1600;
export const RIGHT_MAX_ABS_WIDTH = 1600;

export const MIN_CENTER_WIDTH = 280;
export const MIN_CENTER_RATIO = 0.35;
export const SEPARATOR_WIDTH = 4;

/**
 * Returns the minimum center terminal grid width protected for a given viewport.
 */
export function getEffectiveMinCenterWidth(viewportWidth: number): number {
  const safeVp = Math.max(0, viewportWidth);
  return Math.min(MIN_CENTER_WIDTH, Math.round(safeVp * MIN_CENTER_RATIO));
}

/**
 * Returns the maximum allowed width for the left sidebar (a).
 */
export function getLeftMaxWidth(viewportWidth: number): number {
  const safeVp = Math.max(0, viewportWidth);
  return Math.max(
    LEFT_MIN_WIDTH,
    Math.min(LEFT_MAX_ABS_WIDTH, Math.round(safeVp * LEFT_MAX_RATIO)),
  );
}

/**
 * Returns the interpolated max viewport ratio allowed for the right sidebar (c).
 */
export function getRightMaxRatio(viewportWidth: number): number {
  if (viewportWidth <= RIGHT_RATIO_MIN_VP) {
    return RIGHT_MAX_RATIO_SMALL;
  }
  if (viewportWidth >= RIGHT_RATIO_MAX_VP) {
    return RIGHT_MAX_RATIO_LARGE;
  }
  const t =
    (viewportWidth - RIGHT_RATIO_MIN_VP) /
    (RIGHT_RATIO_MAX_VP - RIGHT_RATIO_MIN_VP);
  return (
    RIGHT_MAX_RATIO_SMALL +
    t * (RIGHT_MAX_RATIO_LARGE - RIGHT_MAX_RATIO_SMALL)
  );
}

/**
 * Returns the maximum allowed width for the right sidebar (c).
 */
export function getRightMaxWidth(viewportWidth: number): number {
  const safeVp = Math.max(0, viewportWidth);
  return Math.max(
    RIGHT_MIN_WIDTH,
    Math.min(
      RIGHT_MAX_ABS_WIDTH,
      Math.round(safeVp * getRightMaxRatio(safeVp)),
    ),
  );
}

function clampSidebarWidth(
  requestedWidth: number,
  minWidth: number,
  maxWidth: number,
  viewportWidth: number,
  otherOpenWidth: number,
): number {
  const separators =
    otherOpenWidth > 0 ? SEPARATOR_WIDTH * 2 : SEPARATOR_WIDTH;
  const available =
    viewportWidth -
    getEffectiveMinCenterWidth(viewportWidth) -
    separators -
    otherOpenWidth;
  const upper = Math.min(maxWidth, available);

  if (upper <= minWidth) {
    return Math.max(0, Math.round(upper));
  }
  return Math.round(Math.min(upper, Math.max(minWidth, requestedWidth)));
}

/**
 * Clamps a requested left sidebar width against viewport and right sidebar bounds.
 */
export function clampLeftWidth(
  requestedWidth: number,
  viewportWidth: number,
  rightOpenWidth: number,
): number {
  return clampSidebarWidth(
    requestedWidth,
    LEFT_MIN_WIDTH,
    getLeftMaxWidth(viewportWidth),
    viewportWidth,
    rightOpenWidth,
  );
}

/**
 * Clamps a requested right sidebar width against viewport and left sidebar bounds.
 */
export function clampRightWidth(
  requestedWidth: number,
  viewportWidth: number,
  leftOpenWidth: number,
): number {
  return clampSidebarWidth(
    requestedWidth,
    RIGHT_MIN_WIDTH,
    getRightMaxWidth(viewportWidth),
    viewportWidth,
    leftOpenWidth,
  );
}

export interface ResolveSidebarWidthsParams {
  viewportWidth: number;
  leftOpen: boolean;
  rightOpen: boolean;
  leftWidth: number;
  rightWidth: number;
}

/**
 * Resolves effective rendered sidebar widths for the current viewport without mutating store preferences.
 */
export function resolveSidebarWidths({
  viewportWidth,
  leftOpen,
  rightOpen,
  leftWidth,
  rightWidth,
}: ResolveSidebarWidthsParams): { leftWidth: number; rightWidth: number } {
  const safeVp = Math.max(0, viewportWidth);

  if (!leftOpen && !rightOpen) {
    return {
      leftWidth: Math.round(
        Math.min(getLeftMaxWidth(safeVp), Math.max(LEFT_MIN_WIDTH, leftWidth)),
      ),
      rightWidth: Math.round(
        Math.min(
          getRightMaxWidth(safeVp),
          Math.max(RIGHT_MIN_WIDTH, rightWidth),
        ),
      ),
    };
  }

  if (leftOpen && !rightOpen) {
    return {
      leftWidth: clampLeftWidth(leftWidth, safeVp, 0),
      rightWidth: Math.round(
        Math.min(
          getRightMaxWidth(safeVp),
          Math.max(RIGHT_MIN_WIDTH, rightWidth),
        ),
      ),
    };
  }

  if (!leftOpen && rightOpen) {
    return {
      leftWidth: Math.round(
        Math.min(getLeftMaxWidth(safeVp), Math.max(LEFT_MIN_WIDTH, leftWidth)),
      ),
      rightWidth: clampRightWidth(rightWidth, safeVp, 0),
    };
  }

  let left = Math.round(
    Math.min(getLeftMaxWidth(safeVp), Math.max(LEFT_MIN_WIDTH, leftWidth)),
  );
  let right = Math.round(
    Math.min(getRightMaxWidth(safeVp), Math.max(RIGHT_MIN_WIDTH, rightWidth)),
  );

  const budget = Math.max(
    0,
    safeVp - getEffectiveMinCenterWidth(safeVp) - SEPARATOR_WIDTH * 2,
  );

  if (left + right > budget) {
    const overflow = left + right - budget;
    const leftExcess = Math.max(0, left - LEFT_MIN_WIDTH);
    const rightExcess = Math.max(0, right - RIGHT_MIN_WIDTH);
    const totalExcess = leftExcess + rightExcess;

    if (totalExcess >= overflow && totalExcess > 0) {
      let leftCut = Math.min(
        leftExcess,
        Math.round(overflow * (leftExcess / totalExcess)),
      );
      let rightCut = Math.min(rightExcess, overflow - leftCut);
      if (leftCut + rightCut < overflow) {
        leftCut = Math.min(leftExcess, overflow - rightCut);
      }
      left -= leftCut;
      right -= rightCut;
    } else {
      const total = left + right;
      if (total > 0) {
        left = Math.floor((budget * left) / total);
        right = Math.max(0, budget - left);
      } else {
        left = 0;
        right = 0;
      }
    }
  }

  return { leftWidth: left, rightWidth: right };
}
