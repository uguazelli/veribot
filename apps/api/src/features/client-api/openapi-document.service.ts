import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { OpenAPIObject } from '@nestjs/swagger';

@Injectable()
export class OpenApiDocumentService {
  private document?: OpenAPIObject;

  set(document: OpenAPIObject) {
    this.document = document;
  }

  get() {
    if (!this.document) throw new ServiceUnavailableException('API documentation is initializing.');

    return this.document;
  }
}
