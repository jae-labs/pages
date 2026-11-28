import { expect, test } from 'vitest';

import { handleViewTransitionReady } from './view-transitions';

test('handles the Chromium viewport resize cancellation', async () => {
  const error = new DOMException(
    'Transition was aborted because of invalid state. Viewport size changed',
    'InvalidStateError',
  );

  await expect(handleViewTransitionReady(Promise.reject(error))).resolves.toBeUndefined();
});

test('preserves other transition errors', async () => {
  const error = new DOMException(
    'Transition was aborted because of invalid state. Snapshot capture failed',
    'InvalidStateError',
  );

  await expect(handleViewTransitionReady(Promise.reject(error))).rejects.toBe(error);
});
