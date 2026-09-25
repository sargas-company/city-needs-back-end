import { Controller, Get, Param, Patch, Post, Query, UseGuards, Body } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { User } from '@prisma/client';
import { CurrentUser } from 'src/common/decorators/current-user.decorator';
import { Roles } from 'src/common/decorators/roles.decorator';
import { DbUserAuthGuard } from 'src/common/guards/db-user-auth.guard';
import { RolesGuard } from 'src/common/guards/roles.guard';
import { successResponse } from 'src/common/utils/response.util';

import { AdminService } from './admin.service';
import {
  SwaggerAdminActivateBusiness,
  SwaggerAdminApproveBusinessVideo,
  SwaggerAdminApproveVerification,
  SwaggerAdminArchiveNeed,
  SwaggerAdminUnarchiveNeed,
  SwaggerAdminCancelNeed,
  SwaggerAdminChangeBusinessCategories,
  SwaggerAdminCloseNeed,
  SwaggerAdminCorrectNeedCategory,
  SwaggerAdminDeactivateBusiness,
  SwaggerAdminGetBusiness,
  SwaggerAdminGetBusinessActivity,
  SwaggerAdminGetBusinesses,
  SwaggerAdminGetNeed,
  SwaggerAdminGetNeedAuditLog,
  SwaggerAdminGetNeedNotifications,
  SwaggerAdminGetNeeds,
  SwaggerAdminGetStatisticsSummary,
  SwaggerAdminGetVerifications,
  SwaggerAdminRejectBusinessVideo,
  SwaggerAdminRejectVerification,
  SwaggerAdminRequestResubmission,
  SwaggerAdminRequestVideoResubmission,
  SwaggerAdminRerunMatching,
  SwaggerAdminResendNotifications,
  SwaggerAdminUpdateContactDetails,
} from './admin.swagger';
import { AdminBusinessVideoActionResponseDto } from './dto/admin-business-video-action-response.dto';
import { AdminNeedActionResponseDto } from './dto/admin-need-action-response.dto';
import { AdminNeedAuditLogResponseDto } from './dto/admin-need-audit-log.dto';
import { AdminNeedWithReasonDto } from './dto/admin-need-with-reason.dto';
import { AdminVerificationActionResponseDto } from './dto/admin-verification-action-response.dto';
import { ChangeBusinessCategoriesDto } from './dto/change-business-categories.dto';
import { CorrectNeedCategoryDto } from './dto/correct-need-category.dto';
import { GetAdminBusinessActivityQueryDto } from './dto/get-admin-business-activity-query.dto';
import { GetAdminBusinessesQueryDto } from './dto/get-admin-businesses-query.dto';
import { GetAdminNeedAuditLogQueryDto } from './dto/get-admin-need-audit-log-query.dto';
import { GetAdminNeedNotificationsQueryDto } from './dto/get-admin-need-notifications-query.dto';
import { GetAdminNeedsQueryDto } from './dto/get-admin-needs-query.dto';
import { GetAdminStatisticsQueryDto } from './dto/get-admin-statistics-query.dto';
import { GetAdminVerificationsQueryDto } from './dto/get-admin-verifications-query.dto';
import { RejectBusinessVideoDto } from './dto/reject-business-video.dto';
import { RejectVerificationDto } from './dto/reject-verification.dto';
import { RequestResubmissionDto } from './dto/request-resubmission.dto';
import { RequestVideoResubmissionDto } from './dto/request-video-resubmission.dto';
import { UpdateBusinessContactDetailsDto } from './dto/update-business-contact-details.dto';

