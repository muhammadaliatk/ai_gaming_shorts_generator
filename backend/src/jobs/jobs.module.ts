import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { JobsController } from './jobs.controller';

@Module({
  imports: [ProjectsModule],
  controllers: [JobsController],
})
export class JobsModule {}
