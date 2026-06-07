import * as cdk from 'aws-cdk-lib';
import * as apigatewayv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as lambdaNodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';
import * as path from 'path';

// ─── Props ────────────────────────────────────────────────────────────────────

export interface FicctBoutiqueStackProps extends cdk.StackProps {
  /**
   * Application environment: "dev" | "prod".
   * Named `appEnv` to avoid shadowing `cdk.Stack.environment`.
   */
  appEnv: string;

  /** CloudWatch log-retention for API Gateway access logs. Defaults to ONE_WEEK. */
  apiGwLogRetentionDays?: logs.RetentionDays;

  /** Extra non-sensitive env vars injected into the Lambda (feature flags, etc.). */
  lambdaEnvironmentVariables?: Record<string, string>;
}

// ─── Stack ────────────────────────────────────────────────────────────────────

export class FicctBoutiqueStack extends cdk.Stack {
  public readonly appEnv: string;
  public readonly httpApi: apigatewayv2.CfnApi;
  public readonly lambdaFn: lambdaNodejs.NodejsFunction;

  constructor(scope: Construct, id: string, props: FicctBoutiqueStackProps) {
    super(scope, id, props);

    this.appEnv = props.appEnv;

    const projectName = 'ficct-boutique';
    const serviceName = `${projectName}-${this.appEnv}`;
    const apiGwLogRetention = props.apiGwLogRetentionDays ?? logs.RetentionDays.ONE_WEEK;
    const isProd = this.appEnv === 'prod';

    // ── Stack tags ────────────────────────────────────────────────────────────
    cdk.Tags.of(this).add('Project', projectName);
    cdk.Tags.of(this).add('Environment', this.appEnv);
    cdk.Tags.of(this).add('ManagedBy', 'CDK');

    // ─────────────────────────────────────────────────────────────────────────
    // IAM — Lambda execution role
    // ─────────────────────────────────────────────────────────────────────────
    const lambdaRole = new iam.Role(this, 'LambdaExecRole', {
      roleName: `${serviceName}-lambda-exec-role`,
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AWSLambdaBasicExecutionRole'),
      ],
    });

