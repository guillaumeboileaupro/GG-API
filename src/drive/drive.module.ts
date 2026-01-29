import { Module, forwardRef } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { DriveController } from './drive.controller';
import { DriveService } from './drive.service';
import { FileItem, FileSchema } from './schemas/file.schema';
import { PhotosModule } from '../photos/photos.module';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: FileItem.name, schema: FileSchema }]),
    forwardRef(() => PhotosModule)
  ],
  controllers: [DriveController],
  providers: [DriveService],
  exports: [DriveService]
})
export class DriveModule {}
