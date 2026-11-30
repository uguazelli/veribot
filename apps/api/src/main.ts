import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import { ClientApiModule } from './features/client-api/client-api.module';
import { OpenApiDocumentService } from './features/client-api/openapi-document.service';
import { validateChatwootWebhookPublicOrigin } from './features/portal/chatwoot-webhook-url';

async function bootstrap() {
  validateChatwootWebhookPublicOrigin();
  const app = await NestFactory.create(AppModule, { rawBody: true });

  app.enableCors({
    origin: (process.env.WEB_ORIGIN || 'http://localhost:5173').split(','),
    credentials: true,
  });
  const trustedProxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
  const proxyHops = Number.isSafeInteger(trustedProxyHops) && trustedProxyHops >= 0
    ? trustedProxyHops
    : 0;

  app.getHttpAdapter().getInstance().set('trust proxy', proxyHops);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.setGlobalPrefix('');
  const openApiConfig = new DocumentBuilder()
    .setTitle('VeriBot Client API')
    .setDescription('Versioned API for client systems integrating with VeriBot.')
    .setVersion('1.0.0')
    .addApiKey({ type: 'apiKey', in: 'header', name: 'X-API-Key' }, 'ApiKeyAuth')
    .build();
  const openApiDocument = SwaggerModule.createDocument(app, openApiConfig, {
    include: [ClientApiModule],
  });

  app.get(OpenApiDocumentService).set(openApiDocument);
  await app.listen(Number(process.env.PORT || 3000), '0.0.0.0');
}

bootstrap();
