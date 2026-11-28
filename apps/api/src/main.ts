import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';

async function bootstrap(){
  const app=await NestFactory.create(AppModule,{rawBody:true});
  app.enableCors({origin:(process.env.WEB_ORIGIN||'http://localhost:5173').split(','),credentials:true});
  app.useGlobalPipes(new ValidationPipe({whitelist:true,transform:true}));
  app.setGlobalPrefix('');
  await app.listen(Number(process.env.PORT||3000),'0.0.0.0');
}
bootstrap();
