import { IsIn, IsString } from 'class-validator';
import type { AddMemberRequestDto, MembershipRole } from 'personal-cloud-shared';

export class AddMemberDto implements AddMemberRequestDto {
  @IsString()
  userId!: string;

  @IsIn(['member', 'manager'])
  role!: MembershipRole;
}
