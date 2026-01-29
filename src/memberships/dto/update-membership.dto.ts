import { IsIn } from 'class-validator';
import type { MembershipRole, UpdateMembershipRequestDto } from 'personal-cloud-shared';

export class UpdateMembershipDto implements UpdateMembershipRequestDto {
  @IsIn(['member', 'manager'])
  role!: MembershipRole;
}
