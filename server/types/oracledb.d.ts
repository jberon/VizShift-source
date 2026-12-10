// Minimal type declaration for oracledb 6.x — the package ships no
// `@types/oracledb`, and we only consume a small surface (getConnection +
// connection.execute/close + errorNum). Declaring just what we use keeps
// `qvdRegistryDbProbe.ts` strongly typed without pulling in the whole
// driver type surface.

declare module "oracledb" {
  export interface OracleConnectionAttributes {
    user: string;
    password: string;
    connectString: string;
    walletLocation?: string;
    walletPassword?: string;
  }

  export interface OracleExecuteResult<T = unknown> {
    rows?: T[];
    rowsAffected?: number;
    metaData?: Array<{ name: string }>;
  }

  export interface OracleConnection {
    execute<T = unknown>(
      sql: string,
      bindParams?: unknown,
      options?: unknown,
    ): Promise<OracleExecuteResult<T>>;
    close(): Promise<void>;
  }

  export interface OracleError extends Error {
    errorNum?: number;
    offset?: number;
  }

  export function getConnection(
    attrs: OracleConnectionAttributes,
  ): Promise<OracleConnection>;

  const oracledb: {
    getConnection: typeof getConnection;
  };
  export default oracledb;
}
