import { IsNotEmpty, IsString } from 'class-validator';

export class ReportReelDto {
  @IsString()
  @IsNotEmpty()
  reason!: string;
}
