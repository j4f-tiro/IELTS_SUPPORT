/// <reference types="vite/client" />

// Hằng inject lúc build (vite.config.ts → define).
declare const __AI_ORDER__: string[];
declare const __DEEPSEEK_MODEL__: string;
declare const __ANTHROPIC_MODEL__: string;

// Cho phép import JSON trong content/.
declare module '*.json' {
  const value: unknown;
  export default value;
}
