// src/modules/business/business-profile.swagger.ts
import { applyDecorators } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiOkResponse,
  ApiOperation,
} from '@nestjs/swagger';

import { BusinessProfileDto } from './dto/business-profile.dto';
import { UpdateBusinessProfileDto } from './dto/update-business-profile.dto';

export function SwaggerUpdateMyBusinessProfile() {
  return applyDecorators(
    ApiBearerAuth(),
    ApiOperation({
      description:
        'Partially updates the current user business profile. ' +
        'Only provided fields are updated. Business hours are fully replaced if provided.',
    }),
    ApiBody({
      type: UpdateBusinessProfileDto,
      required: true,
    }),
    ApiOkResponse({
      description: 'Updated business profile',
      type: BusinessProfileDto,
    }),
    ApiConflictResponse({
      description:
        'errorCode CATEGORY_REQUIRES_VERIFICATION: the new main category requires an approved ' +
        'business verification and the business has none. Nothing is saved. `nextAction` ' +
        'follows the latest verification: GO_TO_VERIFICATION (none), WAIT_REVIEW (PENDING, a ' +
        'new one cannot be sent), RESUBMIT (REJECTED or RESUBMISSION); `verificationStatus` is ' +
        'that status or null. The move is requested through POST /business/verification/submit ' +
        'with `requestedCategoryId` and applied on approval.',
    }),
  );
}
