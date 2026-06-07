import { S3Client } from '@aws-sdk/client-s3';
import { config } from '../../config';

// When access keys are set (local dev / MinIO) pass them explicitly.
// In Lambda the SDK picks up the IAM role credentials automatically.
const credentials = config.s3.useStaticCredentials
  ? {
      accessKeyId: config.s3.accessKeyId!,
      secretAccessKey: config.s3.secretAccessKey!,
    }
  : undefined;

// Server-side client — reaches S3/MinIO for HeadObject, GetObject, etc.
export const s3 = new S3Client({
  region: config.s3.region,
  endpoint: config.s3.endpoint,
  forcePathStyle: config.s3.forcePathStyle,
  credentials,
});

// Browser-facing client — generates presigned URLs on the public endpoint.
// In Lambda both clients point to the same AWS S3 endpoint.
export const s3Public = new S3Client({
  region: config.s3.region,
  endpoint: config.s3.publicEndpoint,
  forcePathStyle: config.s3.forcePathStyle,
  credentials,
});

export const bucket = config.s3.bucket;
