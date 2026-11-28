export async function handleViewTransitionReady(ready: Promise<void>): Promise<void> {
  try {
    await ready;
  } catch (error) {
    // Chromium skips the animation when the viewport changes. Astro updates the page separately.
    if (
      error instanceof DOMException &&
      error.name === 'InvalidStateError' &&
      error.message === 'Transition was aborted because of invalid state. Viewport size changed'
    ) {
      return;
    }

    throw error;
  }
}
