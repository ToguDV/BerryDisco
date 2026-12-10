/**
 * Minimal typings for the parts of essentia.js 0.1.3 this worker calls. The package ships
 * `.d.ts` files under `dist/` but its `package.json` declares no `types`, so TypeScript cannot
 * find them through the package entry point; declaring the used surface here keeps the call
 * sites typed without `any` in exported signatures. This file is a global script (no
 * imports/exports) imported for its ambient declaration by `./essentia.ts` — a loose `.d.ts`
 * is not picked up by the root tsconfig `include`, and ESLint rejects triple-slash references.
 */
declare module 'essentia.js' {
  interface EssentiaWasmModule {
    onRuntimeInitialized?: () => void;
    calledRun?: boolean;
    EssentiaJS: new (isDebug: boolean) => unknown;
    [key: string]: unknown;
  }

  interface EssentiaVector {
    size(): number;
    delete(): void;
  }

  interface EssentiaExtractorInstance {
    arrayToVector(array: Float32Array): EssentiaVector;
    RhythmExtractor2013(signal: EssentiaVector): { bpm: number };
    KeyExtractor(signal: EssentiaVector): { key: string; scale: string; strength: number };
    LoudnessEBUR128(
      leftSignal: EssentiaVector,
      rightSignal: EssentiaVector,
    ): { integratedLoudness: number };
    Danceability(signal: EssentiaVector): { danceability: number };
  }

  interface EssentiaExtractorConstructor {
    new (wasmModule: EssentiaWasmModule, isDebug?: boolean): EssentiaExtractorInstance;
  }

  const essentia: {
    EssentiaWASM: EssentiaWasmModule;
    EssentiaExtractor: EssentiaExtractorConstructor;
    [key: string]: unknown;
  };
  export default essentia;
}
