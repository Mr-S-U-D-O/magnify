import type { D1DatabaseLike, R2BucketLike } from "../adapters/cloudflare/d1-repositories.js";

export interface WorkerEnv {
  DB: D1DatabaseLike;
  ARTIFACTS_BUCKET: R2BucketLike;
  OPERATOR_EMAIL: string;
  SESSION_HMAC_SECRET: string;
  SESSION_HMAC_SECRET_PREVIOUS?: string;
  RUNNER_CALLBACK_SECRET: string;
  GOOGLE_OAUTH_CLIENT_ID?: string;
  GOOGLE_OAUTH_CLIENT_SECRET?: string;
  GOOGLE_PAGESPEED_API_KEY?: string;
  PAGESPEED_API_KEY?: string;
  OPEN_PAGERANK_API_KEY?: string;
  BRIGHTDATA_API_KEY?: string;
  BRIGHTDATA_SERP_ZONE?: string;
  SERPER_API_KEY?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  TOKEN_ENCRYPTION_KEY?: string;
  GH_DISPATCH_PAT?: string;
  GH_REPO_OWNER?: string;
  GH_REPO_NAME?: string;
  GH_BRANCH?: string;
  TALLY_QUALIFY_FORM_URL?: string;
  APP_BASE_URL?: string;
}
