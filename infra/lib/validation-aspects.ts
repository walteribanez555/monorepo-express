import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import { IConstruct } from 'constructs';

/** Warns when key resources are missing a Name tag. */
export class NamingConventionAspect implements cdk.IAspect {
  constructor(
    private readonly projectName: string,
    private readonly environment: string,
  ) {}

  visit(node: IConstruct): void {
    const nameable = [
      'AWS::EC2::VPC',
      'AWS::EC2::Subnet',
      'AWS::EC2::SecurityGroup',
      'AWS::RDS::DBInstance',
      'AWS::ECS::Cluster',
    ];
    if (node instanceof cdk.CfnResource && nameable.includes(node.cfnResourceType)) {
      const tags = cdk.TagManager.of(node);
      if (tags && !tags.tagValues()['Name']) {
        cdk.Annotations.of(node).addWarning(
          `Resource ${node.logicalId} should have a Name tag: ${this.projectName}-{resource}-${this.environment}`,
        );
      }
    }
  }
}

/** Errors on wildcard IAM statements. */
export class SecurityValidationAspect implements cdk.IAspect {
  visit(node: IConstruct): void {
    if (node instanceof iam.CfnPolicy) {
      const doc = node.policyDocument as { Statement?: Array<{ Effect: string; Action: unknown; Resource: unknown }> };
      doc?.Statement?.forEach((stmt) => {
        if (stmt.Effect === 'Allow' && stmt.Action === '*' && stmt.Resource === '*') {
          cdk.Annotations.of(node).addError('IAM policy has overly permissive statement (Allow * on *)');
        }
      });
    }
  }
}

/** Applies Project / Environment / ManagedBy tags to every taggable resource. */
export class TaggingAspect implements cdk.IAspect {
  constructor(
    private readonly projectName: string,
    private readonly environment: string,
    private readonly extra?: Record<string, string>,
  ) {}

  visit(node: IConstruct): void {
    if (cdk.TagManager.isTaggable(node)) {
      const tags: Record<string, string> = {
        Project: this.projectName,
        Environment: this.environment,
        ManagedBy: 'CDK',
        ...this.extra,
      };
      Object.entries(tags).forEach(([k, v]) => cdk.Tags.of(node).add(k, v));
    }
  }
}
