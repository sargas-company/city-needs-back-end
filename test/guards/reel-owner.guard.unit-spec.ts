import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { ExecutionContext } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

import { ReelOwnerGuard } from '../../src/common/guards/reel-owner.guard';
import { PrismaService } from '../../src/prisma/prisma.service';

describe('ReelOwnerGuard', () => {
  let guard: ReelOwnerGuard;
  let prisma: { reel: { findUnique: jest.Mock } };

  beforeEach(async () => {
    prisma = {
      reel: { findUnique: jest.fn() },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [ReelOwnerGuard, { provide: PrismaService, useValue: prisma }],
    }).compile();

    guard = module.get<ReelOwnerGuard>(ReelOwnerGuard);
  });

  function createContext(user: unknown, reelId?: string): ExecutionContext {
    return {
      switchToHttp: () => ({
        getRequest: () => ({
          user,
          params: { reelId },
        }),
      }),
    } as ExecutionContext;
  }

  it('should throw ForbiddenException when user is missing', async () => {
    const ctx = createContext(undefined, 'reel-1');

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('should throw ForbiddenException when reelId is missing', async () => {
    const ctx = createContext({ id: 'user-1' }, undefined);

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('should throw NotFoundException when reel does not exist', async () => {
    prisma.reel.findUnique.mockResolvedValue(null);
    const ctx = createContext({ id: 'user-1' }, 'reel-1');

    await expect(guard.canActivate(ctx)).rejects.toThrow(NotFoundException);
  });

  it('should throw ForbiddenException when user does not own the reel', async () => {
    prisma.reel.findUnique.mockResolvedValue({
      business: { ownerUserId: 'other-user' },
    });
    const ctx = createContext({ id: 'user-1' }, 'reel-1');

    await expect(guard.canActivate(ctx)).rejects.toThrow(ForbiddenException);
  });

  it('should return true when user owns the reel', async () => {
    prisma.reel.findUnique.mockResolvedValue({
      business: { ownerUserId: 'user-1' },
    });
    const ctx = createContext({ id: 'user-1' }, 'reel-1');

    const result = await guard.canActivate(ctx);

    expect(result).toBe(true);
    expect(prisma.reel.findUnique).toHaveBeenCalledWith({
      where: { id: 'reel-1' },
      select: { business: { select: { ownerUserId: true } } },
    });
  });
});
