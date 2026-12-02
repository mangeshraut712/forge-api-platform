export function findRepoRoot(startDir: string): string;

export function loadRepoEnv(startDir?: string): {
  path: string;
  loaded: boolean;
};
