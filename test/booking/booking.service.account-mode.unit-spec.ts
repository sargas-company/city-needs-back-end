import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { BusinessStatus, User, UserRole } from '@prisma/client';

import { BookingService } from '../../src/modules/booking/booking.service';
import { CreateBookingDto } from '../../src/modules/booking/dto/create-booking.dto';
import { GamificationService } from '../../src/modules/gamification/gamification.service';
import { NotificationsService } from '../../src/modules/notifications/notifications.service';
import { PrismaService } from '../../src/prisma/prisma.service';

/**
 * `BookingController` has no `RolesGuard`, so the role check inside `createBooking` is the only
 * thing standing between a business owner and a booking. It has to read the mode-aware effective
 * role, not the account role.
 */
describe('BookingService — account mode', () => {
  const OWNER = { id: 'owner-1', role: UserRole.BUSINESS_OWNER } as User;

  const dto: CreateBookingDto = {
    businessId: 'biz-1',
    serviceIds: ['svc-1'],
    startAt: '2026-04-07T10:00:00',
  } as CreateBookingDto;

  const build = () => {
    const findBusiness = jest.fn().mockResolvedValue(null);

    const service = new BookingService(
      { business: { findUnique: findBusiness } } as unknown as PrismaService,
      { sendToUser: jest.fn() } as unknown as NotificationsService,
      {} as GamificationService,
    );

    return { service, findBusiness };
  };

  it('should reject a business owner acting in business mode', async () => {
    const { service, findBusiness } = build();

    await expect(service.createBooking(OWNER, dto, UserRole.BUSINESS_OWNER)).rejects.toThrow(
      ForbiddenException,
    );
    expect(findBusiness).not.toHaveBeenCalled();
  });

  // In user mode the same account books like any customer: the role check is passed and the flow
  // continues into the business lookup (which is stubbed empty here, hence NotFoundException).
  it('should let the same owner book in user mode', async () => {
    const { service, findBusiness } = build();

    await expect(service.createBooking(OWNER, dto, UserRole.END_USER)).rejects.toThrow(
      NotFoundException,
    );
    expect(findBusiness).toHaveBeenCalled();
  });

  // User mode opens booking to the owner, but never on their own business.
  it('should reject an owner in user mode booking their own business', async () => {
    const { service, findBusiness } = build();
    findBusiness.mockResolvedValue({
      id: 'biz-1',
      ownerUserId: OWNER.id,
      status: BusinessStatus.ACTIVE,
      businessHours: [],
    });

    await expect(service.createBooking(OWNER, dto, UserRole.END_USER)).rejects.toThrow(
      'You cannot book your own business',
    );
  });
});
