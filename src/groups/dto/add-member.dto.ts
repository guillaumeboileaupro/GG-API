import { IsIn, IsString } from 'class-validator';
import type { AddMemberRequestDto, MembershipRole } from 'gg-shared';

export class AddMemberDto implements AddMemberRequestDto {
  @IsString()
  userId!: string;

  @IsIn(['member', 'manager'])
  role!: MembershipRole;
}
