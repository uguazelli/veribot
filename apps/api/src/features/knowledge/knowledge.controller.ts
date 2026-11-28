import { Controller, Delete, Get, Param, Post, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { AuthGuard, CurrentSession, Session } from '../auth/auth';
import { PortalService } from '../portal/portal.service';

@Controller('api/knowledge')
@UseGuards(AuthGuard)
export class KnowledgeController {
  constructor(private readonly service: PortalService) {}

  @Get()
  sources(@CurrentSession() session: Session) {
    return this.service.sources(session);
  }

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: Number(process.env.MAX_UPLOAD_BYTES || 10485760) } }))
  upload(@CurrentSession() session: Session, @UploadedFile() file: Express.Multer.File) {
    return this.service.uploadKnowledge(session, file);
  }

  @Delete(':id')
  delete(@CurrentSession() session: Session, @Param('id') id: string) {
    return this.service.deleteSource(session, id);
  }
}
