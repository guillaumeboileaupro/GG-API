import { IsIn } from 'class-validator';
import type { MembershipRole, UpdateMembershipRequestDto } from 'gg-shared';

export class UpdateMembershipDto implements UpdateMembershipRequestDto {
  @IsIn(['member', 'manager'])
  role!: MembershipRole;
}
