import { deviceIdentity } from '@/core/storage/deviceIdentity';
import { secretStore } from '@/core/storage/secretStore';
import { api } from '@/core/services';
import { ApiPlayEventSender } from './data/playEventSender';
import { TelemetryService } from './telemetryService';

/** The one telemetry instance. Its buffer is memory-only (ADR-0007). */
export const telemetry = new TelemetryService({
  sender: new ApiPlayEventSender(api),
  deviceId: () => deviceIdentity(secretStore),
});
