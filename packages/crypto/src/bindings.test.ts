// The wrapper's one retry (Phase 51): @ubjs/wasm 0.31.0-6 can hand Rust an empty argument when
// lowering a later argument grows wasm memory, and Rust refuses it before running anything.
import { describe, expect, it } from 'vitest';

import { createBindingsProvider, isArgumentLoweringFailure, type UniffiBindings } from './bindings';
import { CryptoOperationError } from './errors';

function fakeBindings(sha256: (data: ArrayBuffer) => ArrayBuffer): UniffiBindings {
  return {
    sha256,
    CryptoError: { instanceOf: () => false },
  } as unknown as UniffiBindings;
}

describe('createBindingsProvider', () => {
  it('runs a call again once when an argument reached Rust empty', () => {
    let calls = 0;
    const provider = createBindingsProvider(
      fakeBindings(() => {
        calls++;
        if (calls === 1) throw new Error("Failed to convert arg 'data':\nnot enough bytes");
        return new Uint8Array([1, 2, 3]).buffer;
      }),
      'fake',
    );
    expect([...provider.sha256(new Uint8Array(10))]).toEqual([1, 2, 3]);
    expect(calls).toBe(2);
  });

  it('never repeats any other failure', () => {
    let calls = 0;
    const provider = createBindingsProvider(
      fakeBindings(() => {
        calls++;
        throw new Error('panicked');
      }),
      'fake',
    );
    expect(() => provider.sha256(new Uint8Array(1))).toThrow(CryptoOperationError);
    expect(calls).toBe(1);
  });

  it('recognises only uniffi’s argument error', () => {
    expect(isArgumentLoweringFailure(new Error("Failed to convert arg 'key': x"))).toBe(true);
    expect(isArgumentLoweringFailure(new Error('Failed'))).toBe(false);
    expect(isArgumentLoweringFailure('Failed to convert arg ')).toBe(false);
  });
});