    // ─────────────────────────────────────────────────────────────────────────
    // CloudWatch — Lambda log group
    // ─────────────────────────────────────────────────────────────────────────
    const lambdaLogGroup = new logs.LogGroup(this, 'LambdaLogGroup', {
      logGroupName: `/aws/lambda/${serviceName}-function`,
      retention: logs.RetentionDays.ONE_WEEK,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // ─────────────────────────────────────────────────────────────────────────
    // Secrets Manager — sensitive runtime values only
    //
    // The secret is created and populated by CI/CD BEFORE this stack is deployed.
    // Keys: DATABASE_URL, JWT_PUBLIC_KEY (base64-encoded PEM content)
    //
    // Non-sensitive config (CORS, LOG_LEVEL, S3 settings) is set directly in
    // the Lambda environment below — no secret needed.
    // CDK does NOT own the lifecycle of this secret to avoid chicken-and-egg
    // problems on first deploy.
    // ─────────────────────────────────────────────────────────────────────────
    const appSecret = secretsmanager.Secret.fromSecretNameV2(
      this,
      'AppSecret',
      `ficct-boutique/${this.appEnv}/app`,
    );

    appSecret.grantRead(lambdaRole);

    // ─────────────────────────────────────────────────────────────────────────
    // S3 — private document storage bucket
    //
    // In production this replaces MinIO. Lifecycle rules expire deleted
    // objects after 30 days (hard delete).
    // ─────────────────────────────────────────────────────────────────────────
    const documentsBucket = new s3.Bucket(this, 'DocumentsBucket', {
      bucketName: `${serviceName}-documents`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      versioned: false,
      lifecycleRules: [
        {
          id: 'expire-soft-deleted',
          prefix: 'deleted/',
          expiration: cdk.Duration.days(30),
          enabled: true,
        },
      ],
      removalPolicy: isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: !isProd,
    });

    documentsBucket.grantReadWrite(lambdaRole);

    // ─────────────────────────────────────────────────────────────────────────
    // Lambda function
    //   runtime  = nodejs20.x
    //   handler  = index.handler  (apps/docs-api/src/index.ts exports `handler`)
    //   bundled via esbuild (NodejsFunction)
    //   timeout  = 29 s (API GW hard limit)  |  memory = 512 MB
    // ─────────────────────────────────────────────────────────────────────────
    this.lambdaFn = new lambdaNodejs.NodejsFunction(this, 'AppFunction', {
      functionName: `${serviceName}-function`,
      description: 'ficct-boutique document service',
      runtime: lambda.Runtime.NODEJS_20_X,
      entry: path.join(__dirname, '../../apps/docs-api/src/index.ts'),
      handler: 'handler',
      role: lambdaRole,
      timeout: cdk.Duration.seconds(29),
      memorySize: 512,
      environment: {
        NODE_ENV: isProd ? 'production' : 'development',
        // Sensitive values — CloudFormation resolves these from Secrets Manager
        // at deploy time (dynamic references). CI/CD populates the secret BEFORE
        // this stack deploys so CloudFormation always sees real values.
        DATABASE_URL:   appSecret.secretValueFromJson('DATABASE_URL').unsafeUnwrap(),
        JWT_PUBLIC_KEY: appSecret.secretValueFromJson('JWT_PUBLIC_KEY').unsafeUnwrap(),
        // Non-sensitive defaults — no secret needed.
        CORS_ALLOWED_ORIGINS: '*',
        LOG_LEVEL: isProd ? 'info' : 'debug',
        // S3 — Lambda uses AWS SDK default credential chain (role), so no keys needed.
        // Endpoint is real AWS S3 in Lambda (no MinIO).
        S3_ENDPOINT: `https://s3.${this.region}.amazonaws.com`,
        S3_REGION: this.region,
        S3_BUCKET: documentsBucket.bucketName,
        S3_FORCE_PATH_STYLE: 'false',
        S3_SERVER_SIDE_ENCRYPTION: 'true',
        S3_PRESIGN_EXPIRY_SECONDS: '900',
        // Rate limiting — in-memory store resets per cold-start; acceptable for Lambda.
        RATE_LIMIT_WINDOW_MS: '60000',
        RATE_LIMIT_MAX: '120',
        ...props.lambdaEnvironmentVariables,
      },
      logGroup: lambdaLogGroup,
      bundling: {
        minify: isProd,
        sourceMap: !isProd,
        target: 'node20',
        externalModules: ['aws-sdk', '@aws-sdk/*'],
        define: {
          'process.env.NODE_ENV': JSON.stringify(isProd ? 'production' : 'development'),
        },
      },
    });

    // ─────────────────────────────────────────────────────────────────────────
    // API Gateway v2 (HTTP API)
    // ─────────────────────────────────────────────────────────────────────────
    this.httpApi = new apigatewayv2.CfnApi(this, 'HttpApi', {
      name: serviceName,
      protocolType: 'HTTP',
      description: 'ficct-boutique document service API',
      corsConfiguration: {
        allowCredentials: false,
        allowHeaders: ['*'],
        allowMethods: ['GET', 'HEAD', 'OPTIONS', 'POST', 'PATCH', 'PUT', 'DELETE'],
        allowOrigins: ['*'],
        exposeHeaders: ['*'],
        maxAge: 300,
      },
      tags: {
        Project: projectName,
        Environment: this.appEnv,
        ManagedBy: 'CDK',
      },
    });

    // ── API Gateway access log group ──────────────────────────────────────────
    const apiGwLogGroup = new logs.LogGroup(this, 'ApiGwLogGroup', {
      logGroupName: `/aws/api_gw/${serviceName}-api`,
      retention: apiGwLogRetention,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    // ── Default stage ($default, auto-deploy) ─────────────────────────────────
    new apigatewayv2.CfnStage(this, 'DefaultStage', {
      apiId: this.httpApi.ref,
      stageName: '$default',
      autoDeploy: true,
      accessLogSettings: {
        destinationArn: apiGwLogGroup.logGroupArn,
        format: JSON.stringify({
          requestId: '$context.requestId',
          sourceIp: '$context.identity.sourceIp',
          requestTime: '$context.requestTime',
          httpMethod: '$context.httpMethod',
          routeKey: '$context.routeKey',
          status: '$context.status',
          responseLength: '$context.responseLength',
          integrationErrorMessage: '$context.integrationErrorMessage',
        }),
      },
    });

    // ── Lambda integration (AWS_PROXY, payload format 2.0) ────────────────────
    const lambdaInvokeArn = `arn:aws:apigateway:${this.region}:lambda:path/2015-03-31/functions/${this.lambdaFn.functionArn}/invocations`;

    const integration = new apigatewayv2.CfnIntegration(this, 'LambdaIntegration', {
      apiId: this.httpApi.ref,
      integrationType: 'AWS_PROXY',
      integrationUri: lambdaInvokeArn,
      integrationMethod: 'POST',
      payloadFormatVersion: '2.0',
    });

    // ── Routes — ANY / and ANY /{proxy+} ─────────────────────────────────────
    new apigatewayv2.CfnRoute(this, 'RootRoute', {
      apiId: this.httpApi.ref,
      routeKey: 'ANY /',
      target: `integrations/${integration.ref}`,
    });

    new apigatewayv2.CfnRoute(this, 'ProxyRoute', {
      apiId: this.httpApi.ref,
      routeKey: 'ANY /{proxy+}',
      target: `integrations/${integration.ref}`,
    });

    // ── Lambda resource policy — allow API GW to invoke ───────────────────────
    const executionArn = `arn:aws:execute-api:${this.region}:${this.account}:${this.httpApi.ref}`;

    new lambda.CfnPermission(this, 'ApiGwInvokeLambda', {
      action: 'lambda:InvokeFunction',
      functionName: this.lambdaFn.functionArn,
      principal: 'apigateway.amazonaws.com',
      sourceArn: `${executionArn}/*/*`,
    });

    // ─────────────────────────────────────────────────────────────────────────
    // Stack outputs
    // ─────────────────────────────────────────────────────────────────────────
    new cdk.CfnOutput(this, 'ApiEndpoint', {
      value: `https://${this.httpApi.ref}.execute-api.${this.region}.amazonaws.com`,
      description: 'HTTP API endpoint URL',
      exportName: `${serviceName}-api-endpoint`,
    });

    new cdk.CfnOutput(this, 'LambdaFunctionName', {
      value: this.lambdaFn.functionName,
      description: 'Lambda function name',
      exportName: `${serviceName}-lambda-name`,
    });

    new cdk.CfnOutput(this, 'DocumentsBucketName', {
      value: documentsBucket.bucketName,
      description: 'S3 bucket for document storage',
      exportName: `${serviceName}-documents-bucket`,
    });

    new cdk.CfnOutput(this, 'AppSecretBootstrapCommand', {
      value: [
        `aws secretsmanager create-secret`,
        `--name ficct-boutique/${this.appEnv}/app`,
        `--secret-string '{"DATABASE_URL":"postgres://user:pass@host:5432/ficct_documents","JWT_PUBLIC_KEY":"<base64-encoded-pem>"}'`,
      ].join(' \\\n  '),
      description: 'One-time CLI command to bootstrap the secret before first CDK deploy',
    });
  }
}