@UseGuards(DbUserAuthGuard, RolesGuard)
@Roles(UserRole.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('businesses')
  @SwaggerAdminGetBusinesses()
  async getBusinesses(@Query() query: GetAdminBusinessesQueryDto) {
    const result = await this.adminService.getBusinesses(query);
    return successResponse(result);
  }

  // NB: must stay above `@Get('businesses/:id')` — otherwise Nest routes
  // /businesses/activity into the :id handler.
  @Get('businesses/activity')
  @SwaggerAdminGetBusinessActivity()
  async getBusinessActivity(@Query() query: GetAdminBusinessActivityQueryDto) {
    const result = await this.adminService.getBusinessActivity(query);
    return successResponse(result);
  }

  @Get('needs')
  @SwaggerAdminGetNeeds()
  async getNeeds(@Query() query: GetAdminNeedsQueryDto) {
    const result = await this.adminService.getNeeds(query);
    return successResponse(result);
  }

  @Get('needs/:id')
  @SwaggerAdminGetNeed()
  async getNeed(@Param('id') id: string) {
    const result = await this.adminService.getNeed(id);
    return successResponse(result);
  }

  @Get('needs/:id/notifications')
  @SwaggerAdminGetNeedNotifications()
  async getNeedNotifications(
    @Param('id') id: string,
    @Query() query: GetAdminNeedNotificationsQueryDto,
  ) {
    const result = await this.adminService.getNeedNotifications(id, query);
    return successResponse(result);
  }

  @Get('verifications')
  @SwaggerAdminGetVerifications()
  async getVerifications(@Query() query: GetAdminVerificationsQueryDto) {
    const result = await this.adminService.getVerifications(query);
    return successResponse(result);
  }

  @Get('businesses/:id')
  @SwaggerAdminGetBusiness()
  async getBusiness(@Param('id') id: string) {
    const result = await this.adminService.getBusiness(id);
    return successResponse(result);
  }

  @Patch('businesses/:id/contact-details')
  @SwaggerAdminUpdateContactDetails()
  async updateBusinessContactDetails(
    @Param('id') id: string,
    @Body() dto: UpdateBusinessContactDetailsDto,
  ) {
    const result = await this.adminService.updateBusinessContactDetails(id, dto);
    return successResponse(result);
  }

  @Patch('businesses/:id/categories')
  @SwaggerAdminChangeBusinessCategories()
  async changeBusinessCategories(
    @Param('id') id: string,
    @Body() dto: ChangeBusinessCategoriesDto,
    @CurrentUser() user: User,
  ) {
    const result = await this.adminService.changeBusinessCategories(id, dto, user.id);
    return successResponse(result);
  }

  @Post('businesses/:id/deactivate')
  @SwaggerAdminDeactivateBusiness()
  async deactivateBusiness(@Param('id') id: string) {
    const result = await this.adminService.deactivateBusiness(id);
    return successResponse(result);
  }

  @Post('businesses/:id/activate')
  @SwaggerAdminActivateBusiness()
  async activateBusiness(@Param('id') id: string) {
    const result = await this.adminService.activateBusiness(id);
    return successResponse(result);
  }

  @Post('verifications/:id/approve')
  @SwaggerAdminApproveVerification()
  async approveVerification(@Param('id') verificationId: string, @CurrentUser() user: User) {
    const result = await this.adminService.approveVerification(verificationId, user.id);
    return successResponse<AdminVerificationActionResponseDto>(result);
  }

  @Post('verifications/:id/reject')
  @SwaggerAdminRejectVerification()
  async rejectVerification(
    @Param('id') verificationId: string,
    @Body() dto: RejectVerificationDto,
    @CurrentUser() user: User,
  ) {
    const result = await this.adminService.rejectVerification(
      verificationId,
      dto.rejectionReason,
      user.id,
    );
    return successResponse<AdminVerificationActionResponseDto>(result);
  }

  @Post('verifications/:id/resubmission')
  @SwaggerAdminRequestResubmission()
  async requestResubmission(
    @Param('id') verificationId: string,
    @Body() dto: RequestResubmissionDto,
    @CurrentUser() user: User,
  ) {
    const result = await this.adminService.requestResubmission(
      verificationId,
      dto.resubmissionReason,
      user.id,
    );
    return successResponse<AdminVerificationActionResponseDto>(result);
  }

  @Get('statistics/summary')
  @SwaggerAdminGetStatisticsSummary()
  async getStatisticsSummary(@Query() query: GetAdminStatisticsQueryDto) {
    const result = await this.adminService.getStatisticsSummary(query);
    return successResponse(result);
  }

  @Post('business-videos/:id/approve')
  @SwaggerAdminApproveBusinessVideo()
  async approveBusinessVideo(@Param('id') videoId: string, @CurrentUser() user: User) {
    const result = await this.adminService.approveBusinessVideo(videoId, user.id);
    return successResponse<AdminBusinessVideoActionResponseDto>(result);
  }

  @Post('business-videos/:id/reject')
  @SwaggerAdminRejectBusinessVideo()
  async rejectBusinessVideo(
    @Param('id') videoId: string,
    @Body() dto: RejectBusinessVideoDto,
    @CurrentUser() user: User,
  ) {
    const result = await this.adminService.rejectBusinessVideo(
      videoId,
      dto.rejectionReason,
      user.id,
    );

    return successResponse<AdminBusinessVideoActionResponseDto>(result);
  }

  @Post('business-videos/:id/resubmission')
  @SwaggerAdminRequestVideoResubmission()
  async requestVideoResubmission(
    @Param('id') videoId: string,
    @Body() dto: RequestVideoResubmissionDto,
    @CurrentUser() user: User,
  ) {
    const result = await this.adminService.requestVideoResubmission(
      videoId,
      dto.resubmissionReason,
      user.id,
    );

    return successResponse<AdminBusinessVideoActionResponseDto>(result);
  }

  // =========================================================================
  // Need Management Actions & Audit Log
  // =========================================================================

  @Post('needs/:id/correct-category')
  @SwaggerAdminCorrectNeedCategory()
  async correctNeedCategory(
    @Param('id') id: string,
    @Body() dto: CorrectNeedCategoryDto,
    @CurrentUser() user: User,
  ) {
    const result = await this.adminService.adminCorrectNeedCategory(id, dto.categoryId, user.id);
    return successResponse<AdminNeedActionResponseDto>(result);
  }

  @Post('needs/:id/rerun-matching')
  @SwaggerAdminRerunMatching()
  async rerunMatching(@Param('id') id: string, @CurrentUser() user: User) {
    const result = await this.adminService.adminRerunMatching(id, user.id);
    return successResponse<AdminNeedActionResponseDto>(result);
  }

  @Post('needs/:id/resend-notifications')
  @SwaggerAdminResendNotifications()
  async resendNotifications(@Param('id') id: string, @CurrentUser() user: User) {
    const result = await this.adminService.adminResendNotifications(id, user.id);
    return successResponse<AdminNeedActionResponseDto>(result);
  }

  @Post('needs/:id/close')
  @SwaggerAdminCloseNeed()
  async closeNeed(
    @Param('id') id: string,
    @Body() dto: AdminNeedWithReasonDto,
    @CurrentUser() user: User,
  ) {
    const result = await this.adminService.adminCloseNeed(id, user.id, dto.reason);
    return successResponse<AdminNeedActionResponseDto>(result);
  }

  @Post('needs/:id/cancel')
  @SwaggerAdminCancelNeed()
  async cancelNeed(
    @Param('id') id: string,
    @Body() dto: AdminNeedWithReasonDto,
    @CurrentUser() user: User,
  ) {
    const result = await this.adminService.adminCancelNeed(id, user.id, dto.reason);
    return successResponse<AdminNeedActionResponseDto>(result);
  }

  @Post('needs/:id/archive')
  @SwaggerAdminArchiveNeed()
  async archiveNeed(
    @Param('id') id: string,
    @Body() dto: AdminNeedWithReasonDto,
    @CurrentUser() user: User,
  ) {
    const result = await this.adminService.adminArchiveNeed(id, user.id, dto.reason);
    return successResponse<AdminNeedActionResponseDto>(result);
  }

  @Post('needs/:id/unarchive')
  @SwaggerAdminUnarchiveNeed()
  async unarchiveNeed(
    @Param('id') id: string,
    @Body() dto: AdminNeedWithReasonDto,
    @CurrentUser() user: User,
  ) {
    const result = await this.adminService.adminUnarchiveNeed(id, user.id, dto.reason);
    return successResponse<AdminNeedActionResponseDto>(result);
  }

  @Get('needs/:id/audit-log')
  @SwaggerAdminGetNeedAuditLog()
  async getNeedAuditLog(@Param('id') id: string, @Query() query: GetAdminNeedAuditLogQueryDto) {
    const result = await this.adminService.adminGetNeedAuditLog(id, query.limit, query.cursor);
    return successResponse<AdminNeedAuditLogResponseDto>(result);
  }
}
