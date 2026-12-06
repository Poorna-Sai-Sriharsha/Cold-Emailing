/**
 * The small slice of the Cloudflare Workers runtime that `worker/index.ts`
 * touches, declared here so `bun run typecheck` checks the hosted build too
 * without pulling in the whole @cloudflare/workers-types package.
 */
export {};

declare global {
  interface D1PreparedStatement {
    bind(...values: unknown[]): D1PreparedStatement;
    first<T = unknown>(): Promise<T | null>;
    all<T = unknown>(): Promise<{ results: T[] }>;
    run(): Promise<unknown>;
  }

  interface D1Database {
    prepare(query: string): D1PreparedStatement;
    batch(statements: D1PreparedStatement[]): Promise<unknown[]>;
    exec(query: string): Promise<unknown>;
  }

  interface Fetcher {
    fetch(input: Request | string): Promise<Response>;
  }
}
