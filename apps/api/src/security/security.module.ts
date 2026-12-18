import { Global, Module } from '@nestjs/common';
import { CryptoService } from './crypto.service';
import { StorageService } from './storage.service';
import { MalwareScannerService } from './malware-scanner.service';
import { AuditService } from './audit.service';
import { FileCleanupService } from './file-cleanup.service';

@Global()
@Module({
  providers: [
    CryptoService,
    StorageService,
    MalwareScannerService,
    AuditService,
    FileCleanupService,
  ],
  exports: [
    CryptoService,
    StorageService,
    MalwareScannerService,
    AuditService,
    FileCleanupService,
  ],
})
export class SecurityModule {}
