// Barrel — keeps existing `import { managed } from "./process.js"` sites
// working after the refactor into process-{spawn,reconcile,registry}.ts.
export { managed } from "./process-registry.js";
