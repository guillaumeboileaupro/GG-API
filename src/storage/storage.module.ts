import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { StorageController } from './storage.controller';
import { StorageService } from './storage.service';
import { FileItem, FileSchema } from '../drive/schemas/file.schema';
import { Photo, PhotoSchema } from '../photos/schemas/photo.schema';
import { AclRulesModule } from '../admin/acl-rules.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: FileItem.name, schema: FileSchema },
      { name: Photo.name, schema: PhotoSchema }
    ]),
    AclRulesModule
  ],
  controllers: [StorageController],
  providers: [StorageService]
})
export class StorageModule {}
