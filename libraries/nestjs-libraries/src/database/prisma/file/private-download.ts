import { NotFoundException } from '@nestjs/common';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { getPlatformStorageConfig } from '@postmill-ai/helpers/storage/platform-storage';

type StoredFile = { organizationId: string; deletedAt: Date | null; path: string };
const expiresIn = 300;

// Sign only canonical platform objects. Never sign a client-supplied URL,
// mounted provider path, legacy path, or arbitrary key from a media import.
export async function privateDownload(org: string, file: StoredFile | null) {
  if (!file || file.organizationId !== org || file.deletedAt || !/^[\w-]+$/.test(org)) {
    throw new NotFoundException();
  }
  const config = getPlatformStorageConfig();
  if (config.provider !== 's3' || !file.path.startsWith(config.publicUrl + '/')) {
    throw new NotFoundException();
  }
  const key = file.path.slice(config.publicUrl.length + 1);
  if (
    !key.startsWith(org + '/') ||
    !/^[\w-]+\/\d{4}\/\d{2}\/\d{2}\/[\w-]+\.[a-zA-Z0-9]+$/.test(key)
  ) {
    throw new NotFoundException();
  }
  const { region, endpoint, bucket, accessKeyId, secretAccessKey } = config;
  if (endpoint && new URL(endpoint).protocol !== 'https:') throw new NotFoundException();
  const client = new S3Client({
    region,
    endpoint,
    forcePathStyle: !!endpoint,
    credentials: { accessKeyId, secretAccessKey },
  });
  try {
    const command = new GetObjectCommand({
      Bucket: bucket,
      Key: key,
      ResponseContentDisposition: 'attachment',
      ResponseCacheControl: 'private, no-store',
    });
    const url = await getSignedUrl(client, command, { expiresIn });
    return { url, expiresIn };
  } finally {
    client.destroy();
  }
}
