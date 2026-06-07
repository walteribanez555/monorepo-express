#!/usr/bin/env node
import * as cdk from 'aws-cdk-lib';
import { FicctBoutiqueStack } from '../lib/base-stack';
import { SharedResourcesStack } from '../lib/shared-resources-stack';

const app = new cdk.App();

// Usage: npx cdk deploy ... -c environment=prod
const environment = (app.node.tryGetContext('environment') as string) || 'dev';

const AWS_ACCOUNT =
  process.env.AWS_ACCOUNT_ID ??
  process.env.CDK_DEFAULT_ACCOUNT ??
  (() => {
    throw new Error(
      'AWS account not resolved — set AWS_ACCOUNT_ID or configure AWS credentials.',
    );
  })();
const AWS_REGION = process.env.CDK_DEFAULT_REGION ?? 'us-east-1';

// ─── Shared resources (deployed once, region-wide) ────────────────────────────
new SharedResourcesStack(app, 'FicctBoutiqueSharedStack', {
  env: { account: AWS_ACCOUNT, region: AWS_REGION },
  description: 'Shared resources for ficct-boutique (alerts, …)',
});

// ─── Environment-specific stack ───────────────────────────────────────────────
const stackName =
  environment === 'prod' ? 'FicctBoutiqueStack-Prod' : 'FicctBoutiqueStack-Dev';

// Sensitive values (DATABASE_URL, JWT_PUBLIC_KEY, S3_*, CORS_ALLOWED_ORIGINS)
// are stored in Secrets Manager under ficct-boutique/{env}/app and resolved
// by CloudFormation at deploy time — no secrets needed in GitHub env vars.
new FicctBoutiqueStack(app, stackName, {
  env: { account: AWS_ACCOUNT, region: AWS_REGION },
  appEnv: environment,
  description: `ficct-boutique document service — ${environment}`,
});
