import { Module } from '@nestjs/common';
import { ProjectsModule } from '../projects/projects.module';
import { VideosController } from './videos.controller';

@Module({
  imports: [ProjectsModule],
  controllers: [VideosController],
})
export class VideosModule {}
