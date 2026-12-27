// The PostgreSQL error behind a failed query: Drizzle wraps the driver's error and keeps it on `cause`.
export function databaseError(error: unknown): {
  code?: string;
  constraint?: string;
} {
  const { cause } = error as { cause?: unknown };
  return (cause ?? error) as { code?: string; constraint?: string };
}
