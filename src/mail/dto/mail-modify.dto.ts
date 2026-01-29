import { ArrayNotEmpty, IsArray, IsIn, IsOptional, IsString } from 'class-validator';

const ACTIONS = [
  'markRead',
  'markUnread',
  'star',
  'unstar',
  'archive',
  'trash',
  'untrash',
  'delete',
  'applyLabels',
  'removeLabels'
] as const;

export class MailModifyDto {
  @IsArray()
  @ArrayNotEmpty()
  messageIds!: string[];

  @IsString()
  @IsIn(ACTIONS)
  action!: (typeof ACTIONS)[number];

  @IsOptional()
  @IsArray()
  labelIds?: string[];
}
