import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { DbService } from './db.service';
import { AppService } from './app.service';
import { AppController } from './app.controller';
import { AuthGuard } from './auth';

@Module({imports:[ConfigModule.forRoot({isGlobal:true}),JwtModule.register({global:true,secret:process.env.JWT_SECRET||'development-only-secret-change-me',signOptions:{expiresIn:'12h'}})],controllers:[AppController],providers:[DbService,AppService,AuthGuard]})
export class AppModule{}
