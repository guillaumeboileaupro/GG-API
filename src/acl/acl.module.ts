import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { AclController } from './acl.controller';
import { AclService } from './acl.service';
import { AclEntry, AclSchema } from './schemas/acl.schema';

@Module({
  imports: [MongooseModule.forFeature([{ name: AclEntry.name, schema: AclSchema }])],
  controllers: [AclController],
  providers: [AclService],
  exports: [AclService]
})
export class AclModule {}
