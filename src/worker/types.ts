import type { D1DatabaseLike, R2BucketLike } from "../adapters/cloudflare/d1-repositories.js";

export interface WorkerEnv {
  DB: D1DatabaseLike;
  ARTIFACTS_BUCKET: R2BucketLike;
  OPERATOR_EMAIL: string;
  SESSION_HMAC_SECRET: string;
  RUNNER_CALLBACK_SECRET: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  GOOGLE_PAGESPEED_API_KEY?: string;
  TOKEN_ENCRYPTION_KEY?: string;
  GH_DISPATCH_PAT?: string;
  GH_REPO_OWNER?: string;
  GH_REPO_NAME?: string;
  TALLY_QUALIFY_FORM_URL?: string;
  TALLY_API_KEY?: string;
  APP_BASE_URL?: string;
}
