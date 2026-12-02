/**
 * Points a script at the database the app on `main` uses, before anything
 * connects. Where `DATABASE_URL_LEGACY` is set (a machine that also has the
 * new platform's database in `DATABASE_URL`), it wins. Returns the host, to
 * show before writing; never the credentials.
 */
export function chooseAppDatabase(): string {
  if (process.env.DATABASE_URL_LEGACY) {
    process.env.DATABASE_URL = process.env.DATABASE_URL_LEGACY;
  }
  try {
    return new URL(process.env.DATABASE_URL ?? '').host;
  } catch {
    return 'not set';
  }
}
