import "@testing-library/jest-dom/vitest";

// jsdom has no ResizeObserver; layout-only observers can be inert in tests.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;

// Vitest runs without globals, so Testing Library can't register its own cleanup.
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";
afterEach(() => cleanup());
