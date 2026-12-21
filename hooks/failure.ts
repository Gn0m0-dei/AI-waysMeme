// Anything may be thrown: the debug log wants words either way.
export const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);
