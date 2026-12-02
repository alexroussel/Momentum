import "@testing-library/jest-dom/vitest";

// jsdom has no ResizeObserver; layout-only observers can be inert in tests.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
