import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';

export class SharedResourcesStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    cdk.Tags.of(this).add('Project', 'ficct-boutique');
    cdk.Tags.of(this).add('Environment', 'shared');
    cdk.Tags.of(this).add('ManagedBy', 'CDK');

    // Shared resources (ECR repos, SNS alert topics, etc.) go here.
  }
}
