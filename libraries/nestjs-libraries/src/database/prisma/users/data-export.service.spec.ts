import { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import { DataExportService } from './data-export.service';

describe('DataExportService', () => {
  it('exports files with null metadata or no internal marker while excluding internal artifacts', async () => {
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue({ id: 'user-1', organizations: [{organization: {id: 'org-1'}, disabled: false}] }) },
      post: { findMany: vi.fn().mockResolvedValue([]) },
      comments: { findMany: vi.fn().mockResolvedValue([]) },
      file: { findMany: vi.fn().mockResolvedValue([{ id: 'file-1' }]) },
    };
    const audit = { create: vi.fn().mockResolvedValue({}) };
    const service = new DataExportService(prisma as any, audit as any);

    const result = await service.exportUserData('user-1', 'org-1');

    expect(prisma.file.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: 'org-1',
          deletedAt: null,
          NOT: { metadata: { path: ['internal'], not: Prisma.AnyNull } },
        },
      }),
    );
    expect(result.organizationData).toEqual({ posts: [], comments: [], files: [{ id: 'file-1' }] });
    expect(audit.create).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: 'org-1',
        userId: 'user-1',
        action: 'user.data-export',
      }),
    );
  });
});

it('stops an export before loading posts, files or comments after membership loss', async () => {
  const query = vi.fn();
  const prisma = {
    user: { findUnique: vi.fn().mockResolvedValue({ organizations: [] }) },
    post: { findMany: query }, file: { findMany: query }, comments: { findMany: query },
  };
  const service = new DataExportService(prisma as any, { create: query } as any);
  await expect(service.exportUserData('user-1', 'org-2')).rejects.toThrow('Workspace unavailable');
  expect(prisma.user.findUnique).toHaveBeenCalledWith(expect.objectContaining({
    select: expect.objectContaining({
      organizations: expect.objectContaining({ where: { organizationId: 'org-2', disabled: false } }),
    }),
  }));
  expect(query).not.toHaveBeenCalled();
});
