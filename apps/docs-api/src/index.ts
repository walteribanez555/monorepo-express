/**
 * Entry point for AWS Lambda.
 *
 * DATABASE_URL, CORS_ALLOWED_ORIGINS, JWT_PUBLIC_KEY, S3_* and LOG_LEVEL are
 * injected as Lambda environment variables by CloudFormation (resolved from
 * Secrets Manager at deploy time) — no runtime SDK fetch required.
 */

import serverlessExpress from '@vendia/serverless-express';
import type { Handler } from 'aws-lambda';
import { createApp } from './app';

// createApp() runs once at module load — reused across warm invocations.
const app = createApp();

export const handler: Handler = serverlessExpress({ app });
